import { describe, it, expect, vi, afterEach } from 'vitest';
import { InputQueue, restoreInputQueue } from '../inputQueue';
import type { QueueEntry } from '../inputQueue';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('InputQueue', () => {
  it('重复 operationId 只保留一条，返回已有条目且不改变其状态', () => {
    const queue = new InputQueue();
    const first = queue.enqueue({ operationId: 'op-1', kind: 'user', payload: 'A' });

    expect(first.duplicate).toBe(false);
    expect(first.entry.seq).toBe(1);
    expect(first.entry.status).toBe('received');
    expect(typeof first.entry.createdAt).toBe('number');

    queue.beginNext();
    expect(queue.get('op-1')?.status).toBe('processing');

    const second = queue.enqueue({ operationId: 'op-1', kind: 'agent', payload: 'B' });
    expect(second.duplicate).toBe(true);
    expect(second.entry).toBe(first.entry);
    expect(second.entry.payload).toBe('A');
    expect(second.entry.status).toBe('processing');
    expect(queue.size()).toBe(1);
  });

  it('createdAt 缺省为 Date.now()，显式传入时保持不变', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1700000000000);
    const queue = new InputQueue();

    expect(queue.enqueue({ operationId: 'a', kind: 'system' }).entry.createdAt).toBe(1700000000000);
    expect(queue.enqueue({ operationId: 'b', kind: 'system', createdAt: 42 }).entry.createdAt).toBe(42);
  });

  it('seq 单调递增且从 1 开始', () => {
    const queue = new InputQueue();
    expect(queue.enqueue({ operationId: 'a', kind: 'user' }).entry.seq).toBe(1);
    expect(queue.enqueue({ operationId: 'b', kind: 'user' }).entry.seq).toBe(2);
    expect(queue.enqueue({ operationId: 'c', kind: 'user' }).entry.seq).toBe(3);
  });

  it('乱序 ack：互不影响，且对 received 与 processing 均有效', () => {
    const queue = new InputQueue();
    queue.enqueue({ operationId: 'a', kind: 'user' });
    queue.enqueue({ operationId: 'b', kind: 'agent' });
    queue.enqueue({ operationId: 'c', kind: 'system' });
    queue.beginNext();

    expect(queue.ack('c', 'rc')).toBe(true);
    expect(queue.ack('a', 'ra')).toBe(true);

    expect(queue.get('a')?.status).toBe('acked');
    expect(queue.get('a')?.returnValue).toBe('ra');
    expect(queue.get('c')?.status).toBe('acked');
    expect(queue.get('c')?.returnValue).toBe('rc');
    expect(queue.get('b')?.status).toBe('received');
    expect(queue.size()).toBe(1);
  });

  it('beginNext 每次只取一条，按 seq 顺序推进到 processing', () => {
    const queue = new InputQueue();
    queue.enqueue({ operationId: 'a', kind: 'user' });
    queue.enqueue({ operationId: 'b', kind: 'user' });

    const first = queue.beginNext();
    expect(first?.operationId).toBe('a');
    expect(queue.get('a')?.status).toBe('processing');
    expect(queue.get('b')?.status).toBe('received');

    expect(queue.beginNext()?.operationId).toBe('b');
    expect(queue.beginNext()).toBeUndefined();
  });

  it('drain 只返回 received 条目且按 seq 升序，取后置为 processing', () => {
    const queue = new InputQueue();
    queue.enqueue({ operationId: 'a', kind: 'user' });
    queue.enqueue({ operationId: 'b', kind: 'agent' });
    queue.enqueue({ operationId: 'c', kind: 'system' });
    queue.ack('b', 'done');

    const drained = queue.drain();
    expect(drained.map((entry) => entry.operationId)).toEqual(['a', 'c']);
    expect(drained.every((entry) => entry.status === 'processing')).toBe(true);
    expect(queue.get('a')?.status).toBe('processing');
    expect(queue.get('c')?.status).toBe('processing');
    expect(queue.drain()).toEqual([]);
  });

  it('ackBySeq 按序号 ack，不存在时 ack/ackBySeq 返回 false', () => {
    const queue = new InputQueue();
    const { entry } = queue.enqueue({ operationId: 'x', kind: 'user' });
    expect(queue.beginNext()?.seq).toBe(entry.seq);

    expect(queue.ackBySeq(entry.seq, { ok: true })).toBe(true);
    expect(queue.get('x')?.status).toBe('acked');
    expect(queue.get('x')?.returnValue).toEqual({ ok: true });

    expect(queue.ackBySeq(999)).toBe(false);
    expect(queue.ack('missing')).toBe(false);
  });

  it('ack 后 size 递减，全部 ack 后为 0', () => {
    const queue = new InputQueue();
    queue.enqueue({ operationId: 'a', kind: 'user' });
    queue.enqueue({ operationId: 'b', kind: 'user' });
    expect(queue.size()).toBe(2);

    queue.ack('a');
    expect(queue.size()).toBe(1);

    queue.ackBySeq(2);
    expect(queue.size()).toBe(0);
  });

  it('clear 清空队列并重置序号', () => {
    const queue = new InputQueue();
    queue.enqueue({ operationId: 'a', kind: 'user' });
    queue.enqueue({ operationId: 'b', kind: 'user' });
    queue.ack('a');
    expect(queue.size()).toBe(1);

    queue.clear();
    expect(queue.size()).toBe(0);
    expect(queue.get('a')).toBeUndefined();
    expect(queue.drain()).toEqual([]);

    expect(queue.enqueue({ operationId: 'fresh', kind: 'user' }).entry.seq).toBe(1);
  });

  it('restoreInputQueue 把 processing 回退为 received，并保留 seq/returnValue', () => {
    const snapshot: QueueEntry[] = [
      { operationId: 'b', kind: 'agent', createdAt: 2, seq: 2, status: 'acked', returnValue: 'rb' },
      { operationId: 'a', kind: 'user', createdAt: 1, seq: 1, status: 'processing' },
      { operationId: 'c', kind: 'system', createdAt: 3, seq: 3, status: 'received' },
    ];

    const queue = restoreInputQueue(snapshot);

    expect(queue.get('a')?.status).toBe('received');
    expect(queue.get('a')?.seq).toBe(1);
    expect(queue.get('b')?.status).toBe('acked');
    expect(queue.get('b')?.returnValue).toBe('rb');
    expect(queue.size()).toBe(2);

    expect(queue.beginNext()?.operationId).toBe('a');
    expect(queue.enqueue({ operationId: 'd', kind: 'user' }).entry.seq).toBe(4);

    expect(snapshot[1].status).toBe('processing');
  });
});
