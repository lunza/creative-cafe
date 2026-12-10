/**
 * 路由预取开关单测（[2026-12-06] dev 启动性能）
 * 只验证纯判定函数，不触发任何真实 import / window 行为。
 */
import { describe, it, expect } from 'vitest';
import { shouldStartRoutePrefetch } from '../routePrefetch';

describe('shouldStartRoutePrefetch', () => {
  it('dev 构建关闭预取（避免 Vite 编译队列被打满）', () => {
    expect(shouldStartRoutePrefetch(true)).toBe(false);
  });

  it('生产构建保留预取', () => {
    expect(shouldStartRoutePrefetch(false)).toBe(true);
  });
});
