/**
 * 人类表达样本库持久化
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 3
 *
 * 文件：`{baseDir}/samples.json`（默认 `{userData}/data/humanStyle/samples.json`）
 *
 * 设计要点：
 * - 全部读写经同一个 promise 队列串行，避免并发 append 丢数据（先读后写需互斥）；
 * - 原子写：先写 `samples.json.tmp` 再 rename，进程中断不会留下半截 JSON；
 * - 文件缺失走懒创建（读取返回空库，写入时创建目录与文件）；
 * - JSON 损坏时记录 warn 并返回空库，不抛错（保证对话保存链路可用）；
 * - 上限：HUMAN_STYLE_MAX_SAMPLES 条 / HUMAN_STYLE_MAX_TOTAL_CHARS 字符，超出从最旧
 *   （collectedAt 最小）开始 FIFO 淘汰。
 */

import fs from 'fs/promises';
import path from 'path';
import {
  HUMAN_STYLE_MAX_SAMPLES,
  HUMAN_STYLE_MAX_TOTAL_CHARS,
  type HumanStyleSampleStore,
  type UserMessageSample,
} from '../../../shared/types/humanStyle';
import { getUserDataPath } from '../../utils/appPath';

const SAMPLES_FILE = 'samples.json';

/** 默认样本库目录（构造器可注入 baseDir 便于测试） */
function defaultBaseDir(): string {
  return path.join(getUserDataPath(), 'data', 'humanStyle');
}

/** 空库字面量 */
function emptyStore(now: number): HumanStyleSampleStore {
  return { version: 1, samples: [], updatedAt: now };
}

/** 通过结构校验的样本（防止手工编辑或旧版本写入的脏条目导致运行期崩溃） */
function isSample(value: unknown): value is UserMessageSample {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    v.id.length > 0 &&
    typeof v.content === 'string' &&
    typeof v.chatKey === 'string' &&
    typeof v.createdAt === 'number' &&
    typeof v.collectedAt === 'number' &&
    typeof v.charCount === 'number' &&
    (v.source === 'live' || v.source === 'backfill')
  );
}

/**
 * FIFO 淘汰：保证 count ≤ MAX_SAMPLES 且 totalChars ≤ MAX_TOTAL_CHARS。
 * 按 collectedAt 升序（同值保持原顺序，sort 在 ES2019+ 稳定）从头丢弃最旧的样本。
 */
function evictOverflow(samples: UserMessageSample[]): UserMessageSample[] {
  const totalChars = samples.reduce((sum, s) => sum + s.charCount, 0);
  if (samples.length <= HUMAN_STYLE_MAX_SAMPLES && totalChars <= HUMAN_STYLE_MAX_TOTAL_CHARS) {
    return samples;
  }

  const ordered = [...samples].sort((a, b) => a.collectedAt - b.collectedAt);
  let remainingChars = totalChars;
  let dropCount = 0;
  while (
    ordered.length - dropCount > HUMAN_STYLE_MAX_SAMPLES ||
    remainingChars > HUMAN_STYLE_MAX_TOTAL_CHARS
  ) {
    remainingChars -= ordered[dropCount].charCount;
    dropCount += 1;
    if (dropCount >= ordered.length) break;
  }

  // id 是内容哈希（库内唯一），用它筛掉被淘汰的条目，同时保持原数组顺序
  const droppedIds = new Set(ordered.slice(0, dropCount).map((s) => s.id));
  return samples.filter((s) => !droppedIds.has(s.id));
}

export class SampleStore {
  private readonly baseDir: string;
  private readonly filePath: string;
  /** 读写串行队列（写锁）：保证先读后写的复合操作不会互相覆盖 */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(baseDir?: string) {
    this.baseDir = baseDir ?? defaultBaseDir();
    this.filePath = path.join(this.baseDir, SAMPLES_FILE);
  }

  /** 把操作排入串行队列；前一个失败不影响后续任务 */
  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  /** 读取样本库；文件不存在返回空库，JSON 损坏 warn 后返回空库 */
  private async readStore(): Promise<HumanStyleSampleStore> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) {
        console.warn('[humanStyle] 样本库结构非法（非对象），已按空库处理');
        return emptyStore(Date.now());
      }
      const record = parsed as Record<string, unknown>;
      const samples = Array.isArray(record.samples) ? record.samples.filter(isSample) : [];
      return {
        version: 1,
        samples,
        updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : Date.now(),
        backfilled: record.backfilled === true,
      };
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code !== 'ENOENT') {
        console.warn('[humanStyle] 样本库读取失败（JSON 可能已损坏），已按空库处理:', error);
      }
      return emptyStore(Date.now());
    }
  }

  /** 原子写：先写 .tmp 再 rename */
  private async writeStore(store: HumanStyleSampleStore): Promise<void> {
    await fs.mkdir(this.baseDir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(store, null, 2), 'utf8');
    await fs.rename(tmpPath, this.filePath);
  }

  /**
   * 追加样本：按 id 去重合并 → 超上限 FIFO 淘汰 → 原子写。
   * @returns 实际新增条数（已存在的 id 不计入）
   */
  async appendSamples(incoming: UserMessageSample[]): Promise<number> {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      const existingIds = new Set(store.samples.map((s) => s.id));
      const added: UserMessageSample[] = [];
      for (const sample of incoming) {
        if (!isSample(sample)) continue;
        if (existingIds.has(sample.id)) continue;
        existingIds.add(sample.id);
        added.push(sample);
      }
      if (added.length === 0) return 0;

      const merged = evictOverflow([...store.samples, ...added]);
      const now = Date.now();
      await this.writeStore({ ...store, version: 1, samples: merged, updatedAt: now });
      return added.length;
    });
  }

  /** 读取全部样本（保持文件内顺序） */
  async getSamples(): Promise<UserMessageSample[]> {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      return [...store.samples];
    });
  }

  /** 统计：条数 / 总字符 / 最近采集时间 */
  async getStats(): Promise<{ count: number; totalChars: number; lastCollectedAt?: number }> {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      const totalChars = store.samples.reduce((sum, s) => sum + s.charCount, 0);
      const lastCollectedAt = store.samples.reduce<number | undefined>(
        (max, s) => (max === undefined || s.collectedAt > max ? s.collectedAt : max),
        undefined
      );
      return { count: store.samples.length, totalChars, lastCollectedAt };
    });
  }

  /**
   * 清空样本库（文件不存在时静默）。
   * 注意：不是直接删除文件——必须保留 `backfilled` 标记，否则清除样本后
   * `isBackfilled()` 变回 false，下次启动会再触发一次历史回填，与用户「清除样本」的意图相反。
   */
  async clear(): Promise<void> {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      await this.writeStore({
        version: 1,
        samples: [],
        updatedAt: Date.now(),
        backfilled: store.backfilled === true,
      });
    });
  }

  /** 历史回填是否已执行（文件不存在视为 false） */
  async isBackfilled(): Promise<boolean> {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      return store.backfilled === true;
    });
  }

  /** 写入回填完成标记（保留既有样本） */
  async markBackfilled(): Promise<void> {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      await this.writeStore({ ...store, version: 1, backfilled: true, updatedAt: Date.now() });
    });
  }
}

let singleton: SampleStore | null = null;

/** 默认单例（baseDir = {userData}/data/humanStyle） */
export function getSampleStore(): SampleStore {
  if (!singleton) singleton = new SampleStore();
  return singleton;
}
