import type { SDWebuiConfig } from '../../../../types/setting';

// ==================== 类型定义 ====================

export interface AssetGenerateModalProps {
  open: boolean;
  /** 角色卡 ID（= 角色卡 PNG 文件绝对路径，作为 store key 与 characterTrait.list 参数） */
  characterCardId: string;
  /** 角色卡 PNG 文件路径，用于 SD 提取基底图（与 characterCardId 通常是同一字符串） */
  characterCardPath: string;
  /** 角色名（用于标题展示） */
  characterName: string;
  /**
   * [2026-10-23] 角色性格（CharacterInfo.personality）。
   *
   * Qwen 表情生成会把它压缩成「神态基调」追加在提示词末尾。
   * 缺失时整段省略 —— 此时行为与改造前一致（只按通用情绪出图）。
   */
  characterPersonality?: string;
  /**
   * [2026-10-23] 角色描述（角色卡 description 文本）。
   *
   * 用于补充性格里没写、但描述里写了的神态线索（如「总是半闭着眼睛仿佛没睡醒」）。
   */
  characterDescription?: string;
  /** 生成模式：
   *  - batch-expression：批量生成 31 个预置情绪表情
   *  - single-expression：生成单个情绪表情
   *  - illustration：生成角色立绘
   *  - general：生成一般场景图像（需用户输入场景描述）
   *  - three-view：生成三视图（需指定 targetSlot） */
  mode:
    | 'batch-expression'
    | 'single-expression'
    | 'illustration'
    | 'general'
    | 'three-view';
  /** single-expression 模式：目标情绪键名 */
  targetEmotionKey?: string;
  /** single-expression 模式：自定义情绪的中文标签（自定义情绪必填，预置情绪可不传） */
  targetEmotionLabel?: string;
  /** three-view 模式：目标槽位（含裸体变体，nude 后缀时自动过滤上装/下装/内衣分类特征，配饰保留） */
  targetSlot?: 'front' | 'side' | 'back' | 'front-nude' | 'side-nude' | 'back-nude';
  onClose: () => void;
  /** 生成成功后的回调（供父组件刷新） */
  onGenerated?: () => void;
}

/** SD WebUI 连接状态 */
export type SdStatus = 'unknown' | 'checking' | 'available' | 'unavailable';

/** 批量生成阶段 */
export type BatchStage = 'idle' | 'generating' | 'complete' | 'cancelled';

/** 单次生成阶段（适用于 single-expression / illustration / general / three-view） */
export type SingleStage = 'idle' | 'analyzing' | 'generating' | 'success' | 'failed';

/** 批量生成进度数据（渲染层逐张生成时自行维护） */
export interface BatchProgress {
  current: number;
  total: number;
  emotionKey: string;
  status: 'generating' | 'success' | 'failed';
  error?: string;
  imageBase64?: string;
}

/** 批量生成完成汇总（渲染层逐张生成后自行汇总） */
export interface BatchSummary {
  total: number;
  success: number;
  failed: number;
  cancelled: number;
}

/**
 * [2026-10-24] 批量生成逐张条目。
 *
 * 背景：批量生成改为在渲染层逐张复用「单个表情」的生成管线（含 AI 分析与融合），
 * 因此进度、已出图不再依赖主进程事件，而是由本组件自行维护，出图后立即展示缩略图。
 */
export interface BatchItem {
  key: string;
  label: string;
  status: 'pending' | 'generating' | 'success' | 'failed';
  /** 生成成功后的 data URL，供生成过程中即时预览 */
  image?: string;
  error?: string;
}

/** 默认 SD 配置（与 SDWebuiSettings 中的 DEFAULT_SD_WEBUI_CONFIG 一致，
 * 与 ExpressionGenerateModal 中保持同步）。
 * 【重点标记 - ADetailer-Neo 兼容性 + 参数扩展】需包含全部新增字段，
 * 否则 setting.sdWebui 不存在时 buildSdOptions 读取新字段会得到 undefined。 */
export const DEFAULT_SD_CONFIG: SDWebuiConfig = {
  endpoint: 'http://localhost:7860',
  model: '',
  denoisingStrength: 0.55,
  steps: 28,
  cfgScale: 7,
  sampler: 'DPM++ 3M SDE',
  scheduler: 'Karras',
  clipSkip: 2,
  adetailerEnabled: true,
  positivePromptTemplate:
    'portrait, {traits}, looking_at_viewer, simple_background, {emotion}, high quality, best quality, masterpiece, detailed face',
  customNegativePrompt: '',
  // ADetailer 高级参数默认值
  // 【重点标记 - ADetailer 参数优化（2026-07-29）】表情图模糊修复：
  // 降低降噪强度、增大蒙版模糊/膨胀、提高修复分辨率
  adModel: 'face_yolov8n.pt',
  adConfidence: 0.3,
  adDenoisingStrength: 0.3,
  adMaskBlur: 8,
  adDilateErode: 8,
  adInpaintOnlyMasked: true,
  adInpaintOnlyMaskedPadding: 64,
  adUseInpaintWidthHeight: true,
  adInpaintWidth: 1024,
  adInpaintHeight: 1024,
  adUseSteps: true,
  adSteps: 30,
  adUseCfgScale: true,
  adCfgScale: 5.0,
  adUseSampler: true,
  adSampler: 'DPM++ 2M SDE',
  adScheduler: 'Use same scheduler',
  // 【重点标记 - ADetailer 面部修复专用参数（2026-07-29 源码核验）】
  adNegativePrompt: '',
  adUseNoiseMultiplier: true,
  adNoiseMultiplier: 1.0,
  // 【重点标记 - Furry/拟人生物面部识别扩展（2026-08-07）】
  // 仅 YOLO-World 系列模型生效，空字符串=使用模型默认 COCO 80 类。
  adModelClasses: '',
  // NL 模型相关
  modelType: 'sdxl',
  nlPromptTemplate:
    'A portrait of a character. {traits} The character has {emotion}, looking at the viewer. High quality, detailed.',
  txt2imgWidth: 1024,
  txt2imgHeight: 1024,
  // LoRA 模型选择（Spec: add-lora-model-selection / Task 5）
  selectedLoras: [],
  // 【Hires.fix】默认开启修复与放大，Upscaler=Latent，steps=50
  hrFixEnabled: true,
  hrUpscaler: '4x-AnimeSharp',
  hrSteps: 50,
  hrScale: 2.0,
  hrDenoisingStrength: 0.55,
  hrPrompt: '',
  hrNegativePrompt: '',
  hrCfg: 5.0,
  hrSamplerName: 'DPM++ 2M SDE',
  hrScheduler: 'Karras',
  img2imgExtraNoise: 0.05,
  initialNoiseMultiplier: 1.0,
  // 【img2img 高清模式】默认两步放大（768→1024），细节保留更好
  img2imgHiresMode: 'two-step',
  // [2026-10-30] 角色一致性默认值（与 shared/settingDefaults.ts 同步，
  // Spec: implement-sdxl-character-consistency-pipeline / Task 5）
  // [2026-10-31] `consistencyPreset` 已从设置域移除：场景预设与具体生成功能强绑定，
  // 改为由 getConsistencyPresetDefaultForMode(mode) 在弹窗内预置（见下方函数）。
  // [2026-10-31] `consistencyEnabled` 已从设置域移除：实测开启后劣化，改为弹窗内手动开启（默认关闭）。
  consistencyWeight: 0.7,
};

