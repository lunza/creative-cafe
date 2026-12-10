/**
 * 叙事记忆写入协议解析器（无索引）
 *
 * Spec: refactor-memory-table-to-narrative-timeline / Task 2
 *
 * 协议（lite / structured 两档，字段全部为自然语言键，无任何数字索引）：
 *
 * lite:
 *   {"events":[{"summary":"雨夜，莱西在仓库把钥匙交给尼克"}]}
 *
 * structured:
 *   {"events":[{"summary":"…","who":["莱西","尼克"],"where":"仓库","when":"雨夜","importance":2}],
 *    "facts":[{"entity":"莱西","field":"持有物","value":"仓库钥匙（已交给尼克）"}]}
 *
 * 容错范围（弱模型实际输出形态）：
 *  - ```json 代码块 / <memoryEdit> 标签 / 前后夹杂对话正文
 *  - 根节点为数组（视为 events）
 *  - 中文字段名（摘要 / 事件 / 参与人 / 地点 / 时间 / 重要度 / 实体 / 字段 / 值）
 *  - 字符串化数组、单个事件对象、缺字段、多余字段
 *
 * 原则：**解析失败绝不写入半截数据**，返回 errors 由调用方记录日志。
 */

import { inferStoryTimeFromText } from '../../../shared/utils/narrativeTime';

export interface ParsedMemoryEvent {
  summary: string;
  participants: string[];
  storyTime?: string;
  location?: string;
  importance: number;
}

export interface ParsedMemoryFact {
  entity: string;
  field: string;
  value: string;
}

export interface MemoryWritePayload {
  ok: boolean;
  events: ParsedMemoryEvent[];
  facts: ParsedMemoryFact[];
  errors: string[];
}

export type MemoryWriteLevel = 'lite' | 'structured';

// 协议文案单一真源在 shared（主进程与渲染层共用，避免格式漂移）
export { buildMemoryWriteInstruction } from '../../../shared/utils/narrativeMemoryProtocol';

const EVENT_SUMMARY_ALIASES = ['summary', '摘要', '事件', '内容', '描述', 'event'];
const EVENT_PARTICIPANTS_ALIASES = ['who', 'participants', '参与人', '人物', '角色', '涉及人物'];
const EVENT_LOCATION_ALIASES = ['where', 'location', '地点', '场景'];
const EVENT_TIME_ALIASES = ['when', 'storyTime', 'story_time', '时间', '时段'];
const EVENT_IMPORTANCE_ALIASES = ['importance', '重要度', '重要性', '权重'];

const FACT_ENTITY_ALIASES = ['entity', '实体', '对象', '角色', '名称', '主体'];
const FACT_FIELD_ALIASES = ['field', '字段', '属性', '维度'];
const FACT_VALUE_ALIASES = ['value', '值', '内容', '取值'];

/** 单条摘要上限：与存储层一致，超长截断而不是丢弃 */
const MAX_SUMMARY_CHARS = 200;

function pick(raw: Record<string, unknown>, aliases: string[]): unknown {
  for (const key of aliases) {
    if (raw[key] !== undefined && raw[key] !== null && raw[key] !== '') return raw[key];
  }
  return undefined;
}

function toText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map((v) => toText(v)).filter(Boolean).join('、');
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return '';
    }
  }
  return String(value).trim();
}

function toTextArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => toText(v)).filter(Boolean);
  const text = toText(value);
  if (!text) return [];
  return text
    .split(/[、,，;；\/|]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function clampImportance(value: unknown): number {
  if (value === undefined || value === null || value === '') return 0;
  const map: Record<string, number> = { 低: 0, 普通: 0, 一般: 0, 中: 1, 重要: 1, 高: 1, 关键: 2, 核心: 2, 极高: 2 };
  if (typeof value === 'string' && map[value.trim()] !== undefined) return map[value.trim()];
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(2, Math.floor(n)));
}

/**
 * 从模型中提取候选 JSON 文本。
 * 顺序：<memoryEdit> 标签 → ```json 代码块 → 任意 ``` 代码块 → 正文中第一个平衡的 { } 或 [ ]。
 */
export function extractJsonCandidate(text: string): string | null {
  if (!text || typeof text !== 'string') return null;

  const tagged = text.match(/<memoryEdit[^>]*>([\s\S]*?)<\/memoryEdit>/i);
  if (tagged?.[1]?.trim()) return tagged[1].trim();

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]?.trim()) return fenced[1].trim();

  const start = findJsonStart(text);
  if (start < 0) return null;
  const balanced = readBalanced(text, start);
  if (!balanced) return null;
  // 只接受「键必须带引号」的 JSON 对象/数组，避免把对话正文里的 {随口一句} 当成载荷
  if (!/^\{\s*"/.test(balanced) && !/^\[\s*[\{\["]/.test(balanced)) return null;
  return balanced.trim();
}

