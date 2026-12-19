/**
 * Token 估算与 Section 预算裁剪。
 *
 * [2026-12-18] Spec: design-multi-model-orchestration-and-rp-prompt-audit / Task 2.3
 *
 * 预算不足时按 priority 从低到高裁剪非必填 Section（优先动态内容），
 * 硬约束 / 输出契约 / 必填段保留。
 */
import type { PromptSection } from '../modelAdaptation/types';

/** 轻量 token 估算（中文约 1.5 字/token，仅用于预算保护，不做精确计费） */
export function estimateTokens(text: string): number {
  const len = String(text ?? '').length;
  if (len <= 0) return 0;
  return Math.ceil(len / 1.6);
}

export interface BudgetResult {
  sections: PromptSection[];
  trimmedIds: string[];
}

const NEVER_TRIM_ZONES = new Set(['output_contract']);

/**
 * 对 Section 列表执行预算裁剪。
 * @param sections 已按渲染顺序排列的 Section
 * @param limitTokens 目标总 token 上限（<=0 表示不限制）
 */
export function applyBudget(sections: PromptSection[], limitTokens: number): BudgetResult {
  if (!limitTokens || limitTokens <= 0) {
    return { sections, trimmedIds: [] };
  }
  const total = () =>
    sections.reduce((sum, s) => sum + estimateTokens(s.content), 0);
  if (total() <= limitTokens) {
    return { sections, trimmedIds: [] };
  }

  const trimmedIds: string[] = [];
  const removable = sections
    .map((section, index) => ({ section, index }))
    .filter(({ section }) => !section.required && !NEVER_TRIM_ZONES.has(section.zone))
    .sort((a, b) => {
      // 优先裁剪 per_turn 动态段；其次低 priority；最后长文本优先
      const volA = a.section.volatility === 'per_turn' ? 0 : 1;
      const volB = b.section.volatility === 'per_turn' ? 0 : 1;
      if (volA !== volB) return volA - volB;
      if (a.section.priority !== b.section.priority) return a.section.priority - b.section.priority;
      return b.section.content.length - a.section.content.length;
    });

  const removed = new Set<number>();
  let current = total();
  for (const { section, index } of removable) {
    if (current <= limitTokens) break;
    removed.add(index);
    trimmedIds.push(section.id);
    current -= estimateTokens(section.content);
  }

  if (current > limitTokens && removed.size === 0) {
    // 无可裁剪段：截断最长非必填段的尾部兜底（标记 trimmed）
    const truncated = sections.map((s) => ({ ...s }));
    const target = Math.max(1, Math.floor(limitTokens * 1.6));
    let joinedLen = truncated.reduce((sum, s) => sum + s.content.length, 0);
    if (joinedLen > target) {
      for (let i = truncated.length - 1; i >= 0 && joinedLen > target; i--) {
        const sec = truncated[i];
        if (sec.required || NEVER_TRIM_ZONES.has(sec.zone)) continue;
        const overflow = joinedLen - target;
        const cut = Math.min(overflow, Math.max(0, sec.content.length - 200));
        if (cut > 0) {
          sec.content = sec.content.slice(0, sec.content.length - cut);
          joinedLen -= cut;
          trimmedIds.push(sec.id);
        }
      }
      return { sections: truncated, trimmedIds };
    }
  }

  return {
    sections: sections.filter((_, index) => !removed.has(index)),
    trimmedIds,
  };
}
