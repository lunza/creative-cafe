import type { CharacterTraitItem } from '@shared/types';
import type { SDGenerationOptions, SdxlConsistencyOptions } from '@main/services/sdGenerationService';

/**
 * 从基础特征推断性别 tag（Spec: fix-conversation-image-generation-bugs / Bug 5）
 * 提取自 AssetGenerateModal，供 AssetGenerateModal 和对话图片生成共同复用。
 */
export function detectGenderTag(traits: CharacterTraitItem[]): '1girl' | '1boy' | null {
  const basicTraits = traits.filter((t) => t.categoryId === 'basic' && t.enabled);
  const texts = basicTraits.map((t) => t.text.toLowerCase());

  if (texts.includes('1girl')) return '1girl';
  if (texts.includes('1boy')) return '1boy';
  if (texts.includes('female')) return '1girl';
  if (texts.includes('male')) return '1boy';
  if (texts.includes('girl')) return '1girl';
  if (texts.includes('boy')) return '1boy';

  return null;
}

/**
 * SD 生成选项的依赖参数（Spec: fix-conversation-image-generation-bugs / Bug 5）
 */
export interface BuildSdOptionsParams {
  /** SD WebUI 设置对象 */
  sdConfig: any;
  /** 已启用的角色特征 tag 数组（已过滤、去重） */
  enabledTraitTexts: Array<{ text: string; weight?: number }>;
  /** 完整的特征列表（含 disabled 项，用于 detectGenderTag 推断） */
  effectiveTraits: CharacterTraitItem[];
  /** 角色 LoRA 列表 */
  characterLoras: any[];
  /** 图片尺寸 */
  selectedSize: { width: number; height: number };
  /** 视角镜头 tag（可选） */
  selectedCameraAngle?: string;
  /**
   * [2026-10-30] SDXL 角色一致性配置块（Spec: implement-sdxl-character-consistency-pipeline / Task 5）。
   * 缺省 / undefined 时返回对象不含该键，请求体与改造前逐字一致（零副作用）。
   */
  consistency?: SdxlConsistencyOptions;
}

/**
 * [2026-11-13] Task 7：解析 Anima 附加模块配置串（逗号分隔文件名）为数组。
 * 留空 / 全空白 / 无有效项时返回 undefined，主进程回退 ANIMA_DEFAULT_ADDITIONAL_MODULES 默认值。
 */
export function parseAnimaAdditionalModules(raw: unknown): string[] | undefined {
  if (typeof raw !== 'string') return undefined;
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return list.length > 0 ? list : undefined;
}

/**
 * 构建 SD 生成选项（传给 IPC 的 options 字段）（Spec: fix-conversation-image-generation-bugs / Bug 5）
 * 提取自 AssetGenerateModal.buildSdOptions，供 AssetGenerateModal 和对话图片生成共同复用。
 */
