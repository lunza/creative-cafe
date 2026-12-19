import React, { useEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

/**
 * 启用虚拟化的素材数阈值。
 *
 * 低于此值走原 .map() 渲染路径（无虚拟化开销），与 VirtualizedMessageList 的
 * VIRTUALIZATION_THRESHOLD=50 对齐。50 张以下素材直接渲染无明显卡顿；
 * 超过 50 张时虚拟化收益显著（100+ 张滚动从 1-2s 降至 ≤100ms）。
 */
const ASSET_VIRTUALIZATION_THRESHOLD = 50;

/** 网格最小列宽（与原 minmax(160px, 1fr) 视觉一致） */
const ASSET_GRID_MIN_COLUMN_WIDTH = 160;

/** 网格列间距 / 行间距（与原 gap: 12 一致） */
const ASSET_GRID_GAP = 12;

/** 虚拟化 overscan 行数（可视区上下各缓冲 4 行，平滑滚动） */
const ASSET_GRID_OVERSCAN = 4;
// 注（Task 8.2 预加载决策 - 最小实现优先）：相邻行缩略图的预加载依赖 LazyImage 自身的
// IntersectionObserver rootMargin=200px 提前触发 thumbnail:get IPC，未额外做「投机性预取
// 下一 overscan 行」的 IPC 调用。原因：LazyImage 的 rootMargin 预加载已覆盖滚动方向的
// 提前加载需求，额外投机预取会增加 IPC 噪声与状态管理复杂度，收益有限。

/** 行高预估值（粗估：160px 宽卡 = 图片 213px + padding/按钮 ~47px ≈ 260px；measureElement 会校正实际值） */
const ASSET_GRID_ROW_ESTIMATE = 260;

/** 容器宽度未测量时的兜底列数（首帧使用，ResizeObserver 触发后立即重算） */
const ASSET_GRID_FALLBACK_COLUMNS = 3;

interface AssetVirtualGridProps {
  /** 素材 id 列表（按显示顺序） */
  assetIds: string[];
  /** 渲染单个卡片（接收 assetId，返回 ReactNode） */
  renderCard: (assetId: string) => React.ReactNode;
}

/**
 * 素材网格虚拟化容器（Spec: optimize-system-rendering-performance / Task 3）。
 *
 * 采用「行虚拟化 + 行内多列」模式（grid virtualization）：
 * - 根据滚动容器宽度计算列数 columns = floor((width+gap)/(minColWidth+gap))，至少 1 列
 *   （与原 CSS `repeat(auto-fill, minmax(160px, 1fr))` 视觉等价）
 * - 虚拟化器以「行」为单位：count = ceil(assetIds.length / columns)
 * - 每个虚拟行内用 CSS grid 排布 columns 张卡片
 * - estimateSize 粗估行高，measureElement 动态校正（卡宽随容器变化时高度自适应）；
 *   卡片高度由 aspectRatio: 3/4 决定，同一行内高度一致
 * - overscan=4 平滑滚动
 * - assetIds.length < ASSET_VIRTUALIZATION_THRESHOLD(50) 时回退为原 .map() 渲染
 *
 * 模式来源：src/renderer/components/Character/CharacterDialogueChat/VirtualizedMessageList.tsx
 * （@tanstack/react-virtual v3 动态高度虚拟化），改造为网格多列。
 *
 * 滚动容器：组件自身持有 overflowY:auto 的 div（maxHeight 限制视口高度），
 * 不依赖父级 Modal body 滚动，保证虚拟化器 getScrollElement 稳定可用。
 */
const AssetVirtualGrid: React.FC<AssetVirtualGridProps> = ({ assetIds, renderCard }) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);

  // 初始测量 + ResizeObserver 监听容器宽度变化（用于计算列数）
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const updateWidth = () => setContainerWidth(el.clientWidth);
    updateWidth(); // 首帧同步测量（useEffect 在 paint 后执行，下一帧修正为准确列数）
    if (typeof ResizeObserver === 'undefined') return; // SSR / 非浏览器环境降级
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 列数：容器未测量时用兜底值，测量后按宽度计算（与原 minmax(160px,1fr) 视觉一致）
  const columns = containerWidth === 0
    ? ASSET_GRID_FALLBACK_COLUMNS
    : Math.max(
        1,
        Math.floor((containerWidth + ASSET_GRID_GAP) / (ASSET_GRID_MIN_COLUMN_WIDTH + ASSET_GRID_GAP)),
      );

  // 行数：总素材数按列数上取整
  const rowCount = Math.ceil(assetIds.length / columns);

  const rowVirtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ASSET_GRID_ROW_ESTIMATE,
    overscan: ASSET_GRID_OVERSCAN,
    // 动态测量行高（卡宽随容器变化时自动校正）；Firefox 降级用 estimate（与 VirtualizedMessageList 一致）
    measureElement:
      typeof window !== 'undefined' && navigator.userAgent.indexOf('Firefox') === -1
        ? (element) => element.getBoundingClientRect().height
        : undefined,
  });

  const virtualItems = rowVirtualizer.getVirtualItems();
  const totalSize = rowVirtualizer.getTotalSize();

  // 阈值回退：< 50 张走原 .map() 路径（避免短列表虚拟化开销）
  if (assetIds.length < ASSET_VIRTUALIZATION_THRESHOLD) {
    return (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
          gap: ASSET_GRID_GAP,
        }}
      >
        {assetIds.map((id) => renderCard(id))}
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      className="asset-grid-scroll"
      style={{
        overflowY: 'auto',
        // 滚动容器最大高度：Modal 模式下 Modal body 自身有 maxHeight，
        // 此处给网格独立滚动区，预留 modal header(~55) + tab bar(~46) + toolbar(~80) + 间距，约 280px
        maxHeight: 'calc(100vh - 280px)',
        minHeight: 200,
        paddingRight: 4,
      }}
    >
      <div style={{ height: totalSize, width: '100%', position: 'relative' }}>
        {virtualItems.map((virtualItem) => {
          const startIndex = virtualItem.index * columns;
          const rowIds = assetIds.slice(startIndex, startIndex + columns);
          return (
            <div
              key={virtualItem.key}
              data-index={virtualItem.index}
              ref={rowVirtualizer.measureElement}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${virtualItem.start}px)`,
              }}
            >
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `repeat(${columns}, 1fr)`,
                  gap: ASSET_GRID_GAP,
                  // 行间距：每行底部留 gap，与原 grid gap 视觉一致
                  paddingBottom: ASSET_GRID_GAP,
                }}
              >
                {rowIds.map((id) => renderCard(id))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default AssetVirtualGrid;
