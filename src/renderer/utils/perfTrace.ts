/**
 * [2026-11-10] 非 AI 功能性能埋点（启动 / 页面切换 / 数据加载）
 *
 * 目的：把「页面手感」这种主观指标变成可对比的毫秒数字。v1.22.1 的性能治理
 * 只做到静态验证，CODE_WIKI §55 明确留了「建议在 page:enter 处加 time mark」
 * 的待办；本模块即该待办的落地。
 *
 * 设计约束：
 * 1. **生产零开销**：非 dev 构建下所有函数立即 return，不打 mark、不注册 observer；
 * 2. **单行结构化日志**：统一前缀 `[perf]`，主进程会把这些行转发到终端日志，
 *    便于用脚本解析出 P50/P95；
 * 3. **不引入依赖**：纯 Performance API。
 *
 * 日志格式：`[perf] <事件名> <自起点毫秒>ms key=value ...`
 * 启动类事件额外带 `t=<epochMs>`，供外部脚本换算「进程启动 → 首屏」总时长。
 */

// ---------------------------------------------------------------------------
// dev 守卫
// ---------------------------------------------------------------------------

/**
 * 埋点生效判定：
 * - dev 构建恒开（开发时就能看到数字）；
 * - 发布构建默认关闭；只有显式 `VITE_PERF_TRACE=1 npm run build` 的「测量构建」才开启，
 *   这样性能对比可以用打包产物做，而交付给用户的正式包依旧零开销。
 */
const IS_DEV: boolean = (() => {
  try {
    const env = (import.meta as any).env ?? {};
    return env.DEV === true || env.VITE_PERF_TRACE === '1';
  } catch {
    return false;
  }
})();

/** Performance API 可用性守卫（理论上渲染进程恒可用，防止极端环境报错） */
const HAS_PERF = typeof performance !== 'undefined' && typeof performance.now === 'function';

/** 埋点总开关：非 dev 直接短路，生产构建下本模块所有函数为空操作 */
export const PERF_ENABLED: boolean = IS_DEV && HAS_PERF;

function now(): number {
  return HAS_PERF ? performance.now() : Date.now();
}

/** 当前时间戳（epoch 毫秒），用于跨进程对齐启动耗时 */
function epochNow(): number {
  if (HAS_PERF && typeof performance.timeOrigin === 'number') {
    return Math.round(performance.timeOrigin + performance.now());
  }
  return Date.now();
}

// ---------------------------------------------------------------------------
// 底层输出
// ---------------------------------------------------------------------------

function emit(name: string, ms: number, meta?: Record<string, string | number | boolean>): void {
  if (!PERF_ENABLED) return;
  let tail = '';
  if (meta) {
    for (const key of Object.keys(meta)) {
      tail += ` ${key}=${meta[key]}`;
    }
  }
  // 用 console.log 而非 console.debug：Electron 默认日志级别下 debug 可能被过滤
  console.log(`[perf] ${name} ${Math.round(ms)}ms${tail}`);
}

// ---------------------------------------------------------------------------
// 启动阶段：自渲染进程脚本开始执行起算
// ---------------------------------------------------------------------------

const bootT0 = now();

/**
 * 记录一个启动阶段（相对本模块首次求值时刻）。
 * 带 `t=<epochMs>`，外部脚本可用「首屏 t − electron 进程启动 epoch」得到真实总启动耗时。
 */
export function perfBoot(name: string, meta?: Record<string, string | number | boolean>): void {
  if (!PERF_ENABLED) return;
  emit(`boot:${name}`, now() - bootT0, { ...meta, t: epochNow() });
}

// ---------------------------------------------------------------------------
// 通用区间：开始 → 结束（只报一次）
// ---------------------------------------------------------------------------

export interface PerfSpanEnd {
  (meta?: Record<string, string | number | boolean>): void;
}

/**
 * 开始一个命名区间，返回结束函数。
 * 用于数据加载、IPC 往返等一次性耗时统计。
 *
 * @example
 *   const end = perfStart('data:characters');
 *   try { ... } finally { end({ count: n }); }
 */
export function perfStart(name: string): PerfSpanEnd {
  if (!PERF_ENABLED) return () => {};
  const t0 = now();
  let done = false;
  return (meta?: Record<string, string | number | boolean>) => {
    if (done) return;
    done = true;
    emit(name, now() - t0, meta);
  };
}

// ---------------------------------------------------------------------------
// 页面切换：点菜单 → 新页面挂载 → 首帧绘制
// ---------------------------------------------------------------------------

/**
 * 切页计时表：tab -> 起点。
 * [2026-11-10] 早期实现用「单一全局 routeKey」，当 A 页懒加载尚未完成就切到 B 页时，
 * A 的挂载会被记到 B 名下（实测「角色卡」首进 >2s 时出现归属错位）。
 * 改为按 tab 独立计时后，每个 tab 的起点与阶段严格对应。
 */
const routeStarts = new Map<string, number>();

/** 页面切换起点：在 setActiveTab 里调用（真正的「用户点了菜单」时刻） */
export function perfRouteStart(tab: string): void {
  if (!PERF_ENABLED) return;
  if (routeStarts.size > 24) routeStarts.clear();
  routeStarts.set(tab, now());
}

/**
 * 页面切换阶段打点（相对该 tab 的点击时刻）。
 * - `swap`：PageTransition 真正把旧页面换成新页面的时刻（此时动画退场已结束）
 * - `mount`：新页面组件（懒加载 chunk 已就绪）首次挂载
 * - `paint`：其上屏首帧已绘制（双 rAF）
 * 该 tab 没有记录起点时跳过（例如首屏直接渲染），避免输出误导性的大数字。
 */
export function perfRoutePhase(
  phase: 'swap' | 'mount' | 'paint',
  tab: string,
  meta?: Record<string, string | number | boolean>
): void {
  if (!PERF_ENABLED) return;
  const t0 = routeStarts.get(tab);
  if (t0 === undefined) return;
  emit(`route:${phase}`, now() - t0, { tab, ...meta });
  if (phase === 'paint') routeStarts.delete(tab);
}

// ---------------------------------------------------------------------------
// 长任务观察：定位主线程阻塞（>120ms 才报，过滤噪声）
// ---------------------------------------------------------------------------

let longTaskObserver: PerformanceObserver | null = null;

/**
 * 注册长任务观察者（幂等）。超过 120ms 的主线程任务会打一行 `[perf] longtask`，
 * 这是「切页卡顿 / 数据加载时界面冻结」最直接的证据。
 */
export function perfObserveLongTasks(): void {
  if (!PERF_ENABLED || longTaskObserver) return;
  if (typeof PerformanceObserver === 'undefined') return;
  try {
    longTaskObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const duration = Math.round(entry.duration);
        if (duration < 120) continue;
        console.log(`[perf] longtask ${duration}ms start=${Math.round(entry.startTime)}ms`);
      }
    });
    longTaskObserver.observe({ entryTypes: ['longtask'] });
  } catch {
    // 宿主不支持 longtask 时静默降级
    longTaskObserver = null;
  }
}
