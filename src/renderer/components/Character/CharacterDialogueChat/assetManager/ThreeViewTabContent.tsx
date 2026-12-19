import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, message, Spin, Empty } from 'antd';
import { AppModal as Modal } from '../../../Common/AppModal';
import { UploadOutlined, DeleteOutlined, RobotOutlined } from '@ant-design/icons';
import ImageCropperModal from '../ImageCropperModal';
import { useAssetStore, type AssetType, type ThreeViewSlot } from '../../../../stores/assetStore';
import ImagePreviewModal from './ImagePreviewModal';
import AssetThumbnail from './AssetThumbnail';
import { THREE_VIEW_SLOTS } from './assetManagerModel';
import type { PreviewableImage } from './ImagePreviewModal';

interface ThreeViewTabContentProps {
  characterCardId: string;
  /** AI 生成入口，参数为槽位（Task 11 接入 AssetGenerateModal） */
  onAIGenerate?: (slot: ThreeViewSlot) => void;
  /** [2026-10-23] 三视图视角说明：Qwen 下不靠标签，改用自然语言描述角度（仅用于提示文案） */
  aiGenerateLabel?: string;
}

/**
 * 三视图 Tab 内容（Spec: add-asset-and-trait-management / Task 9.4）
 *
 * 三个固定槽位：正面（front）/ 侧面（side）/ 背面（back）
 * - 每个槽位独立展示：有图显示缩略图 + 删除按钮；无图显示占位 + 上传按钮 + AI 生成按钮
 * - 上传流程：ImageCropperModal → assetStore.saveAsset({assetType: 'three-view', assetId: slot, slot})
 * - 删除流程：assetStore.deleteAsset({assetType: 'three-view', assetId: slot})
 * - 三个槽位互不影响
 */
