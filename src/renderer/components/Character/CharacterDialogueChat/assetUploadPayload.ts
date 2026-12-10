/**
 * [2026-10-23] 手动上传素材的载荷构建（单一真源）。
 *
 * ================== 背景 ==================
 *
 * 用户要求：「手动上传一般图像和角色立绘时，改为不进行裁剪，此条同时适用于
 * 素材管理，以及 qwen 和 sdxl 系列的图片参考。」
 *
 * 改造前上传链路是 `FileReader → ImageCropperModal → saveAsset`，其中裁剪弹窗
 * 有两个副作用，对「立绘 / 一般图像」都是纯损失：
 *   1. `aspect={1}` 强制方形裁剪 —— 全身立绘被裁掉头脚，构图信息直接丢失；
 *   2. `MAX_LONG_SIDE = 512` 把长边压到 512px —— 而 Qwen 参考图编码用的是
 *      `QWEN21_REFERENCE_MAX_DIM = 1024`，等于参考图长期只有一半分辨率。
 *
 * ================== 本模块的契约 ==================
 *
 * **`imageBase64` 必须与传入的 `dataUrl` 逐字一致** —— 不裁剪、不缩放、不转码。
 * 这条契约写在这里而不是散在组件里，是为了让「谁想重新加一层 canvas 处理」
 * 必须先改这个模块、并让下面这些测试失败，而不是悄悄在组件里加一行 drawImage。
 *
 * 像素数据最终由主进程 `assetService.saveAsset` 直接 `fs.writeFile` 落盘
 * （base64 解码即写，无任何图像处理），所以「不改动 dataUrl」= 「不改动入库像素」。
 */

/** 支持手动上传的素材类型（表情与三视图各有方形/同尺寸需求，仍走裁剪流程，不在此列） */
export type ManualUploadAssetType = 'illustration' | 'general';

export interface ManualAssetUploadParams {
  characterCardId: string;
  assetType: ManualUploadAssetType;
  /** assetId 前缀（立绘 'ill' / 一般图像 'gen'） */
  idPrefix: string;
  /** FileReader 产出的 data URL（含 `data:image/...;base64,` 前缀） */
  dataUrl: string;
  /** 便于测试注入；默认 Date.now() */
  now?: number;
  /** 便于测试注入；默认 Math.random() */
  random?: () => number;
}

export interface ManualAssetUploadPayload {
  assetId: string;
  imageBase64: string;
}

/** data URL 只接受图片（拒绝空串 / 非图片 MIME / 非 base64） */
const IMAGE_DATA_URL_RE = /^data:image\/[a-zA-Z0-9.+-]+;base64,/;

/**
 * 校验 data URL 是否是可入库的图片。
 * @returns 不可用原因；可用时返回 null
 */
export function validateImageDataUrl(dataUrl: string): string | null {
  if (!dataUrl || typeof dataUrl !== 'string') return '图片数据为空';
  if (!IMAGE_DATA_URL_RE.test(dataUrl)) return '不是有效的图片 data URL';
  const commaIndex = dataUrl.indexOf(',');
  if (commaIndex === -1 || commaIndex === dataUrl.length - 1) return '图片数据为空';
  return null;
}

/**
 * 构建一次手动上传的入库载荷。
 *
 * @returns 校验通过时返回 `{ assetId, imageBase64 }`；否则返回 `{ error }`
 *
 * assetId 规则沿用既有格式：`{idPrefix}_{时间戳}_{6 位随机 base36}`
 * （保持与历史素材 id 同构，避免影响排序/去重逻辑）。
 */
export function buildManualAssetUpload(
  params: ManualAssetUploadParams,
): ManualAssetUploadPayload | { error: string } {
  const { characterCardId, idPrefix, dataUrl, now, random } = params;

  if (!characterCardId) return { error: '未指定角色卡 ID' };
  if (!idPrefix) return { error: '缺少 assetId 前缀' };

  const invalid = validateImageDataUrl(dataUrl);
  if (invalid) return { error: invalid };

  const stamp = typeof now === 'number' ? now : Date.now();
  const rand = typeof random === 'function' ? random : Math.random;
  const suffix = rand().toString(36).slice(2, 8);

  return {
    assetId: `${idPrefix}_${stamp}_${suffix}`,
    // 【契约】原样透传：任何裁剪/缩放/重编码都会在这里破坏测试
    imageBase64: dataUrl,
  };
}
