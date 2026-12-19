import React from 'react';
import { Button } from 'antd';
import { AppModal as Modal } from '../../../Common/AppModal';
import { LeftOutlined, RightOutlined } from '@ant-design/icons';

export interface PreviewableImage {
  url: string;
  label: string;
}

interface ImagePreviewModalProps {
  /** 可预览的图片列表（按显示顺序） */
  images: PreviewableImage[];
  /** 当前预览索引（-1 = 关闭） */
  index: number;
  /** 索引变更回调（传入 -1 表示关闭） */
  onChange: (index: number) => void;
}

/**
 * 全尺寸图片预览弹窗（支持上一张/下一张导航）。
 *
 * 左右两侧显示 `<` / `>` 圆形按钮，多张时底部显示「标签（X / Y）」计数器。
 * 用于 ExpressionTabContent / AssetGridTabContent / ThreeViewTabContent 的图片预览。
 */
const ImagePreviewModal: React.FC<ImagePreviewModalProps> = ({
  images,
  index,
  onChange,
}) => {
  const open = index >= 0 && index < images.length;
  const current = open ? images[index] : null;

  return (
    <Modal
      open={open}
      onCancel={() => onChange(-1)}
      footer={null}
      title={null}
      centered
      width="auto"
      style={{ maxWidth: '95vw', padding: 0 }}
      styles={{ body: { padding: 0 } }}
      closable
      destroyOnClose
    >
      {current && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
          }}
        >
          {/* 上一张按钮 */}
          <Button
            shape="circle"
            icon={<LeftOutlined />}
            disabled={index <= 0}
            onClick={() => onChange(Math.max(0, index - 1))}
            style={{ flexShrink: 0 }}
          />
          <div style={{ textAlign: 'center' }}>
            <img
              src={current.url}
              alt={current.label}
              style={{
                maxWidth: '85vw',
                maxHeight: '85vh',
                display: 'block',
                borderRadius: 8,
              }}
            />
            {/* 计数器 + 标签（仅多张时显示） */}
            {images.length > 1 && (
              <div
                style={{
                  marginTop: 8,
                  color: 'var(--text-secondary, #94a3b8)',
                  fontSize: 12,
                }}
              >
                {current.label}（{index + 1} / {images.length}）
              </div>
            )}
          </div>
          {/* 下一张按钮 */}
          <Button
            shape="circle"
            icon={<RightOutlined />}
            disabled={index >= images.length - 1}
            onClick={() => onChange(Math.min(images.length - 1, index + 1))}
            style={{ flexShrink: 0 }}
          />
        </div>
      )}
    </Modal>
  );
};

export default ImagePreviewModal;
