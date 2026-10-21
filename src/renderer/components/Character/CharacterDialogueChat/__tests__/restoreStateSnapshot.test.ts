/**
 * restoreStateSnapshot 纯函数单元测试（数值状态快照跟随恢复）
 *
 * Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 4.3
 * 镜像 TableRestore.test.ts 风格：注入 fake deps，验证 restoreFromVersion 调用契约与异常吞掉。
 */
import { describe, it, expect } from 'vitest';
import { restoreStateSnapshot, type StateSnapshotRestoreDeps } from '../messageVersionService';

describe('restoreStateSnapshot', () => {
  it('提供 targetTimestamp 时调 restoreFromVersion 并记录成功', async () => {
    const calls: Array<{ chatId: string; opts: { versionLinkId?: string; targetTimestamp?: number } }> = [];
    const logs: string[] = [];
    const deps: StateSnapshotRestoreDeps = {
      restoreFromVersion: (chatId, opts) => { calls.push({ chatId, opts }); return Promise.resolve({ success: true, values: { affinity: 10 } }); },
      addLog: (msg) => { logs.push(msg); },
    };
    await restoreStateSnapshot('alice', { targetTimestamp: 1234 }, deps);
    expect(calls).toHaveLength(1);
    expect(calls[0].chatId).toBe('alice');
    expect(calls[0].opts.targetTimestamp).toBe(1234);
    expect(logs.some(l => l.includes('数值状态回退成功'))).toBe(true);
  });

  it('提供 versionLinkId 时直配精确锚点', async () => {
    const calls: Array<{ chatId: string; opts: { versionLinkId?: string; targetTimestamp?: number } }> = [];
    const deps: StateSnapshotRestoreDeps = {
      restoreFromVersion: (chatId, opts) => { calls.push({ chatId, opts }); return Promise.resolve({ success: true }); },
      addLog: () => {},
    };
    await restoreStateSnapshot('bob', { versionLinkId: 'v9' }, deps);
    expect(calls[0].opts.versionLinkId).toBe('v9');
  });

  it('无 versionLinkId 且无 targetTimestamp 时跳过，不调 restoreFromVersion', async () => {
    let called = false;
    const logs: string[] = [];
    const deps: StateSnapshotRestoreDeps = {
      restoreFromVersion: () => { called = true; return Promise.resolve({ success: true }); },
      addLog: (msg) => { logs.push(msg); },
    };
    await restoreStateSnapshot('carol', {}, deps);
    expect(called).toBe(false);
    expect(logs.some(l => l.includes('跳过数值回退'))).toBe(true);
  });

  it('restoreFromVersion 返回 success=false 时记录跳过、不抛错', async () => {
    const logs: string[] = [];
    const deps: StateSnapshotRestoreDeps = {
      restoreFromVersion: () => Promise.resolve({ success: false, error: '未找到匹配的数值版本' }),
      addLog: (msg) => { logs.push(msg); },
    };
    await expect(restoreStateSnapshot('dave', { targetTimestamp: 1 }, deps)).resolves.toBeUndefined();
    expect(logs.some(l => l.includes('数值状态回退跳过'))).toBe(true);
  });

  it('restoreFromVersion 抛错时吞掉异常、不阻塞主流程', async () => {
    const logs: string[] = [];
    const deps: StateSnapshotRestoreDeps = {
      restoreFromVersion: () => Promise.reject(new Error('ipc down')),
      addLog: (msg) => { logs.push(msg); },
    };
    await expect(restoreStateSnapshot('erin', { targetTimestamp: 1 }, deps)).resolves.toBeUndefined();
    expect(logs.some(l => l.includes('数值回退异常'))).toBe(true);
  });

  it('chatId 为空时直接返回，不调 restoreFromVersion', async () => {
    let called = false;
    const deps: StateSnapshotRestoreDeps = {
      restoreFromVersion: () => { called = true; return Promise.resolve({ success: true }); },
      addLog: () => {},
    };
    await restoreStateSnapshot('', { targetTimestamp: 1 }, deps);
    expect(called).toBe(false);
  });
});
