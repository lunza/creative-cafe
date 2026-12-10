/**
 * 纯内存的幂等输入队列。
 *
 * 设计依据：AI Town `convex/engine/schema.ts:4-33` 的 `inputs` 表——
 * 单调递增序号 + `received` 标记 + `returnValue` 回填，并以 `operationId` 做幂等，
 * 避免「进程重启 / 重试导致输入丢失或重复执行」。
 *
 * 本类不落盘、不依赖任何运行时环境（React / electronAPI / zustand / fs），
 * 持久化由适配层负责。
 */

export type InputKind = 'user' | 'agent' | 'system';
export type InputStatus = 'received' | 'processing' | 'acked';

export interface QueueInput {
  /** 幂等键 */
  operationId: string;
  kind: InputKind;
  /** 负载（不透明） */
  payload?: unknown;
  /** 归属轮次（可选） */
  roundIndex?: number;
  createdAt: number;
}

export interface QueueEntry extends QueueInput {
  /** 单调递增序号（从 1 开始） */
  seq: number;
  status: InputStatus;
  /** ack 时回填的结果 */
  returnValue?: unknown;
}

export interface EnqueueResult {
  entry: QueueEntry;
  /** true 表示 operationId 已存在，未重复入队 */
  duplicate: boolean;
}

export class InputQueue {
  private readonly entries: QueueEntry[] = [];
  private readonly index = new Map<string, QueueEntry>();
  private seqCounter = 0;

  /**
   * @param snapshot 可选快照：进程重启后据此恢复；`processing` 条目回退为 `received`，
   * 序号续接快照中的最大值，重复 `operationId` 只保留序号最小的一条。
   */
  constructor(snapshot?: QueueEntry[]) {
    if (snapshot) {
      this.hydrate(snapshot);
    }
  }

  /** 入队；重复 `operationId` 直接返回已有条目且不改变其状态。 */
  enqueue(input: Omit<QueueInput, 'createdAt'> & { createdAt?: number }): EnqueueResult {
    const existing = this.index.get(input.operationId);
    if (existing) {
      return { entry: existing, duplicate: true };
    }

    const entry: QueueEntry = {
      operationId: input.operationId,
      kind: input.kind,
      payload: input.payload,
      roundIndex: input.roundIndex,
      createdAt: input.createdAt ?? Date.now(),
      seq: ++this.seqCounter,
      status: 'received',
    };

    this.entries.push(entry);
    this.index.set(entry.operationId, entry);
    return { entry, duplicate: false };
  }

  /** 取下一个 received 条目并置为 processing；无则返回 undefined。 */
  beginNext(): QueueEntry | undefined {
    const entry = this.entries.find((item) => item.status === 'received');
    if (!entry) {
      return undefined;
    }
    entry.status = 'processing';
    return entry;
  }

  /** 按 operationId 置为 acked 并回填结果；不存在返回 false。 */
  ack(operationId: string, returnValue?: unknown): boolean {
    const entry = this.index.get(operationId);
    if (!entry) {
      return false;
    }
    entry.status = 'acked';
    if (returnValue !== undefined) {
      entry.returnValue = returnValue;
    }
    return true;
  }

  /** 按 seq 置为 acked 并回填结果；不存在返回 false。 */
  ackBySeq(seq: number, returnValue?: unknown): boolean {
    const entry = this.entries.find((item) => item.seq === seq);
    if (!entry) {
      return false;
    }
    entry.status = 'acked';
    if (returnValue !== undefined) {
      entry.returnValue = returnValue;
    }
    return true;
  }

  /** 取出全部 received 条目（按 seq 升序），并统一置为 processing。 */
  drain(): QueueEntry[] {
    const pending = this.entries.filter((item) => item.status === 'received');
    for (const entry of pending) {
      entry.status = 'processing';
    }
    return [...pending].sort((a, b) => a.seq - b.seq);
  }

  /** 按 operationId 查询条目。 */
  get(operationId: string): QueueEntry | undefined {
    return this.index.get(operationId);
  }

  /** 当前未被 ack 的条目数。 */
  size(): number {
    return this.entries.filter((item) => item.status !== 'acked').length;
  }

  /** 清空队列并把序号重置为 0。 */
  clear(): void {
    this.entries.length = 0;
    this.index.clear();
    this.seqCounter = 0;
  }

  /** 用快照重建内部状态（不修改传入对象）。 */
  private hydrate(snapshot: QueueEntry[]): void {
    const ordered = [...snapshot].sort((a, b) => a.seq - b.seq);
    for (const item of ordered) {
      if (this.index.has(item.operationId)) {
        continue;
      }
      const entry: QueueEntry = {
        ...item,
        status: item.status === 'processing' ? 'received' : item.status,
      };
      this.entries.push(entry);
      this.index.set(entry.operationId, entry);
      this.seqCounter = Math.max(this.seqCounter, entry.seq);
    }
  }
}

/** 进程重启后的恢复：用持久化快照重建队列（status 为 processing 的条目回退为 received）。 */
export function restoreInputQueue(entries: QueueEntry[]): InputQueue {
  return new InputQueue(entries);
}
