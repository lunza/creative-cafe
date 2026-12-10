/**
 * 叙事记忆注入构建器（预算化）
 *
 * Spec: refactor-memory-table-to-narrative-timeline / Task 3
 *
 * 职责：
 *  1. 把三层记忆渲染成一段第三人称叙事文本（无表格、无索引、无表头噪音）
 *  2. 按 token 预算裁剪：先丢最旧事件 → 再压缩摘要条数 → 事实按最近变动保留
 *  3. 输出绝对不出现「被截断的半句」：裁剪以整行为单位
 *
 * 预算：默认 min(900, maxContextTokens * 4%)，硬上限 1200，硬下限 200。
 */
import { getTokenCountService } from '../TokenCountService';
import { inferStoryTimeFromText } from '../../../shared/utils/narrativeTime';
import {
  narrativeMemoryStore,
  type NarrativeArc,
  type NarrativeEvent,
  type NarrativeFact,
} from './NarrativeMemoryStore';

export const DEFAULT_MEMORY_BUDGET = 900;
export const MAX_MEMORY_BUDGET = 1200;
export const MIN_MEMORY_BUDGET = 200;

export interface MemoryContextInput {
  events: NarrativeEvent[];
  arcs: NarrativeArc[];
  facts: NarrativeFact[];
  budgetTokens: number;
  /** 注入 token 计数（测试可注入确定性实现） */
  countTokens?: (text: string) => number;
}

export interface MemoryContextResult {
  /** 可直接拼接进 system prompt 的文本（含 <memory> 包裹） */
  text: string;
  tokens: number;
  budget: number;
  includedEvents: number;
  includedArcs: number;
  includedFacts: number;
  truncated: boolean;
  /** 本轮注入的「当前剧情时间」（取最近一条带时间的事件；无则 undefined） */
  currentStoryTime?: string;
}

type Counter = (text: string) => number;

function defaultCounter(text: string): number {
  if (!text) return 0;
  try {
    return getTokenCountService().countTokens(text);
  } catch {
    return Math.ceil(text.length / 1.8);
  }
}

/** 解析预算：maxContextTokens 的 4%，收敛到 [200, 1200]，缺省 900 */
export function resolveMemoryBudget(maxContextTokens?: number): number {
  if (!maxContextTokens || !Number.isFinite(maxContextTokens) || maxContextTokens <= 0) {
    return DEFAULT_MEMORY_BUDGET;
  }
  const scaled = Math.floor(maxContextTokens * 0.04);
  return Math.min(MAX_MEMORY_BUDGET, Math.max(MIN_MEMORY_BUDGET, scaled));
}

const HEADER = '<memory>';
const FOOTER = '</memory>';
const FACTS_HEADER = '【当前档案】';
const TIMELINE_HEADER = '【剧情时间线】';
const CURRENT_TIME_HEADER = '【当前剧情时间】';
const CURRENT_TIME_RULE =
  '※ 本轮必须从这个时间点自然延续；除非剧情明确发生时间跳跃（睡觉、回忆、闪回、时间跨度叙述），不要回到更早的时段。时间推进后，在本轮 when 中写入新的时间点。';
const CURRENT_TIME_UNKNOWN = '未记录（请依据最近事件推断，并在本轮 when 中写入具体时间）';
const CURRENT_TIME_UNKNOWN_RULE =
  '※ 记忆里还没有可用时间点：请依据最近事件与当前场景确定时间，并在本轮 when 中写入具体时间，之后每轮延续。';
const CURRENT_TIME_STALE_RULE =
  '※ 记忆里的时间点距最近剧情已过若干轮，不能直接当作当前时间：请依据最近事件推断现在的时间，并在本轮 when 中写入新的时间点。';
/** 最近一条带时间的事件与最新事件相隔超过该值，视为时间点过期（避免强行沿用旧时间） */
const CURRENT_TIME_STALE_GAP = 6;

/** 事件时间点：优先存储值，历史数据从摘要兜底推断 */
export function resolveEventStoryTime(ev: NarrativeEvent): string | undefined {
  return ev.storyTime || inferStoryTimeFromText(ev.summary) || undefined;
}

/** 当前剧情时间：取最近一条带时间点的事件（按 seq 倒序） */
export function resolveCurrentStoryTime(
  events: NarrativeEvent[]
): { storyTime?: string; turn?: number; seq?: number; stale?: boolean } {
  const sorted = [...(events ?? [])].sort((a, b) => b.seq - a.seq);
  const latestSeq = sorted.length > 0 ? sorted[0].seq : 0;
  for (const ev of sorted) {
    const storyTime = resolveEventStoryTime(ev);
    if (storyTime) {
      return { storyTime, turn: ev.turn, seq: ev.seq, stale: latestSeq - ev.seq > CURRENT_TIME_STALE_GAP };
    }
  }
  return {};
}

/** 单条事实行：实体：字段=值；字段=值 */
function renderFactLines(facts: NarrativeFact[]): Array<{ line: string; count: number }> {
  const grouped = new Map<string, NarrativeFact[]>();
  for (const fact of facts) {
    const key = fact.entity || '未命名';
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(fact);
  }
  return Array.from(grouped.entries()).map(([entity, list]) => {
    const body = list.map((f) => `${f.field}=${f.value}`).join('；');
    return { line: `- ${entity}：${body}`, count: list.length };
  });
}

function renderArcLine(arc: NarrativeArc): string {
  return `- （第 ${arc.fromSeq}~${arc.toSeq} 条事件摘要）${arc.summary}`;
}

function renderEventLine(ev: NarrativeEvent): string {
  const tags: string[] = [`第${ev.turn}轮`];
  const storyTime = resolveEventStoryTime(ev);
  if (storyTime) tags.push(storyTime);
  if (ev.location) tags.push(ev.location);
  return `- [${tags.join('·')}] ${ev.summary}`;
}