/**
 * [2026-10-30] 角色一致性场景预设选项
 * （Spec: implement-sdxl-character-consistency-pipeline / Task 5）。
 * value 必须与 `src/main/services/sdxlConsistencyService.ts` 的
 * `SDXL_CONSISTENCY_PRESETS` 预设 id 保持同步。
 * [2026-10-31] 场景预设已从设置页移除，仅在本弹窗内使用（按 mode 预置默认值）。
 */
export const CONSISTENCY_PRESET_OPTIONS = [
  { label: '近景 / 头像（IPA 0.8）', value: 'reference-portrait' },
  { label: '全身立绘（IPA 0.62 + lineart_anime）', value: 'reference-fullbody' },
  { label: '三视图（IPA 0.58 + depth）', value: 'reference-three-view' },
  { label: '微妙编辑 / 改表情（denoise 0.35）', value: 'edit-subtle' },
  { label: '换装（denoise 0.5）', value: 'edit-outfit' },
  { label: '局部重绘（denoise 0.55 + mask 参数）', value: 'edit-inpaint' },
];

/**
 * [2026-10-31] 按生成模式内置默认场景预设。
 *
 * 设计动机：预设与「本次要生成什么」强绑定，属于各图片生成功能的内部默认值，
 * 不应让用户去全局设置页预先指定（否则生成立绘和改表情会互相顶掉默认值）。
 * 因此移除 `SDWebuiConfig.consistencyPreset`，改为按 mode 预置；
 * 用户仍可在弹窗的「场景预设」下拉里临时切换本次生成使用的预设。
 *
 * 映射依据（见 docs/SDXL角色一致性方案.md §4 预设表）：
 * - 表情（img2img）→ edit-subtle：denoise 0.35，低降噪保身份
 * - 三视图 → reference-three-view：depth 约束同一角色的三面结构
 * - 立绘 / 一般场景 → reference-fullbody：全身 IP-Adapter + lineart
 */
export function getConsistencyPresetDefaultForMode(
  mode: AssetGenerateModalProps['mode'],
): string {
  switch (mode) {
    case 'batch-expression':
    case 'single-expression':
      return 'edit-subtle';
    case 'three-view':
      return 'reference-three-view';
    case 'illustration':
    case 'general':
    default:
      return 'reference-fullbody';
  }
}

/**
 * [2026-10-30] 本机缺少 SDXL 版条件模型时的内置清单（降级提示兜底展示用）。
 * 与 sdxlConsistencyService 的探测结果 missingSdxlModels 互为主备。
 */
export const CONSISTENCY_BUILTIN_MODEL_LIST = [
  'ip-adapter-plus_sdxl_vit-h.safetensors',
  'ip-adapter_sdxl_vit-h.safetensors',
  'controlnet-canny-sdxl-1.0',
  'controlnet-depth-sdxl-1.0',
];

// [2026-10-24] 极简模式不再维护负面提示词常量：Qwen 参考图模式（Forge qwen21 Edit）
// 没有独立的负面通道，实测负面词无效；文字压制改写进正面句（见 handleMinimalGenerate）。

// 注：`buildAssetPromptTemplate` 已迁移至 `./PromptBuilder`
// 模板仅含 {camera} / {traits} 占位符，由 sdGenerationService.applyTraitsAndLora 替换

/**
 * 三视图槽位的中英文标签映射。
 */
export const THREE_VIEW_SLOT_LABELS: Record<'front' | 'side' | 'back' | 'front-nude' | 'side-nude' | 'back-nude', string> = {
  front: '正视图',
  side: '侧视图',
  back: '背视图',
  'front-nude': '正视图（裸体）',
  'side-nude': '侧视图（裸体）',
  'back-nude': '背视图（裸体）',
};

/**
 * 各 mode 的中文标题映射。
 */
export const MODE_TITLE_MAP: Record<AssetGenerateModalProps['mode'], string> = {
  'batch-expression': '批量生成表情',
  'single-expression': '生成单个表情',
  illustration: '生成角色立绘',
  general: '生成一般图像',
  'three-view': '生成三视图',
};
