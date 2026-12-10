import { describe, it, expect, vi } from 'vitest';
import { Watchdog } from '../watchdog';
import type { Clock } from '../watchdog';

/**
 * 手动推进的假时钟：只记录逻辑时间与待触发计时器，
 * `advance(ms)` 按到期时刻顺序执行回调（含回调内新注册的计时器）。
 */
class FakeClock implements Clock {
  private current = 0;
  private seq = 0;
  private timers: Array<{ id: number; at: number; callback: () => void }> = [];

  now(): number {
    return this.current;
  }

  setTimeout(callback: () => void, ms: number): unknown {
    const id = ++this.seq;
    this.timers.push({ id, at: this.current + ms, callback });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.timers = this.timers.filter((timer) => timer.id !== handle);
  }

  /** 推进逻辑时间并触发所有到期回调。 */
  advance(ms: number): void {
    const target = this.current + ms;
    for (;;) {
      const due = this.timers
        .filter((timer) => timer.at <= target)
        .sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;

      this.timers = this.timers.filter((timer) => timer !== due);
      this.current = due.at;
      due.callback();
    }
    this.current = target;
  }

  /** 当前仍在等待的计时器数量（便于断言底层计时器已被清除）。 */
  pendingCount(): number {
    return this.timers.length;
  }
}

describe('Watchdog', () => {
  it('正常完成（按时撤防）不触发超时', () => {
    const clock = new FakeClock();
    const watchdog = new Watchdog({ clock });
    const onTimeout = vi.fn();

    watchdog.arm('role:a', 60_000, onTimeout);
    clock.advance(59_999);
    expect(onTimeout).not.toHaveBeenCalled();

    expect(watchdog.disarm('role:a')).toBe(true);
    expect(clock.pendingCount()).toBe(0);

    clock.advance(1);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it('超时触发恰好一次', () => {
    const clock = new FakeClock();
    const watchdog = new Watchdog({ clock });
    const onTimeout = vi.fn();

    watchdog.arm('role:a', 60_000, onTimeout);
    clock.advance(60_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(onTimeout).toHaveBeenCalledWith('role:a');

    clock.advance(60_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(watchdog.isArmed('role:a')).toBe(false);
  });

  it('重复 arm 覆盖旧计时且旧回调不触发', () => {
    const clock = new FakeClock();
    const watchdog = new Watchdog({ clock });
    const first = vi.fn();
    const second = vi.fn();

    watchdog.arm('judge', 1_000, first);
    clock.advance(500);
    expect(watchdog.remaining('judge')).toBe(500);

    watchdog.arm('judge', 2_000, second);
    expect(watchdog.remaining('judge')).toBe(2_000);
    expect(clock.pendingCount()).toBe(1);

    clock.advance(1_000);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();

    clock.advance(1_000);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledWith('judge');
  });

  it('disarm 后不触发回调，且重复撤防返回 false', () => {
    const clock = new FakeClock();
    const watchdog = new Watchdog({ clock });
    const onTimeout = vi.fn();

    watchdog.arm('role:b', 1_000, onTimeout);
    expect(watchdog.disarm('role:b')).toBe(true);
    expect(watchdog.disarm('role:b')).toBe(false);
    expect(watchdog.isArmed('role:b')).toBe(false);

    clock.advance(10_000);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it('remaining 按注入时钟计算，未布防返回 undefined', () => {
    const clock = new FakeClock();
    const watchdog = new Watchdog({ clock });

    expect(watchdog.remaining('ghost')).toBeUndefined();

    watchdog.arm('role:a', 60_000);
    expect(watchdog.remaining('role:a')).toBe(60_000);

    clock.advance(10_000);
    expect(watchdog.remaining('role:a')).toBe(50_000);
  });

  it('ms <= 0 视为立即超时（仍经 clock.setTimeout 调度）', () => {
    const clock = new FakeClock();
    const watchdog = new Watchdog({ clock });
    const onTimeout = vi.fn();

    watchdog.arm('role:c', 0, onTimeout);
    expect(watchdog.isArmed('role:c')).toBe(true);
    expect(watchdog.remaining('role:c')).toBe(0);

    // 未推进逻辑时间前不会触发，证明依赖的是注入时钟而非同步回调。
    expect(onTimeout).not.toHaveBeenCalled();

    clock.advance(0);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it('disarmAll 清空全部计时且不再触发', () => {
    const clock = new FakeClock();
    const watchdog = new Watchdog({ clock });
    const onTimeout = vi.fn();

    watchdog.arm('role:a', 1_000, onTimeout);
    watchdog.arm('judge', 2_000, onTimeout);
    watchdog.arm('role:b', 3_000);
    expect(watchdog.armedKeys()).toEqual(['role:a', 'judge', 'role:b']);

    watchdog.disarmAll();
    expect(watchdog.armedKeys()).toEqual([]);
    expect(clock.pendingCount()).toBe(0);
    expect(watchdog.isArmed('judge')).toBe(false);

    clock.advance(10_000);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it('armedKeys / isArmed 反映当前布防状态', () => {
    const clock = new FakeClock();
    const watchdog = new Watchdog({ clock });

    expect(watchdog.armedKeys()).toEqual([]);
    watchdog.arm('role:a', 1_000);
    watchdog.arm('judge', 2_000);
    expect(watchdog.isArmed('role:a')).toBe(true);
    expect(watchdog.armedKeys()).toEqual(['role:a', 'judge']);

    clock.advance(1_000);
    expect(watchdog.isArmed('role:a')).toBe(false);
    expect(watchdog.armedKeys()).toEqual(['judge']);
  });

  it('onTimeout 埋点收到 key 与 elapsedMs', () => {
    const clock = new FakeClock();
    const hook = vi.fn();
    const watchdog = new Watchdog({ clock, onTimeout: hook });

    // 先推进 500ms，再布防，验证 elapsed 用布防时刻而非 0 起算。
    clock.advance(500);
    watchdog.arm('judge', 120_000);
    clock.advance(120_000);

    expect(hook).toHaveBeenCalledTimes(1);
    expect(hook).toHaveBeenCalledWith('judge', 120_000);
  });

  it('未提供 onTimeout 埋点时不报错', () => {
    const clock = new FakeClock();
    const watchdog = new Watchdog({ clock });

    watchdog.arm('role:a', 1_000);
    expect(() => clock.advance(1_000)).not.toThrow();
  });
});
