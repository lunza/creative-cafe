/**
 * 超时看门狗（编排层，零副作用、不触碰 DOM / Electron）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 1.2
 * 依据：`.trae/specs/redesign-trpg-optimal-architecture/spec.md`
 * 第六节「独立超时看门狗（角色/法官分别计时）」与第十节「单次 LLM 超时
 * 角色 60s / 法官 120s（可配）」。
 *
 * 设计要点：
 * - 以 key 区分计时对象（如角色 id、法官），同 key 重复 `arm` 视为重置，
 *   旧计时被清除且旧回调不会触发；
 * - 超时是单次语义：触发时先移除记录，再回调，后续不会再触发；
 * - 时钟可注入，便于测试用假时钟精确推进而不依赖真实时间。
 */

/** 可注入时钟（便于测试；生产用默认实现）。 */
export interface Clock {
  /** 当前毫秒时间戳 */
  now(): number;
  /** 延迟执行，返回可传给 `clearTimeout` 的句柄 */
  setTimeout(callback: () => void, ms: number): unknown;
  /** 取消计时 */
  clearTimeout(handle: unknown): void;
}

/** 生产时钟：基于全局 `Date.now` / `setTimeout` / `clearTimeout`。 */
export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as Parameters<typeof clearTimeout>[0]),
};

/** 看门狗选项。 */
export interface WatchdogOptions {
  /** 注入时钟，缺省使用 `systemClock` */
  clock?: Clock;
  /** 超时回调（默认由 arm 传入），用于统一埋点 */
  onTimeout?: (key: string, elapsedMs: number) => void;
}

/** 单个计时记录。 */
interface TimerRecord {
  /** 底层计时器句柄 */
  handle: unknown;
  /** 布防时刻（`clock.now()`） */
  startedAt: number;
  /** 到期时刻（`startedAt + ms`） */
  deadline: number;
  /** 本次布防的超时回调 */
  callback?: (key: string) => void;
}

/**
 * 超时看门狗：按 key 独立布防、撤防与计时。
 *
 * 所有对时间的读取都走注入的 `Clock`，因此单测可用假时钟精确验证，
 * 不会产生真实等待。
 */
export class Watchdog {
  private readonly clock: Clock;
  private readonly onTimeout?: (key: string, elapsedMs: number) => void;
  private readonly timers = new Map<string, TimerRecord>();

  constructor(options: WatchdogOptions = {}) {
    this.clock = options.clock ?? systemClock;
    this.onTimeout = options.onTimeout;
  }

  /**
   * 布防；同 key 重复 arm 覆盖旧计时（不触发旧回调）。
   *
   * `ms <= 0` 视为立即超时，但仍通过 `clock.setTimeout` 调度，保持可测试。
   */
  arm(key: string, ms: number, onTimeout?: (key: string) => void): void {
    const existing = this.timers.get(key);
    if (existing) {
      this.clock.clearTimeout(existing.handle);
      this.timers.delete(key);
    }

    const startedAt = this.clock.now();
    // 先建记录占位，回调里用它做「是否仍是当前计时」的身份校验。
    const record: TimerRecord = {
      handle: undefined,
      startedAt,
      deadline: startedAt + ms,
      callback: onTimeout,
    };
    record.handle = this.clock.setTimeout(() => this.handleTimeout(key, record), ms);
    this.timers.set(key, record);
  }

  /** 撤防；不存在返回 false。撤防后底层计时器已清除，回调不会再触发。 */
  disarm(key: string): boolean {
    const record = this.timers.get(key);
    if (!record) return false;

    this.clock.clearTimeout(record.handle);
    this.timers.delete(key);
    return true;
  }

  /** 清空全部计时。 */
  disarmAll(): void {
    for (const record of this.timers.values()) {
      this.clock.clearTimeout(record.handle);
    }
    this.timers.clear();
  }

  /** 该 key 是否已布防。 */
  isArmed(key: string): boolean {
    return this.timers.has(key);
  }

  /** 已布防的 key 列表（便于诊断）。 */
  armedKeys(): string[] {
    return Array.from(this.timers.keys());
  }

  /** 剩余毫秒（不小于 0）；未布防返回 undefined。 */
  remaining(key: string): number | undefined {
    const record = this.timers.get(key);
    if (!record) return undefined;
    return Math.max(0, record.deadline - this.clock.now());
  }

  /**
   * 计时到期处理：先移除记录，再回调（单次触发）。
   *
   * 记录身份校验可兜住「计时器已触发但记录已被替换/撤防」的竞态。
   */
  private handleTimeout(key: string, record: TimerRecord): void {
    if (this.timers.get(key) !== record) return;

    this.timers.delete(key);
    const elapsedMs = this.clock.now() - record.startedAt;
    record.callback?.(key);
    this.onTimeout?.(key, elapsedMs);
  }
}
