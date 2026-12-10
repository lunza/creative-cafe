/**
 * 阶段快照存储（编排层，纯内存、零副作用）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 1.3
 * 依据：`spec.md` 六、编排层「阶段 checkpoint 支持恢复」与
 * 「不抄：每 tick 全量落盘（只存阶段快照 + 增量消息，滚动归档）」。
 *
 * 设计约束：
 * - 只依赖共享类型，不 import React / electronAPI / zustand / fs；
 * - 不写磁盘：持久化由适配层（`StorageAdapter`）负责；
 * - 滚动淘汰：超过 `maxEntries` 时删除最旧一份，避免 WorldSeed 式每 tick 全量落盘；
 * - `epoch` 严格相等校验，防止中断后旧快照被误恢复。
 */
import type { ChatSessionV3, RoundPhase } from '../../../../../shared/types/chatMode.types';

/** 单份阶段检查点。 */
export interface Checkpoint<T = ChatSessionV3> {
  /** 检查点 id：`cp:{roundIndex}:{phase}:{epoch}` */
  id: string;
  /** 所属轮次序号 */
  roundIndex: number;
  /** 产生快照时的阶段 */
  phase: RoundPhase;
  /** 产生该快照时的 epoch（用于拒绝过期恢复） */
  epoch: number;
  /** 快照内容（浅拷贝存储，调用方不得再改原对象） */
  snapshot: T;
  /** 创建时间戳（毫秒） */
  createdAt: number;
}

/** `CheckpointStore` 构造选项。 */
export interface CheckpointStoreOptions {
  /** 最多保留份数，默认 5 */
  maxEntries?: number;
  /** 时钟注入（测试用），默认 Date.now */
  now?: () => number;
  /** 序列化钩子（生产可接 JSON 深拷贝；缺省用 structuredClone 若可用，否则浅拷贝） */
  clone?: <T>(value: T) => T;
}

/**
 * 默认克隆策略：优先 `structuredClone`（可深拷贝 `ChatSessionV3` 这类纯数据），
 * 环境不支持时退化为浅拷贝（数组 `slice`、普通对象展开）。
 */
function defaultClone<T>(value: T): T {
  const structuredCloneFn = (
    globalThis as unknown as { structuredClone?: <V>(input: V) => V }
  ).structuredClone;
  if (typeof structuredCloneFn === 'function') {
    return structuredCloneFn(value);
  }
  if (Array.isArray(value)) {
    return value.slice() as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    return { ...(value as Record<string, unknown>) } as T;
  }
  return value;
}

/**
 * 阶段快照存储：按保存顺序保留最近 `maxEntries` 份检查点。
 *
 * 不负责持久化；崩溃恢复时由编排层按 `runtime.checkpointId` + 当前 `epoch` 调用 `restore`。
 */
export class CheckpointStore<T = ChatSessionV3> {
  /** 按保存顺序排列的检查点（末尾为最近一份） */
  private readonly entries: Checkpoint<T>[] = [];
  /** 最多保留份数 */
  private readonly maxEntries: number;
  /** 时钟 */
  private readonly now: () => number;
  /** 克隆钩子 */
  private readonly cloneFn: <V>(value: V) => V;

  constructor(options?: CheckpointStoreOptions) {
    this.maxEntries = options?.maxEntries ?? 5;
    this.now = options?.now ?? Date.now;
    this.cloneFn = options?.clone ?? defaultClone;
  }

  /**
   * 保存一份阶段快照。
   *
   * 同名 `roundIndex + phase + epoch` 覆盖旧份并保持其为「最近一份」，
   * 不重复占用名额；超过 `maxEntries` 时淘汰最旧一份。
   */
  save(input: { roundIndex: number; phase: RoundPhase; epoch: number; snapshot: T }): Checkpoint<T> {
    const checkpoint: Checkpoint<T> = {
      id: `cp:${input.roundIndex}:${input.phase}:${input.epoch}`,
      roundIndex: input.roundIndex,
      phase: input.phase,
      epoch: input.epoch,
      // 先克隆再存，避免调用方后续修改原对象污染快照
      snapshot: this.cloneFn(input.snapshot),
      createdAt: this.now(),
    };

    const existingIndex = this.entries.findIndex((entry) => entry.id === checkpoint.id);
    if (existingIndex >= 0) {
      this.entries.splice(existingIndex, 1);
    }
    this.entries.push(checkpoint);

    while (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }

    return checkpoint;
  }

  /**
   * 按 id 恢复检查点。
   *
   * `currentEpoch` 必须与快照 `epoch` 严格相等，否则视为过期；
   * id 不存在同样返回 null，不抛异常（调用方降级为「无法恢复」）。
   */
  restore(id: string, currentEpoch: number): Checkpoint<T> | null {
    const checkpoint = this.entries.find((entry) => entry.id === id);
    if (!checkpoint || checkpoint.epoch !== currentEpoch) {
      return null;
    }
    return checkpoint;
  }

  /** 最近一份（按保存顺序）；空存储返回 undefined。 */
  latest(): Checkpoint<T> | undefined {
    return this.entries[this.entries.length - 1];
  }

  /** 全部保留份数（最旧在前）的只读视图；返回副本，外部无法增删内部条目。 */
  list(): ReadonlyArray<Checkpoint<T>> {
    return Object.freeze(this.entries.slice());
  }

  /** 当前保留份数。 */
  size(): number {
    return this.entries.length;
  }

  /** 清空全部检查点。 */
  clear(): void {
    this.entries.length = 0;
  }
}