const ThreeViewTabContent: React.FC<ThreeViewTabContentProps> = ({
  characterCardId,
  onAIGenerate,
  aiGenerateLabel,
}) => {
  const imageCache = useAssetStore(s => s.imageCache);
  const loading = useAssetStore(s => s.loading);
  const loadAssets = useAssetStore(s => s.loadAssets);
  const saveAsset = useAssetStore(s => s.saveAsset);
  const deleteAsset = useAssetStore(s => s.deleteAsset);

  // store.error 单独订阅
  const storeError = useAssetStore((s) => s.error);

  const assetType: AssetType = 'three-view';

  // ====== 裁剪弹窗状态 ======
  const [cropperOpen, setCropperOpen] = useState<boolean>(false);
  const [cropperImageSrc, setCropperImageSrc] = useState<string | null>(null);
  /** 当前正在上传的槽位 */
  const [cropperTargetSlot, setCropperTargetSlot] = useState<ThreeViewSlot | null>(null);

  // ====== 全尺寸预览状态（Task 3：缩略图 hover 眼睛图标预览） ======
  // 支持上一张/下一张导航：previewIndex 跟踪当前预览位置，-1 = 关闭
  const [previewIndex, setPreviewIndex] = useState<number>(-1);

  // 隐藏的 file input ref（共享，每次点击时记录目标 slot）
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // ====== 打开 Tab 时加载三视图（顶层 AssetManagerModal 已统一加载，此处兜底） ======
  useEffect(() => {
    if (characterCardId) {
      loadAssets(characterCardId, assetType);
    }
  }, [characterCardId, loadAssets]);

  // ====== 重置裁剪状态 ======
  const resetCropperState = useCallback(() => {
    setCropperOpen(false);
    setCropperImageSrc(null);
    setCropperTargetSlot(null);
  }, []);

  // ====== 上传流程 ======
  const handleUploadClick = useCallback((slot: ThreeViewSlot) => {
    setCropperTargetSlot(slot);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  }, []);

  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result as string;
        setCropperImageSrc(dataUrl);
        setCropperOpen(true);
      };
      reader.onerror = () => {
        message.error('读取图片文件失败');
        resetCropperState();
      };
      reader.readAsDataURL(file);
    },
    [resetCropperState],
  );

  const handleCropperConfirm = useCallback(
    async (croppedDataUrl: string) => {
      if (!characterCardId || !cropperTargetSlot) {
        resetCropperState();
        return;
      }
      // assetId 直接使用 slot 名（'front'/'side'/'back'），保持三视图槽位固定
      // 保存时同时透传 slot 字段，供主进程 manifest 记录
      const result = await saveAsset({
        characterCardId,
        assetType,
        assetId: cropperTargetSlot,
        imageBase64: croppedDataUrl,
        slot: cropperTargetSlot,
      });
      if (result.success) {
        message.success('三视图已保存');
      } else {
        message.error(result.error || '保存三视图失败');
      }
      resetCropperState();
    },
    [characterCardId, cropperTargetSlot, assetType, saveAsset, resetCropperState],
  );

  const handleCropperCancel = useCallback(() => {
    resetCropperState();
  }, [resetCropperState]);

  // ====== 删除流程 ======
  const handleDeleteSlot = useCallback(
    (slot: ThreeViewSlot, label: string) => {
      Modal.confirm({
        title: '确认删除',
        content: `确定删除${label}视图？此操作不可撤销。`,
        okText: '删除',
        cancelText: '取消',
        okButtonProps: { danger: true },
        onOk: async () => {
          if (!characterCardId) return;
          const result = await deleteAsset({ characterCardId, assetType, assetId: slot });
          if (result.success) {
            message.success('三视图已删除');
          } else {
            message.error(result.error || '删除三视图失败');
          }
        },
      });
    },
    [characterCardId, assetType, deleteAsset],
  );

  // ====== AI 生成入口（Task 11 接入 AssetGenerateModal） ======
  const handleAIGenerate = useCallback(
    (slot: ThreeViewSlot) => {
      if (!characterCardId) {
        message.warning('请先选择角色卡');
        return;
      }
      onAIGenerate?.(slot);
    },
    [characterCardId, onAIGenerate],
  );

  // ====== 渲染 ======
  // 注：三视图通过固定 slot（front/side/back）直接查 imageCache，无需读 manifest
  const typeImageCache = imageCache[assetType] || {};
  const hasCharacter = !!characterCardId;

  // ====== 可预览图片列表（三视图 6 个槽位中已上传的图片：穿衣 3 + 裸体 3） ======
  const previewableImages = useMemo<PreviewableImage[]>(() => {
    return THREE_VIEW_SLOTS
      .map(({ slot, label }) => {
        const url = typeImageCache[slot];
        return url ? { url, label } : null;
      })
      .filter((item): item is PreviewableImage => item !== null);
  }, [typeImageCache]);

  const renderSlot = (slot: ThreeViewSlot, label: string) => {
    const dataUrl = typeImageCache[slot];
    const hasImage = !!dataUrl;

    return (
      <div
        key={slot}
        style={{
          border: '1px solid rgba(255, 255, 255, 0.1)',
          borderRadius: 8,
          padding: 12,
          background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.6))',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          alignItems: 'center',
          transition: 'border-color 0.2s',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.borderColor = 'var(--color-primary, #6366f1)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.1)';
        }}
      >
        <div
          style={{
            color: 'var(--text-primary, #e2e8f0)',
            fontSize: 14,
            fontWeight: 500,
            alignSelf: 'flex-start',
          }}
        >
          {label}
        </div>

        <AssetThumbnail
          previewUrl={hasImage ? dataUrl : undefined}
          dashed={!hasImage}
          onPreview={() => {
            const idx = previewableImages.findIndex((item) => item.url === dataUrl);
            if (idx >= 0) setPreviewIndex(idx);
          }}
        >
          {hasImage && dataUrl ? (
            <img
              src={dataUrl}
              alt={label}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            <span style={{ color: 'var(--text-tertiary, #6b7280)', fontSize: 12 }}>
              未上传
            </span>
          )}
        </AssetThumbnail>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Button
            size="small"
            type="primary"
            icon={<UploadOutlined />}
            onClick={() => handleUploadClick(slot)}
            disabled={!hasCharacter}
            style={{
              background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
              borderColor: 'transparent',
            }}
          >
            上传
          </Button>
          <Button
            size="small"
            icon={<RobotOutlined />}
            onClick={() => handleAIGenerate(slot)}
            disabled={!hasCharacter}
          >
            {aiGenerateLabel ?? 'AI 生成'}
          </Button>
          {hasImage && (
            <Button
              size="small"
              type="text"
              danger
              icon={<DeleteOutlined />}
              onClick={() => handleDeleteSlot(slot, label)}
            />
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* 顶部说明栏 */}
      <div
        style={{
          marginBottom: 16,
          padding: 12,
          background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.5))',
          borderRadius: 8,
          color: 'var(--text-secondary, #94a3b8)',
          fontSize: 13,
        }}
      >
        上传角色的三视图（正面/侧面/背面），用于 AI 生成时保持角色一致性。每个槽位独立上传与删除，互不影响。
      </div>

      {/* 错误横幅 */}
      {storeError && (
        <div
          style={{
            marginBottom: 12,
            padding: '8px 12px',
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            borderRadius: 6,
            color: '#fca5a5',
            fontSize: 12,
          }}
        >
          {storeError}
        </div>
      )}

      {!hasCharacter ? (
        <Empty description="未选择角色卡，无法管理三视图" />
      ) : loading ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
            padding: '40px 0',
          }}
        >
          <Spin size="large" />
          <span style={{ color: 'var(--text-secondary, #94a3b8)', fontSize: 13 }}>
            加载中...
          </span>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* 穿衣版三视图 */}
          <div>
            <div
              style={{
                fontSize: 14,
                fontWeight: 600,
                marginBottom: 8,
                color: 'var(--text-primary, #e2e8f0)',
                borderLeft: '3px solid var(--color-primary, #6366f1)',
                paddingLeft: 8,
              }}
            >
              穿衣版
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 12,
              }}
            >
              {THREE_VIEW_SLOTS.filter((s) => !s.nude).map(({ slot, label }) =>
                renderSlot(slot, label),
              )}
            </div>
          </div>
          {/* 裸体版三视图（生成时自动过滤上装/下装/内衣分类特征，配饰保留） */}
          <div>
            <div
              style={{
                fontSize: 14,
                fontWeight: 600,
                marginBottom: 8,
                color: 'var(--text-primary, #e2e8f0)',
                borderLeft: '3px solid #ec4899',
                paddingLeft: 8,
              }}
            >
              裸体版
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 400,
                  color: 'var(--text-secondary, #94a3b8)',
                  marginLeft: 8,
                }}
              >
                生成时自动过滤上装/下装/内衣分类特征（配饰保留）
              </span>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 12,
              }}
            >
              {THREE_VIEW_SLOTS.filter((s) => s.nude).map(({ slot, label }) =>
                renderSlot(slot, label),
              )}
            </div>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleFileInputChange}
      />

      <ImageCropperModal
        open={cropperOpen}
        imageSrc={cropperImageSrc}
        onConfirm={handleCropperConfirm}
        onCancel={handleCropperCancel}
      />

      {/* 全尺寸预览弹窗（支持上一张/下一张导航） */}
      <ImagePreviewModal
        images={previewableImages}
        index={previewIndex}
        onChange={setPreviewIndex}
      />
    </>
  );
};

export default ThreeViewTabContent;
