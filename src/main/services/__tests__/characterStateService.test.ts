/**
 * 数值驱动角色状态系统——运行时状态存储服务单测（主进程）。
 *
 * 验证目标（Spec: optimize-dialogue-state-system-and-coordination / Task 7.4）：
 * 1. load：文件不存在 → 回退角色卡默认值（各 def.defaultValue）
 * 2. load：角色卡新增状态键（旧快照缺失）→ 用默认值补齐
 * 3. save：持久化完整快照，重载一致
 * 4. update：度量衡钳制（超范围截断 / 触顶同向忽略 / 未知键过滤 / 追加历史）
 * 5. appendHistory：保留近 20 轮
 * 6. reset：清空回退默认值
 * 7. chatId 路径穿越安全（sanitize）
 *
 * 实现策略：注入临时目录（new CharacterStateService(tmpDir)），走真实 fs，无需 mock。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { CharacterStateService } from '../characterStateService';
import type { CharacterStateDef, StateUpdate } from '../../../shared/characterState/types';
import type { StateVersionService, RecordVersionInput } from '../StateVersionService';

/** 捕获版本记录的内存 fake（避免 node 环境加载 better-sqlite3） */
function makeCapturingVersionService(): { svc: StateVersionService; calls: RecordVersionInput[] } {
  const calls: RecordVersionInput[] = [];
  const svc = {
    recordVersion: (_chatId: string, input: RecordVersionInput) => { calls.push(input); return Promise.resolve(); },
  } as unknown as StateVersionService;
  return { svc, calls };
}

/** 测试用状态定义：affinity 默认 0 + trust 默认 20 */
const DEFS: CharacterStateDef[] = [
  { key: 'affinity', label: '好感度', defaultValue: 0, isBuiltin: true, stages: [] },
  { key: 'trust', label: '信任度', defaultValue: 20, isBuiltin: false, stages: [] },
];

let tmpDir: string;
let svc: CharacterStateService;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'state-svc-'));
  svc = new CharacterStateService(tmpDir);
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('load 回退默认（Task 7.4）', () => {
  it('文件不存在 → 回退角色卡默认值', async () => {
    const state = await svc.load('char-a', DEFS);
    expect(state.chatId).toBe('char-a');
    expect(state.values).toEqual({ affinity: 0, trust: 20 });
    expect(state.history).toBeUndefined();
  });
  it('已存值优先，新增键用默认值补齐', async () => {
    // 先存一份旧快照（仅 affinity）
    await svc.save({ chatId: 'char-b', values: { affinity: 55 }, updatedAt: Date.now() });
    // 角色卡新增了 trust 键 → 重载应补齐 trust=20，保留 affinity=55
    const state = await svc.load('char-b', DEFS);
    expect(state.values.affinity).toBe(55);
    expect(state.values.trust).toBe(20);
  });
});

describe('save 持久化', () => {
  it('save 后重载一致，updatedAt 刷新', async () => {
    const before = Date.now();
    const saved = await svc.save({ chatId: 'char-c', values: { affinity: -30, trust: 8 }, updatedAt: 0 });
    expect(saved.updatedAt).toBeGreaterThanOrEqual(before);
    const reloaded = await svc.load('char-c', DEFS);
    expect(reloaded.values).toEqual({ affinity: -30, trust: 8 });
  });
});

describe('update 度量衡钳制（Task 7.4）', () => {
  it('正常 delta 生效并追加历史', async () => {
    const { state, logs } = await svc.update('char-d', DEFS, [{ key: 'affinity', delta: 5 }], 10);
    expect(state.values.affinity).toBe(5);
    expect(logs.some(l => l.startsWith('affinity:'))).toBe(true);
    expect(state.history).toHaveLength(1);
  });
  it('超范围 delta 截断到 maxDelta', async () => {
    const { state } = await svc.update('char-e', DEFS, [{ key: 'affinity', delta: 50 }], 10);
    expect(state.values.affinity).toBe(10); // 0 + 50 → 截断 +10
  });
  it('触顶同向 delta 忽略（100 + 正）', async () => {
    await svc.save({ chatId: 'char-f', values: { affinity: 100, trust: 0 }, updatedAt: Date.now() });
    const { state } = await svc.update('char-f', DEFS, [{ key: 'affinity', delta: 5 }], 10);
    expect(state.values.affinity).toBe(100); // 触顶忽略
  });
  it('触底同向 delta 忽略（-100 + 负）', async () => {
    await svc.save({ chatId: 'char-g', values: { affinity: -100, trust: 0 }, updatedAt: Date.now() });
    const { state } = await svc.update('char-g', DEFS, [{ key: 'affinity', delta: -5 }], 10);
    expect(state.values.affinity).toBe(-100); // 触底忽略
  });
  it('未知键过滤（不改状态、记日志）', async () => {
    const { state, logs } = await svc.update('char-h', DEFS, [{ key: 'ghost', delta: 9 }], 10);
    expect(state.values.ghost).toBeUndefined();
    expect(logs.some(l => l.includes('ghost'))).toBe(true);
  });
  it('空 deltas → 状态不变但仍追加历史快照', async () => {
    const { state } = await svc.update('char-i', DEFS, [], 10);
    expect(state.values).toEqual({ affinity: 0, trust: 20 });
    expect(state.history).toHaveLength(1);
  });
});