/**
 * 纯渲染（可单测，不读库）。
 */
export function renderMemoryContext(input: MemoryContextInput): MemoryContextResult {
  const count: Counter = input.countTokens ?? defaultCounter;
  const budget = Math.min(MAX_MEMORY_BUDGET, Math.max(0, Math.floor(input.budgetTokens)));

  const factLines = renderFactLines(input.facts);
  const arcLines = input.arcs.map(renderArcLine);

  // [2026-12-06] 时间锚点：把最近的时间点显式写进注入文本，
  // 否则模型只看到「第 N 轮」而不知道现在是什么时候，会出现深夜却接清晨的话题。
  const current = resolveCurrentStoryTime(input.events);
  const currentTimeLine = current.storyTime
    ? current.stale
      ? `${CURRENT_TIME_HEADER}未记录（最近记录：第 ${current.turn} 轮 ${current.storyTime}）`
      : `${CURRENT_TIME_HEADER}${current.storyTime}`
    : `${CURRENT_TIME_HEADER}${CURRENT_TIME_UNKNOWN}`;
  const currentTimeRule = current.storyTime && !current.stale
    ? CURRENT_TIME_RULE
    : current.storyTime
      ? CURRENT_TIME_STALE_RULE
      : CURRENT_TIME_UNKNOWN_RULE;
  const currentTimeLines = [currentTimeLine, currentTimeRule];

  const baseTokens = count([HEADER, ...currentTimeLines, FACTS_HEADER, TIMELINE_HEADER, FOOTER].join('\n'));
  let remaining = Math.max(0, budget - baseTokens);
  let truncated = false;

  const includedFactLines: string[] = [];
  let includedFacts = 0;
  // 事实优先（最多占预算 40%），按 store 返回顺序（最近变动在前）
  const factBudget = Math.floor(budget * 0.4);
  let factUsed = 0;
  for (const group of factLines) {
    const t = count(group.line) + 1;
    if (factUsed + t > factBudget) {
      truncated = true;
      break;
    }
    includedFactLines.push(group.line);
    includedFacts += group.count;
    factUsed += t;
  }
  remaining -= factUsed;

  const includedArcLines: string[] = [];
  let includedArcs = 0;
  // 远期摘要从旧到新，能放几条放几条
  for (const line of arcLines) {
    const t = count(line) + 1;
    if (t > remaining) {
      truncated = true;
      break;
    }
    includedArcLines.push(line);
    includedArcs++;
    remaining -= t;
  }

  // 事件：关键事件优先保留，其余从最新往前填
  const includedEventSeqs = new Set<number>();
  const sortedByImportance = input.events
    .filter((e) => e.importance >= 2)
    .sort((a, b) => b.seq - a.seq);
  for (const ev of sortedByImportance) {
    const t = count(renderEventLine(ev)) + 1;
    if (t > remaining) break;
    includedEventSeqs.add(ev.seq);
    remaining -= t;
  }
  const sortedBySeqDesc = [...input.events].sort((a, b) => b.seq - a.seq);
  for (const ev of sortedBySeqDesc) {
    if (includedEventSeqs.has(ev.seq)) continue;
    const t = count(renderEventLine(ev)) + 1;
    if (t > remaining) {
      truncated = true;
      continue;
    }
    includedEventSeqs.add(ev.seq);
    remaining -= t;
  }

  const keptEvents = input.events
    .filter((e) => includedEventSeqs.has(e.seq))
    .sort((a, b) => a.seq - b.seq);

  const sections: string[] = [HEADER, ...currentTimeLines];
  if (includedFactLines.length > 0) {
    sections.push(FACTS_HEADER, ...includedFactLines);
  }
  if (includedArcLines.length > 0 || keptEvents.length > 0) {
    sections.push(TIMELINE_HEADER, ...includedArcLines, ...keptEvents.map(renderEventLine));
  }
  sections.push(FOOTER);

  const text = sections.join('\n');
  return {
    text,
    tokens: count(text),
    budget,
    includedEvents: keptEvents.length,
    includedArcs,
    includedFacts,
    truncated: truncated || includedEventSeqs.size < input.events.length,
    currentStoryTime: current.stale ? undefined : current.storyTime,
  };
}

export interface BuildMemoryContextOptions {
  maxContextTokens?: number;
  /** 直接指定预算（优先于 maxContextTokens 推导） */
  budgetTokens?: number;
  /** 最近事件取多少条（先取再裁） */
  eventWindow?: number;
  countTokens?: Counter;
}

/**
 * 从存储读取并渲染记忆上下文。
 * 无数据时返回空文本（调用方据此跳过注入）。
 */
export function buildMemoryContext(chatId: string, opts: BuildMemoryContextOptions = {}): MemoryContextResult {
  const budget = typeof opts.budgetTokens === 'number'
    ? Math.min(MAX_MEMORY_BUDGET, Math.max(0, Math.floor(opts.budgetTokens)))
    : resolveMemoryBudget(opts.maxContextTokens);

  const windowSize = Math.max(20, opts.eventWindow ?? 120);
  const events = narrativeMemoryStore.getRecentEvents(chatId, windowSize);
  const arcs = narrativeMemoryStore.getArcs(chatId);
  const facts = narrativeMemoryStore.getFacts(chatId, 80);

  if (events.length === 0 && arcs.length === 0 && facts.length === 0) {
    return {
      text: '',
      tokens: 0,
      budget,
      includedEvents: 0,
      includedArcs: 0,
      includedFacts: 0,
      truncated: false,
    };
  }

  return renderMemoryContext({
    events,
    arcs,
    facts,
    budgetTokens: budget,
    countTokens: opts.countTokens,
  });
}
