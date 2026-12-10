/**
 * `Promise` 风格的引擎上下文窗口读取（每个回合读一次）。
 *
 * @returns 读不到时返回 null（视为「未知」→ 不裁剪）
 */
export type EngineLimitsReader = () => Promise<EngineLimitsSnapshot | null>;

/** 上下文预算所需的引擎参数（token）。缺省/0 一律视为「未知」。 */
export interface EngineLimitsSnapshot {
  /** 模型真实上下文窗口（token）；0/undefined = 未知 → 不裁剪 */
  contextWindow?: number;
  /** 引擎 `max_tokens`：从窗口里预留的输出空间 */
  maxOutputTokens?: number;
}

/** 输出预留缺省值（引擎未配 max_tokens 时）。 */
export const DEFAULT_OUTPUT_RESERVE_TOKENS = 1024;

/** 协议开销预留（消息包装、特殊 token）：不管窗口多大都留出这一段。 */
export const MIN_CONTEXT_HEADROOM_TOKENS = 512;

/**
 * 计算单次调用的输入上下文预算（token）。返回 `0` 表示**不裁剪**。
 *
 * [2026-11-10] 语义变更：上下文不再有固定上限，优先级为
 * ① 会话显式配置（`> 0` 才生效）→ ② 引擎上下文窗口 − 输出预留 → ③ 不裁剪。
 *
 * 之所以把「未知」收敛成 `0` 而不是某个默认数字：用户要求「以模型自身最大上下文为准」，
 * 猜一个默认值等于重新引入固定上限（旧实现 4000/12000 就是这么把规则整段丢掉的）。
 */
export function resolveContextBudget(input: {
  /** 会话显式配置的 token 预算（≤0 / undefined 表示未配置） */
  explicitTokens?: number;
  /** 引擎上下文窗口（≤0 / undefined 表示未知） */
  engineContextWindow?: number;
  /** 引擎 max_tokens（输出预留） */
  maxOutputTokens?: number;
}): number {
  const explicit = input.explicitTokens;
  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0) {
    return Math.floor(explicit);
  }

  const window = input.engineContextWindow;
  if (typeof window === 'number' && Number.isFinite(window) && window > 0) {
    const headroom = Math.min(MIN_CONTEXT_HEADROOM_TOKENS, Math.floor(window / 4));
    const usable = window - headroom;
    // 预留上限钳到「可用窗口的一半」：max_tokens 大于窗口（用户乱填或引擎默认偏大）时，
    // 若直接相减会把预算算成个位数 → 反过来把全部上下文裁光，比不裁剪伤害更大。
    const requested = input.maxOutputTokens;
    const cap = Math.floor(usable / 2);
    const reserve =
      typeof requested === 'number' && Number.isFinite(requested) && requested > 0
        ? Math.min(Math.floor(requested), cap)
        : Math.min(DEFAULT_OUTPUT_RESERVE_TOKENS, cap);
    const budget = Math.floor(usable - reserve);
    return budget > 0 ? budget : 0;
  }

  return 0;
}

/**
 * 世界书检索预算：**独立于**角色/法官上下文预算，不再拿 `roleContextTokens` 当检索上限。
 *
 * [2026-11-10] 旧实现把 `roleContextTokens`（4000）同时当 lore 检索预算，
 * 于是「角色上下文不设上限」时世界书预算也跟着变成 0（等于完全不检索）。
 * 现在：有预算时按 25% 给世界书（下限 400 / 上限 3000），无预算时用固定缺省值。
 */
export function resolveLoreTokenBudget(contextTokens?: number): number {
  const budget =
    typeof contextTokens === 'number' && Number.isFinite(contextTokens) && contextTokens > 0
      ? Math.floor(contextTokens)
      : 0;
  if (budget <= 0) return DEFAULT_LORE_TOKEN_BUDGET;
  return Math.min(MAX_LORE_TOKEN_BUDGET, Math.max(MIN_LORE_TOKEN_BUDGET, Math.floor(budget * 0.25)));
}

/** 无上下文预算时的世界书检索预算（token）。 */
export const DEFAULT_LORE_TOKEN_BUDGET = 1200;
/** 世界书检索预算下限（token）。 */
export const MIN_LORE_TOKEN_BUDGET = 400;
/** 世界书检索预算上限（token）。 */
export const MAX_LORE_TOKEN_BUDGET = 3000;
