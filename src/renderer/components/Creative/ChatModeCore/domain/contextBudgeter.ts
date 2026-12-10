/**
 * 上下文预算与裁剪（领域层纯函数，零副作用）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 0.6
 * 依据：`.trae/specs/redesign-trpg-optimal-architecture/spec.md` 第十节「性能指标与预算」
 * （原定角色 ≤ 4000 token、法官 ≤ 12000 token；「不抄无 token 计数」需自建估算）。
 *
 * [2026-11-10] 三条语义变更（用户要求「上下文不设固定上限、以模型自身最大上下文为准」）：
 * 1. **预算 ≤ 0 / undefined = 不裁剪**：旧实现预算 0 时只留 pinned，等于把上下文清空；
 * 2. **裁剪不再整块丢弃**：多节文本（`\n\n` 或 `【…】` 标题分节）按节保留标题、
 *    正文按配额比例节选，节内标注「…（本节已节选）」。杜绝「8 段规则只剩 2 段」；
 * 3. **裁剪必须可审计**：`droppedIds`（整块丢弃）/ `compressedIds`（按节节选）/
 *    `affectedSections`（受影响的节数合计：部分节选 + 整节舍弃）一并回传，由调用方发 `degraded` 审计事件。
 *
 * 其余约定保持不变：
 * - 优先级只决定「谁先被满足」，输出始终保持传入时的相对顺序；
 * - `pinned` 块即使导致超预算也必须保留（对应 CAMEL `chat_history_block` 的「钉住首条 system」）。
 */
import type { PromptBlock } from '../../../../../shared/types/chatMode.types';

/** 裁剪选项。 */
export interface TrimOptions {
  /**
   * token 预算。
   *
   * `≤ 0` / `undefined` / 非有限值一律表示**不裁剪**（上下文以模型窗口为准）。
   */
  budgetTokens?: number;
  /** 必须保留的块 id（如 system 人设、当前场景），即使超预算也不裁 */
  pinnedIds?: string[];
  /**
   * 进入「按节节选」所需的最低剩余配额（token）。低于此值且块无法整体放入时，
   * 该块退化为「整块丢弃」并在 `droppedIds` 里留痕（标题也没有信息量，留着只是噪音）。
   */
  minSectionedTokens?: number;
}

/** 裁剪结果。 */
export interface TrimResult {
  /** 裁剪后的块（被节选块的 `content` 已被替换，`id`/`priority` 不变） */
  blocks: PromptBlock[];
  /** 被**整块丢弃**的块 id（按裁剪顺序） */
  droppedIds: string[];
  /** [2026-11-10] 被**按节节选**的块 id（保留标题 + 比例正文） */
  compressedIds: string[];
  /**
   * [2026-11-10] 受影响的节数合计（审计用）：**含部分节选与被整节舍弃两种**。
   *
   * 原名 `droppedSections` 会被读成「丢了这么多节」，实测审计里「节选 13 节」
   * 与真实丢弃数不符，故改名并明确口径。
   */
  affectedSections: number;
  estimatedTokens: number;
  /** 裁剪后仍超出预算（pinned 本身超预算，或节选的固定开销导致轻微超出） */
  overflow: boolean;
  /** [2026-11-10] 本次是否发生了任何裁剪（`droppedIds` 或 `compressedIds` 非空） */
  trimmed: boolean;
}

/** 单节被节选时追加的标记（不可省略：让模型知道自己看到的不是全文）。 */
export const SECTION_TRUNCATED_MARKER = '…（本节已节选）';

/** 单块最多保留的节数；超出时合并最短的相邻节（避免节数爆炸导致每节只剩标题）。 */
export const MAX_RULE_SECTIONS = 40;

/** 默认进入按节节选的最低配额。 */
const DEFAULT_MIN_SECTIONED_TOKENS = 80;

/**
 * CJK 字符判定（汉字 / 假名 / 谚文 / CJK 标点与全角符号）。
 * 这类字符的信息密度接近「一字一 token」。
 */
