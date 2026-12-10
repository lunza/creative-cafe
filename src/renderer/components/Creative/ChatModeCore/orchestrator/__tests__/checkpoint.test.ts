import { describe, it, expect } from 'vitest';
import { CheckpointStore } from '../checkpoint';

/** 测试用快照：含嵌套数组，便于验证克隆隔离。 */
interface Snapshot {
  round: number;
  messages: string[];
}

/** 构造测试快照。 */
function makeSnapshot(round: number, messages: string[] = []): Snapshot {
  return { round, messages };
}

describe('CheckpointStore · 保存与恢复', () => {
  it('保存后可按 id 与相同 epoch 恢复', () => {
    const store = new CheckpointStore<Snapshot>();
    const snapshot = makeSnapshot(1, ['甲申报']);
    const saved = store.save({ roundIndex: 1, phase: 'DECLARING', epoch: 7, snapshot });

    expect(saved.id).toBe('cp:1:DECLARING:7');
    expect(saved.roundIndex).toBe(1);
    expect(saved.phase).toBe('DECLARING');
    expect(saved.epoch).toBe(7);
    expect(saved.snapshot).toEqual(snapshot);
    expect(saved.snapshot).not.toBe(snapshot);

    const restored = store.restore(saved.id, 7);
    expect(restored).toEqual(saved);
    expect(store.size()).toBe(1);
  });

  it('epoch 不匹配（更小或更大）返回 null 且不抛异常', () => {
    const store = new CheckpointStore<Snapshot>();
    const saved = store.save({ roundIndex: 1, phase: 'ADJUDICATING', epoch: 3, snapshot: makeSnapshot(1) });

    expect(store.restore(saved.id, 2)).toBeNull();
    expect(store.restore(saved.id, 4)).toBeNull();
    expect(() => store.restore(saved.id, 2)).not.toThrow();
  });

  it('id 不存在返回 null', () => {
    const store = new CheckpointStore<Snapshot>();
    store.save({ roundIndex: 1, phase: 'DECLARING', epoch: 1, snapshot: makeSnapshot(1) });

    expect(store.restore('cp:9:ENDED:1', 1)).toBeNull();
  });
});

describe('CheckpointStore · 滚动淘汰与同名覆盖', () => {
  it('默认最多保留 5 份，保存第 6 份时淘汰最旧一份且最新仍在', () => {
    const store = new CheckpointStore<Snapshot>();
    for (let round = 1; round <= 6; round += 1) {
      store.save({ roundIndex: round, phase: 'ROUND_OPEN', epoch: 0, snapshot: makeSnapshot(round) });
    }

    expect(store.size()).toBe(5);
    expect(store.list().map((entry) => entry.roundIndex)).toEqual([2, 3, 4, 5, 6]);
    expect(store.latest()?.roundIndex).toBe(6);
    expect(store.restore('cp:1:ROUND_OPEN:0', 0)).toBeNull();
  });

  it('maxEntries 可配置', () => {
    const store = new CheckpointStore<Snapshot>({ maxEntries: 2 });
    for (let round = 1; round <= 3; round += 1) {
      store.save({ roundIndex: round, phase: 'DECLARING', epoch: 0, snapshot: makeSnapshot(round) });
    }

    expect(store.size()).toBe(2);
    expect(store.list().map((entry) => entry.roundIndex)).toEqual([2, 3]);
  });

  it('同 roundIndex + phase + epoch 覆盖不增加份数，且保留最新内容', () => {
    const store = new CheckpointStore<Snapshot>();
    store.save({ roundIndex: 1, phase: 'DECLARING', epoch: 0, snapshot: makeSnapshot(1, ['旧申报']) });
    store.save({ roundIndex: 2, phase: 'DECLARING', epoch: 0, snapshot: makeSnapshot(2, ['另一轮']) });

    const overwritten = store.save({
      roundIndex: 1,
      phase: 'DECLARING',
      epoch: 0,
      snapshot: makeSnapshot(1, ['新申报']),
    });

    expect(store.size()).toBe(2);
    expect(store.latest()).toEqual(overwritten);
    expect(store.restore('cp:1:DECLARING:0', 0)?.snapshot.messages).toEqual(['新申报']);
  });
});

describe('CheckpointStore · latest / list / clear', () => {
  it('latest 返回按保存顺序的最后一份，空存储返回 undefined', () => {
    const store = new CheckpointStore<Snapshot>();
    expect(store.latest()).toBeUndefined();

    store.save({ roundIndex: 1, phase: 'SETUP', epoch: 0, snapshot: makeSnapshot(1) });
    store.save({ roundIndex: 2, phase: 'SETUP', epoch: 0, snapshot: makeSnapshot(2) });

    expect(store.latest()?.roundIndex).toBe(2);
  });

  it('list 返回只读副本（冻结且每次为新数组）', () => {
    const store = new CheckpointStore<Snapshot>();
    store.save({ roundIndex: 1, phase: 'DECLARING', epoch: 0, snapshot: makeSnapshot(1) });

    const list = store.list();
    expect(list).toHaveLength(1);
    expect(Object.isFrozen(list)).toBe(true);
    expect(store.list()).not.toBe(list);
    expect(store.list()).toEqual(list);
  });

  it('clear 清空全部检查点', () => {
    const store = new CheckpointStore<Snapshot>();
    store.save({ roundIndex: 1, phase: 'DECLARING', epoch: 0, snapshot: makeSnapshot(1) });
    store.clear();

    expect(store.size()).toBe(0);
    expect(store.latest()).toBeUndefined();
    expect(store.list()).toEqual([]);
  });
});

describe('CheckpointStore · 克隆隔离与时钟注入', () => {
  it('保存后修改原对象不影响快照（含嵌套字段）', () => {
    const store = new CheckpointStore<Snapshot>();
    const original = makeSnapshot(1, ['甲申报']);
    const saved = store.save({ roundIndex: 1, phase: 'DECLARING', epoch: 0, snapshot: original });

    original.round = 99;
    original.messages.push('被篡改');

    expect(saved.snapshot.round).toBe(1);
    expect(saved.snapshot.messages).toEqual(['甲申报']);
    expect(store.latest()?.snapshot.messages).toEqual(['甲申报']);
    expect(store.restore(saved.id, 0)?.snapshot.round).toBe(1);
  });

  it('createdAt 使用注入的时钟', () => {
    let tick = 1000;
    const store = new CheckpointStore<Snapshot>({ now: () => tick });

    const first = store.save({ roundIndex: 1, phase: 'DECLARING', epoch: 0, snapshot: makeSnapshot(1) });
    tick = 2000;
    const second = store.save({ roundIndex: 2, phase: 'DECLARING', epoch: 0, snapshot: makeSnapshot(2) });

    expect(first.createdAt).toBe(1000);
    expect(second.createdAt).toBe(2000);
  });
});