function findJsonStart(text: string): number {
  // 优先找同时包含 events/facts 的对象起点，避免把对话里的花括号当 JSON
  const patterns = [/\{\s*"(?:events|facts|事件|事实)"/i, /\[\s*\{/];
  for (const p of patterns) {
    const m = p.exec(text);
    if (m) return m.index;
  }
  const anyBrace = text.indexOf('{');
  return anyBrace;
}

/** 读取从 start 开始的平衡 JSON 片段（正确处理字符串内的括号与转义） */
function readBalanced(text: string, start: number): string | null {
  const open = text[start];
  const close = open === '{' ? '}' : open === '[' ? ']' : '';
  if (!close) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function normalizeEvent(raw: unknown, errors: string[]): ParsedMemoryEvent | null {
  if (typeof raw === 'string') {
    const summary = raw.trim();
    if (!summary) return null;
    return { summary: truncate(summary), participants: [], importance: 0 };
  }
  if (!raw || typeof raw !== 'object') {
    errors.push('事件项不是对象或字符串，已跳过');
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const summary = truncate(toText(pick(obj, EVENT_SUMMARY_ALIASES)));
  if (!summary) {
    errors.push('事件缺少摘要，已跳过');
    return null;
  }
  // [2026-12-06] 模型常把时间写进 summary 而不填 when（历史 lite 数据尤甚），
  // 这里在缺失时从摘要兜底推断，保证时间线能注入时间点。
  const explicitStoryTime = toText(pick(obj, EVENT_TIME_ALIASES)).slice(0, 40);
  return {
    summary,
    participants: toTextArray(pick(obj, EVENT_PARTICIPANTS_ALIASES)).slice(0, 12),
    storyTime: (explicitStoryTime || inferStoryTimeFromText(summary) || '').slice(0, 40) || undefined,
    location: toText(pick(obj, EVENT_LOCATION_ALIASES)).slice(0, 40) || undefined,
    importance: clampImportance(pick(obj, EVENT_IMPORTANCE_ALIASES)),
  };
}

function normalizeFact(raw: unknown, errors: string[]): ParsedMemoryFact | null {
  if (!raw || typeof raw !== 'object') {
    errors.push('事实项不是对象，已跳过');
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const entity = toText(pick(obj, FACT_ENTITY_ALIASES)).slice(0, 40);
  const field = toText(pick(obj, FACT_FIELD_ALIASES)).slice(0, 40);
  const value = toText(pick(obj, FACT_VALUE_ALIASES)).slice(0, 200);
  if (!entity || !field || !value) {
    errors.push('事实缺少 entity/field/value，已跳过');
    return null;
  }
  return { entity, field, value };
}

function truncate(text: string): string {
  const t = text.trim();
  return t.length > MAX_SUMMARY_CHARS ? t.slice(0, MAX_SUMMARY_CHARS) : t;
}

/** 允许模型用 {"events": {"..."}} 这类单对象误写，统一成数组 */
function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null || value === '') return [];
  return [value];
}

/**
 * 解析模型输出为写入载荷。
 *
 * @param text 模型回复原文（可含对话正文）
 * @param level lite 档忽略 facts，只收事件
 */
export function parseMemoryWritePayload(text: string, level: MemoryWriteLevel = 'lite'): MemoryWritePayload {
  const result: MemoryWritePayload = { ok: false, events: [], facts: [], errors: [] };

  const candidate = extractJsonCandidate(text);
  if (!candidate) {
    result.errors.push('未找到 JSON 载荷');
    return result;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch (e) {
    result.errors.push(`JSON 解析失败: ${(e as Error).message}`);
    return result;
  }

  let eventsRaw: unknown;
  let factsRaw: unknown;

  if (Array.isArray(parsed)) {
    eventsRaw = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    eventsRaw = obj.events ?? obj.事件 ?? obj['事件列表'];
    factsRaw = obj.facts ?? obj.事实 ?? obj['事实列表'];
  } else {
    result.errors.push('载荷根节点类型不支持');
    return result;
  }

  for (const raw of asArray(eventsRaw)) {
    const ev = normalizeEvent(raw, result.errors);
    if (ev) result.events.push(ev);
  }

  if (level === 'structured') {
    for (const raw of asArray(factsRaw)) {
      const fact = normalizeFact(raw, result.errors);
      if (fact) result.facts.push(fact);
    }
  }

  result.ok = result.events.length > 0 || result.facts.length > 0;
  if (!result.ok && result.errors.length === 0) {
    result.errors.push('载荷为空（既无事件也无事实）');
  }
  return result;
}
