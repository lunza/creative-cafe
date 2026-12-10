/**
 * 数值驱动角色状态系统——首轮人设匹配初始值纯函数。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 10.1
 * 位置：src/shared/characterState/ —— 渲染进程（弹窗接线）与测试共用的单一事实来源。
 *
 * 首轮初始化规则（spec 固定）：
 * - 真首轮判定：chatId 消息数 = 0（无对话历史）
 * - 人设-角色匹配偏移规则：
 *   - 冲突人设（如恶棍型面对正直角色）：初始值低于角色卡默认值，偏移 -30 ~ -10
 *   - 契合人设（符合角色心理预期）：初始值高于默认值，偏移 +10 ~ +30
 *   - 通用人设：偏移 0，直接用角色卡默认值
 * - AI 调用失败或输出越界 → 整体回退角色卡默认值（不阻断对话）
 */
import { CharacterStateDef } from './types';
import { clampStateValue, getScale } from './stageCalc';

/** 人设-角色匹配类型 */
export type PersonaMatchKind = 'conflict' | 'compatible' | 'neutral';

/** AI 人设匹配输出结构 */
export interface PersonaMatchResult {
  /** 匹配类型：conflict（冲突）/ compatible（契合）/ neutral（通用） */
  kind: PersonaMatchKind;
  /** 各键初始值（绝对值），kind=neutral 时缺省 */
  values?: Record<string, number>;
}

const PERSONA_MATCH_KINDS: ReadonlySet<string> = new Set(['conflict', 'compatible', 'neutral']);

/**
 * 构造人设匹配的 system prompt（要求 AI 输出严格 JSON）。
 *
 * @param characterName 角色名
 * @param characterProfile 角色设定摘要（description/personality）
 * @param personaName 用户人设名
 * @param personaDesc 用户人设描述
 * @param defs 角色状态定义（提供可调整键与默认值）
 */
export function buildPersonaMatchPrompt(
  characterName: string,
  characterProfile: string,
  personaName: string,
  personaDesc: string,
  defs: CharacterStateDef[]
): string {
  const keyLines = defs.map(d => `${d.key}（${d.label}，默认 ${d.defaultValue}）`).join('；');
  return `你是角色扮演开局判定器。根据角色设定与用户人设的匹配关系，判定开局初始数值。

角色「${characterName}」的设定：${characterProfile}
用户人设「${personaName}」：${personaDesc}
可调数值（键，默认值）：${keyLines}

匹配规则：
- conflict（冲突）：人设与角色心理预期强烈冲突（如恶棍型人设面对正直角色），初始值须低于角色卡默认值，偏移 -30 ~ -10
- compatible（契合）：人设符合角色心理预期，初始值高于默认值，偏移 +10 ~ +30
- neutral（通用）：无明显倾向，用默认值

只输出严格 JSON（无任何多余文字/markdown/代码块标记）：
{ "kind": "conflict|compatible|neutral", "values": { "键名": 初始值, ... } }
kind 为 conflict/compatible 时 values 必须包含全部键，每个键的偏移（初始值-默认值）必须落在上述范围内。`;
}

/**
 * 解析 AI 人设匹配输出（严格 JSON）。
 * 容错：剥离 markdown 代码块围栏后定位首个 { 解析；kind 非法或 values 非数字对象 → null（调用方回退默认值）。
 */
export function parsePersonaMatchResult(text: string): PersonaMatchResult | null {
  if (!text) return null;
  let raw = text.trim();
  // 剥离可能的 ```json ... ``` 围栏
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) raw = fence[1].trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(raw.slice(start, end + 1));
    if (!obj || typeof obj !== 'object') return null;
    if (typeof obj.kind !== 'string' || !PERSONA_MATCH_KINDS.has(obj.kind)) return null;
    const result: PersonaMatchResult = { kind: obj.kind as PersonaMatchKind };
    if (obj.values && typeof obj.values === 'object' && !Array.isArray(obj.values)) {
      const values: Record<string, number> = {};
      for (const [k, v] of Object.entries(obj.values as Record<string, unknown>)) {
        if (typeof v === 'number' && Number.isFinite(v)) values[k] = v;
      }
      if (Object.keys(values).length > 0) result.values = values;
    }
    return result;
  } catch {
    return null;
  }
}

