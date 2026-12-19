import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, message, Spin, Empty } from 'antd';
import { AppModal as Modal } from '../../../Common/AppModal';
import { UploadOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { buildManualAssetUpload, type ManualUploadAssetType } from '../assetUploadPayload';
import { useAssetStore } from '../../../../stores/assetStore';
import { invalidateCharacterImageCache } from '../../utils/characterThumbnailCache';
import ImagePreviewModal from './ImagePreviewModal';
import AssetCard from './AssetCard';
import AssetVirtualGrid from './AssetVirtualGrid';
import type { PreviewableImage } from './ImagePreviewModal';

interface AssetGridTabContentProps {
  characterCardId: string;
  /**
   * [2026-10-23] 收窄为 `ManualUploadAssetType`（'illustration' | 'general'）：
   * 本组件只服务这两个 Tab，且上传**不裁剪**（见 assetUploadPayload）。
   * 用宽类型会造成「三视图/表情也能传进来但走错流程」的错觉，故在类型层面排除。
   */
  assetType: ManualUploadAssetType;
  /** Tab 显示名称（如「角色立绘」「一般图像」），用于空状态文案与提示 */
  tabLabel: string;
  /** assetId 前缀（如 'ill' / 'gen'），用于生成唯一 id */
  idPrefix: string;
  /** AI 生成入口（Task 11 接入 AssetGenerateModal） */
  onAIGenerate?: () => void;
  /** [2026-10-23] AI 生成按钮文案（按引擎切换：标签控制 / 自然语言描述） */
  aiGenerateLabel?: string;
  /**
   * 角色卡图片替换回调（仅 illustration Tab 使用）。
   * 用户点击「设为角色卡图片」并确认后，通过此回调通知父组件（CharacterEditModal）
   * 更新 uploadedImage 预览，避免编辑弹窗中显示旧图片。
   * 参数为新图片的 data URL（含 data:image/png;base64, 前缀）。
   */
  onCardImageReplaced?: (newImageDataUrl: string) => void;
}

/**
 * 素材网格 Tab 内容（Spec: add-asset-and-trait-management / Task 9.3）
 *
 * 用于「角色立绘」「一般图像」两个 Tab。
 * - 素材网格：从 assetStore.manifests[assetType] 读取 assets，展示缩略图
 *   （从 imageCache[assetType][assetId] 读取 data URL）
 * - 上传按钮：file input → FileReader → assetStore.saveAsset
 *   **不裁剪、不缩放**（[2026-10-23] 用户要求：保留原始构图与分辨率，
 *   因为这两个 Tab 的图片会作为 Qwen 原生参考图 / SDXL 角色参照使用）
 *   - assetId 生成：`{idPrefix}_{Date.now()}_{random}`
 * - 删除按钮：Modal.confirm → assetStore.deleteAsset
 * - AI 生成按钮：placeholder（Task 11 接入 AssetGenerateModal）
 * - 空状态：显示「尚未上传{tabLabel}」+ 上传按钮
 *
 * assetType 参数化：立绘 Tab 传 'illustration'，一般图像 Tab 传 'general'
 */
const AssetGridTabContent: React.FC<AssetGridTabContentProps> = ({
  characterCardId,
  assetType,
  tabLabel,
  idPrefix,
  onAIGenerate,
  aiGenerateLabel,
  onCardImageReplaced,
}) => {
  // TODO(perf): 整体订阅，待拆分为 selector（6 字段，>5 暂缓）
  const {
    manifests,
    imageCache,
    loading,
    loadAssets,
    saveAsset,
    deleteAsset,
  } = useAssetStore();

  // store.error 单独订阅，用于渲染 inline 错误横幅
  const storeError = useAssetStore((s) => s.error);

  // ====== [2026-10-23] 裁剪弹窗状态已移除 ======
  // 立绘 / 一般图像上传不再裁剪（保留原始构图与分辨率，见 saveUploadedImage 注释）。
  // 表情（ExpressionTabContent）与三视图（ThreeViewTabContent）仍保留各自的裁剪流程：
  // 它们对 1:1 方形有实际需求（头像是方形槽位 / 三视图要求同尺寸对照）。

  // ====== 全尺寸预览状态（Task 3：缩略图 hover 眼睛图标预览） ======
  // 支持上一张/下一张导航：previewIndex 跟踪当前预览位置，-1 = 关闭
  const [previewIndex, setPreviewIndex] = useState<number>(-1);

  // ====== 角色卡图片替换状态（Task 2：立绘替换角色卡原图） ======
  const [replacingCardImage, setReplacingCardImage] = useState<boolean>(false);

  // 隐藏的 file input ref
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // ====== 数据计算（提前到 handlers 之前，因 handlePreview 依赖 previewableImages） ======
  const manifest = manifests[assetType];
  const typeImageCache = imageCache[assetType] || {};
  const assetIds = manifest ? Object.keys(manifest.assets) : [];

  // ====== 可预览图片列表（当前 assetType 下所有已上传的素材，按 assetIds 顺序） ======
  const previewableImages = useMemo<PreviewableImage[]>(() => {
    return assetIds
      .map((id, i) => {
        const url = typeImageCache[id];
        return url ? { url, label: `${tabLabel} ${i + 1}` } : null;
      })
      .filter((item): item is PreviewableImage => item !== null);
  }, [assetIds, typeImageCache, tabLabel]);

  // ====== 打开 Tab 时加载素材（顶层 AssetManagerModal 已统一加载，此处兜底） ======
  useEffect(() => {
    if (characterCardId) {
      loadAssets(characterCardId, assetType);
    }
  }, [characterCardId, assetType, loadAssets]);

  // ====== 解析素材磁盘绝对路径（Task 6.1 / 8.1 集成） ======
  // assetStore 仅缓存 dataUrl（CSP 兼容设计，不存磁盘路径），但 LazyImage 需要磁盘路径
  // 才能走 thumbnail:get IPC 取压缩缩略图。此处通过已有的 asset.getImagePath IPC 重新解析
  // （仅路径构造 + existsSync，无文件读取，开销极低），结果缓存到本地 state。
  // getImagePath 与 assetStore.loadAssets 内部的调用存在冗余，但该 IPC 为纯路径操作，
  // 且仅 assetIds 变化时触发一次（并行），可接受；不可修改 assetStore（Task 6 约束）。
  const [imagePaths, setImagePaths] = useState<Record<string, string>>({});
  const [pathsResolved, setPathsResolved] = useState(false);
  // assetIds 每次 render 都是新数组引用（Object.keys），用 join 串作稳定依赖键
  const assetIdsKey = assetIds.join('\n');
  useEffect(() => {
    let cancelled = false;
    setPathsResolved(false);
    if (!characterCardId || assetIds.length === 0) {
      setImagePaths({});
      setPathsResolved(true);
      return;
    }
    (async () => {
      const entries = await Promise.all(
        assetIds.map(async (id) => {
          try {
            const r = await window.electronAPI.asset.getImagePath({
              characterCardId,
              assetType,
              assetId: id,
            });
            return [id, r?.success && r.imagePath ? r.imagePath : ''] as const;
          } catch {
            return [id, ''] as const;
          }
        }),
      );
      if (cancelled) return;
      const map: Record<string, string> = {};
      for (const [id, p] of entries) {
        if (p) map[id] = p;
      }
      setImagePaths(map);
      setPathsResolved(true);
    })();
    return () => {
      cancelled = true;
    };
    // 依赖 assetIdsKey（稳定串）+ characterCardId + assetType；assetIds 不直接入依赖避免每 render 触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [characterCardId, assetType, assetIdsKey]);

  // ====== 上传流程 ======
  const handleUploadClick = useCallback(() => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  }, []);

  /**
   * 保存一张手动上传的素材（**不裁剪、不缩放、不转码**）。
   *
   * [2026-10-23] 用户要求：「手动上传一般图像和角色立绘时，改为不进行裁剪，
   * 此条同时适用于素材管理，以及 qwen 和 sdxl 系列的图片参考。」
   *
   * 改造前这里是 `FileReader → ImageCropperModal → saveAsset`，裁剪弹窗有两个副作用：
   *  1. `aspect={1}` 强制**方形裁剪** —— 全身立绘被裁掉头/脚，构图信息直接丢失；
   *  2. `MAX_LONG_SIDE = 512` 把长边**压缩到 512px** —— 而 Qwen 参考图编码用的是
   *     `QWEN21_REFERENCE_MAX_DIM = 1024`，等于参考图长期只有一半分辨率（细节白丢）。
   *
   * 这两点对本 Tab 的两个素材类型（illustration 立绘 / general 一般图像）都是纯损失：
   * 它们不是头像，不需要方形；而且要作为 Qwen 原生参考图 / SDXL 角色参照使用，
   * 保留原始构图与分辨率才有意义。
   *
   * 因此现在直接使用 FileReader 产出的原始 data URL —— PNG 字节原样落盘，
   * 由 `assetService.saveAsset` 直接 `fs.writeFile`，不做任何像素处理。
   */
  const saveUploadedImage = useCallback(
    async (dataUrl: string) => {
      if (!characterCardId) return;
      // [2026-10-23] 载荷构建抽到 assetUploadPayload（契约：dataUrl 逐字透传，不裁剪/不缩放）
      const payload = buildManualAssetUpload({
        characterCardId,
        assetType,
        idPrefix,
        dataUrl,
      });
      if ('error' in payload) {
        message.error(payload.error);
        return;
      }
      const result = await saveAsset({
        characterCardId,
        assetType,
        assetId: payload.assetId,
        imageBase64: payload.imageBase64,
      });
      if (result.success) {
        message.success(`${tabLabel}已保存（保留原始尺寸与构图）`);
      } else {
        message.error(result.error || `保存${tabLabel}失败`);
      }
    },
    [characterCardId, assetType, idPrefix, tabLabel, saveAsset],
  );

  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result as string;
        // 不经过裁剪弹窗，原图直接入库
        void saveUploadedImage(dataUrl);
      };
      reader.onerror = () => {
        message.error('读取图片文件失败');
      };
      reader.readAsDataURL(file);
    },
    [saveUploadedImage],
  );

  // ====== 删除流程 ======
  const handleDeleteAsset = useCallback(
    (assetId: string) => {
      Modal.confirm({
        title: '确认删除',
        content: `确定删除该${tabLabel}？此操作不可撤销。`,
        okText: '删除',
        cancelText: '取消',
        okButtonProps: { danger: true },
        onOk: async () => {
          if (!characterCardId) return;
          const result = await deleteAsset({ characterCardId, assetType, assetId });
          if (result.success) {
            message.success(`${tabLabel}已删除`);
          } else {
            message.error(result.error || `删除${tabLabel}失败`);
          }
        },
      });
    },
    [characterCardId, assetType, tabLabel, deleteAsset],
  );

  // ====== 全尺寸预览（Task 3：缩略图 hover 眼睛图标 → 点击打开预览 Modal） ======
  // 支持上一张/下一张：通过 URL 在 previewableImages 中查找索引
  const handlePreview = useCallback(
    (dataUrl: string) => {
      const idx = previewableImages.findIndex((item) => item.url === dataUrl);
      if (idx >= 0) setPreviewIndex(idx);
    },
    [previewableImages],
  );

  // ====== 角色卡图片替换（Task 2：立绘设为角色卡原图） ======
  // 【重点标记 - 确认机制防误操作】
  // 流程：Modal.confirm 警告 → 读取角色卡 JSON → 剥离 data URI 前缀 →
  //       createFromImage 重建 PNG（新图 + 原 JSON）→ 失效缓存 → 回调父组件
  const handleReplaceCardImage = useCallback(
    (dataUrl: string) => {
      if (!characterCardId) {
        message.warning('未指定角色卡');
        return;
      }

      Modal.confirm({
        title: '设为角色卡图片',
        content:
          '将使用此立绘替换角色卡的原始图片（PNG 载体）。角色卡的角色数据（描述、个性等）会保留不变，仅替换基底图片。此操作不可撤销，确定继续？',
        okText: '确认替换',
        cancelText: '取消',
        okButtonProps: { danger: true },
        onOk: async () => {
          setReplacingCardImage(true);
          try {
            // 1. 读取角色卡当前 JSON 内容（保留元数据，仅替换图片载体）
            const content = await window.electronAPI.character.read(characterCardId);
            if (!content) {
              message.error('读取角色卡数据失败');
              return;
            }

            // 2. 剥离 data URI 前缀，提取纯 base64
            const commaIndex = dataUrl.indexOf(',');
            if (commaIndex === -1) {
              message.error('图片数据格式错误');
              return;
            }
            const base64String = dataUrl.substring(commaIndex + 1);

            // 3. 调用 createFromImage 重建 PNG（新图片 + 原 JSON 元数据）
            const result = await window.electronAPI.character.createFromImage(
              characterCardId,
              base64String,
              content,
            );

            if (!result?.success) {
              message.error(result?.error || '替换角色卡图片失败');
              return;
            }

            // 4. 失效缩略图/头像缓存，使各处显示新图片
            invalidateCharacterImageCache(characterCardId);

            // 5. 回调父组件更新预览（CharacterEditModal 的 uploadedImage）
            onCardImageReplaced?.(dataUrl);

            message.success('角色卡图片已替换');
          } catch (e) {
            console.error('[AssetGridTabContent] replaceCardImage error:', e);
            message.error(e instanceof Error ? e.message : '替换角色卡图片失败');
          } finally {
            setReplacingCardImage(false);
          }
        },
      });
    },
    [characterCardId, onCardImageReplaced],
  );

  // ====== AI 生成入口（Task 11 接入 AssetGenerateModal） ======
  const handleAIGenerate = useCallback(() => {
    if (!characterCardId) {
      message.warning('请先选择角色卡');
      return;
    }
    onAIGenerate?.();
  }, [characterCardId, onAIGenerate]);

  // ====== 单张卡片渲染（SubTask 3.2：useCallback 稳定引用，配合 AssetCard React.memo） ======
  // 依赖 typeImageCache（图片加载完成后 dataUrl 变化需重渲染对应卡片）、replacingCardImage（loading 状态）、
  // 以及 useCallback 稳定的 handler（handlePreview / handleDeleteAsset / handleReplaceCardImage）。
  // AssetCard 内部 React.memo 浅比较 props，仅 dataUrl / replacingCardImage / imagePath 变化时才重渲染对应卡片。
  //
  // imagePath（LazyImage 的 src）取值优先级（Task 6.1）：
  //   1. imagePaths[assetId] —— 已解析的磁盘绝对路径 → LazyImage 走 thumbnail:get IPC（推荐，缩略图化）
  //   2. pathsResolved && dataUrl —— 路径解析完成但未拿到（文件缺失等）且有 dataUrl → 回退为 dataUrl
  //      LazyImage 检测 data: 前缀后直接渲染（不缩略图化，dataUrl-only 回退场景）
  //   3. 路径解析中（!pathsResolved）且有 dataUrl —— 为避免「先全尺寸再缩略图」闪烁，传空串显示占位
  //   4. 其余 —— 空串（占位）
  // 滚动时路径已解析，命中分支 1 走缩略图；仅首次进入 Tab 可能短暂占位。
  const renderCard = useCallback(
    (assetId: string) => {
      const dataUrl = typeImageCache[assetId];
      const resolvedPath = imagePaths[assetId];
      const imagePath =
        resolvedPath ||
        (pathsResolved && dataUrl ? dataUrl : '');
      return (
        <AssetCard
          key={assetId}
          assetId={assetId}
          dataUrl={dataUrl}
          imagePath={imagePath}
          assetType={assetType}
          replacingCardImage={replacingCardImage}
          onPreview={handlePreview}
          onDelete={handleDeleteAsset}
          onReplaceCardImage={assetType === 'illustration' ? handleReplaceCardImage : undefined}
        />
      );
    },
    [
      typeImageCache,
      assetType,
      replacingCardImage,
      imagePaths,
      pathsResolved,
      handlePreview,
      handleDeleteAsset,
      handleReplaceCardImage,
    ],
  );

  // ====== 渲染 ======
  const hasCharacter = !!characterCardId;

  return (
    <>
      {/* 顶部工具栏 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          marginBottom: 16,
          padding: 12,
          background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.5))',
          borderRadius: 8,
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: 'var(--text-primary, #e2e8f0)', fontSize: 13 }}>
            管理角色的{tabLabel}素材，可上传本地图片或使用 AI 生成。
          </div>
          <div style={{ color: 'var(--text-secondary, #94a3b8)', fontSize: 11, marginTop: 2 }}>
            已上传 {assetIds.length} 张{tabLabel}。
          </div>
        </div>

        <Button
          type="primary"
          icon={<UploadOutlined />}
          onClick={handleUploadClick}
          disabled={!hasCharacter}
          style={{
            background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
            borderColor: 'transparent',
          }}
        >
          上传{tabLabel}
        </Button>

        <Button
          type="primary"
          icon={<ThunderboltOutlined />}
          onClick={handleAIGenerate}
          disabled={!hasCharacter}
        >
          {aiGenerateLabel ?? `AI 生成${tabLabel}`}
        </Button>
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

      {/* 主体内容 */}
      {!hasCharacter ? (
        <Empty description="未选择角色卡，无法管理素材" />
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
      ) : assetIds.length === 0 ? (
        <Empty description={`尚未上传${tabLabel}`}>
          <Button
            type="primary"
            icon={<UploadOutlined />}
            onClick={handleUploadClick}
            style={{
              background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
              borderColor: 'transparent',
            }}
          >
            上传第一张{tabLabel}
          </Button>
        </Empty>
      ) : (
        // SubTask 3.1：素材网格虚拟化（assetIds.length >= 50 时启用 useVirtualizer，否则回退 .map()）
        // AssetCard 由 renderCard 生成（React.memo + useCallback 稳定 props，SubTask 3.2）
        <AssetVirtualGrid assetIds={assetIds} renderCard={renderCard} />
      )}

      {/* 隐藏的 file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleFileInputChange}
      />

      {/* [2026-10-23] 已移除裁剪弹窗：立绘 / 一般图像上传保留原始构图与分辨率 */}

      {/* 全尺寸预览弹窗（支持上一张/下一张导航） */}
      <ImagePreviewModal
        images={previewableImages}
        index={previewIndex}
        onChange={setPreviewIndex}
      />
    </>
  );
};

export default AssetGridTabContent;
