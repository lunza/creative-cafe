/**
 * [2026-12-27] 本轮数值变更记录构建（纯函数，供主进程 / 渲染层共用）。
 *
 * 需求：PC 与移动端在每条 assistant 气泡上展示「本轮数值变更情况（变更值 + 理由）」。
 * 数据来源：`characterStateService.update` 落库前后的数值快照 + AI 在 STATE_UPDATE 标签里
 * 用括号补充的理由。此处只做「比较前后快照 → 生成展示记录」的纯逻辑，便于单独验证。
 *
 * 规则：
 * - 只记录实际发生变化（|delta| ≥ 0.01）的键；被阶段瓶颈挡在边界（实际 0 变化）的不记录。
 * - 理由优先取 AI 输出；AI 未提及但数值因自然回落变化的键，理由标记为「自然回落」。
 * - 数值统一保留两位小数，避免浮点误差在气泡上显示成 3.0000000000000004。
 */
import type { CharacterStateDef, StateChangeRecord } from './types';

/** 自然回落变化的默认理由 */
export const DECAY_REASON = '自然回落';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 比较前后数值快照，生成按角色卡状态定义顺序排列的变更记录。
 *
 * @param defs 角色卡状态定义（提供显示名与排序）
 * @param previousValues 本轮开始前的数值快照
 * @param nextValues 本轮落库后的数值快照
 * @param reasons AI 给出的理由表（key → 理由）；缺失的键回退「自然回落」
 * @param aiUpdatedKeys 本轮 AI 明确调整过的键（无理由时不再标「自然回落」，只是没有理由）
 */
export function buildStateChangeRecords(
  defs: CharacterStateDef[],
  previousValues: Record<string, number>,
  nextValues: Record<string, number>,
  reasons: Record<string, string> = {},
  aiUpdatedKeys?: Iterable<string>
): StateChangeRecord[] {
  const aiKeys = new Set<string>(aiUpdatedKeys ?? []);
  /** 无 AI 理由时的兜底：AI 调整过（旧格式没写理由）留空；否则视为自然回落 */
  const fallbackReason = (key: string): string | undefined =>
    aiKeys.has(key) ? undefined : DECAY_REASON;
  const changes: StateChangeRecord[] = [];
  const seen = new Set<string>();
  for (const def of defs ?? []) {
    if (!def || typeof def.key !== 'string' || !def.key) continue;
    seen.add(def.key);
    const from = round2(Number(previousValues?.[def.key] ?? 0));
    const to = round2(Number(nextValues?.[def.key] ?? from));
    const delta = round2(to - from);
    if (Math.abs(delta) < 0.01) continue;
    const reasonText = String(reasons?.[def.key] ?? '').trim();
    changes.push({
      key: def.key,
      label: String(def.label || def.key),
      from,
      to,
      delta,
      reason: reasonText || fallbackReason(def.key),
    });
  }
  // 定义里没有、但快照里存在的键（理论上不会出现）：按 key 兜底列出，避免变更被吞掉
  for (const key of Object.keys(nextValues || {})) {
    if (seen.has(key)) continue;
    const from = round2(Number(previousValues?.[key] ?? 0));
    const to = round2(Number(nextValues[key] ?? from));
    const delta = round2(to - from);
    if (Math.abs(delta) < 0.01) continue;
    const reasonText = String(reasons?.[key] ?? '').trim();
    changes.push({ key, label: key, from, to, delta, reason: reasonText || fallbackReason(key) });
  }
  return changes;
}