describe('update 中文标签兜底（2026-10-20：AI 误写 label 导致数值不动）', () => {
  it('按 label 反查键：delta 落到真实键上，日志用真实键名', async () => {
    const { state, logs } = await svc.update('char-label', DEFS, [{ key: '好感度', delta: 7 }], 10);
    expect(state.values.affinity).toBe(7);
    expect(state.values['好感度']).toBeUndefined();
    expect(logs.some(l => l.startsWith('affinity:'))).toBe(true);
  });
  it('key 与 label 并存时 key 优先', async () => {
    // trust 的 label 是"信任度"；同时给 key=trust 与 key=信任度 应各生效一次且都落在 trust 上
    const { state } = await svc.update(
      'char-label2',
      DEFS,
      [
        { key: 'trust', delta: 3 },
        { key: '信任度', delta: 4 },
      ],
      10
    );
    expect(state.values.trust).toBe(20 + 3 + 4);
  });
  it('label 与任何定义都不匹配 → 仍按未知键忽略', async () => {
    const { state, logs } = await svc.update('char-label3', DEFS, [{ key: '好感', delta: 9 }], 10);
    expect(state.values).toEqual({ affinity: 0, trust: 20 });
    expect(logs.some(l => l.includes('好感'))).toBe(true);
  });
});

describe('appendHistory 保留近 20 轮', () => {
  it('连续更新 25 轮后历史仅保留 20 条', async () => {
    for (let i = 0; i < 25; i++) {
      await svc.update('char-j', DEFS, [{ key: 'affinity', delta: 1 }], 10);
    }
    const state = await svc.load('char-j', DEFS);
    expect(state.history).toHaveLength(20);
  });
});

describe('reset 回退默认', () => {
  it('reset 清空已存值与历史，回退默认', async () => {
    await svc.save({ chatId: 'char-k', values: { affinity: 77, trust: 77 }, updatedAt: Date.now() });
    await svc.update('char-k', DEFS, [{ key: 'affinity', delta: 3 }], 10);
    const reset = await svc.reset('char-k', DEFS);
    expect(reset.values).toEqual({ affinity: 0, trust: 20 });
    const reloaded = await svc.load('char-k', DEFS);
    expect(reloaded.values.affinity).toBe(0);
  });
});

describe('chatId 路径穿越安全', () => {
  it('含 ../ 的 chatId 被规整，不落出 state 目录', async () => {
    // reset 会写盘（load 只读不落盘），用 reset 触发文件创建
    const state = await svc.reset('../../evil', DEFS);
    expect(state.values).toEqual({ affinity: 0, trust: 20 });
    // 文件应落在 state 目录内（文件名被 sanitize，不含路径分隔符）
    const entries = await fs.readdir(path.join(tmpDir, 'data', 'memories', 'state'));
    expect(entries.some(f => f.includes('evil'))).toBe(true);
    expect(entries.every(f => !f.includes('/') && !f.includes('\\') && !f.includes('..'))).toBe(true);
    // 不得在 tmpDir 根或上级创建 evil.json
    await expect(fs.access(path.join(tmpDir, 'evil.json'))).rejects.toBeDefined();
  });
});

describe('update 返回 logs 供 addLog 展示', () => {
  it('多键更新生成对应日志条目', async () => {
    const { logs } = await svc.update(
      'char-l',
      DEFS,
      [
        { key: 'affinity', delta: 4 },
        { key: 'trust', delta: -30 } as StateUpdate,
      ],
      10
    );
    expect(logs.some(l => l.startsWith('affinity:'))).toBe(true);
    expect(logs.some(l => l.startsWith('trust:'))).toBe(true);
    // trust 20 + (-30 截断 -10) = 10
    const state = await svc.load('char-l', DEFS);
    expect(state.values.trust).toBe(10);
  });
});

describe('数值版本旁路记录（add-state-version-rollback / Task 2）', () => {
  it('update 记录 triggerType=ai 且携带本轮 deltas 与更新后快照', async () => {
    const { svc: ver, calls } = makeCapturingVersionService();
    const s = new CharacterStateService(tmpDir, ver);
    await s.update('ver-a', DEFS, [{ key: 'affinity', delta: 5 }], 10);
    expect(calls).toHaveLength(1);
    expect(calls[0].triggerType).toBe('ai');
    expect(calls[0].deltas).toEqual([{ key: 'affinity', delta: 5 }]);
    expect(calls[0].values).toEqual({ affinity: 5, trust: 20 });
  });

  it('save 记录 triggerType=manual', async () => {
    const { svc: ver, calls } = makeCapturingVersionService();
    const s = new CharacterStateService(tmpDir, ver);
    await s.save({ chatId: 'ver-b', values: { affinity: 42, trust: 10 }, updatedAt: Date.now() });
    expect(calls).toHaveLength(1);
    expect(calls[0].triggerType).toBe('manual');
    expect(calls[0].values).toEqual({ affinity: 42, trust: 10 });
  });

  it('reset 记录 triggerType=reset，且 update 内部 appendHistory 不重复记录', async () => {
    const { svc: ver, calls } = makeCapturingVersionService();
    const s = new CharacterStateService(tmpDir, ver);
    await s.reset('ver-c', DEFS);
    await s.update('ver-c', DEFS, [{ key: 'affinity', delta: 2 }], 10);
    // reset 一次 + update 一次 = 2 条（appendHistory 不再额外记录）
    expect(calls).toHaveLength(2);
    expect(calls[0].triggerType).toBe('reset');
    expect(calls[1].triggerType).toBe('ai');
  });
});
