import React from 'react';
import { Button, Tooltip } from 'antd';
import { DeleteOutlined, SwapOutlined } from '@ant-design/icons';
import type { AssetType } from '../../../../stores/assetStore';
import { LazyImage } from '../../../Common/LazyImage';
import AssetThumbnail from './AssetThumbnail';

interface AssetCardProps {
  /** 素材 id（唯一 key） */
  assetId: string;
  /** 素材图片 data URL（未加载完成时为 undefined；用于 hover 预览全尺寸 + 设为角色卡图片） */
  dataUrl: string | undefined;
  /**
   * LazyImage 的 src（Task 6.1 集成）：
   * - 优先传「磁盘绝对路径」→ LazyImage 走 thumbnail:get IPC 取压缩缩略图（推荐）
   * - 路径解析中或不可用时传 dataUrl → LazyImage 检测 data: 前缀直接渲染（回退，不缩略图化）
   * - 空字符串 → 显示占位（等待 src 就绪）
   */
  imagePath: string;
  /** 素材类型（仅 'illustration' 显示「设为角色卡图片」按钮） */
  assetType: AssetType;
  /** 是否正处于「替换角色卡图片」loading（影响立绘 Tab 的 SwapOutlined 按钮 loading） */
  replacingCardImage: boolean;
  /** 点击缩略图 hover 眼睛图标 → 打开全尺寸预览 */
  onPreview: (dataUrl: string) => void;
  /** 删除按钮回调 */
  onDelete: (assetId: string) => void;
  /** 「设为角色卡图片」回调（仅 illustration Tab 传入） */
  onReplaceCardImage?: (dataUrl: string) => void;
}

/**
 * 单张素材卡片（立绘 / 一般图像通用）。
 *
 * 从原 AssetGridTabContent 的 inline .map() 回调抽取（SubTask 3.2 / Task 9.2）：
 * - React.memo 包装：父级 re-render 时仅当 props 浅比较不等才重渲染
 * - 所有 handler（onPreview / onDelete / onReplaceCardImage）由父级以 useCallback 稳定传入，
 *   dataUrl / replacingCardImage / imagePath 为基本类型，浅比较即可判定是否需要更新
 * - 网格缩略图改用 <LazyImage>（Task 6.1）：走 thumbnail:get IPC 取压缩缩略图，
 *   滚动进入视口时懒加载，替代原先直显全尺寸 dataUrl 的 <img>，缓解滚动卡顿。
 *   hover 眼睛预览 / 设为角色卡图片 仍使用全尺寸 dataUrl（不缩略图化）。
 * - 保留全部原有交互：hover 边框高亮、缩略图 hover 眼睛预览、删除按钮、立绘「设为角色卡图片」按钮
 */
const AssetCard = React.memo(
  ({
    assetId,
    dataUrl,
    imagePath,
    assetType,
    replacingCardImage,
    onPreview,
    onDelete,
    onReplaceCardImage,
  }: AssetCardProps) => {
    return (
      <div
        style={{
          border: '1px solid rgba(255, 255, 255, 0.1)',
          borderRadius: 8,
          padding: 8,
          background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.6))',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          transition: 'border-color 0.2s',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.borderColor = 'var(--color-primary, #6366f1)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.1)';
        }}
      >
        {/* 缩略图（LazyImage 走 thumbnail:get IPC 取压缩缩略图；hover 眼睛用全尺寸 dataUrl 预览） */}
        <AssetThumbnail
          previewUrl={dataUrl}
          onPreview={() => dataUrl && onPreview(dataUrl)}
        >
          <LazyImage src={imagePath} alt={assetId} size={256} />
        </AssetThumbnail>
        {/* 操作按钮区（Task 2：立绘增加「设为角色卡图片」按钮） */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            gap: 4,
            minHeight: 24,
          }}
        >
          {assetType === 'illustration' && dataUrl && onReplaceCardImage && (
            <Tooltip title="设为角色卡图片">
              <Button
                size="small"
                type="text"
                icon={<SwapOutlined />}
                onClick={() => onReplaceCardImage(dataUrl)}
                loading={replacingCardImage}
                style={{ color: 'var(--color-primary, #6366f1)' }}
              />
            </Tooltip>
          )}
          <Tooltip title="删除">
            <Button
              size="small"
              type="text"
              danger
              icon={<DeleteOutlined />}
              onClick={() => onDelete(assetId)}
            />
          </Tooltip>
        </div>
      </div>
    );
  },
);
AssetCard.displayName = 'AssetCard';

export default AssetCard;
