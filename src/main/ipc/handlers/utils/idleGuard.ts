/**
 * 流式空闲超时看门狗（零依赖，可单测）。
 *
 * [2026-11-10] 从 `aiHandlers.ts` 抽出。CEO 决策是「不设总时长，只要流还在响应就一直等；
 * 连续 N 毫秒没有新数据才中止」，但原实现埋在 1000+ 行 handler 的闭包里，
 * 三条关键行为（119s 不 abort / 121s abort / 每段数据重置）零测试覆盖 ——
 * 回退或改错都不会有任何一个用例变红。抽成纯对象后可用假时钟精确验证。
 *
 * 语义：
 * - `arm(ms)` 重复调用 = 重置（旧计时被清除，旧回调不会触发）；
 * - `ms <= 0` / 非有限值 = 不布防（配合「调用方显式 timeout=0」）；
 * - 单次语义：触发时先解除布防再回调，不会重复触发。
 */

/** 计时器工具集（可注入，便于测试；生产用全局 setTimeout）。 */
export interface IdleGuardTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const systemTimers: IdleGuardTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as Parameters<typeof clearTimeout>[0]),
};

/** 空闲看门狗。 */
export interface IdleGuard {
  /** 布防（重复调用 = 重置）；`ms <= 0` 视为不布防 */
  arm(ms: number): void;
  /** 撤防（不触发回调） */
  disarm(): void;
  /** 当前是否在计时 */
  readonly armed: boolean;
}

/**
 * 创建空闲看门狗。
 * @param onTimeout 超时回调，入参为本次布防的毫秒数（供日志如实记录口径）
 * @param timers 计时器实现，缺省全局 setTimeout / clearTimeout
 */
export function createIdleGuard(
  onTimeout: (ms: number) => void,
  timers: IdleGuardTimers = systemTimers,
): IdleGuard {
  let handle: unknown;
  let armed = false;

  return {
    arm(ms: number): void {
      if (handle !== undefined) timers.clearTimeout(handle);
      handle = undefined;
      armed = false;
      if (!(typeof ms === 'number' && Number.isFinite(ms) && ms > 0)) return;
      handle = timers.setTimeout(() => {
        handle = undefined;
        armed = false;
        onTimeout(ms);
      }, ms);
      armed = true;
    },
    disarm(): void {
      if (handle !== undefined) timers.clearTimeout(handle);
      handle = undefined;
      armed = false;
    },
    get armed(): boolean {
      return armed;
    },
  };
}

/** 空闲口径的两档：首个数据 chunk 之前 / 之后。 */
export type IdleStage = 'pre_first_byte' | 'streaming';

/**
 * 计算本阶段应布防的空闲毫秒数。
 *
 * [2026-11-10] 两档口径必须分开（否则 P1 类缺陷会复发）：
 * - `pre_first_byte`：还没收到任何数据。本地大模型「正在加载模型」可能持续数分钟，
 *   此时若用严格 120s，会把加载误判成流已死 → 取 `max(空闲口径, connection_timeout)`；
 * - `streaming`：已过首字节。严格空闲口径，不受 connection_timeout 拉长
 *   （否则流中途卡死要等 300s 才被发现）。
 *
 * @param stage 当前阶段
 * @param connectionTimeoutMs 用户配置的连接超时（0 / 非法 = 未配置）
 * @param idleTimeoutMs 严格空闲超时（`IDLE_TIMEOUT_MS`）
 */
export function resolveIdleArmMs(
  stage: IdleStage,
  connectionTimeoutMs: number,
  idleTimeoutMs: number,
): number {
  if (stage === 'streaming') return idleTimeoutMs;
  const connection =
    typeof connectionTimeoutMs === 'number' && Number.isFinite(connectionTimeoutMs)
      ? connectionTimeoutMs
      : 0;
  return Math.max(idleTimeoutMs, connection);
}