const CJK_CHAR_PATTERN = /[\u3000-\u303F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;

/** 节标题行判定：`【…】` 开头（长度受限，避免把正文里的方括号当标题）。 */
const SECTION_HEADING_PATTERN = /^\s*【[^】]{1,40}】/;

/**
 * 轻量 token 估算：CJK 按 1 字 ≈ 1 token，其余按 4 字符 ≈ 1 token，向上取整。
 *
 * 说明：这是零依赖的离线估算，用于裁剪决策；发送前仍应做一次在线校准（spec 第十节）。
 * 遍历按 Unicode 码点进行，代理对（如 emoji）不会被拆成两个字符。
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;

  let cjkCount = 0;
  let otherCount = 0;
  for (const char of text) {
    if (CJK_CHAR_PATTERN.test(char)) cjkCount += 1;
    else otherCount += 1;
  }

  return cjkCount + Math.ceil(otherCount / 4);
}

/**
 * 按 token 配额截断文本（保证结果不超过配额，标记等额外开销由调用方预留）。
 */
export function sliceToTokens(text: string, maxTokens: number): string {
  if (!text || maxTokens <= 0) return '';

  let used = 0;
  let out = '';
  for (const char of text) {
    const cost = CJK_CHAR_PATTERN.test(char) ? 1 : 0.25;
    if (used + cost > maxTokens) break;
    used += cost;
    out += char;
  }
  return out;
}

/** 文本里的一个规则节（`title` 为空表示该节没有小标题）。 */
export interface RuleSection {
  title: string;
  body: string;
}

/**
 * 按 `\n\n` 空行切节，再把「行首 【…】」当作新节起点（同一段里的多个标题也能切开）。
 *
 * 节数超过 {@link MAX_RULE_SECTIONS} 时反复合并最短的相邻节，保证每节仍有正文配额。
 */
export function splitRuleSections(text: string): RuleSection[] {
  const normalized = text.replace(/\r\n/g, '\n');
  const chunks = normalized.split(/\n{2,}/).filter((chunk) => chunk.trim() !== '');

  const raw: string[] = [];
  for (const chunk of chunks) {
    const lines = chunk.split('\n');
    let current: string[] = [];
    for (const line of lines) {
      if (SECTION_HEADING_PATTERN.test(line) && current.length > 0) {
        raw.push(current.join('\n'));
        current = [line];
        continue;
      }
      current.push(line);
    }
    if (current.length > 0) raw.push(current.join('\n'));
  }

  let sections = raw.map(toRuleSection);
  while (sections.length > MAX_RULE_SECTIONS) {
    sections = mergeShortestAdjacent(sections);
  }
  return sections;
}

/**
 * 把一段原文拆成 { title, body }。
 *
 * 注意标题可能和正文写在同一行（`【场景】破旧公寓`），此时按 `】` 切开，
 * 否则整行都会被当成标题、正文变成空串，节选时就只能保留标题而丢掉全部正文。
 */
function toRuleSection(raw: string): RuleSection {
  const newlineIndex = raw.indexOf('\n');
  const firstLine = newlineIndex >= 0 ? raw.slice(0, newlineIndex) : raw;
  const rest = newlineIndex >= 0 ? raw.slice(newlineIndex + 1) : '';
  const heading = firstLine.match(SECTION_HEADING_PATTERN);
  if (!heading) return { title: '', body: raw.trim() };

  const title = heading[0].trim();
  const inline = firstLine.slice(heading[0].length).trim();
  const body = [inline, rest].filter((part) => part !== '').join('\n').trim();
  return { title, body };
}

/** 合并相邻两节里最短的一对（保留两侧标题，正文用空行连接）。 */
function mergeShortestAdjacent(sections: RuleSection[]): RuleSection[] {
  let shortestIndex = 0;
  let shortestCost = Number.POSITIVE_INFINITY;
  for (let index = 0; index < sections.length - 1; index += 1) {
    const cost = estimateTokens(sections[index].body) + estimateTokens(sections[index + 1].body);
    if (cost < shortestCost) {
      shortestCost = cost;
      shortestIndex = index;
    }
  }

  const first = sections[shortestIndex];
  const second = sections[shortestIndex + 1];
  const merged: RuleSection = {
    title: [first.title, second.title].filter((item) => item !== '').join(' '),
    body: [first.body, second.body].filter((item) => item !== '').join('\n\n'),
  };
  return [...sections.slice(0, shortestIndex), merged, ...sections.slice(shortestIndex + 2)];
}

/**
 * 把整块内容按节压缩到 `quota` token 以内。
 *
 * 规则：
 * - 每节标题**一律保留**（标题是规则骨架，丢了模型就不知道自己漏了什么）；
 * - 每节正文按「该节长度占全部正文的比例」分配配额，超出的部分截断并标注
 *   {@link SECTION_TRUNCATED_MARKER}；
 * - 配额连标记都放不下的节，只留标题并计入 `omittedSections`（绝不丢中段整节）。
 */
export function compressSectionsToBudget(
  sections: RuleSection[],
  quota: number,
): { text: string; omittedSections: number } {
  if (sections.length === 0) return { text: '', omittedSections: 0 };

  const titles = sections.map((section) => section.title).filter((title) => title !== '');
  const titleCost = estimateTokens(titles.join('\n'));
  const bodies = sections.map((section) => section.body);
  const bodyCosts = bodies.map((body) => estimateTokens(body));
  const totalBody = bodyCosts.reduce((sum, cost) => sum + cost, 0);
  const available = Math.max(0, quota - titleCost);

  if (totalBody <= available) {
    const text = sections
      .map((section) => (section.title ? `${section.title}\n${section.body}`.trim() : section.body))
      .filter((part) => part !== '')
      .join('\n\n');
    return { text, omittedSections: 0 };
  }

  const markerCost = estimateTokens(SECTION_TRUNCATED_MARKER);
  let omittedSections = 0;
  const parts: string[] = [];

  for (let index = 0; index < sections.length; index += 1) {
    const section = sections[index];
    const body = bodies[index];
    if (!body) {
      if (section.title) parts.push(section.title);
      continue;
    }

    const share =
      totalBody > 0 ? Math.floor((available * bodyCosts[index]) / totalBody) : 0;
    if (share >= bodyCosts[index]) {
      parts.push(section.title ? `${section.title}\n${body}` : body);
      continue;
    }

    const keep = Math.max(0, share - markerCost);
    const sliced = sliceToTokens(body, keep);
    if (!sliced.trim()) {
      omittedSections += 1;
      if (section.title) parts.push(section.title);
      continue;
    }

    omittedSections += 1;
    const truncated = `${sliced.trimEnd()}${SECTION_TRUNCATED_MARKER}`;
    parts.push(section.title ? `${section.title}\n${truncated}` : truncated);
  }

  return { text: parts.join('\n\n'), omittedSections };
}

/**
 * 按优先级裁剪：pinned 必留 → 余下按 priority 降序填充。
 *
 * - 预算 `≤ 0` / `undefined` → **不裁剪**（`droppedIds`/`compressedIds` 皆空，`overflow=false`）；
 * - pinned 块先计入，且永不被裁；若 pinned 自身已超预算，`overflow` 置 true；
 * - 余下块按 (priority 降序, 原始下标升序) 依次尝试：整块放得下就整块放入；
 *   放不下且是**多节**文本 → 用剩余配额按节节选（记入 `compressedIds`）；
 *   放不下且是单节文本 / 剩余配额不足以保留标题 → 整块丢弃（记入 `droppedIds`）；
 * - 输出 `blocks` 仍按传入顺序排列，调用方可直接拼提示词。
 */
export function trimToBudget(blocks: PromptBlock[], options: TrimOptions): TrimResult {
  const pinnedIds = new Set(options.pinnedIds ?? []);
  const minSectionedTokens = options.minSectionedTokens ?? DEFAULT_MIN_SECTIONED_TOKENS;
  const rawBudget = options.budgetTokens;
  const budget =
    typeof rawBudget === 'number' && Number.isFinite(rawBudget) ? Math.floor(rawBudget) : 0;

  const indexed = blocks.map((block, index) => ({ block, index }));
  const pinnedItems = indexed.filter((item) => pinnedIds.has(item.block.id));
  const candidates = indexed
    .filter((item) => !pinnedIds.has(item.block.id))
    // 同优先级时下标大的排在后面，即「后出现的先被裁」。
    .sort((a, b) => b.block.priority - a.block.priority || a.index - b.index);

  // [2026-11-10] 不裁剪分支：预算未知/非正数时原样返回，绝不静默压缩。
  if (budget <= 0) {
    return {
      blocks: indexed.map((item) => item.block),
      droppedIds: [],
      compressedIds: [],
      affectedSections: 0,
      estimatedTokens: indexed.reduce((sum, item) => sum + estimateTokens(item.block.content), 0),
      overflow: false,
      trimmed: false,
    };
  }

  const keptIndexes = new Set<number>();
  const compressedContents = new Map<number, string>();
  const droppedIds: string[] = [];
  const compressedIds: string[] = [];
  let affectedSections = 0;
  let spent = 0;

  for (const item of pinnedItems) {
    keptIndexes.add(item.index);
    spent += estimateTokens(item.block.content);
  }

  for (const item of candidates) {
    const cost = estimateTokens(item.block.content);
    if (spent + cost <= budget) {
      keptIndexes.add(item.index);
      spent += cost;
      continue;
    }

    const remaining = budget - spent;
    const sections = splitRuleSections(item.block.content);
    const canCompress = sections.length >= 2 && remaining >= minSectionedTokens;
    if (!canCompress) {
      droppedIds.push(item.block.id);
      continue;
    }

    const compressed = compressSectionsToBudget(sections, remaining);
    if (!compressed.text.trim()) {
      droppedIds.push(item.block.id);
      continue;
    }

    keptIndexes.add(item.index);
    compressedContents.set(item.index, compressed.text);
    compressedIds.push(item.block.id);
    affectedSections += compressed.omittedSections;
    spent += estimateTokens(compressed.text);
  }

  const resultBlocks = indexed
    .filter((item) => keptIndexes.has(item.index))
    .map((item) => {
      const content = compressedContents.get(item.index);
      return content === undefined ? item.block : { ...item.block, content };
    });
  const estimatedTokens = resultBlocks.reduce((sum, block) => sum + estimateTokens(block.content), 0);

  return {
    blocks: resultBlocks,
    droppedIds,
    compressedIds,
    affectedSections,
    estimatedTokens,
    overflow: estimatedTokens > budget,
    trimmed: droppedIds.length > 0 || compressedIds.length > 0,
  };
}

/**
 * 返回裁剪后的纯文本（按 blocks 原顺序拼接，块间空行分隔），供提示词注入。
 */
export function renderBlocks(blocks: PromptBlock[]): string {
  return blocks.map((block) => block.content).join('\n\n');
}