export function buildSdOptionsFromConfig(params: BuildSdOptionsParams): SDGenerationOptions {
  const { sdConfig, enabledTraitTexts, effectiveTraits, characterLoras, selectedSize, selectedCameraAngle, consistency } = params;

  // 高分辨率人物数量约束检测
  let characterGenderTag: string | undefined;
  const pixelCount = selectedSize.width * selectedSize.height;
  if (pixelCount >= 1024 * 1024) {
    const genderTag = detectGenderTag(effectiveTraits);
    if (genderTag) {
      const basicTraitTexts = effectiveTraits
        .filter((t) => t.categoryId === 'basic' && t.enabled)
        .map((t) => t.text.toLowerCase());
      if (!basicTraitTexts.includes(genderTag)) {
        characterGenderTag = genderTag;
      }
    } else {
      console.warn('[buildSdOptionsFromConfig] 无法从基础特征推断性别，跳过人物数量约束注入');
    }
  }

  return {
    endpoint: sdConfig.endpoint,
    denoisingStrength: sdConfig.denoisingStrength,
    steps: sdConfig.steps,
    cfgScale: sdConfig.cfgScale,
    sampler: sdConfig.sampler,
    scheduler: sdConfig.scheduler,
    clipSkip: sdConfig.clipSkip,
    adetailerEnabled: sdConfig.adetailerEnabled,
    model: sdConfig.model || undefined,
    characterTraits: enabledTraitTexts,
    characterGenderTag,
    dynamicCamera: selectedCameraAngle?.trim() || undefined,
    adModel: sdConfig.adModel,
    adConfidence: sdConfig.adConfidence,
    adDenoisingStrength: sdConfig.adDenoisingStrength,
    adMaskBlur: sdConfig.adMaskBlur,
    adDilateErode: sdConfig.adDilateErode,
    adInpaintOnlyMasked: sdConfig.adInpaintOnlyMasked,
    adInpaintOnlyMaskedPadding: sdConfig.adInpaintOnlyMaskedPadding,
    adUseInpaintWidthHeight: sdConfig.adUseInpaintWidthHeight,
    adInpaintWidth: sdConfig.adInpaintWidth,
    adInpaintHeight: sdConfig.adInpaintHeight,
    adUseSteps: sdConfig.adUseSteps,
    adSteps: sdConfig.adSteps,
    adUseCfgScale: sdConfig.adUseCfgScale,
    adCfgScale: sdConfig.adCfgScale,
    adUseSampler: sdConfig.adUseSampler,
    adSampler: sdConfig.adSampler,
    adScheduler: sdConfig.adScheduler,
    adNegativePrompt: sdConfig.adNegativePrompt,
    adUseNoiseMultiplier: sdConfig.adUseNoiseMultiplier,
    adNoiseMultiplier: sdConfig.adNoiseMultiplier,
    adModelClasses: sdConfig.adModelClasses,
    modelType: sdConfig.modelType,
    // [2026-11-13] MiniMax-H3 / Anima H3V2 接入（Spec: integrate-minimax-h3-and-anima-image-models Task 4.3）：
    // 透传两个新引擎配置给主进程 — animaCheckpoint 供 Anima 分支校验 checkpoint、
    // minimaxComfyUrl 供 MiniMax 分支连 ComfyUI。旧引擎下两字段为 undefined，主进程用各自默认值。
    animaCheckpoint: sdConfig.animaCheckpoint,
    // [2026-11-13] Task 7：Anima 附加模块（denoiser-only 底模必需的 VAE + 文本编码器）。
    // 设置项为逗号分隔串，解析为数组透传；留空/全空白时传 undefined → 主进程默认模块。
    animaAdditionalModules: parseAnimaAdditionalModules(sdConfig.animaAdditionalModules),
    minimaxComfyUrl: sdConfig.minimaxComfyUrl,
    txt2imgWidth: selectedSize.width,
    txt2imgHeight: selectedSize.height,
    width: selectedSize.width,
    height: selectedSize.height,
    selectedLoras: characterLoras,
    hrFixEnabled: sdConfig.hrFixEnabled,
    hrUpscaler: sdConfig.hrUpscaler,
    hrSteps: sdConfig.hrSteps,
    hrScale: sdConfig.hrScale,
    hrDenoisingStrength: sdConfig.hrDenoisingStrength,
    hrPrompt: sdConfig.hrPrompt,
    hrNegativePrompt: sdConfig.hrNegativePrompt,
    hrCfg: sdConfig.hrCfg,
    hrSamplerName: sdConfig.hrSamplerName,
    hrScheduler: sdConfig.hrScheduler,
    img2imgExtraNoise: sdConfig.img2imgExtraNoise,
    initialNoiseMultiplier: sdConfig.initialNoiseMultiplier,
    img2imgHiresMode: sdConfig.img2imgHiresMode,
    // [2026-10-30] 角色一致性透传（undefined 时 JSON 序列化会丢弃该键，等价于零副作用）
    consistency,
  };
}
