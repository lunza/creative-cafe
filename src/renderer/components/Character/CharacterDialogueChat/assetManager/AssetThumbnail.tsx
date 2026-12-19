/**
 * 素材缩略图容器（[2026-12-17] 去重：AssetCard / ThreeViewTabContent / ExpressionTabContent 共用）
 *
 * 统一圆角/占位背景、hover 高亮边框与「眼睛」全尺寸预览覆盖层；缩略图内容由 children 传入。
 */
import React from 'react';
import { Button, Tooltip } from 'antd';
import { EyeOutlined } from '@ant-design/icons';

interface AssetThumbnailProps {
  children: React.ReactNode;
  /** 有可预览大图时渲染 hover 覆盖层并响应点击 */
  previewUrl?: string;
  onPreview?: () => void;
  /** 宽高比：三视图 / 立绘为 3 / 4，表情为 1 / 1 */
  aspectRatio?: string;
  /** 无图占位时显示虚线边框 */
  dashed?: boolean;
}

const AssetThumbnail: React.FC<AssetThumbnailProps> = ({
  children,
  previewUrl,
  onPreview,
  aspectRatio = '3 / 4',
  dashed = false,
}) => (
  <div
    style={{
      position: 'relative',
      width: '100%',
      aspectRatio,
      borderRadius: 6,
      overflow: 'hidden',
      background: '#0f0f1a',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      border: dashed ? '1px dashed rgba(255, 255, 255, 0.15)' : 'none',
    }}
    onMouseEnter={(e) => {
      const overlay = e.currentTarget.querySelector('.thumbnail-hover-overlay') as HTMLElement;
      if (overlay) overlay.style.opacity = '1';
    }}
    onMouseLeave={(e) => {
      const overlay = e.currentTarget.querySelector('.thumbnail-hover-overlay') as HTMLElement;
      if (overlay) overlay.style.opacity = '0';
    }}
  >
    {children}
    {previewUrl && (
      <div
        className="thumbnail-hover-overlay"
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'rgba(0, 0, 0, 0.5)',
          opacity: 0,
          transition: 'opacity 0.25s ease',
          cursor: 'pointer',
        }}
        onClick={onPreview}
      >
        <Tooltip title="预览大图">
          <Button
            type="text"
            icon={<EyeOutlined style={{ fontSize: 22, color: '#fff' }} />}
            style={{ background: 'transparent' }}
          />
        </Tooltip>
      </div>
    )}
  </div>
);

export default AssetThumbnail;
