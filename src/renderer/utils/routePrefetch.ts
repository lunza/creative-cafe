/**
 * [2026-11-10] 路由组件空闲预取（性能）
 *
 * 问题：路由组件用 React.lazy 做代码分割后，**首次**进入某页面才去下载/解析它的 chunk。
 * 实测打包版冷进入 `settings` 比再次进入多约 100ms、`character` 多约 110ms；
 * dev 模式下更明显（Vite 按需 transform，冷进入 1.4~4s）。
 *
 * 方案：首屏可交互之后，用 requestIdleCallback 逐个预取其余路由的 chunk。
 * 只做「提前 import」，不挂载组件、不改变任何页面行为；用户点到该页时 chunk 已在内存里。
 *
 * 约束：
 * - 一次只预取一个，避免和用户操作抢主线程 / 网络；
 * - 页面不可见（最小化/后台）时跳过本次，等下次空闲；
 * - 幂等：重复调用不会重复预取；返回取消函数；
 * - 生产构建同样生效（这里预取的是真实 chunk）。
 *
 * [2026-12-06] dev 模式禁用：
 *  - Vite 按需 transform，预取会触发 11 个页面的完整编译（每个 1.4~4s），
 *    启动后 1.2s 就开始排队，用户第一次点任何菜单都在等 Vite 编译 → 「哪个功能都慢」。
 *  - 生产构建 chunk 已在磁盘且可并行下载，预取仍有收益，故只关 dev。
 */
import { perfStart } from './perfTrace';

const IS_DEV_BUILD: boolean = (() => {
  try {
    return (import.meta as any).env?.DEV === true;
  } catch {
    return false;
  }
})();

/** 是否应该启用路由预取：dev 下关闭，生产启用（可单测） */
export function shouldStartRoutePrefetch(isDev: boolean = IS_DEV_BUILD): boolean {
  return !isDev;
}

type Loader = () => Promise<unknown>;

interface PrefetchOptions {
  /** 首屏后延迟多久开始，默认 1200ms（让首屏的图片/数据先跑完） */
  delayMs?: number;
  /** 两个 chunk 之间的间隔，默认 250ms */
  gapMs?: number;
}

let started = false;
let cancelled = false;

/** 空闲回调：优先 requestIdleCallback，降级 setTimeout */
function onIdle(cb: () => void, timeoutMs: number): void {
  const ric = (window as any).requestIdleCallback as
    | ((fn: () => void, opts?: { timeout: number }) => number)
    | undefined;
  if (typeof ric === 'function') {
    ric(cb, { timeout: timeoutMs });
    return;
  }
  window.setTimeout(cb, timeoutMs);
}

/**
 * 启动空闲预取。重复调用为空操作。
 * @returns 取消函数（组件卸载/登出时可用）
 */
export function startRoutePrefetch(loaders: Loader[], options: PrefetchOptions = {}): () => void {
  // [2026-12-06] dev 下预取会把 Vite 编译队列打满，直接跳过
  if (!shouldStartRoutePrefetch()) return () => {};
  if (started) return () => {};
  started = true;
  const { delayMs = 1200, gapMs = 250 } = options;

  const queue = [...loaders];
  let cancelledLocal = false;
  cancelled = false;

  const step = () => {
    if (cancelledLocal || cancelled) return;
    const loader = queue.shift();
    if (!loader) return;
    if (document.hidden) {
      // 窗口在后台时不做，避免用户切换回来时正好撞上预取
      onIdle(step, 2000);
      return;
    }
    const end = perfStart('prefetch:chunk');
    Promise.resolve()
      .then(loader)
      .then(() => end({ ok: 1 }))
      .catch(() => end({ error: 1 }))
      .finally(() => {
        if (cancelledLocal || cancelled) return;
        window.setTimeout(() => onIdle(step, 2000), gapMs);
      });
  };

  window.setTimeout(() => onIdle(step, 3000), delayMs);

  return () => {
    cancelledLocal = true;
  };
}
