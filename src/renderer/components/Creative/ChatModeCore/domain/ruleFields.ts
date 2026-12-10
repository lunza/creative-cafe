/**
 * [2026-11-10] 跑团「全局设定字段」与 `scenarioRules` 的**显式**合并台账。
 *
 * 背景：新建向导里的场景 / 目标 / 规则 / 边界会被 `composeTrpgScenarioRules` 拼进
 * `config.trpg.scenarioRules`（权威底稿），而 `config.rules` 里**还存着一份**。
 * 于是法官与角色提示词里同一段文本出现两次，白烧上下文；小预算下还会把别的块挤掉。
 *
 * 旧方案曾想用 `rawRules.includes(字段文本)` 判断「已合并」，被否决：
 * 极短字段（如「公寓」）命中率接近 100%，会把**没合并**的内容判成已覆盖而跳过注入 → 静默丢规则。
 *
 * 现方案（fail-open）：
 * 1. 装配时把真正并进去的字段名记录到 `trpg.scenarioRuleFields`（`mergedFields`）；
 * 2. 下游只有同时满足 ①字段名在台账里 ②`scenarioRules` 里仍能找到该字段原文 才跳过；
 * 3. 任何一条不满足（老会话没有台账、用户后来编辑过规则全文）→ **照旧注入**。
 */
import type { TrpgConfigV3 } from '../../../../../shared/types/chatMode.types';

/** 会与 `scenarioRules` 重复的全局设定字段。 */
export type TrpgRuleField = 'scene' | 'globalGoal' | 'globalRules' | 'boundaries';

/** 字段在提示词里的中文标签（与 `scenarioRules` 内小节标题保持一致）。 */
export const TRPG_RULE_FIELD_LABELS: Record<TrpgRuleField, string> = {
  scene: '场景',
  globalGoal: '全局目标',
  globalRules: '全局规则',
  boundaries: '剧情边界',
};

/** 字段在提示词里的展示前缀（含「最高优先级」等既有措辞）。 */
export const TRPG_RULE_FIELD_PREFIXES: Record<TrpgRuleField, string> = {
  scene: '场景',
  globalGoal: '全局目标',
  globalRules: '全局规则',
  boundaries: '剧情边界（最高优先级）',
};

/** 参与合并台账的字段顺序（与 `composeTrpgScenarioRules` 的拼接顺序一致）。 */
export const TRPG_RULE_FIELDS: readonly TrpgRuleField[] = [
  'scene',
  'globalGoal',
  'globalRules',
  'boundaries',
];

/** 全局设定对象的形状（`session.config.rules`）。 */
export interface TrpgGlobalRules {
  scene?: string;
  globalGoal?: string;
  globalRules?: string;
  boundaries?: string;
}

/** 读取某字段的非空原文（无内容返回空串）。 */
export function readRuleField(rules: TrpgGlobalRules | undefined, field: TrpgRuleField): string {
  const value = rules?.[field];
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * 判断某字段的内容是否**确实**已经并入了 `scenarioRules`。
 *
 * 只有三项同时成立才返回 true（任何一项不确定都返回 false → 调用方照旧注入）：
 * ① 该字段有内容；② 台账里记着这个字段；③ `scenarioRules` 里仍能找到该字段原文。
 */
export function isRuleFieldMerged(input: {
  field: TrpgRuleField;
  rules?: TrpgGlobalRules;
  mergedFields?: readonly string[];
  scenarioRules?: string;
}): boolean {
  const value = readRuleField(input.rules, input.field);
  if (!value) return false;
  if (!Array.isArray(input.mergedFields) || !input.mergedFields.includes(input.field)) {
    return false;
  }
  const scenarioRules = typeof input.scenarioRules === 'string' ? input.scenarioRules : '';
  if (!scenarioRules) return false;
  // 用户可能后来改写了规则全文 → 台账失效，回到「一律注入」
  return scenarioRules.includes(value);
}

/** 从会话配置里读合并台账（老会话无该字段 → 空数组 = 全部注入）。 */
export function readMergedRuleFields(trpg: TrpgConfigV3 | undefined): string[] {
  const fields = trpg?.scenarioRuleFields;
  return Array.isArray(fields) ? fields.filter((field): field is string => typeof field === 'string') : [];
}
