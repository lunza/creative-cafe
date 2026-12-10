/**
 * 空闲超时看门狗单测：CEO 决策「流式只在连续空闲时中止」的护栏。
 *
 * [2026-11-10] 三条行为必须有覆盖（此前埋在 aiHandlers 闭包里，零测试）：
 * 1. 119s 无数据不 abort；2. 121s 无数据 abort；3. 每段数据都重置计时。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIdleGuard, resolveIdleArmMs } from '../idleGuard';

describe('createIdleGuard（流式空闲超时）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('119s 无数据不触发；121s 触发一次', () => {
    const onTimeout = vi.fn();
    const guard = createIdleGuard(onTimeout);
    guard.arm(120000);

    vi.advanceTimersByTime(119000);
    expect(onTimeout).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(onTimeout).toHaveBeenCalledWith(120000);
  });

  it('每收到一段数据就重置：119s + 119s（合计 238s）仍不触发', () => {
    const onTimeout = vi.fn();
    const guard = createIdleGuard(onTimeout);

    guard.arm(120000);
    vi.advanceTimersByTime(119000);
    guard.arm(120000); // 收到一段数据 → 重置
    vi.advanceTimersByTime(119000);

    expect(onTimeout).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it('arm(0) / 负数 / NaN 视为不布防（不设总时长）', () => {
    const onTimeout = vi.fn();
    const guard = createIdleGuard(onTimeout);
    guard.arm(0);
    guard.arm(-1);
    guard.arm(Number.NaN);

    vi.advanceTimersByTime(24 * 3600 * 1000);

    expect(onTimeout).not.toHaveBeenCalled();
    expect(guard.armed).toBe(false);
  });

  it('disarm 之后不再触发', () => {
    const onTimeout = vi.fn();
    const guard = createIdleGuard(onTimeout);
    guard.arm(120000);
    guard.disarm();

    vi.advanceTimersByTime(200000);

    expect(onTimeout).not.toHaveBeenCalled();
  });

  it('触发后自动解除布防（单次语义，不会重复触发）', () => {
    const onTimeout = vi.fn();
    const guard = createIdleGuard(onTimeout);
    guard.arm(1000);

    vi.advanceTimersByTime(1000);
    vi.advanceTimersByTime(5000);

    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(guard.armed).toBe(false);
  });
});

/**
 * P1 回归：首字节前用宽口径、首字节后用严格口径。
 *
 * 缺陷形态：响应头到达时就把计时器切成严格 120s，导致用户把 connection_timeout
 * 调到 300s 后，「模型加载中」阶段的实际保护反而从 300s 骤降到 120s。
 */
describe('resolveIdleArmMs（首字节前宽 / 首字节后严）', () => {
  it('首个 chunk 之前：取 max(空闲口径, connection_timeout)', () => {
    expect(resolveIdleArmMs('pre_first_byte', 300000, 120000)).toBe(300000);
    expect(resolveIdleArmMs('pre_first_byte', 8000, 120000)).toBe(120000);
  });

  it('首字节之后：严格空闲口径，不被 connection_timeout 拉长', () => {
    expect(resolveIdleArmMs('streaming', 300000, 120000)).toBe(120000);
  });

  it('调用方显式 timeout=0（无连接超时）时仍用空闲口径兜底', () => {
    expect(resolveIdleArmMs('pre_first_byte', 0, 120000)).toBe(120000);
    expect(resolveIdleArmMs('pre_first_byte', Number.NaN, 120000)).toBe(120000);
  });
});
