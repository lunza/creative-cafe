/**
 * [2026-11-10] 渲染层列表缓存（Redis 风格：cache-first + stale-while-revalidate）
 *
 * 动机：列表类数据（角色卡 / 用户人设 / 世界书……）当前是「每次进页面都重新走一遍
 * IPC + 主进程读盘 + 渲染层 setState」，即使数据几秒前刚拿过。用户要的是
 * 「第一次慢一点没关系，后面要快」——这正是 SWR 的语义：
 *
 *   - **命中缓存**：立刻把缓存数据交给 UI（同步、无 spinner），同时**后台回源**；
 *     回源完成后若数据有变化，再静默 setState 更新一次。
 *   - **未命中**：正常等待加载（首次进入的慢只发生在这一次）。
 *   - **写后失效**：调用方可在删除/导入/保存后 `invalidate()`，保证下一次读一定回源；
 *     即使忘了失效，后台回源也会在「一次 IPC 往返」内把 UI 纠正过来（自愈）。
 *   - **节流 + 去重**：`revalidateThrottleMs` 内不重复回源；并发调用共享同一个 in-flight Promise。
 *
 * 与「Redis」的对应关系：本模块 = 进程内缓存 + TTL 节流 + 主动失效；
 * 不引入常驻轮询，定时刷新由调用方（App 的可见性定时器）驱动，避免空转 IPC。
 */
import { perfStart } from './perfTrace';

export interface SwrCacheOptions<T> {
  /** 缓存名，仅用于日志定位 */
  name: string;
  /** 回源函数（真正的 IPC / 读盘） */
  loader: () => Promise<T>;
  /** 两次回源之间的最小间隔，默认 5000ms（防止切页抖动导致重复 IPC） */
  revalidateThrottleMs?: number;
  /** 判断「这次回源是否算失败」的钩子（默认永不失败） */
  isEmpty?: (data: T) => boolean;
}

export interface SwrLoadOptions {
  /** true = 跳过缓存直接回源并等待结果（用于手动刷新 / 写后立即读） */
  force?: boolean;
}

export class SwrCache<T> {
  private data: T | null = null;
  private updatedAt = 0;
  private lastRevalidateAt = 0;
  private inFlight: Promise<T> | null = null;
  private readonly name: string;
  private readonly loader: () => Promise<T>;
  private readonly throttleMs: number;

  constructor(options: SwrCacheOptions<T>) {
    this.name = options.name;
    this.loader = options.loader;
    this.throttleMs = options.revalidateThrottleMs ?? 5000;
  }

  /** 只读快照：有缓存就返回，绝不触发 IO */
  peek(): T | null {
    return this.data;
  }

  hasData(): boolean {
    return this.data !== null;
  }

  /** 缓存写入时间（epoch ms），0 表示从未成功回源 */
  get updatedAtMs(): number {
    return this.updatedAt;
  }

  /** 主动失效（删除/导入/保存等写操作后调用） */
  invalidate(): void {
    this.data = null;
    this.updatedAt = 0;
    this.lastRevalidateAt = 0;
  }

  /**
   * 读取：命中缓存立即返回 + 后台回源；未命中则等待回源。
   * `force` 会跳过缓存并等待最新结果。
   */
  async load(options: SwrLoadOptions = {}): Promise<T> {
    const force = options.force === true;

    if (!force && this.data !== null) {
      // cache-first：先把已有数据给出去，回源放到后台
      void this.revalidate().catch(() => {});
      return this.data;
    }

    return this.fetchNow();
  }

  /**
   * 后台回源（带节流 + 去重）。返回最新数据；被节流跳过时返回 null。
   * 定时刷新与 cache-first 都走这里。
   */
  async revalidate(): Promise<T | null> {
    if (this.data === null) {
      // 没缓存时不做「后台」回源，交给 load() 的同步路径，避免重复请求
      return null;
    }
    const now = Date.now();
    if (now - this.lastRevalidateAt < this.throttleMs) return null;
    if (this.inFlight) return null;

    this.lastRevalidateAt = now;
    try {
      const fresh = await this.fetchNow();
      return fresh;
    } catch {
      // 后台回源失败不影响已有缓存（旧数据继续可用），失败留待下次重试
      return null;
    }
  }

  private fetchNow(): Promise<T> {
    if (this.inFlight) return this.inFlight;
    const end = perfStart(`swr:${this.name}:fetch`);
    this.inFlight = this.loader()
      .then((data) => {
        this.data = data;
        this.updatedAt = Date.now();
        this.lastRevalidateAt = this.updatedAt;
        end({ ok: 1 });
        return data;
      })
      .catch((error) => {
        end({ error: 1 });
        throw error;
      })
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }
}

export function createSwrCache<T>(options: SwrCacheOptions<T>): SwrCache<T> {
  return new SwrCache<T>(options);
}