/** 各匹配类型允许的偏移范围（相对角色卡默认值） */
export const PERSONA_MATCH_OFFSET_RULES: Record<PersonaMatchKind, { min: number; max: number }> = {
  conflict: { min: -30, max: -10 },
  compatible: { min: 10, max: 30 },
  neutral: { min: 0, max: 0 },
};

/**
 * 真首轮判定：消息数 = 0（非有限值按 0 处理，防御 IPC 返回异常）。
 */
export function isFirstRound(messageCount: number): boolean {
  return !Number.isFinite(messageCount) || messageCount <= 0;
}

/**
 * 取角色卡默认初始值映射（{ key: defaultValue }，clamp 到该 def 的 [min,max]）。
 */
export function defaultValuesFrom(defs: CharacterStateDef[]): Record<string, number> {
  const values: Record<string, number> = {};
  for (const def of defs) {
    values[def.key] = clampStateValue(def.defaultValue, getScale(def));
  }
  return values;
}

/**
 * 校验 AI 人设匹配结果并产出最终初始值。
 *
 * 规则：
 * - kind=neutral 或 aiValues 缺失 → 角色卡默认值
 * - 任一**可移动**键的偏移（aiValue - defaultValue）超出该 kind 的偏移范围
 *   → 整体回退角色卡默认值（不部分采纳，防止 AI 输出半可信）
 * - 越界绝对值先 clamp 到该 def 的 [min,max] 再算偏移
 *
 * [2026-10-24 修复] 「不可移动键」不再触发整体回退。
 * 回归根因：旧实现要求**每个键**都落在偏移区间内，但绝对型数值的默认值常常
 * 已顶在 min/max 边界（如理智值 default=200/max=200、受孕程度 default=0/min=0），
 * 该方向上物理上无法产生 +10~+30 或 -10~-30 的偏移 → 任一此类键存在时，
 * conflict/compatible 100% 整体回退默认值，表现为「弹窗里选了人设但数值毫无变化」。
 * 现改为：先算该键的可实现偏移窗口 [lo, hi]（规则区间 ∩ 数值范围余量），
 * lo > hi 说明此键在所需方向上不可移动 → 跳过该键（保留默认值），不影响其他键。
 *
 * @param defs 角色状态定义列表
 * @param kind 人设匹配类型
 * @param aiValues AI 输出的各键初始值（绝对值，可为空）
 * @returns 最终初始值映射 { key: value }
 */
export function validateMatchedInitialValues(
  defs: CharacterStateDef[],
  kind: PersonaMatchKind,
  aiValues: Record<string, number> | null | undefined
): Record<string, number> {
  const defaults = defaultValuesFrom(defs);
  if (kind === 'neutral' || !aiValues || typeof aiValues !== 'object') {
    return defaults;
  }
  const rule = PERSONA_MATCH_OFFSET_RULES[kind];
  const result: Record<string, number> = { ...defaults };
  for (const def of defs) {
    const raw = aiValues[def.key];
    if (raw === undefined || raw === null || !Number.isFinite(raw)) continue;
    const scale = getScale(def);
    const base = defaults[def.key];
    // 该键在规则要求的方向上是否还有移动余量（默认值可能已顶在 min/max 边界）
    const lo = Math.max(rule.min, scale.min - base);
    const hi = Math.min(rule.max, scale.max - base);
    if (lo > hi) continue; // 不可移动 → 保留默认值（不参与整体回退判定）
    const value = clampStateValue(raw, scale);
    const offset = value - base;
    if (offset < rule.min || offset > rule.max) {
      // 可移动键越界 → 整体回退默认值
      return defaults;
    }
    result[def.key] = value;
  }
  return result;
}
