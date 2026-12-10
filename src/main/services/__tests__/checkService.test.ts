/**
 * 随机点数鉴定——主进程投掷服务单测（最小实现）。
 *
 * 覆盖：注入 rng 返回 1 / 100 时点数正确、默认 rng 结果始终落在 1..100、
 * rng 返回 0 / 101 / NaN 时降级为 success:false 且不抛异常。
 */
import { describe, it, expect } from 'vitest';
import { CheckService } from '../checkService';

describe('CheckService.roll 点数边界', () => {
  it('rng 返回 1：value=1', () => {
    const service = new CheckService(() => 1);
    const response = service.roll();
    expect(response.success).toBe(true);
    if (!response.success) return;
    expect(response.value).toBe(1);
  });

  it('rng 返回 100：value=100', () => {
    const service = new CheckService(() => 100);
    const response = service.roll();
    expect(response.success).toBe(true);
    if (!response.success) return;
    expect(response.value).toBe(100);
  });

  it('默认 rng 连续 200 次结果始终落在 1..100', () => {
    const service = new CheckService();
    for (let i = 0; i < 200; i += 1) {
      const response = service.roll();
      expect(response.success).toBe(true);
      if (!response.success) return;
      expect(Number.isInteger(response.value)).toBe(true);
      expect(response.value).toBeGreaterThanOrEqual(1);
      expect(response.value).toBeLessThanOrEqual(100);
    }
  });
});

describe('CheckService.roll 非法随机数降级', () => {
  it('rng 返回 0：success:false 且不抛异常', () => {
    const service = new CheckService(() => 0);
    expect(() => service.roll()).not.toThrow();
    const response = service.roll();
    expect(response.success).toBe(false);
    if (response.success) return;
    expect(response.error).toBeTruthy();
  });

  it('rng 返回 101：success:false 且不抛异常', () => {
    const service = new CheckService(() => 101);
    expect(() => service.roll()).not.toThrow();
    const response = service.roll();
    expect(response.success).toBe(false);
    if (response.success) return;
    expect(response.error).toBeTruthy();
  });

  it('rng 返回 NaN：success:false', () => {
    const service = new CheckService(() => NaN);
    const response = service.roll();
    expect(response.success).toBe(false);
  });
});
