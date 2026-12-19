import * as fsSync from 'fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createLogger } from './logger';
// [2026-10-23] LoRA 标签构建的单一真源（SDXL 与 Qwen 两条路径共用）
import {
  buildLoraPromptTags,
  prependLoraTags,
} from './loraPromptTags';
// [2026-10-23] Qwen-Image 2.1 原生参考图（与 SDXL img2img 路径完全隔离，见该模块头部实证）
import {
  buildQwen21ReferenceScripts,
  shouldUseQwenReference,
  describeQwenReferences,
  normalizeReferenceImages,
  // [2026-10-23] Qwen 官方采样参数（Euler / Simple / 32 步 / CFG 2.5），彻底隔离 SDXL 采样设置
  getQwen21SamplingParams,
  type QwenReferenceInput,
} from './qwen21ReferenceBuilder';
// [2026-10-30] SDXL 角色一致性：能力探测 + 条件单元 + 请求级解析（Spec: implement-sdxl-character-consistency-pipeline / Task 3）
import {
  buildAlwaysOnScripts,
  evaluateCapabilities,
  probeSdxlConditionCapabilities,
  resolveConsistencyRequest,
  type ConsistencyControlNetUnitInput,
  type ResolvedConsistencyRequest,
  type SdxlConditionCapabilities,
  type UsedConditioning,
} from './sdxlConsistencyService';
// [2026-10-30] 特征排序 / 加权 / 占位符注入的单一真源（Task 4 已落地）
import {
  applyConsistencyToPrompt,
  buildConsistencyTraitTags,
} from '../../shared/utils/sdxlPromptSpec';
import { normalizeImageEngine } from '../../shared/utils/imageEngine';
// [2026-11-13] Anima 基线 tag 纯函数（Spec: integrate-minimax-h3-and-anima-image-models / Task 2）
import {
  applyAnimaPositiveBaseline,
  mergeAnimaNegativeBaseline,
} from './animaPromptBaseline';
// [2026-11-13] MiniMax-H3-Image：ComfyUI REST 客户端 + 参考图上限常量（Task 3，委托模式，见 minimaxH3Service 头部）
import {
  minimaxH3Service,
  MINIMAX_DEFAULT_COMFY_URL,
} from './minimaxH3Service';
import { MINIMAX_MAX_REFERENCE_IMAGES } from './minimaxH3WorkflowBuilder';

/**
 * SDGenerationService —— Stable Diffusion WebUI API 客户端服务（主进程）
 *
 * Spec: add-ai-expression-generation / Task 1
 *
 * 通过本地 SD WebUI（Forge Neo，默认 http://localhost:7860）的 `/sdapi/v1/img2img`
 * 端点调用图生图能力，以角色卡 PNG 中提取的基底图片为输入，配合情绪提示词与
 * ADetailer 面部一致性修复，自动生成角色卡表情包。
 *
 * 设计说明：
 * - 使用 Node.js 内置 `fetch`（Node 18+ 原生支持，本项目运行于 Node 24），不引入 axios 等额外依赖
 * - 单例模式，与 expressionService / avatarService 风格一致
 * - 所有公共方法返回结构化结果对象 `{ success, error?, ... }`，绝不抛出异常给调用方
 * - img2img 单次请求超时 120 秒（SDXL 28 步 + ADetailer 较慢）
 *
 * 错误处理覆盖：
 * - 连接被拒绝（SD WebUI 未启动 / 端口错误）
 * - 请求超时（120s）
 * - HTTP 非 2xx 错误
 * - 响应体为空 / images 数组为空
 */

// ==================== Types ====================

// SD 模型类型
//
// [2026-10-23] 收敛为两项：用户明确要求“选项只留 SDXL 和 qwen image 2.1，其他的都不要了”。
// 已移除：'qwen-image'（Qwen-Image-2512）/ 'qwen-image-edit' / 'flux2'。
// 原因：双模型刚需，2.1 已覆盖自然语言文生图场景；保留多余选项只会引入
// 编码器不通用 / 预设参数分散等隐患。历史配置若仍为旧值，由 detectModelType 自动归一到可用类型。
// [2026-11-13] 扩展为四值：追加 'anima'（标签范式，依托现有 Forge txt2img）与
// 'minimax-h3'（自然语言范式，ComfyUI 后端）。Spec: integrate-minimax-h3-and-anima-image-models / Task 1。
// 本任务仅扩展类型 / 预设 / 归一判定；生成路径分支由后续任务（Task 2/3）接入。
export type SDModelType = 'sdxl' | 'qwen-image-2.1' | 'anima' | 'minimax-h3';

/**
 * [2026-10-23] qwen-image-2.1 必须挂载的 additional modules（默认文件名）。
 *
 * 【重点标记 - 为什么必须显式挂载】
 * forge 的 Qwen21 引擎（backend/diffusion_engine/qwen21.py）只含 transformer，
 * 文本编码器（Qwen3-VL-8B）与 VAE（AutoencoderKLQwenImage21）需作为 additional modules 载入。
 * 若缺失会依次抛出：
 *   - "You do not have Qwen3 state dict!"（缺文本编码器）
 *   - "You do not have VAE state dict!"（缺 VAE）
 * 且 2.1 的编码器与 Qwen-Image-2512 的 qwen2.5-vl-7b **不通用**，不能复用 2512 的配置。
 *
 * 实测来源：2026-10-23 用用户微调的 qwen-image-2.1-UC-forge 验证通过。
 */
export const QWEN21_DEFAULT_TEXT_ENCODER = 'qwen3vl-8b-2.1-UC.safetensors';
export const QWEN21_DEFAULT_VAE = 'qwen2.1-UC-vae.safetensors';

// 模型类型推荐参数
export interface SDModelTypePreset {
  endpoint: 'img2img' | 'txt2img';
  denoising: number;
  steps: number;
  cfgScale: number;
  sampler: string;
  adetailerEnabled: boolean;
  width: number;
  height: number;
}

export const MODEL_TYPE_PRESETS: Record<SDModelType, SDModelTypePreset> = {
  'sdxl': {
    endpoint: 'img2img',
    denoising: 0.55,
    steps: 28,
    cfgScale: 7,
    sampler: 'DPM++ 2M Karras',
    adetailerEnabled: true,
    width: 512,
    height: 512,
  },
  // [2026-10-23] 已移除 'qwen-image'(2512) / 'qwen-image-edit' / 'flux2' 预设（用户要求只保留 SDXL 与 2.1）
  /**
   * [2026-10-23] Qwen-Image-2.1 预设。
   *
   * cfgScale 取 2.5（低于 qwen-image 的 7）：qwen21 引擎的 shift 随分辨率动态计算
   * （seq_len 256→8192 对应 0.5→0.9），CFG 过高会导致画面过饱和/结构崩坏。
   * 实测 2.5 在 1024×1024 下出图正常（seed 98765 / 20261023 两组验证）。
   */
  'qwen-image-2.1': {
    endpoint: 'txt2img',
    denoising: 1.0,
    steps: 25,
    cfgScale: 2.5,
    sampler: 'Euler',
    adetailerEnabled: false,
    width: 1024,
    height: 1024,
  },
  /**
   * [2026-11-13] Anima 预设（标签范式，依托现有 Forge sdapi/v1/txt2img）。
   *
   * Euler a / 25 步 / CFG 5 / 无 ADetailer / 1024×1024；
   * 生成路径的引擎隔离闸门（clipSkip / Hires.fix / ADetailer / 一致性注入剔除）由 Task 2 接入。
   */
  'anima': {
    endpoint: 'txt2img',
    denoising: 1.0,
    steps: 25,
    cfgScale: 5,
    sampler: 'Euler a',
    adetailerEnabled: false,
    width: 1024,
    height: 1024,
  },
  /**
   * [2026-11-13] MiniMax-H3-Image 预设。
   *
   * ComfyUI 后端专用：采样固定 euler/simple、6 步、CFG 1、不支持负面提示词。
   * 本预设仅提供统一参数形状，实际请求体由后续任务的 minimaxH3Service 构造。
   */
  'minimax-h3': {
    endpoint: 'txt2img',
    denoising: 1.0,
    steps: 6,
    cfgScale: 1,
    sampler: 'euler',
    adetailerEnabled: false,
    width: 1024,
    height: 1024,
  },
};

// 根据模型文件名自动检测模型类型
//
// [2026-10-23] 输出域收敛为 'sdxl' | 'qwen-image-2.1'。
// [2026-11-13] 输出域扩为四值：追加 'anima' / 'minimax-h3'（文件名检测仅识别 'anima' 关键词）。
// 旧版本会返回 'qwen-image' / 'qwen-image-edit' / 'flux2'，但这些类型已从 SDModelType 移除，
// 因此这里必须**归一**到仍存在的两种之一，否则会产生运行时预设查找失败：
//   - Qwen-Image-2512 / Qwen-Image-Edit（同属 Qwen 系）→ 'qwen-image-2.1'（同为 txt2img + 自然语言，行为最接近）
//   - Flux2、SDXL 及其他一切→ 'sdxl'
export function detectModelType(modelName: string): SDModelType {
  const lower = modelName.toLowerCase();
  // [2026-11-13] Anima 系底模（如 molKeunMix_anima38B_denoiser-only-bf16.safetensors）→ 'anima'。
  // 注意：novaFurryAM_v20.safetensors 同属 Anima 系但文件名不含 'anima'；文件名检测仅作兜底，
  // 主路径靠用户在设置页显式选引擎，故不加 'am' 这类过泛关键词避免误判。
  if (lower.includes('anima')) {
    return 'anima';
  }
  // 带 '2.1' / '2_1' / 'qwen21' 的 Qwen 模型直接归位 2.1
  if (lower.includes('qwen') && (lower.includes('2.1') || lower.includes('2_1') || lower.includes('qwen21'))) {
    return 'qwen-image-2.1';
  }
  // 其余 Qwen（2512 / edit 等）也归位 2.1：保留 'sdxl' 反而会走 img2img + tag 提示词，
  // 对 Qwen 系模型是错误路径（该系列生成需要文生图 + 自然语言）。
  if (lower.includes('qwen')) {
    return 'qwen-image-2.1';
  }
  return 'sdxl';
}

/**
 * [2026-10-30] SDXL 角色一致性配置块（Spec: implement-sdxl-character-consistency-pipeline / Task 3）。
 *
 * 全部字段可选：缺省或 `enabled === false` 时请求体与改造前**逐字一致**（零副作用）。
 */
export interface SdxlConsistencyOptions {
  /** 是否启用角色一致性；false / undefined 时完全按旧路径出图 */
  enabled?: boolean;
  /** 场景预设 id（见 SDXL_CONSISTENCY_PRESETS） */
  presetId?: string;
  /** 参考图（base64 或 data URI，data URI 前缀由服务层剥除） */
  referenceImages?: string[];
  /** IP-Adapter 覆盖参数（显式值覆盖预设） */
  ipAdapter?: {
    weight?: number;
    guidanceStart?: number;
    guidanceEnd?: number;
    module?: string;
    model?: string;
  };
  /** 追加的 ControlNet 单元（显式值覆盖同 module 的预设单元） */
  controlNetUnits?: ConsistencyControlNetUnitInput[];
  /** 局部重绘蒙版（仅 img2img 生效） */
  maskBase64?: string;
  inpaintFullRes?: boolean;
  inpaintFullResPadding?: number;
  maskBlur?: number;
  /** 固定 seed（由调用方决定是否传 options.seed，本字段仅作语义标注） */
  seedLock?: boolean;
}

/**
 * SD 图生图生成选项
 */
export interface SDGenerationOptions {
  /** SD WebUI API 端点，默认 http://localhost:7860 */
  endpoint?: string;
  /** 去噪强度（0=不变，1=完全重绘），默认 0.55 */
  denoisingStrength?: number;
  /** 采样步数，默认 28（SDXL 推荐） */
  steps?: number;
  /** 提示词遵循度，默认 7 */
  cfgScale?: number;
  /** 输出宽度，默认 512 */
  width?: number;
  /** 输出高度，默认 512 */
  height?: number;
  /** txt2img 输出宽度，默认 1024（Spec: integrate-nl-driven-sd-models / Task 3） */
  txt2imgWidth?: number;
  /** txt2img 输出高度，默认 1024（Spec: integrate-nl-driven-sd-models / Task 3） */
  txt2imgHeight?: number;
  /** 采样器名称，默认 "DPM++ 3M SDE" */
  sampler?: string;
  /** 调度器名称，默认 "Karras"（Forge Neo 将采样器与调度器分离） */
  scheduler?: string;
  /** CLIP Skip 层数（1-12），默认 2，通过 override_settings 注入 */
  clipSkip?: number;
  /**
   * [2026-10-24] 随机种子。
   *
   * 用户实测「seed 对角色素材图片的生成影响甚远」：固定 seed 可稳定画风与构图，
   * 因此素材生成支持显式指定；`undefined` / `-1` 表示**随机**（沿用 Forge 的 -1 语义）。
   * 实际使用的值由 Forge 在响应 `info.seed` 中回传，见 `SDGenerationResult.seed`。
   */
  seed?: number;
  /** 是否启用 ADetailer 面部修复，默认 true */
  adetailerEnabled?: boolean;
  /** 负面提示词，默认空字符串 */
  negativePrompt?: string;
  /** 覆盖当前模型（可选，传入则先切换模型再生成） */
  model?: string;
  /** SD 模型类型（可选，未提供时可根据模型文件名自动检测） */
  modelType?: SDModelType;

  /**
   * [2026-10-23] qwen-image-2.1 专用：覆盖文本编码器文件名（默认 QWEN21_DEFAULT_TEXT_ENCODER）。
   * 仅 modelType === 'qwen-image-2.1' 时生效；用于支持用户自定义微调权重的文件名。
   */
  qwen21TextEncoder?: string;
  /**
   * [2026-10-23] qwen-image-2.1 专用：覆盖 VAE 文件名（默认 QWEN21_DEFAULT_VAE）。
   * 仅 modelType === 'qwen-image-2.1' 时生效。
   */
  qwen21Vae?: string;

  /**
   * [2026-11-13] anima 专用：底模 checkpoint 文件名
   * （如 'molKeunMix_anima38B_denoiser-only-bf16.safetensors'）。
   * 仅 modelType === 'anima' 时生效；缺省时由后续任务的生成路径使用默认 Anima 底模。
   */
  animaCheckpoint?: string;
  /**
   * [2026-11-13] Task 7：anima 专用：forge_additional_modules 附加模块名列表
   * （denoiser-only 底模必须挂载 VAE + 文本编码器，根因见 ANIMA_DEFAULT_ADDITIONAL_MODULES 注释）。
   * 缺省/空数组时使用 ANIMA_DEFAULT_ADDITIONAL_MODULES；仅 modelType === 'anima' 时生效。
   */
  animaAdditionalModules?: string[];
  /**
   * [2026-11-13] minimax-h3 专用：ComfyUI 后端地址，默认 http://127.0.0.1:8188。
   * 仅 modelType === 'minimax-h3' 时生效。
   */
  minimaxComfyUrl?: string;

  /**
   * 角色视觉特征 tag 列表（Spec: add-asset-and-trait-management / Task 4；权重语法升级 Spec: add-sdxl-prompt-weight-support / Task 2）
   *
   * 【重点标记 - 特征携带机制】
   * 用于在 SD 生成任何素材时自动携带角色特征，保证角色一致性。
   * 例如 `[{text: 'white fur'}, {text: 'dog girl', weight: 1.5}]` 会被拼接为
   * `white fur, (dog girl:1.5)`，替换提示词模板中的 `{traits}` 占位符。
   *
   * 【重点标记 - SDXL 权重语法（Spec: add-sdxl-prompt-weight-support / Task 2 BREAKING）】
   * 类型已从 `string[]` 升级为 `Array<{ text: string; weight?: number }>`（旧调用方需适配）。
   * 每个项可携带 `weight?: number` 字段（默认 1.0 / undefined，范围 0.1-10.0）。
   * `applyTraitsAndLora` 在拼接时对 `weight !== 1.0 && weight !== undefined` 的项
   * 格式化为 Forge Neo 兼容的 `(text:weight)` 语法（如 `(blue_eyes:1.5)`，冒号两侧无空格），
   * 默认权重项保持 `text` 原样不加括号。权重格式化发生在注入 SD prompt 前，为防御性
   * 去重的最后一环（参考 `modules/prompt_parser.py` 的 lark 语法 `:\s*([+-]?[.\d]+)\s*\)`）。
   *
   * 行为说明：
   * - 若为空数组或 undefined，`{traits}` 占位符替换为空字符串（并清理多余逗号与空格）
   * - 若模板不含 `{traits}` 占位符，本字段不生效（由 PromptBuilder 兜底追加，见 Task 5）
   * - ADetailer 的 `ad_prompt` 同步使用已注入特征的最终 prompt，保证面部修复也携带特征
   * - 去重以 `text.trim().toLowerCase()` 为 key（不带权重语法），保证 `blue_eyes` 与
   *   `(blue_eyes:1.5)` 不会被识别为不同 tag；保留首次出现项（含其权重设置）
   */
  characterTraits?: Array<{ text: string; weight?: number }>;

  /**
   * 人物数量约束 tag（Spec: fix-asset-trait-and-scene-defects / Task 2）。
   *
   * 【重点标记 - 高分辨率约束】
   * 当分辨率 ≥ 1024×1024 时由 `AssetGenerateModal.buildSdOptions` 自动填充，
   * 值为 `'1girl'` 或 `'1boy'`，由 `applyTraitsAndLora` 注入到 prompt 开头
   * （紧随 `{traits}` 替换位置之后，避免与已有 tag 重复）。
   * 高分辨率生成时 SD 模型倾向生成多个角色，此 tag 约束人物数量为单个。
   * 低分辨率或无法判断性别时为 `undefined`，不注入。
   */
  characterGenderTag?: string;

  /**
   * 视角镜头提示词（2026-08-06 新增）。
   *
   * 【2026-08-06 新增 - 视角镜头下拉】
   * 由 `AssetGenerateModal.buildSdOptions` 从视角镜头下拉选择（CameraAngleSelector）读取并填充：
   * - 英文 SD tag 字符串（如 `"from above"` / `"wide shot"` / `"dutch angle"`）
   * - 未选择时为 `undefined`，由 `applyTraitsAndLora` 替换 `{camera}` 为空字符串并清理多余逗号
   * - 仅 illustration / general 模板含 `{camera}` 占位符（three-view 模板不含，固定 view 避免冲突）
   * - 表情模板（buildExpressionGenerationPrompt）默认不含 `{camera}`，透传无副作用
   * - 标签来源：Danbooru 训练标签（Pony / SDXL anime 系列模型语义基础）
   */
  dynamicCamera?: string;

  /**
   * ADetailer 高级参数（Spec: add-ai-expression-generation / Task 6 扩展，2026-07-27）
   *
   * 【重点标记 - ADetailer-Neo 兼容性】
   * ADetailer-Neo（sd-webui-forge-neo 默认扩展）的 `ADetailerArgs` pydantic 模型使用
   * `ConfigDict(extra="forbid")`，禁止任何未定义字段。字段名必须严格对齐
   * `extensions/ADetailer-Neo/lib_adetailer/args.py` 中的 `ADetailerArgs` 定义，
   * 否则会抛 `pydantic_core.ValidationError: Extra inputs are not permitted`。
   *
   * 关键字段名修正历史：
   * - `ad_inpaint_full_res`（原版 ADetailer 有）→ Neo 已移除，改用 `ad_use_inpaint_width_height` + `ad_inpaint_width/height`
   * - `ad_dilation`（错误拼写）→ Neo 正确字段名为 `ad_dilate_erode`
   */
  /** ADetailer 检测模型，默认 "face_yolov8n.pt" */
  adModel?: string;
  /**
   * ADetailer 检测类别（2026-08-07 新增，仅 YOLO-World 模型生效）。
   *
   * 【重点标记 - Furry/拟人生物面部识别扩展】
   * 源码位置：ADetailer-Neo args.py `ad_model_classes`。
   * 仅当 adModel 为 YOLO-World 系列（文件名含 "world"）时生效，
   * 透传给 ultralytics_predict 的 classes 参数实现零样本开放词汇检测。
   * 空字符串=使用模型默认 COCO 80 类；填入文本提示如
   * "furry face, anthro head, animal head, kemono face" 可检测任意类别。
   * 非 YOLO-World 模型此字段被忽略。
   */
  adModelClasses?: string;
  /** 检测置信度阈值（0.0-1.0），默认 0.3 */
  adConfidence?: number;
  /** ADetailer 面部修复去噪强度（0.0-1.0），默认 0.4 */
  adDenoisingStrength?: number;
  /** mask 边缘模糊（像素，0-20），默认 4 */
  adMaskBlur?: number;
  /** mask 膨胀/腐蚀（像素，正值膨胀/负值腐蚀），默认 4 */
  adDilateErode?: number;
  /** 仅修复 mask 区域（True=局部高分辨率修复，False=全图重绘），默认 true */
  adInpaintOnlyMasked?: boolean;
  /** mask padding（像素，仅 ad_inpaint_only_masked=true 时生效），默认 32 */
  adInpaintOnlyMaskedPadding?: number;
  /** 使用独立的修复尺寸（开启后 ad_inpaint_width/height 生效），默认 false */
  adUseInpaintWidthHeight?: boolean;
  /** ADetailer 修复宽度（像素），默认 512 */
  adInpaintWidth?: number;
  /** ADetailer 修复高度（像素），默认 512 */
  adInpaintHeight?: number;
  /** 使用独立的步数（开启后 ad_steps 生效），默认 false */
  adUseSteps?: boolean;
  /** ADetailer 独立步数（1-150），默认 20 */
  adSteps?: number;
  /** 使用独立的 CFG（开启后 ad_cfg_scale 生效），默认 false */
  adUseCfgScale?: boolean;
  /** ADetailer 独立 CFG（1.0-24.0），默认 4.0 */
  adCfgScale?: number;
  /** 使用独立的采样器（开启后 ad_sampler 生效），默认 false */
  adUseSampler?: boolean;
  /** ADetailer 独立采样器名称，默认 "Use same sampler"（沿用主采样器） */
  adSampler?: string;
  /** ADetailer 独立调度器，默认 "Use same scheduler" */
  adScheduler?: string;
  /**
   * ADetailer 独立负面提示词（2026-07-29 源码核验新增）。
   *
   * 【重点标记 - 面部修复专用负面提示词】
   * 源码位置：extensions/ADetailer-Neo/lib_adetailer/args.py:50 `ad_negative_prompt: str = ""`。
   * 为空时回退到主 negativePrompt；配置后可针对性优化面部修复质量，
   * 例如 "deformed, distorted, disfigured, bad face, wrong anatomy, cross-eyed"。
   */
  adNegativePrompt?: string;
  /**
   * 是否启用 ADetailer 独立噪声倍率（2026-07-29 源码核验新增），默认 true。
   * 源码位置：args.py:78 `ad_use_noise_multiplier: bool = False`。
   */
  adUseNoiseMultiplier?: boolean;
  /**
   * ADetailer 独立噪声倍率（0.5-1.5），默认 1.0。
   * 源码位置：args.py:79 `ad_noise_multiplier: float = Field(default=1.0, ge=0.5, le=1.5)`。
   * 增大可增加面部修复细节丰富度，但过高可能引入噪声。
   */
  adNoiseMultiplier?: number;

  /** 选中的 LoRA 模型列表，生成时注入 <lora:name:weight> 到 prompt 前部 */
  selectedLoras?: Array<{ name: string; weight: number }>;

  // ===== Hires.fix 高分辨率修复参数（2026-07-29 新增）=====
  // 【重点标记 - Hires.fix 修复与放大】在 img2img/txt2img 请求体中注入 enable_hr=true，
  // 由 SD WebUI 自动执行第二轮高分辨率修复。
  /** 是否启用 Hires.fix，默认 false（由 SDWebuiConfig 层面默认 true 覆盖） */
  hrFixEnabled?: boolean;
  /** Hires.fix 放大器，默认 "Latent" */
  hrUpscaler?: string;
  /** Hires.fix 步数，默认 50 */
  hrSteps?: number;
  /** Hires.fix 放大倍数，默认 2.0 */
  hrScale?: number;
  /** Hires.fix 去噪强度（0-1），默认 0.55 */
  hrDenoisingStrength?: number;
  /** Hires.fix 第二轮提示词（空字符串=沿用第一轮） */
  hrPrompt?: string;
  /** Hires.fix 第二轮负面提示词（空字符串=沿用第一轮） */
  hrNegativePrompt?: string;
  /** Hires.fix 第二轮 CFG，默认 5.0（Forge Neo 默认 1.0 不使用负提示，需显式设高） */
  hrCfg?: number;
  /** Hires.fix 独立采样器，默认 "DPM++ 2M SDE" */
  hrSamplerName?: string;
  /** Hires.fix 独立调度器，默认 "Karras" */
  hrScheduler?: string;
  /** img2img 额外噪声（0-1），默认 0.05，>0 增加细节丰富度 */
  img2imgExtraNoise?: number;
  /** img2img 初始噪声倍率（0-1.5），默认 1.0 */
  initialNoiseMultiplier?: number;

  /**
   * img2img 高清模式（2026-07-29 新增）。
   *
   * Forge Neo 的 img2img API 不支持 Hires.fix（StableDiffusionProcessingImg2Img
   * 类无 enable_hr 等字段），通过以下替代方案实现高清修复：
   * - 'direct'：直接在 1024 分辨率下一步 img2img 生成
   * - 'two-step'：先 768 生成 → 再 1024 低降噪放大修复
   *
   * 仅在 img2img（sdxl）路径生效。默认 'two-step'。
   */
  img2imgHiresMode?: 'direct' | 'two-step';

  /**
   * 调用来源上下文（Spec: enhance-conversation-image-auditability / Task 1.3）。
   *
   * 用于在 image-generation logger 落盘时区分对话图片 vs 素材管理图片，
   * 并支持追溯具体消息（messageId）与生成轮次（round）。
   *
   * - `source: 'conversation'`：来自对话气泡的「生成图片」按钮（executeImageGeneration）
   * - `source: 'asset-manager'`：来自素材管理弹窗（AssetGenerateModal / AssetManagerModal）
   * - `messageId`：仅 conversation 来源有效，关联触发图片生成的父消息 ID
   * - `characterCardId`：仅 conversation 来源有效，关联的角色卡 ID
   * - `round`：仅 conversation 来源有效，本次生成在该消息 imageAttachment.history 中的轮次（1-based）
   *
   * 调用方可不传，logger 会以 'unknown' 兜底。
   */
  sourceContext?: {
    source: 'conversation' | 'asset-manager';
    messageId?: string;
    characterCardId?: string;
    round?: number;
  };

  /**
   * [2026-10-30] SDXL 角色一致性配置（可选）。
   *
   * 仅 SDXL 路径生效；Qwen 路径绝不注入 ControlNet / IP-Adapter / ADetailer。
   * 缺省或 `enabled === false` 时不会发起能力探测，请求体与改造前逐字一致。
   */
  consistency?: SdxlConsistencyOptions;
}

/**
 * SD 生成结果
 */
export interface SDGenerationResult {
  /** 是否成功 */
  success: boolean;
  /** 生成图像的 base64 字符串（不含 data:image/png;base64, 前缀） */
  imageBase64?: string;
  /** 错误信息（失败时） */
  error?: string;
  /** 警告信息（成功时可能附带，例如参数推荐提示） */
  warning?: string;
  /**
   * 最终提示词（Spec: enhance-conversation-image-auditability / Task 4.3）。
   *
   * 【重点标记 - 提示词快照回传】
   * 仅在成功返回时填充，含 `applyTraitsAndLora` 处理后的完整 prompt 字符串
   * （已替换 {traits} / {camera} 占位符 + 注入 LoRA 标签 + 清理多余逗号）。
   * 渲染进程据此快照到 `ImageHistoryItem.usedPrompt`，用于图片下方标签展示与审计。
   * 失败返回不包含此字段（undefined）。
   */
  finalPrompt?: string;
  /**
   * [2026-10-24] 本次生成**实际使用**的 seed（从 Forge 响应 `info.seed` 解析）。
   *
   * 请求传 -1（随机）时由 Forge 抽出具体值，这里回传给渲染进程用于展示与「保存固定」。
   * 解析失败时为 undefined（不伪造值）。
   */
  seed?: number;
  /**
   * [2026-10-30] 本次生成实际挂载的条件单元（IP-Adapter / ControlNet）。
   * 仅在确实挂了单元时出现，供审计与排障（Spec: implement-sdxl-character-consistency-pipeline / Task 3）。
   */
  usedConditioning?: UsedConditioning;
}

/**
 * SD WebUI 状态检查结果
 */
export interface SDStatusResult {
  /** API 是否可用 */
  available: boolean;
  /** 当前加载的模型 checkpoint 名称 */
  currentModel?: string;
  /** ADetailer 扩展是否可用（通过 /sdapi/v1/script-info 检测） */
  adetailerAvailable?: boolean;
  /**
   * [2026-10-30] SDXL 条件通道能力（ControlNet / IP-Adapter）。
   * 探测失败只降级该字段，不影响 available。
   */
  conditioning?: SdxlConditionCapabilities;
  /**
   * [2026-11-13] Task 2：目标 Anima checkpoint 是否存在于 Forge 模型列表。
   * 仅当调用方向 checkStatus 传入 animaCheckpoint 时返回；既有消费方不受影响（可选字段）。
   */
  animaCheckpointAvailable?: boolean;
  /**
   * [2026-11-13] Task 3：MiniMax ComfyUI 后端在线状态（GET /system_stats 探活）。
   * 仅当 checkStatus 入参 modelType === 'minimax-h3' 时返回；此时 available 即该值。
   * 既有消费方不受影响（可选字段）。
   */
  minimaxOnline?: boolean;
  /** 错误信息（不可用时） */
  error?: string;
}

/**
 * [2026-11-13] Task 3：checkStatus 联合入参（向后兼容：旧调用方仍可只传 endpoint 字符串）。
 * IPC/preload/electron.d.ts 的 `sd:checkStatus` 契约与此同形，渲染层按此调用。
 */
export interface SDStatusCheckInput {
  /** Forge SD WebUI 端点（sdxl / qwen-image-2.1 / anima 探测用） */
  endpoint?: string;
  /** 目标引擎：minimax-h3 时改探 ComfyUI /system_stats，不再探测 Forge */
  modelType?: SDModelType;
  /** anima 引擎：额外校验该 checkpoint 在 Forge 模型列表内（Task 2 已有逻辑，本次接线透传） */
  animaCheckpoint?: string;
  /** minimax-h3 引擎：ComfyUI 地址，默认 http://127.0.0.1:8188 */
  minimaxComfyUrl?: string;
}

/**
 * SD WebUI 模型信息
 */
export interface SDModel {
  /** 模型标题（含路径，例如 "sd_xl_base_1.0.safetensors [hash]"） */
  title: string;
  /** 模型名（不含路径与 hash） */
  model_name: string;
  /** 模型 hash（可选） */
  hash?: string;
}

/**
 * img2img 生成参数（外部调用方传入）
 */
export interface SDGenerateParams {
  /** SD WebUI API 端点 */
  endpoint: string;
  /** 基底图片 base64（不含 data: 前缀） */
  baseImageBase64: string;
  /** 正面提示词 */
  prompt: string;
  /** 负面提示词 */
  negativePrompt: string;
  /** 生成选项 */
  options?: SDGenerationOptions;
}

/**
 * SD 文生图（txt2img）生成参数
 */
export interface SDTxt2ImgParams {
  /** SD WebUI API 端点 */
  endpoint: string;
  /** 正面提示词（自然语言） */
  prompt: string;
  /** 负面提示词 */
  negativePrompt?: string;
  /** 生成选项 */
  options?: SDGenerationOptions;
}

/**
 * [2026-10-23] Qwen-Image 2.1 参考图生成参数。
 *
 * 【重点标记 - 与 SDTxt2ImgParams 严格分离，不共用】
 * 参考图不是 SDXL 那种 `init_images` + `denoising_strength` 的重绘语义，
 * 而是 Forge `qwen21` 引擎的原生 reference 通道（见 qwen21ReferenceBuilder.ts 头部实证）。
 * 因此这里**不复用** SDTxt2ImgParams 的字段，避免调用方误传 `denoisingStrength`
 * 之类的 SDXL 概念，从类型层面阻断两条路径的互相污染。
 */
export interface SDQwenReferenceParams {
  /** SD WebUI API 端点 */
  endpoint: string;
  /** 自然语言正面提示词（Qwen 路径，不含任何标签语法） */
  prompt: string;
  /** 自然语言负面提示词 */
  negativePrompt?: string;
  /** 参考图列表（角色卡头像 / 已上传素材 / 用户手动指定） */
  references: QwenReferenceInput[];
  /** 用户可显式关闭参考（关闭后退化为纯 txt2img 自然语言出图） */
  referenceEnabled?: boolean;
  /** 生成选项（复用采样参数，但其中 SDXL 专属项会被忽略并在日志中标注） */
  options?: SDGenerationOptions;
}

// ==================== Defaults ====================

/** 默认 SD WebUI API 端点 */
const DEFAULT_ENDPOINT = 'http://localhost:7860';

/** 默认生成参数（与 Spec 关键参数表一致） */
const DEFAULT_DENOISING_STRENGTH = 0.55;
const DEFAULT_STEPS = 28;
const DEFAULT_CFG_SCALE = 7;
const DEFAULT_WIDTH = 512;
const DEFAULT_HEIGHT = 512;
const DEFAULT_SAMPLER = 'DPM++ 3M SDE';
const DEFAULT_SCHEDULER = 'Karras';
const DEFAULT_CLIP_SKIP = 2;

/**
 * 【重点标记 - img2img 高清模式（2026-07-29）】
 * Forge Neo 的 img2img API 不支持 Hires.fix（StableDiffusionProcessingImg2Img 类
 * 无 enable_hr 等字段），通过两种替代方案实现高清修复：
 *
 * - direct 模式：直接在 IMG2IMG_DIRECT_TARGET 分辨率下一步生成
 * - two-step 模式：先在 IMG2IMG_TWO_STEP_FIRST_TARGET 生成，
 *   再放大到 IMG2IMG_TWO_STEP_SECOND_TARGET 用低降噪修复
 *
 * 参数已针对 NVIDIA RTX PRO 6000 Blackwell（96GB 显存）优化，
 * 可支撑 1024 分辨率 + ADetailer 1024×1024 面部修复。
 */
const IMG2IMG_DIRECT_TARGET = 1024;
const IMG2IMG_TWO_STEP_FIRST_TARGET = 768;
const IMG2IMG_TWO_STEP_SECOND_TARGET = 1024;

/** two-step 第二步降噪强度（较低，保留第一步细节） */
const TWO_STEP_SECOND_DENOISING = 0.35;
/** two-step 第二步步数（较少，放大修复不需要太多步） */
const TWO_STEP_SECOND_STEPS = 20;

/** img2img 请求超时（毫秒），SDXL + ADetailer 较慢，给足 120 秒 */
const GENERATION_TIMEOUT_MS = 120_000;

/**
 * [2026-10-23] Qwen-Image 2.1「参考图路径」的生成超时（毫秒）。
 *
 * 为什么不复用 GENERATION_TIMEOUT_MS(120s)：Qwen 参考图的开销随张数增长。
 * 串行实测（本机 98GB 卡，生产配置 1024×1024 / steps=32 / Euler+Simple / maxDim=1024，
 * 每次测量前确认 Forge 队列空闲，避免并发污染）：
 *
 * | 参考图 | 耗时    |
 * |-------|--------|
 * | 0 张  | 16.0s  |
 * | 1 张  | 35.2s  |
 * | 3 张  | 85.5s  |
 * | 5 张  | 145.5s |
 * | 6 张  | 推算约 154s —— 用户实测正好触发「请求超时（120秒）」 |
 *
 * 关键发现：**参考图条件的成本是按去噪步数计的**（每步都要注入）。
 * 步数从 6 提到 32（5.3 倍），单张成本就从约 +5.4s 涨到约 +23s。
 * 所以早期用 steps=6 测出的「+6.5s/张」对生产配置完全不成立。
 *
 * 上限已降为 5 张（`QWEN21_MAX_REFERENCE_IMAGES`），5 张 145.5s，
 * 这里给 300s 留出约 2 倍余量（含模型切换、VAE、队列等待）。
 */
const QWEN_REFERENCE_TIMEOUT_MS = 300_000;

/** 普通状态/模型查询请求超时（毫秒） */
const SHORT_TIMEOUT_MS = 10_000;

/**
 * [2026-10-23] 模型 + additional modules 加载超时（毫秒）。
 *
 * 挂载 Qwen-Image-2.1 的 Qwen3-VL-8B 文本编码器（17.5GB）+ VAE（1.35GB）
 * 需要从磁盘读取并可能重新分配显存，实测在 NVMe 上约 30-60 秒，
 * 远超 SHORT_TIMEOUT_MS(10s)，需单独放宽。
 */
const MODEL_LOAD_TIMEOUT_MS = 180_000;

/**
 * 【Spec: enhance-conversation-image-auditability / Task 2】image-generation 模块日志实例。
 *
 * 用于将 txt2img / img2img 的完整请求快照（含最终 prompt / 负面提示词 / traits / loras /
 * 采样参数 / sourceContext）落盘到 logs/image-generation/ 目录，便于审计与回溯图片生成链路。
 * 复用 logger.ts 的 createLogger 工厂，与 tag-rag-service / ai-handler 等模块保持一致风格。
 */
const logger = createLogger('image-generation');

/**
 * [2026-10-30] SDXL 条件能力探测缓存（TTL 5 分钟）。
 *
 * 能力探测是两次额外 HTTP 请求（`/controlnet/control_types` + `/sdapi/v1/script-info`），
 * 每次出图都重新探测会让连续生成的首帧延迟多出数秒，故按 endpoint 缓存。
 * 失败结果同样缓存（避免端点不可达时每次都等超时），并带 fallbackReason 供降级提示。
 */
const SDXL_CAPABILITIES_CACHE_TTL_MS = 5 * 60 * 1000;
let sdxlCapabilitiesCache: {
  endpoint: string;
  at: number;
  value: SdxlConditionCapabilities;
} | null = null;

/** 合并多条 warning（用中文分号连接，忽略空值） */
function joinWarnings(...parts: Array<string | undefined>): string | undefined {
  const kept = parts.filter(
    (part): part is string => typeof part === 'string' && part.trim().length > 0
  );
  return kept.length > 0 ? kept.join('；') : undefined;
}

/**
 * ADetailer 默认配置（与 ADetailer-Neo `ADetailerArgs` 默认值对齐）。
 *
 * 【重点标记 - ADetailer 参数优化（2026-07-29）】表情图模糊修复：
 * - ad_denoising_strength 从 0.4 降至 0.3：保留更多原图面部细节，避免过度重绘导致模糊
 * - ad_mask_blur 从 4 提至 8：增大蒙版边缘模糊，使修复区域与原图过渡更自然
 * - ad_dilate_erode 从 4 提至 8：增大蒙版膨胀范围，确保面部特征完整覆盖
 * - ADETAILER_INPAINT_WIDTH/HEIGHT = 1024：面部修复在 1024 高分辨率下进行
 *   （针对 RTX PRO 6000 Blackwell 96GB 显存优化，原 768 提升至 1024）
 */
const ADETAILER_MODEL = 'face_yolov8n.pt';
const ADETAILER_CONFIDENCE = 0.3;
const ADETAILER_DENOISING_STRENGTH = 0.3;
const ADETAILER_MASK_BLUR = 8;
const ADETAILER_DILATE_ERODE = 8;
const ADETAILER_INPAINT_ONLY_MASKED = true;
const ADETAILER_INPAINT_ONLY_MASKED_PADDING = 32;
const ADETAILER_INPAINT_WIDTH = 1024;
const ADETAILER_INPAINT_HEIGHT = 1024;

/**
 * 【重点标记 - 硬件优化 override_settings（2026-07-29）】
 * 针对 NVIDIA RTX PRO 6000 Blackwell（96GB 显存）的硬件级优化参数。
 * 通过 override_settings 注入，临时覆盖 Forge Neo 全局选项，不影响 UI 设置。
 *
 * - CLIP_stop_at_last_layers: 2（SDXL 动漫模型推荐 2）
 * - sd_vae_encode/decode_method: Full（非 TAESD，质量最高）
 * - ESRGAN_tile: 512（最大切块，96GB 显存无压力）
 * - ESRGAN_tile_overlap: 64（最大重叠，消除接缝）
 * - composite_tiles_on_gpu: true（GPU 合成切块，提速）
 * - prefer_fp16_upscalers: false（fp32 质量最高，96GB 不需要 fp16）
 * - forge_unet_storage_dtype: Automatic（不量化，质量最高）
 */
const HARDWARE_OVERRIDE_SETTINGS: Record<string, unknown> = {
  CLIP_stop_at_last_layers: DEFAULT_CLIP_SKIP,
  sd_vae_encode_method: 'Full',
  sd_vae_decode_method: 'Full',
  ESRGAN_tile: 512,
  ESRGAN_tile_overlap: 64,
  composite_tiles_on_gpu: true,
  prefer_fp16_upscalers: false,
  forge_unet_storage_dtype: 'Automatic',
};

// ==================== [2026-11-13] Anima 引擎常量（Task 2） ====================

/** Anima 默认底模 checkpoint（本机 models/Stable-diffusion/Anima/） */
export const ANIMA_DEFAULT_CHECKPOINT = 'molKeunMix_anima38B_denoiser-only-bf16.safetensors';

/**
 * [2026-11-13] Task 7：Anima 默认附加模块（注入 override_settings.forge_additional_modules）。
 *
 * 【重点标记 - denoiser-only 根因】默认底模 molKeunMix_anima38B_denoiser-only-bf16.safetensors
 * 是 denoiser-only checkpoint，**无内嵌 VAE 与文本编码器**：Forge 加载时命中
 * `backend/loader.py:156` 断言 `AssertionError: You do not have VAE state dict!`（HTTP 500）。
 * `sd_vae` override 在模型加载**之后**才应用（processing.py:810-829），对此类 ckpt 无效；
 * 唯一有效通道是 `forge_additional_modules`（sysinfo.py:228 → main_entry.modules_change 专门处理）。
 *
 * 模块名为对照实验实证值（.runtime/verify-20261113/forge2.log：
 * `additional_modules: []` → 断言 500；带两模块 → 200 出图 gen-anima-direct3.png）。
 * Forge 接受纯文件名（main_entry.py:169-175 按 basename 在 module_list 查表，
 * 递归扫描 models/VAE 与 models/text_encoder），两文件已核对于
 * `G:\AI\sd-webui-forge-neo\models\VAE\{vae\qwen\,text_encoders\}`。
 */
export const ANIMA_DEFAULT_ADDITIONAL_MODULES: readonly string[] = [
  'qwen_image_vae.safetensors',
  'qwen_3_8b.safetensors',
];

/**
 * Anima 采样参数（Forge txt2img / img2img）。
 *
 * [2026-11-13] 取值依据（本机 `G:\AI\sd-webui-forge-neo` 源码实证；探测时 Forge 离线，
 * `GET /sdapi/v1/samplers` 连接被拒，故直接核对后端源码）：
 *  - `modules/sd_samplers_kdiffusion.py:20` —— "Euler a" 是注册 sampler 名
 *    （构造函数 sample_euler_ancestral，别名 k_euler_a / k_euler_ancestral），
 *    因此 `sampler_name='Euler a'` 直接有效；
 *  - `modules/sd_schedulers.py:267-285` —— Forge Neo 的 scheduler 列表**没有** "Ancestral"
 *    （仅 Automatic/Karras/Exponential/Polyexponential/Normal/Simple/Uniform/...），
 *    传 'Ancestral' 会被 `get_sampler_and_scheduler`（sd_samplers.py:115）静默回退为
 *    Automatic，即 "Euler + Ancestral" 写法在本后端不成立（会退化为非 ancestral 的普通 Euler）。
 * 结论：sampler_name='Euler a' + scheduler='Automatic'（ancestral 语义由 sampler 名承载，
 * Automatic 对 Euler a → normal sigmas，与 A1111 传统 "Euler a" 行为一致）。
 */
const ANIMA_SAMPLER_NAME = 'Euler a';
const ANIMA_SCHEDULER = 'Automatic';

/** Anima 生成请求网络错误重试：最多补 2 次重试（总尝试 ≤ 3 次），指数退避 */
const ANIMA_MAX_RETRIES = 2;
const ANIMA_RETRY_BASE_DELAY_MS = 1000;

/**
 * Anima checkpoint 校验结果缓存（TTL 5 分钟，仿 sdxlCapabilitiesCache）。
 * 只缓存「校验通过」：缺失/列表拉取失败不缓存，避免用户补装模型后仍被负缓存卡 5 分钟。
 * 避免每次生成都对 /sdapi/v1/sd-models 重复网络往返。
 */
const ANIMA_CHECKPOINT_CACHE_TTL_MS = 5 * 60 * 1000;
let animaCheckpointVerifiedCache: { endpoint: string; checkpoint: string; at: number } | null = null;

/**
 * [2026-11-13] checkpoint 存在性匹配（按文件名去扩展名、忽略大小写与 hash 后缀的包含匹配）。
 * Forge `/sdapi/v1/sd-models` 条目的 model_name 形如 "xxx [hash]"、title 含路径与扩展名，
 * 归一（去 `[...]` hash、去扩展名、小写、trim）后做双向包含。
 */
function animaCheckpointMatches(entryName: string, target: string): boolean {
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/\[[0-9a-f]*\]/g, '')
      .replace(/\.(safetensors|ckpt|pt|pth)$/, '')
      .trim();
  const t = normalize(target);
  const m = normalize(entryName);
  if (t.length === 0 || m.length === 0) return false;
  return m === t || m.includes(t) || t.includes(m);
}

// ==================== Service ====================

class SDGenerationService {
  /** 主进程统一 SD 串行队列：按后端（Forge endpoint / ComfyUI URL）串行，避免多入口并发压垮 GPU。 */
  private readonly generationLockChains = new Map<string, Promise<void>>();
  private readonly generationLockContext = new AsyncLocalStorage<Set<string>>();

  constructor() {
    console.log('[SDGenerationService] Initialized. Default endpoint:', DEFAULT_ENDPOINT);
  }

  private getGenerationLockKey(
    endpoint: string,
    modelType: SDModelType,
    minimaxComfyUrl?: string
  ): string {
    if (modelType === 'minimax-h3') {
      const url = (minimaxComfyUrl || MINIMAX_DEFAULT_COMFY_URL || '').trim().replace(/\/+$/, '');
      return `minimax:${url}`;
    }
    return `forge:${this.normalizeEndpoint(endpoint)}`;
  }

  /**
   * 以 key 为粒度串行执行生成任务（FIFO）。
   * 使用 AsyncLocalStorage 支持同 key 重入：如 generateExpression 内部委托 generateTxt2Img 时直接放行，避免死锁。
   */
  private async withGenerationLock<T>(key: string, task: () => Promise<T>): Promise<T> {
    const held = this.generationLockContext.getStore();
    if (held?.has(key)) return task();

    const prev = this.generationLockChains.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => current);
    this.generationLockChains.set(key, tail);

    await prev;
    try {
      const nextHeld = new Set(held ?? []);
      nextHeld.add(key);
      return await this.generationLockContext.run(nextHeld, task);
    } finally {
      release();
      if (this.generationLockChains.get(key) === tail) {
        this.generationLockChains.delete(key);
      }
    }
  }

  /**
   * 规范化端点 URL：去除末尾斜杠，避免 `${endpoint}/sdapi/v1/...` 出现双斜杠。
   */
  private normalizeEndpoint(endpoint: string): string {
    const ep = (endpoint || '').trim();
    if (!ep) {
      return DEFAULT_ENDPOINT;
    }
    return ep.replace(/\/+$/, '');
  }

  /** 清洗并截断错误细节，避免整页 HTML / 超长响应被持久化进聊天记录。 */
  private sanitizeErrorDetail(text: string, maxLen = 300): string {
    const cleaned = String(text || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) return '';
    return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
  }

  /** 生图尺寸归一：限制 64–2048 并对齐到 8 的倍数。 */
  private sanitizeDimension(value: unknown, fallback = 1024): number {
    const n = typeof value === 'number' ? value : Number(value);
    const base = Number.isFinite(n) && n > 0 ? n : fallback;
    const clamped = Math.min(2048, Math.max(64, Math.round(base)));
    return Math.max(8, Math.round(clamped / 8) * 8);
  }

  /**
   * 从 base64 编码的 PNG 数据中解析原始图片尺寸。
   *
   * 【重点标记 - 图片变扁修复】
   * img2img 默认将 init_images resize 到 width×height，若角色卡原图非正方形
   * （如 512×768 竖图），强制 resize 到 512×512 会导致图片变扁。
   * 本方法解析 PNG IHDR chunk 获取原始宽高，用于按宽高比计算目标尺寸。
   *
   * PNG 文件结构：
   *   - 字节 0-7：PNG 签名（89 50 4E 47 0D 0A 1A 0A）
   *   - 字节 8-11：IHDR chunk 长度（固定 13）
   *   - 字节 12-15："IHDR"（49 48 44 52）
   *   - 字节 16-19：宽度（4 字节 big-endian）
   *   - 字节 20-23：高度（4 字节 big-endian）
   *
   * @param base64 PNG 图片的 base64 字符串（不含 data: 前缀）
   * @returns `{ width, height }` 或 `null`（非 PNG / 解析失败）
   */
  private getPngDimensionsFromBase64(base64: string): { width: number; height: number } | null {
    try {
      const buffer = Buffer.from(base64, 'base64');
      if (buffer.length < 24) return null;
      // 检查 PNG 签名
      if (
        buffer[0] !== 0x89 ||
        buffer[1] !== 0x50 ||
        buffer[2] !== 0x4e ||
        buffer[3] !== 0x47
      ) {
        return null;
      }
      const width = buffer.readUInt32BE(16);
      const height = buffer.readUInt32BE(20);
      if (width <= 0 || height <= 0) return null;
      return { width, height };
    } catch {
      return null;
    }
  }

  /**
   * 按原始宽高比计算目标生成尺寸（长边 512，短边对齐到 64 的倍数）。
   *
   * 【重点标记 - 图片变扁修复】
   * SD 的 width/height 必须是 8 或 64 的倍数（取决于模型），本方法对齐到 64。
   *
   * @param originalWidth 原始宽度
   * @param originalHeight 原始高度
   * @param longSideTarget 长边目标像素（默认 512）
   * @returns `{ width, height }` 已对齐到 64 的倍数
   */
  private calculateAspectRatioDimensions(
    originalWidth: number,
    originalHeight: number,
    longSideTarget: number = DEFAULT_WIDTH
  ): { width: number; height: number } {
    const longSide = Math.max(originalWidth, originalHeight);
    const scale = longSideTarget / longSide;
    let width = Math.round((originalWidth * scale) / 64) * 64;
    let height = Math.round((originalHeight * scale) / 64) * 64;
    // 确保最小 64
    width = Math.max(64, width);
    height = Math.max(64, height);
    return { width, height };
  }

  /**
   * [2026-10-24] 从 `/sdapi/v1/txt2img` 响应里解析**实际使用**的 seed。
   *
   * Forge 把采样信息放在 `info` 字段，正常是 **JSON 字符串**（部分版本直接给对象）。
   * 请求传 `seed: -1`（随机）时，真实值只存在于这里，因此必须解析后回传给渲染进程，
   * 否则用户无法「挑一个满意的 seed 固定下来」。
   *
   * 解析失败返回 undefined —— 宁可显示「未知」，也不伪造一个看似可复现的 seed。
   */
  private extractSeed(data: any): number | undefined {
    try {
      const info = typeof data?.info === 'string' ? JSON.parse(data.info) : data?.info;
      const seed = info?.seed;
      if (typeof seed === 'number' && Number.isFinite(seed)) return seed;
      if (typeof seed === 'string' && /^\d+$/.test(seed)) return Number(seed);
    } catch {
      // info 不是合法 JSON：不伪造
    }
    return undefined;
  }

  /**
   * 格式化 HTTP 错误响应为用户友好的错误消息。
   *
   * 【重点标记 - 404 错误友好提示】
   * SD WebUI Forge Neo 默认不启用 API（`/sdapi/v1/*` 路由不注册），
   * 未添加 `--api` 启动参数时所有 API 请求返回 HTTP 404 `{"detail":"Not Found"}`。
   * 此方法检测 404 并给出可操作的提示，引导用户修改 `webui-user.bat`。
   *
   * @param response fetch Response 对象
   * @param errorText 响应体文本（可选）
   * @returns 用户友好的错误消息
   */
  private formatHttpError(response: Response, errorText: string): string {
    const detail = this.sanitizeErrorDetail(errorText || response.statusText);
    if (response.status === 404) {
      return (
        `SD WebUI API 不可用（HTTP 404）。\n` +
        `请确认 Forge Neo 启动时已添加 --api 参数：\n` +
        `  在 webui-user.bat 中设置 set COMMANDLINE_ARGS=--api\n` +
        `修改后需关闭并重新启动 SD WebUI。\n` +
        `原始响应：${detail}`
      );
    }
    if (response.status === 401 || response.status === 403) {
      return `SD WebUI 鉴权失败（HTTP ${response.status}）。若启用了 --api-auth，请确认账号密码配置正确。${detail ? ` - ${detail}` : ''}`;
    }
    return `SD WebUI 返回 HTTP ${response.status} ${response.statusText}${detail ? ` - ${detail}` : ''}`;
  }

  /**
   * 带超时的 fetch 封装。
   * 通过 AbortController 实现单次请求超时，超时后抛出可识别的错误。
   *
   * @param url 请求 URL
   * @param init fetch 初始化参数
   * @param timeoutMs 超时毫秒
   * @returns fetch Response
   */
  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number
  ): Promise<Response> {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('protocol');
      }
    } catch {
      throw new Error(`SD WebUI 端点格式无效（需以 http:// 或 https:// 开头）：${url}`);
    }
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
      });
      return response;
    } catch (error) {
      // 区分超时与其他网络错误，便于上层给出友好提示
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`请求超时（${timeoutMs / 1000}秒）`);
      }
      // fetch 网络错误（连接被拒绝/DNS 失败等）通常是 TypeError
      if (error instanceof TypeError) {
        throw new Error(
          `无法连接到 SD WebUI（${url}），请确认 Forge Neo 已启动且开启了 --api 参数。原始错误：${error.message}`
        );
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * 检查 SD WebUI API 状态。
   * Spec: add-ai-expression-generation / Task 1
   *
   * GET `${endpoint}/sdapi/v1/options`，返回当前模型 checkpoint 名称。
   * 同时查询 `/sdapi/v1/script-info` 检测 ADetailer 扩展是否可用。
   *
   * @param input [2026-11-13] Task 3 改为联合入参：字符串 = endpoint（旧调用方逐字兼容）；
   *   对象 = `{ endpoint?, modelType?, animaCheckpoint?, minimaxComfyUrl? }`。
   *   - modelType==='minimax-h3'：改探 ComfyUI `GET /system_stats`，回传 `minimaxOnline`
   *    （available 即该值；**不探测 Forge**——minimax 用户可能根本没开 Forge）；
   *   - animaCheckpoint 透传给 Task 2 已有校验逻辑（IPC 层此前未接线，本次补齐）；
   *   - 其余引擎行为与改造前逐字一致。
   * @returns `{ available: true, currentModel, adetailerAvailable }` 或 `{ available: false, error }`
   */
  async checkStatus(input: string | SDStatusCheckInput = {}): Promise<SDStatusResult> {
    const parsed: SDStatusCheckInput = typeof input === 'string' ? { endpoint: input } : (input || {});
    const animaCheckpoint = parsed.animaCheckpoint;

    // [2026-11-13] Task 3：minimax-h3 引擎只探 ComfyUI，Forge 各端点一概不碰
    if (parsed.modelType && this.normalizeModelType(parsed.modelType) === 'minimax-h3') {
      const comfyUrl = parsed.minimaxComfyUrl?.trim() || MINIMAX_DEFAULT_COMFY_URL;
      const online = await minimaxH3Service.probe(comfyUrl);
      console.log('[SDGenerationService] checkStatus: minimax-h3 probe', comfyUrl, '→ online =', online);
      return {
        available: online,
        minimaxOnline: online,
        ...(online ? {} : { error: `MiniMax 后端未启动（${comfyUrl}）` }),
      };
    }

    const ep = this.normalizeEndpoint(parsed.endpoint || '');
    const url = `${ep}/sdapi/v1/options`;

    try {
      console.log('[SDGenerationService] checkStatus: GET', url);
      const response = await this.fetchWithTimeout(url, { method: 'GET' }, SHORT_TIMEOUT_MS);

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        return {
          available: false,
          error: this.formatHttpError(response, errorText),
        };
      }

      const data = (await response.json()) as { sd_model_checkpoint?: string };

      // 【重点标记 - ADetailer 可用性检测】
      // 查询 /sdapi/v1/script-info 检测 ADetailer 扩展是否安装并可用。
      // 失败时不影响主流程，仅 adetailerAvailable = false。
      let adetailerAvailable = false;
      try {
        const scriptInfoUrl = `${ep}/sdapi/v1/script-info`;
        const scriptResponse = await this.fetchWithTimeout(
          scriptInfoUrl,
          { method: 'GET' },
          SHORT_TIMEOUT_MS
        );
        if (scriptResponse.ok) {
          const scripts = (await scriptResponse.json()) as Array<{ name?: string; is_alwayson?: boolean }>;
          adetailerAvailable = scripts.some(
            (s) => s.name === 'ADetailer' || s.name === 'adetailer'
          );
          console.log('[SDGenerationService] checkStatus: ADetailer available =', adetailerAvailable);
        }
      } catch (scriptError) {
        // script-info 查询失败不影响状态检查主流程
        console.warn('[SDGenerationService] checkStatus: script-info query failed:', scriptError);
      }

      // [2026-11-13] Task 2：调用方传入 animaCheckpoint 时额外校验其可用性
      //（仅回传可选字段，失败不影响 available 主字段）。
      let animaCheckpointAvailable: boolean | undefined;
      if (animaCheckpoint && animaCheckpoint.trim()) {
        const verify = await this.verifyAnimaCheckpoint(ep, animaCheckpoint.trim());
        animaCheckpointAvailable = verify.ok;
        if (!verify.ok) {
          console.warn('[SDGenerationService] checkStatus:', verify.error);
        }
      }

      return {
        available: true,
        currentModel: data.sd_model_checkpoint,
        adetailerAvailable,
        // [2026-10-30] SDXL 条件通道能力（ControlNet / IP-Adapter）。
        // getSdxlCapabilities 内部已吞掉异常并返回降级对象，探测失败不影响 available。
        conditioning: await this.getSdxlCapabilities(ep),
        ...(animaCheckpointAvailable !== undefined ? { animaCheckpointAvailable } : {}),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[SDGenerationService] checkStatus failed:', message);
      return { available: false, error: message };
    }
  }

  /**
   * [2026-10-30] 获取（并缓存）某个端点的 SDXL 条件通道能力。
   *
   * 失败时返回 `evaluateCapabilities({ error })` 的降级对象，**绝不抛异常**
   * （降级路径（固定 seed + 特征 tag）必须仍能出图）。
   */
  private async getSdxlCapabilities(endpoint: string): Promise<SdxlConditionCapabilities> {
    const now = Date.now();
    if (
      sdxlCapabilitiesCache &&
      sdxlCapabilitiesCache.endpoint === endpoint &&
      now - sdxlCapabilitiesCache.at < SDXL_CAPABILITIES_CACHE_TTL_MS
    ) {
      return sdxlCapabilitiesCache.value;
    }

    let value: SdxlConditionCapabilities;
    try {
      value = await probeSdxlConditionCapabilities(endpoint);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn('[SDGenerationService] getSdxlCapabilities: 探测失败，降级', message);
      value = evaluateCapabilities({ error: message });
    }

    sdxlCapabilitiesCache = { endpoint, at: Date.now(), value };
    return value;
  }

  /**
   * [2026-10-30] 把 consistency 配置 + 端点能力解析成本次请求的条件计划。
   *
   * 未启用时**不探测**（零副作用：不联网、不产生 units / mask / warning / usedConditioning）。
   */
  private async resolvePlanForRequest(
    scene: 'txt2img' | 'img2img',
    endpoint: string,
    options: SDGenerationOptions
  ): Promise<ResolvedConsistencyRequest> {
    const consistency = options.consistency;
    if (!consistency || consistency.enabled === false) {
      return resolveConsistencyRequest({
        scene,
        consistency,
        capabilities: evaluateCapabilities({}),
        baseDenoisingStrength: options.denoisingStrength,
      });
    }

    return resolveConsistencyRequest({
      scene,
      consistency,
      capabilities: await this.getSdxlCapabilities(endpoint),
      baseDenoisingStrength: options.denoisingStrength,
    });
  }

  /**
   * 获取 SD WebUI 已加载的模型列表。
   * Spec: add-ai-expression-generation / Task 1
   *
   * GET `${endpoint}/sdapi/v1/sd-models`。
   *
   * @param endpoint SD WebUI API 端点
   * @returns `{ success, models, error? }`
   */
  async getModels(
    endpoint: string
  ): Promise<{ success: boolean; models: SDModel[]; error?: string }> {
    const ep = this.normalizeEndpoint(endpoint);
    const url = `${ep}/sdapi/v1/sd-models`;

    try {
      console.log('[SDGenerationService] getModels: GET', url);
      const response = await this.fetchWithTimeout(url, { method: 'GET' }, SHORT_TIMEOUT_MS);

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        return {
          success: false,
          models: [],
          error: this.formatHttpError(response, errorText),
        };
      }

      const data = (await response.json()) as SDModel[];
      // 防御性兜底：API 偶尔可能返回 null
      const models = Array.isArray(data) ? data : [];
      return { success: true, models };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[SDGenerationService] getModels failed:', message);
      return { success: false, models: [], error: message };
    }
  }

  /**
   * 从角色卡 PNG 文件提取基底图片（base64）。
   * Spec: add-ai-expression-generation / Task 1
   *
   * 角色卡 PNG 文件本身就是图片（tEXt chunk 中存放 JSON 元数据，但 PNG 图像数据
   * 即为角色基底图片），因此直接读取文件二进制并转 base64 即可，无需解析 PNG chunk。
   *
   * 与 avatarService 读取角色卡的方式一致：使用 `fs.readFileSync` + `Buffer.toString('base64')`。
   * 返回的 base64 不含 `data:image/png;base64,` 前缀，可直接传给 SD WebUI 的 `init_images`。
   *
   * @param characterCardPath 角色卡 PNG 文件绝对路径
   * @returns `{ success, imageBase64?, error? }`
   */
  async extractBaseImage(
    characterCardPath: string
  ): Promise<{ success: boolean; imageBase64?: string; error?: string }> {
    try {
      if (!characterCardPath) {
        return { success: false, error: 'characterCardPath 不能为空' };
      }
      if (!fsSync.existsSync(characterCardPath)) {
        return { success: false, error: `角色卡文件不存在：${characterCardPath}` };
      }

      console.log('[SDGenerationService] extractBaseImage: reading', characterCardPath);
      const buffer = fsSync.readFileSync(characterCardPath);
      const imageBase64 = buffer.toString('base64');
      console.log(
        '[SDGenerationService] extractBaseImage: success, size=',
        buffer.length,
        'bytes'
      );
      return { success: true, imageBase64 };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[SDGenerationService] extractBaseImage failed:', message);
      return { success: false, error: message };
    }
  }

  /**
   * 将角色视觉特征 tag 与 LoRA 模型标签注入到 SD 提示词中。
   *
   * 【重点标记 - txt2img 立绘生成强制携带特征】
   * 本方法原为 `generateExpression` 内联逻辑，现提取为独立私有方法，供
   * `generateTxt2Img` 复用。这确保立绘生成（强制 txt2img 路径，不走 img2img）
   * 也能准确应用角色特征 tag 和 LoRA 模型，与表情/素材生成保持一致的角色一致性。
   *
   * 处理流程：
   * 1. 读取 options.characterTraits，过滤空字符串，拼接为逗号分隔字符串
   * 2. 替换 prompt 中所有 {traits} 占位符（使用函数形式避免 $ 特殊字符干扰）
   * 3. 若 traits 为空，{traits} 替换为空字符串
   * 4. 清理替换后可能产生的多余逗号与空格（连续逗号 / 开头结尾逗号 / 多余空格）
   * 5. 将 options.selectedLoras 转为 <lora:name:weight> 标签，注入到 prompt 前部
   *    （Forge Neo 的 prompt parser 自动解析 <lora:...> 标签并加载对应 LoRA 文件）
   *
   * @param prompt 原始提示词（可能含 {traits} 占位符）
   * @param options SD 生成选项（读取 characterTraits 与 selectedLoras）
   * @param context 可选。一致性开启时改走 sdxlPromptSpec 的排序 / 加权限幅实现；
   *                缺省时逐字保持改造前的行为（第三参可选，旧调用方无需改动）
   * @returns 处理后的提示词（已替换 {traits} + 注入 LoRA 标签）
   */
  private applyTraitsAndLora(
    prompt: string,
    options: SDGenerationOptions,
    context?: {
      /** 启用一致性时改走 applyConsistencyToPrompt（排序 + 加权限幅 + 占位符注入） */
      consistencyEnabled?: boolean;
      /** 本次请求实际是否挂了 IP-Adapter（决定特征权重上限 1.3 / 1.5） */
      ipAdapterActive?: boolean;
      ipAdapterWeight?: number;
    },
  ): string {
    let result = prompt;

    // ===== {traits} 占位符替换 =====
    const traitsRaw = options.characterTraits || [];
    // 【Bug 修复 - tag 数量不符】日志记录输入特征数与最终拼接字符串，
    // 便于用户对照「特征生成阶段 tag 数」与「图片生成阶段 tag 数」是否一致
    const nonEmptyTraitCount = traitsRaw.filter(
      (t) => (t?.text ?? '').trim().length > 0,
    ).length;
    // 【Spec: add-sdxl-prompt-weight-support / Task 2 - SubTask 2.4】
    // 统计带非默认权重的 tag 数量，便于调试 prompt 权重注入是否正确
    const weightedCount = traitsRaw.filter(
      (t) => t.weight !== undefined && t.weight !== 1.0,
    ).length;

    if (context?.consistencyEnabled) {
      // [2026-10-30] 一致性路径：特征排序 / 核心加权限幅 / 占位符注入统一交给 sdxlPromptSpec，
      // 不再重复实现手写拼接（两个真源必然漂移）。
      const traitOpts = {
        ipAdapterActive: !!context.ipAdapterActive,
        ipAdapterWeight: context.ipAdapterWeight,
      };
      const dedupedCount = new Set(
        traitsRaw
          .map((t) => (t?.text ?? '').trim().toLowerCase())
          .filter((key) => key.length > 0),
      ).size;
      if (dedupedCount < nonEmptyTraitCount) {
        console.warn(
          `[sdGenerationService] applyTraitsAndLora: 检测到 ${nonEmptyTraitCount - dedupedCount} 条重复 tag，已去重（${nonEmptyTraitCount} → ${dedupedCount}）`,
        );
      }
      const tags = buildConsistencyTraitTags(traitsRaw, traitOpts);
      console.log(
        `[sdGenerationService] applyTraitsAndLora: Applied ${dedupedCount} traits (${weightedCount} with non-default weight), 拼接为:`,
        tags || '(空)',
      );
      logger.debug(
        `applyTraitsAndLora: Applied ${dedupedCount} traits (${weightedCount} with non-default weight)`,
        tags || '(空)'
      );
      result = applyConsistencyToPrompt(prompt, traitsRaw, traitOpts);
    } else {
      // ⚠️ 【重点标记 - SD 生成前去重】2026-08-07 用户反馈：
      // 若 characterTraits 含重复 tag（如 [{text:'dog_girl'}, {text:'dog_girl'}, {text:'white_fur'}]），
      // 未去重直接拼接会导致 SD 对该 tag 多次加权，影响生成质量。
      // 此处对 trim 后的 text 做大小写不敏感去重（保留首次出现的项，维持原有顺序）。
      // 前端 enabledTraitTexts 已做源头去重，此处为防御性兜底，保护所有调用方
      // （含 expression 生成等其他路径可能传入未去重的 traits）。
      //
      // 「应用层去重已足够」是错误假设——prompt 构建链路最后一环（注入 SD prompt 前）必须做防御性去重。
      //
      // 【重点标记 - SDXL 权重格式化（Spec: add-sdxl-prompt-weight-support / Task 2）】
      // 每个项可携带 weight 字段（默认 1.0 / undefined）。对 `weight !== 1.0 && weight !== undefined`
      // 的项格式化为 Forge Neo 兼容的 `(text:weight)` 语法（如 `(blue_eyes:1.5)`，冒号两侧无空格），
      // 参考 modules/prompt_parser.py 的 lark 规则 `:\s*([+-]?[.\d]+)\s*\)`。
      // 关键：去重 key 必须使用 text.toLowerCase()（不带权重语法），否则 `blue_eyes` 与
      // `(blue_eyes:1.5)` 不会被识别为重复。先计算 formatted text，再以 text 为 key 去重，
      // 保留首次出现项（含其权重设置——若 weight=1.5 的项先出现，weight=0.8 的重复项会被丢弃）。
      // 使用 Math.round(weight * 10) / 10 保留 1 位小数精度，避免浮点误差（如 1.5000000001）。
      const seenKeys = new Set<string>();
      const traitsStr = traitsRaw
        .map((t) => {
          const text = (t?.text ?? '').trim();
          if (text.length === 0) return { formatted: '', key: '' };
          // 权重格式化：仅对 weight !== undefined && weight !== 1.0 的项应用 (text:weight) 语法
          const w = t.weight;
          const hasNonDefaultWeight = w !== undefined && w !== 1.0;
          const formatted = hasNonDefaultWeight
            ? `(${text}:${Math.round(w! * 10) / 10})`
            : text;
          return { formatted, key: text.toLowerCase() };
        })
        .filter((entry) => {
          if (entry.formatted.length === 0) return false;
          if (seenKeys.has(entry.key)) return false;
          seenKeys.add(entry.key);
          return true;
        })
        .map((entry) => entry.formatted)
        .join(', ');
      const dedupedCount = seenKeys.size;
      if (dedupedCount < nonEmptyTraitCount) {
        console.warn(
          `[sdGenerationService] applyTraitsAndLora: 检测到 ${nonEmptyTraitCount - dedupedCount} 条重复 tag，已去重（${nonEmptyTraitCount} → ${dedupedCount}）`,
        );
      }
      console.log(
        `[sdGenerationService] applyTraitsAndLora: Applied ${dedupedCount} traits (${weightedCount} with non-default weight), 拼接为:`,
        traitsStr || '(空)',
      );
      // 【Spec: enhance-conversation-image-auditability / Task 2.5】落盘 traits 拼接中间结果
      logger.debug(
        `applyTraitsAndLora: Applied ${dedupedCount} traits (${weightedCount} with non-default weight)`,
        traitsStr || '(空)'
      );
      result = result.replace(/\{traits\}/g, () => traitsStr);
    }

    // ===== {camera} 占位符替换 =====
    // 【2026-08-06 新增】{camera} 占位符：视角镜头下拉选择（dynamicCamera）
    // - 未选择时为 undefined，替换为空字符串，由下方统一逗号清理逻辑处理多余逗号
    // - 仅 illustration / general 模板含 {camera} 占位符（three-view 模板不含，固定 view 避免冲突）
    const cameraStr = options.dynamicCamera ?? '';
    console.log(
      '[sdGenerationService] applyTraitsAndLora: camera 字段',
      'camera=', cameraStr || '(空)',
    );
    // 【Spec: enhance-conversation-image-auditability / Task 2.5】落盘 camera 字段中间结果
    logger.debug(
      'applyTraitsAndLora: camera 字段',
      cameraStr || '(空)'
    );
    result = result.replace(/\{camera\}/g, () => cameraStr);

    // ===== 注入人物数量约束 tag（高分辨率时防止生成多角色）=====
    // 【重点标记 - 高分辨率约束】Spec: fix-asset-trait-and-scene-defects / Task 2
    // 当 options.characterGenderTag 存在时（由 buildSdOptions 在分辨率 ≥ 1024×1024 时填充），
    // 将 `1girl` / `1boy` 注入到 prompt 开头（SD 对位置不敏感，开头优先级更高）。
    // 仅当 prompt 中尚未包含该 tag 时注入，避免重复。
    // 注：此处在逗号清理之前执行，确保任何多余逗号由下方统一清理逻辑处理。
    if (options.characterGenderTag) {
      const genderTag = options.characterGenderTag;
      if (!result.includes(genderTag)) {
        result = `${genderTag}, ${result}`;
        console.log(
          '[sdGenerationService] applyTraitsAndLora: 注入人物数量约束 tag:',
          genderTag,
        );
        // 【Spec: enhance-conversation-image-auditability / Task 2.5】落盘 gender tag 注入
        logger.debug(
          'applyTraitsAndLora: 注入人物数量约束 tag',
          genderTag
        );
      }
    }

    // 清理 {traits} / {camera} 替换后可能产生的多余逗号与空格
    // 场景：模板 `portrait, {traits}, {camera}, looking at viewer` + 空 traits + 空 camera
    //       → `portrait, , , looking at viewer`
    let prevPrompt: string;
    do {
      prevPrompt = result;
      result = result.replace(/,\s*,/g, ',');
    } while (result !== prevPrompt);
    result = result.replace(/^\s*,\s*/, ''); // 清理开头逗号
    result = result.replace(/\s*,\s*$/, ''); // 清理结尾逗号
    result = result.replace(/\s{2,}/g, ' '); // 清理多余空格
    result = result.trim();

    // ===== LoRA 模型标签注入 =====
    // [2026-10-23] 拼接逻辑抽到 loraPromptTags（单一真源）：
    // Qwen 路径也要注入 LoRA，两处各写一份必然漂移（名字校验/权重钳制/去重规则会不一致）。
    // 对既有 SDXL 调用方而言输出完全不变（合法输入下逐字一致）。
    const loraTags = buildLoraPromptTags(options.selectedLoras);
    if (loraTags) {
      result = `${loraTags} ${result}`;
      console.log('[sdGenerationService] Injected LoRA tags:', loraTags);
      // 【Spec: enhance-conversation-image-auditability / Task 2.5】落盘 LoRA 标签注入
      logger.debug('applyTraitsAndLora: Injected LoRA tags', loraTags);
    }

    return result;
  }

  /**
   * [2026-10-30] 构建 ADetailer 脚本参数（`args[1]`）。
   *
   * 【重点标记 - 逐字迁移】本方法由 `executeImg2ImgPass` 的内联逻辑抽出，字段名与默认值
   * 与改造前**逐项相同**（ADetailer-Neo 的 `ADetailerArgs` 是 `extra="forbid"`，
   * 多一个字段就会抛 ValidationError）。txt2img（SDXL）与 img2img 共用同一份构造逻辑。
   */
  private buildAdetailerArgs(
    prompt: string,
    negativePrompt: string,
    options: SDGenerationOptions,
  ): Record<string, unknown> {
    const adModel = options.adModel || ADETAILER_MODEL;
    const adConfidence = options.adConfidence ?? ADETAILER_CONFIDENCE;
    const adDenoisingStrength = options.adDenoisingStrength ?? ADETAILER_DENOISING_STRENGTH;
    const adMaskBlur = options.adMaskBlur ?? ADETAILER_MASK_BLUR;
    const adDilateErode = options.adDilateErode ?? ADETAILER_DILATE_ERODE;
    const adInpaintOnlyMasked = options.adInpaintOnlyMasked ?? ADETAILER_INPAINT_ONLY_MASKED;
    const adInpaintOnlyMaskedPadding =
      options.adInpaintOnlyMaskedPadding ?? ADETAILER_INPAINT_ONLY_MASKED_PADDING;

    // 【重点标记 - ADetailer 独立负面提示词（2026-07-29 源码核验）】
    // 优先使用 ADetailer 专用负面提示词（可针对性优化面部，如 "deformed, bad face"），
    // 未配置时回退到主负面提示词。源码：ADetailer-Neo args.py:50 ad_negative_prompt。
    const adNegativePromptValue =
      options.adNegativePrompt && options.adNegativePrompt.trim()
        ? options.adNegativePrompt
        : negativePrompt;

    const adArgs: Record<string, unknown> = {
      ad_model: adModel,
      ad_prompt: prompt,
      ad_negative_prompt: adNegativePromptValue,
      ad_confidence: adConfidence,
      ad_denoising_strength: adDenoisingStrength,
      ad_mask_blur: adMaskBlur,
      ad_dilate_erode: adDilateErode,
      ad_inpaint_only_masked: adInpaintOnlyMasked,
      ad_inpaint_only_masked_padding: adInpaintOnlyMaskedPadding,
    };

    // 强制启用独立修复尺寸，面部 inpaint 在 1024×1024 高分辨率下进行
    adArgs.ad_use_inpaint_width_height = true;
    adArgs.ad_inpaint_width = Math.max(options.adInpaintWidth ?? ADETAILER_INPAINT_WIDTH, 512);
    adArgs.ad_inpaint_height = Math.max(options.adInpaintHeight ?? ADETAILER_INPAINT_HEIGHT, 512);

    // 【重点标记 - ADetailer 独立高质量参数（2026-07-29）】
    // 强制启用独立步数/CFG/采样器，面部修复使用高质量参数：
    // - ad_steps: 30（比主生成更多步数，面部细节更丰富）
    // - ad_cfg_scale: 5.0（强引导，面部特征更准确）
    // - ad_sampler: DPM++ 2M SDE + Karras（高质量二阶采样器）
    adArgs.ad_use_steps = true;
    adArgs.ad_steps = options.adSteps ?? 30;

    adArgs.ad_use_cfg_scale = true;
    adArgs.ad_cfg_scale = options.adCfgScale ?? 5.0;

    const adSamplerName = options.adSampler && options.adSampler !== 'Use same sampler'
      ? options.adSampler
      : 'DPM++ 2M SDE';
    adArgs.ad_use_sampler = true;
    adArgs.ad_sampler = adSamplerName;

    const adSchedulerName = options.adScheduler && options.adScheduler !== 'Use same scheduler'
      ? options.adScheduler
      : 'Karras';
    adArgs.ad_scheduler = adSchedulerName;

    // 【重点标记 - ADetailer 独立噪声倍率（2026-07-29 源码核验）】
    // 源码：ADetailer-Neo args.py:78-79 ad_use_noise_multiplier / ad_noise_multiplier（0.5-1.5）。
    // 增大倍率可增加面部修复细节丰富度，但过高可能引入噪声。默认 1.0（标准）。
    adArgs.ad_use_noise_multiplier = options.adUseNoiseMultiplier ?? true;
    adArgs.ad_noise_multiplier = options.adNoiseMultiplier ?? 1.0;

    // 【重点标记 - Furry/拟人生物面部识别扩展（2026-08-07）】
    // 仅当 adModel 为 YOLO-World 系列（文件名含 "world"）时透传 ad_model_classes，
    // 实现「零样本开放词汇检测」：用户可填入文本提示如
    // "furry face, anthro head, animal head, kemono face" 检测任意类别。
    // 非 YOLO-World 模型此字段被 ADetailer-Neo 忽略，且 ultralytics_predict 仅在
    // model 是 YOLO-World 实例时才消费 classes 参数，因此条件透传避免无效负载。
    // 源码：ADetailer-Neo args.py `ad_model_classes` + ultralytics_predict `classes`。
    const isYoloWorldModel = adModel.toLowerCase().includes('world');
    const adModelClassesValue = options.adModelClasses?.trim();
    if (isYoloWorldModel && adModelClassesValue) {
      adArgs.ad_model_classes = adModelClassesValue;
    }

    return adArgs;
  }

  /**
   * 将任意 modelType 值归一到当前支持的四类引擎。
   *
   * 归一规则与渲染层共用 `shared/utils/imageEngine.ts` 单一真源：
   * 'qwen-image-2.1' / 'anima' / 'minimax-h3' 直接识别，其余一切（含 undefined / 未知值）→ 'sdxl'。
   */
  private normalizeModelType(modelType: unknown): SDModelType {
    return normalizeImageEngine(modelType) as SDModelType;
  }

  /**
   * [2026-10-23] 解析某次生成应挂载的 additional modules。
   *
   * 仅 qwen-image-2.1 需要额外模块（文本编码器 + VAE），其余模型返回空数组以清空遗留模块。
   *
   * 优先级：调用方显式指定（options.qwen21TextEncoder / qwen21Vae）> 常量默认值。
   * 允许调用方覆盖，是因为用户可能用不同的微调权重文件名（如 -UC / -v2 后缀）。
   *
   * @returns 模块文件名数组；非 2.1 模型返回 空数组
   */
  private resolveAdditionalModules(options: SDGenerationOptions): string[] {
    const modelType = this.normalizeModelType(options.modelType);
    if (modelType !== 'qwen-image-2.1') {
      return [];
    }
    return [
      options.qwen21TextEncoder || QWEN21_DEFAULT_TEXT_ENCODER,
      options.qwen21Vae || QWEN21_DEFAULT_VAE,
    ];
  }
  /**
   * 切换 SD WebUI 当前模型，并可选同时挂载 additional modules（文本编码器 / VAE）。
   * 内部辅助方法，仅在 `options.model` 提供时调用。
   *
   * POST `${endpoint}/sdapi/v1/options` with `{ sd_model_checkpoint: model, forge_additional_modules?: [...] }`。
   *
   * 【重点标记 - 2026-10-23 新增 modules 参数】
   * 仅设置 sd_model_checkpoint 对 Qwen-Image-2.1 不够：其 forge 引擎（qwen21.py）只含 transformer，
   * 文本编码器（Qwen3-VL-8B）与 VAE 必须通过 forge_additional_modules 挂载，
   * 否则生成时报 You do not have Qwen3 state dict! / You do not have VAE state dict!。
   *
   * @param endpoint SD WebUI API 端点
   * @param model 模型 checkpoint 标题（来自 getModels 返回的 title）
   * @param modules 可选。数组=设置这些模块；`[]`=显式清空（切回 SDXL 时必须清空，
   *                避免残留 qwen 编码器占显存）；`undefined`=不改动（保持旧行为）
   * @returns `{ success, error? }`
   */
  private async switchModel(
    endpoint: string,
    model: string,
    modules?: string[]
  ): Promise<{ success: boolean; error?: string }> {
    const ep = this.normalizeEndpoint(endpoint);
    const url = `${ep}/sdapi/v1/options`;

    try {
      console.log('[SDGenerationService] switchModel: switching to', model, modules ? `modules=${JSON.stringify(modules)}` : '');
      const payload: Record<string, unknown> = { sd_model_checkpoint: model };
      if (modules !== undefined) {
        payload.forge_additional_modules = modules;
      }
      const response = await this.fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        // [2026-10-23] 挂载 17GB 文本编码器耗时远长于单纯切 checkpoint，超时需放宽
        modules !== undefined ? MODEL_LOAD_TIMEOUT_MS : SHORT_TIMEOUT_MS
      );

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        return {
          success: false,
          error: `切换模型失败：${this.formatHttpError(response, errorText)}`,
        };
      }

      console.log('[SDGenerationService] switchModel: success');
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[SDGenerationService] switchModel failed:', message);
      return { success: false, error: message };
    }
  }

  /**
   * [2026-11-13] 校验目标 Anima checkpoint 是否存在于 Forge 模型列表（Task 2）。
   *
   * 通过 `getModels`（GET /sdapi/v1/sd-models）拉取列表，按文件名去扩展名、忽略大小写
   * 与 hash 后缀做包含匹配（animaCheckpointMatches）。校验通过结果按 endpoint+checkpoint
   * 缓存 5 分钟，避免每次生成重复网络往返；缺失/拉取失败**不缓存**（用户补装模型后立即可用）。
   *
   * @returns `{ ok: true }` 或 `{ ok: false, error }`（error 为可直接回传调用方的可读信息）
   */
  private async verifyAnimaCheckpoint(
    normalizedEndpoint: string,
    checkpoint: string
  ): Promise<{ ok: boolean; error?: string }> {
    const cached = animaCheckpointVerifiedCache;
    if (
      cached &&
      cached.endpoint === normalizedEndpoint &&
      cached.checkpoint === checkpoint &&
      Date.now() - cached.at < ANIMA_CHECKPOINT_CACHE_TTL_MS
    ) {
      return { ok: true };
    }

    const modelsResult = await this.getModels(normalizedEndpoint);
    if (!modelsResult.success) {
      return {
        ok: false,
        error: `无法获取 Forge 模型列表，无法校验 Anima 底模：${modelsResult.error ?? '未知错误'}`,
      };
    }
    const found = modelsResult.models.some(
      (m) =>
        animaCheckpointMatches(m.model_name, checkpoint) ||
        animaCheckpointMatches(m.title, checkpoint)
    );
    if (!found) {
      return { ok: false, error: `Anima 模型未找到：${checkpoint}` };
    }
    animaCheckpointVerifiedCache = { endpoint: normalizedEndpoint, checkpoint, at: Date.now() };
    console.log(
      '[SDGenerationService] verifyAnimaCheckpoint: 校验通过',
      checkpoint,
      `（endpoint=${normalizedEndpoint}，已缓存 ${ANIMA_CHECKPOINT_CACHE_TTL_MS / 1000}s）`
    );
    return { ok: true };
  }

  /**
   * [2026-11-13] Anima 生成请求 POST，带网络错误退避重试（Task 2，仅 anima 路径使用）。
   *
   * 最多补 ANIMA_MAX_RETRIES(2) 次重试（总尝试 ≤ 3 次），指数退避（1s、2s）。
   * 仅对**网络类瞬时错误**重试（fetchWithTimeout 抛出的「请求超时（…）」/
   * 「无法连接到 SD WebUI（…）」）；HTTP 非 2xx 不在此重试（fetchWithTimeout 正常返回
   * response，由调用方 formatHttpError 处理）。全部失败时抛带尝试次数的错误。
   *
   * SDXL / Qwen 路径不经过本方法（不新增重试行为）。
   *
   * @param retryBaseDelayMs 退避基数（默认 ANIMA_RETRY_BASE_DELAY_MS；单测注入小值以加速）
   */
  private async postGenerationWithAnimaRetry(
    url: string,
    requestBody: Record<string, unknown>,
    retryBaseDelayMs: number = ANIMA_RETRY_BASE_DELAY_MS
  ): Promise<Response> {
    const totalAttempts = ANIMA_MAX_RETRIES + 1;
    let lastMessage = '';
    for (let attempt = 1; attempt <= totalAttempts; attempt++) {
      try {
        return await this.fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestBody),
          },
          GENERATION_TIMEOUT_MS
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // fetchWithTimeout 把 AbortError 归一为「请求超时」、TypeError 归一为「无法连接到 SD WebUI」，
        // 两者都是网络类瞬时错误；其余异常（不应出现）直接上抛，不吞语义。
        const isNetworkError =
          message.startsWith('请求超时') || message.startsWith('无法连接到 SD WebUI');
        if (!isNetworkError) {
          throw error;
        }
        lastMessage = message;
        if (attempt < totalAttempts) {
          const delayMs = retryBaseDelayMs * Math.pow(2, attempt - 1);
          console.warn(
            `[SDGenerationService] postGenerationWithAnimaRetry: 第 ${attempt}/${totalAttempts} 次尝试失败（${message}），${delayMs}ms 后重试`
          );
          await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }
    throw new Error(
      `Anima 生成请求失败（已尝试 ${totalAttempts} 次）：${lastMessage}`
    );
  }

  /**
   * [2026-11-13] Task 3：minimax-h3 引擎的统一委托出口。
   *
   * 把 minimaxH3Service（ComfyUI REST）的产物映射为与其它引擎**逐字段一致**的
   * `SDGenerationResult`：单图 `imageBase64`（纯 base64，无 data: 前缀，同 Forge images[0] 形态）、
   * `finalPrompt`（实际发送提示词，edit 工作流含 `Edit <Picture 1>. ` 前缀）、`seed`（本次实际值）。
   * 耗时不落字段（SDGenerationResult 无该契约），以日志留痕。
   * 绝不抛出：失败归一为 `{ success: false, error }`（服务统一错误结构，spec「错误处理与重试」）。
   */
  private async generateMinimaxH3(args: {
    prompt: string;
    negativePrompt?: string;
    references?: string[];
    options: SDGenerationOptions;
  }): Promise<SDGenerationResult> {
    const { prompt, negativePrompt, references = [], options } = args;
    try {
      const out = await minimaxH3Service.generate({
        prompt,
        negativePrompt,
        referenceImages: references,
        width: this.sanitizeDimension(options.txt2imgWidth),
        height: this.sanitizeDimension(options.txt2imgHeight),
        seed: Number.isFinite(options.seed) ? options.seed : undefined,
        comfyUrl: options.minimaxComfyUrl?.trim() || MINIMAX_DEFAULT_COMFY_URL,
      });
      console.log(
        '[SDGenerationService] generateMinimaxH3: success, imageBase64 length=',
        out.imageBase64.length,
        'seed=',
        out.seed,
        'elapsed=',
        out.elapsedMs,
        'ms',
      );
      return {
        success: true,
        imageBase64: out.imageBase64,
        finalPrompt: out.finalPrompt,
        seed: out.seed,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[SDGenerationService] generateMinimaxH3 failed:', message);
      logger.error(
        `生成图片失败 [minimax-h3]`,
        message,
        { sourceContext: options.sourceContext, prompt },
      );
      return { success: false, error: message };
    }
  }

  /**
   * 通过 img2img 生成表情图片。
   * Spec: add-ai-expression-generation / Task 1
   *
   * POST `${endpoint}/sdapi/v1/img2img`，请求体包含 `init_images` / 提示词 / 采样参数 /
   * ADetailer（通过 `alwayson_scripts` 触发）。
   *
   * 行为说明：
   * - 若 `options.model` 提供，先调用 `/sdapi/v1/options` 切换模型；切换失败则直接返回错误，不进行生成
   * - `options.adetailerEnabled !== false` 时启用 ADetailer（默认启用）
   * - 单次请求超时 120 秒
   * - 成功时返回 `images[0]`（base64，不含 data: 前缀）
   *
   * @param params 生成参数（端点 / 基底图 / 提示词 / 负面提示词 / 选项）
   * @returns `{ success, imageBase64?, error?, warning? }`
   */
  async generateExpression(params: SDGenerateParams): Promise<SDGenerationResult> {
    const modelType = this.normalizeModelType(params.options?.modelType);
    const lockKey = this.getGenerationLockKey(params.endpoint, modelType, params.options?.minimaxComfyUrl);
    return this.withGenerationLock(lockKey, () => this.generateExpressionImpl(params));
  }

  private async generateExpressionImpl(params: SDGenerateParams): Promise<SDGenerationResult> {
    try {
      let { baseImageBase64, prompt, negativePrompt, options = {} } = params;
      const endpoint = this.normalizeEndpoint(params.endpoint);

      // 【Spec: integrate-nl-driven-sd-models / Task 3】模型类型分流
      // [2026-10-23] 经归一后再分流，保证旧配置里残留的 'qwen-image' / 'flux2' 不会误走 SDXL 路径
      const modelType = this.normalizeModelType(options.modelType);

      // 【Spec: integrate-nl-driven-sd-models / Task 3】模型类型分流
      // 注意：txt2img 分支在 applyTraitsAndLora 之前，因为 generateTxt2Img 内部会
      // 自行调用 applyTraitsAndLora 处理 {traits} + LoRA，避免双重注入。
      // [2026-10-23] 收敛为两模型后：2.1 无条件走 txt2img（其引擎不支持 img2img）；
      // 仅 'sdxl' 走下方 img2img + ADetailer 路径。
      // [2026-11-13] Task 2：anima 走下方 img2img 骨架，但带隔离闸门（executeImg2ImgPass 内
      // 逐字段剔除 clipSkip / ADetailer / 一致性注入，采样固定 Euler a）。
      // [2026-11-13] Task 3：minimax-h3 委托 minimaxH3Service（ComfyUI REST），**不得**落入
      // 下方 SDXL/anima img2img 骨架。表情语义映射：以底图为 <Picture 1> 参考走 edit 工作流；
      // denoisingStrength / 负面词对本模型不适用（KSampler 固定 denoise=1.0，模型无负面条件输入，
      // 负面词在 minimaxH3Service 内丢弃 + warn），底图即唯一参考。
      if (modelType === 'minimax-h3') {
        return this.generateMinimaxH3({
          prompt,
          negativePrompt,
          references: baseImageBase64 ? [baseImageBase64] : [],
          options,
        });
      }
      if (modelType === 'qwen-image-2.1') {
        return this.generateTxt2Img({
          endpoint,
          prompt,
          negativePrompt,
          options,
        });
      }

      // 【隔离闸门 - [2026-11-13] Task 2】anima 不支持角色一致性注入与 ADetailer：
      // 显式开启时只记 warn 并整体忽略（不探测能力、不产 units / mask、不注入 alwayson_scripts）。
      const isAnimaEngine = modelType === 'anima';
      if (isAnimaEngine) {
        if (options.consistency?.enabled) {
          console.warn('[SDGenerationService] generateExpression: Anima 不支持角色一致性注入，已忽略');
        }
        if (options.adetailerEnabled === true) {
          console.warn('[SDGenerationService] generateExpression: Anima 不支持 ADetailer，已忽略');
        }
      }

      // 【重点标记 - 特征携带机制（Spec: add-asset-and-trait-management / Task 4）】
      // 仅 img2img 路径在此处处理 {traits} + LoRA（txt2img 路径由 generateTxt2Img 内部处理）
      // [2026-10-30] 先解析条件计划：特征权重上限取决于是否真的挂上了 IP-Adapter。
      const plan: ResolvedConsistencyRequest = isAnimaEngine
        ? { units: [] }
        : await this.resolvePlanForRequest('img2img', endpoint, options);
      prompt = this.applyTraitsAndLora(prompt, options, {
        consistencyEnabled: isAnimaEngine ? false : !!options.consistency?.enabled,
        ipAdapterActive: !!plan.usedConditioning?.ipAdapter,
        ipAdapterWeight: plan.usedConditioning?.ipAdapter?.weight,
      });

      // 参数校验（仅 img2img 模型需要基底图片）
      if (!baseImageBase64) {
        return { success: false, error: 'baseImageBase64 不能为空' };
      }
      if (!prompt) {
        return { success: false, error: 'prompt 不能为空' };
      }

      // [2026-11-13] Task 2：anima 生成前置处理 —— checkpoint 校验（缺失则**不发**生成请求）
      // + 正向基线 tag 注入（负向基线在下方 negativePromptValue 合并）。
      // 放在参数校验之后，避免无效请求浪费 /sd-models 网络往返。
      if (isAnimaEngine) {
        const checkpoint = options.animaCheckpoint?.trim() || ANIMA_DEFAULT_CHECKPOINT;
        const verify = await this.verifyAnimaCheckpoint(endpoint, checkpoint);
        if (!verify.ok) {
          return { success: false, error: verify.error };
        }
        prompt = applyAnimaPositiveBaseline(prompt);
      }

      // 可选：切换模型
      if (options.model) {
        const switchResult = await this.switchModel(endpoint, options.model);
        if (!switchResult.success) {
          return {
            success: false,
            error: switchResult.error || '切换模型失败',
          };
        }
      }

      // 合并默认参数
      // [2026-10-30] denoise 优先级：预设给出的值（仅 consistency 启用且预设带值）> 用户显式值 > 默认值
      const denoisingStrength =
        plan.denoisingStrength ?? options.denoisingStrength ?? DEFAULT_DENOISING_STRENGTH;
      // [2026-11-13] anima：未显式传 steps/cfg 时取 Anima 预设（25 / CFG 5）而非 SDXL 默认 28/7，
      // 与规格 integrate-minimax-h3-and-anima-image-models 的 Anima 采样预设对齐；显式传入仍以传入为准。
      // 其余引擎（sdxl）缺省链逐字不变。
      const steps = options.steps ?? (isAnimaEngine ? MODEL_TYPE_PRESETS['anima'].steps : DEFAULT_STEPS);
      const cfgScale = options.cfgScale ?? (isAnimaEngine ? MODEL_TYPE_PRESETS['anima'].cfgScale : DEFAULT_CFG_SCALE);
      const samplerName = options.sampler ?? DEFAULT_SAMPLER;
      // [2026-11-13] Task 2：anima 负向合并基线 tag（去重口径：小写 tag，基线在前）；
      // 其余引擎保持原取值链。
      const negativePromptValue = isAnimaEngine
        ? mergeAnimaNegativeBaseline(options.negativePrompt ?? negativePrompt ?? '')
        : (options.negativePrompt ?? negativePrompt ?? '');

      // 【重点标记 - img2img 高清模式（2026-07-29）】
      // Forge Neo 的 img2img API 不支持 Hires.fix（StableDiffusionProcessingImg2Img 类
      // 无 enable_hr 等字段，之前注入的 Hires.fix 参数被静默忽略）。
      // 现通过两种替代方案实现高清修复，由设置界面的 img2imgHiresMode 切换：
      // - 'direct'：直接在 1024 分辨率下一步 img2img 生成
      // - 'two-step'：先 768 生成 → 再 1024 低降噪放大修复
      const hiresMode = options.img2imgHiresMode ?? 'two-step';
      const useAdetailer = modelType === 'sdxl' && options.adetailerEnabled !== false;

      // [2026-10-23] 删除 qwen-image-edit 低去噪警告：该类型已移除，走不到这里。
      // warning 仍受 SDGenerationResult 类型约束（可选字段），保留声明供后续扩展。
      // [2026-10-30] 条件降级 warning 与既有 warning 合并（用「；」连接）
      let warning: string | undefined;
      warning = joinWarnings(warning, plan.warning);

      console.log(
        '[SDGenerationService] generateExpression: mode=',
        hiresMode,
        'steps=',
        steps,
        'denoising=',
        denoisingStrength,
        'adetailer=',
        useAdetailer,
        'consistencyPreset=',
        options.consistency?.presetId ?? '(无)',
        'usedConditioning=',
        plan.usedConditioning ? JSON.stringify(plan.usedConditioning) : '(无)'
      );

      if (hiresMode === 'direct') {
        // ===== 直接高分辨率模式：1024 一步生成 =====
        const dims = this.calculateImg2ImgDimensions(
          baseImageBase64, options, IMG2IMG_DIRECT_TARGET
        );
        return await this.executeImg2ImgPass(
          endpoint, baseImageBase64, prompt, negativePromptValue,
          dims.width, dims.height, denoisingStrength, steps,
          cfgScale, samplerName, options, useAdetailer, warning, 'direct', plan
        );
      } else {
        // ===== 两步放大模式：768 生成 → 1024 修复 =====
        // 第一步：768 分辨率正常生成
        const dims1 = this.calculateImg2ImgDimensions(
          baseImageBase64, options, IMG2IMG_TWO_STEP_FIRST_TARGET
        );
        const pass1 = await this.executeImg2ImgPass(
          endpoint, baseImageBase64, prompt, negativePromptValue,
          dims1.width, dims1.height, denoisingStrength, steps,
          cfgScale, samplerName, options, useAdetailer, warning, 'two-step-1', plan
        );
        if (!pass1.success || !pass1.imageBase64) {
          return pass1;
        }

        // 第二步：1024 分辨率低降噪放大修复
        // 使用第一步结果作为 init_images，降噪 0.35 保留细节，步数 20 加快速度
        const dims2 = this.calculateImg2ImgDimensions(
          pass1.imageBase64, options, IMG2IMG_TWO_STEP_SECOND_TARGET
        );
        console.log('[SDGenerationService] two-step pass 2: upscaling to', dims2);
        return await this.executeImg2ImgPass(
          endpoint, pass1.imageBase64, prompt, negativePromptValue,
          dims2.width, dims2.height, TWO_STEP_SECOND_DENOISING, TWO_STEP_SECOND_STEPS,
          cfgScale, samplerName, options, useAdetailer, warning, 'two-step-2', plan
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[SDGenerationService] generateExpression failed:', message);
      return { success: false, error: message };
    }
  }

  /**
   * 计算 img2img 目标尺寸（保持宽高比，长边对齐到 longSideTarget）。
   *
   * 若用户显式指定了 options.width/height，则按 longSideTarget 比例缩放后使用：
   * - direct 模式（longSideTarget=1024）：scale=1.0，直接使用用户尺寸
   * - two-step pass 1（longSideTarget=768）：scale=0.75，缩小到 75% 生成
   * - two-step pass 2（longSideTarget=1024）：scale=1.0，使用完整尺寸放大修复
   * 这样保留了两步模式"低分辨率生成→高分辨率放大"的质量优势。
   *
   * 若未指定 options.width/height，则从 initImage 的 PNG IHDR 解析原始尺寸，
   * 按宽高比计算目标尺寸。若 PNG 解析失败，回退到 DEFAULT_WIDTH × DEFAULT_HEIGHT。
   */
  private calculateImg2ImgDimensions(
    initImageBase64: string,
    options: SDGenerationOptions,
    longSideTarget: number,
  ): { width: number; height: number } {
    if (options.width && options.height) {
      // 【2026-07-29 新增 - 用户自定义尺寸的两步缩放】
      // two-step 模式 pass 1 (768) 按比例缩小，pass 2 (1024) 使用完整尺寸，
      // 保留"低分辨率生成→高分辨率放大"的质量优势。
      // direct 模式 (1024) scale=1.0，不受影响。
      const REFERENCE_TARGET = 1024;
      const scale = longSideTarget / REFERENCE_TARGET;
      if (scale < 1) {
        const scaledWidth = this.sanitizeDimension(options.width * scale);
        const scaledHeight = this.sanitizeDimension(options.height * scale);
        console.log(
          '[SDGenerationService] calculateImg2ImgDimensions: user-specified =',
          `${options.width}x${options.height}`,
          '→ scaled =',
          `${scaledWidth}x${scaledHeight}`,
          `(scale=${scale.toFixed(2)}, longSide=${longSideTarget})`,
        );
        return { width: scaledWidth, height: scaledHeight };
      }
      return { width: this.sanitizeDimension(options.width), height: this.sanitizeDimension(options.height) };
    }
    const originalDims = this.getPngDimensionsFromBase64(initImageBase64);
    if (originalDims) {
      const calculated = this.calculateAspectRatioDimensions(
        originalDims.width,
        originalDims.height,
        longSideTarget,
      );
      console.log(
        '[SDGenerationService] calculateImg2ImgDimensions: original =',
        originalDims,
        '→ target =',
        calculated,
        `(longSide=${longSideTarget})`,
      );
      return calculated;
    }
    return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  }

  /**
   * 执行单次 img2img 请求（构建请求体 + ADetailer + 发送 + 解析响应）。
   *
   * 【重点标记 - img2img 高清模式核心方法（2026-07-29）】
   * 由 generateExpression 根据高清模式调用一次（direct）或两次（two-step）。
   * two-step 模式第二步将第一步的生成结果作为 init_images 传入。
   *
   * ADetailer 配置与之前一致（ADetailer-Neo 兼容，字段名严格对齐），
   * 面部修复分辨率提升至 1024×1024（针对 RTX PRO 6000 Blackwell 优化）。
   */
  private async executeImg2ImgPass(
    endpoint: string,
    initImageBase64: string,
    prompt: string,
    negativePrompt: string,
    targetWidth: number,
    targetHeight: number,
    denoisingStrength: number,
    steps: number,
    cfgScale: number,
    samplerName: string,
    options: SDGenerationOptions,
    useAdetailer: boolean,
    warning: string | undefined,
    passLabel: string,
    consistencyPlan?: ResolvedConsistencyRequest,
  ): Promise<SDGenerationResult> {
    // [2026-11-13] Task 2：anima 隔离 —— 逐字段核对整个请求体（v1.4.2 教训口径）：
    // - clipSkip 不进 override_settings，改为 sd_model_checkpoint 请求体内切换底模；
    // - 采样固定 Euler a + Automatic（不读 SDXL 设置的 sampler/scheduler）；
    // - ADetailer / 一致性（mask、ControlNet/IP-Adapter alwayson_scripts）已由上游闸门
    //   保证 useAdetailer=false、consistencyPlan.units=[] 且无 mask，此处不会注入。
    const isAnimaEngine = this.normalizeModelType(options.modelType) === 'anima';

    // 构建请求体
    const requestBody: Record<string, unknown> = {
      init_images: [initImageBase64],
      prompt,
      negative_prompt: negativePrompt,
      denoising_strength: denoisingStrength,
      steps,
      cfg_scale: cfgScale,
      width: targetWidth,
      height: targetHeight,
      sampler_name: isAnimaEngine ? ANIMA_SAMPLER_NAME : samplerName,
      // 【重点标记 - 调度器分离（2026-07-29）】Forge Neo 将采样器与调度器分离
      scheduler: isAnimaEngine ? ANIMA_SCHEDULER : (options.scheduler ?? DEFAULT_SCHEDULER),
      // 【重点标记 - img2img 初始噪声倍率（2026-07-29）】控制添加到 init_images 的噪声量
      initial_noise_multiplier: options.initialNoiseMultiplier ?? 1.0,
      batch_size: 1,
      n_iter: 1,
      // 【重点标记 - 硬件优化 + img2img 参数 override_settings（2026-07-29）】
      // 合并硬件优化参数（ESRGAN/VAE/CLIP Skip）+ img2img 专用参数：
      // - img2img_fix_steps: false（步数严格遵循用户配置，不按 denoising 放大）
      // - img2img_extra_noise: 0.05（微量噪声增加细节丰富度）
      // [2026-11-13] Task 2：anima 剔除 CLIP_stop_at_last_layers（SDXL 语义），
      // 注入 sd_model_checkpoint；img2img_fix_steps/img2img_extra_noise 为通用 img2img
      // 参数（非 SDXL 专属），保留。
      override_settings: isAnimaEngine
        ? {
            ...(({ CLIP_stop_at_last_layers: _ignored, ...rest }) => ({ ...rest }))(
              HARDWARE_OVERRIDE_SETTINGS
            ),
            sd_model_checkpoint: options.animaCheckpoint?.trim() || ANIMA_DEFAULT_CHECKPOINT,
            // [2026-11-13] Task 7：denoiser-only 底模无内嵌 VAE/TE，必须经
            // forge_additional_modules 挂载附加模块，否则 loader.py:156 断言 500
            forge_additional_modules: options.animaAdditionalModules?.length
              ? options.animaAdditionalModules
              : [...ANIMA_DEFAULT_ADDITIONAL_MODULES],
            img2img_fix_steps: false,
            img2img_extra_noise: options.img2imgExtraNoise ?? 0.05,
          }
        : {
            ...HARDWARE_OVERRIDE_SETTINGS,
            CLIP_stop_at_last_layers: options.clipSkip ?? DEFAULT_CLIP_SKIP,
            img2img_fix_steps: false,
            img2img_extra_noise: options.img2imgExtraNoise ?? 0.05,
          },
    };

    // [2026-10-30] 补传 seed：改造前 img2img 完全没传 seed，Forge 只能随机；
    // 未指定时传 -1（与 Forge 默认语义一致，不改变出图行为），指定时才能真正锁定身份。
    requestBody.seed = Number.isFinite(options.seed) ? options.seed : -1;

    // [2026-10-30] 局部重绘：mask 只来自 consistency 计划，未启用时不产生任何字段
    // （Forge 的 mask 只接受裸 base64，data URI 前缀必须剥除）
    if (consistencyPlan?.mask) {
      requestBody.mask = consistencyPlan.mask.maskBase64.replace(
        /^data:image\/[a-z0-9.+-]+;base64,/i,
        ''
      );
      requestBody.inpaint_full_res = consistencyPlan.mask.inpaintFullRes;
      requestBody.inpaint_full_res_padding = consistencyPlan.mask.inpaintFullResPadding;
      requestBody.mask_blur = consistencyPlan.mask.maskBlur;
      requestBody.inpainting_mask_invert = 0;
      // 【重点标记 - 必须显式指定 inpainting_fill = 1（original）（2026-10-30 实测）】
      // Forge 的 API 默认 `inpainting_fill = 0`（fill），会把蒙版区域从原图内容剥离后再生成；
      // 当蒙版覆盖面积大（尤其全白）时，输出会退化为近似全黑/故障块，角色特征完全丢失。
      // 设为 1（original）后，蒙版区域以原图内容为底做低降噪重绘，局部重绘实测可用且身份保持良好。
      // 一致性场景的语义本就要求"保留原角色内容"，因此这里固定 1，不做暴露给调用方的开关。
      requestBody.inpainting_fill = 1;
    }

    // ADetailer 面部修复
    const adetailerArgs = useAdetailer
      ? this.buildAdetailerArgs(prompt, negativePrompt, options)
      : undefined;

    // [2026-10-30] 【修复】alwayson_scripts 改为按键合并：
    // 改造前是整体赋值 `{ADetailer}`，一旦挂上 ControlNet（含 IP-Adapter）就会把 ADetailer 顶掉。
    const scripts = buildAlwaysOnScripts({
      adetailerArgs,
      controlNetUnits: consistencyPlan?.units,
    });
    if (scripts) {
      requestBody.alwayson_scripts = scripts;
    }

    const url = `${endpoint}/sdapi/v1/img2img`;
    console.log(
      `[SDGenerationService] executeImg2ImgPass [${passLabel}]: POST`,
      url,
      `${targetWidth}×${targetHeight}`,
      'steps=',
      steps,
      'denoising=',
      denoisingStrength,
      'adetailer=',
      useAdetailer,
      'consistencyPreset=',
      options.consistency?.presetId ?? '(无)',
      'usedConditioning=',
      consistencyPlan?.usedConditioning ? JSON.stringify(consistencyPlan.usedConditioning) : '(无)',
    );

    // [2026-11-13] Task 2：anima 走网络错误退避重试（≤2 次补试）；SDXL 保持原单次请求。
    const response = isAnimaEngine
      ? await this.postGenerationWithAnimaRetry(url, requestBody)
      : await this.fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestBody),
          },
          GENERATION_TIMEOUT_MS,
        );

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      return {
        success: false,
        error: this.formatHttpError(response, errorText),
      };
    }

    const data = (await response.json()) as { images?: unknown };
    const images = data?.images;

    if (!Array.isArray(images) || images.length === 0) {
      return {
        success: false,
        error: 'SD WebUI 返回的 images 为空，生成失败',
      };
    }

    const firstImage = images[0];
    if (typeof firstImage !== 'string' || !firstImage) {
      return {
        success: false,
        error: 'SD WebUI 返回的图像格式无效（期望 base64 字符串）',
      };
    }

    console.log(
      `[SDGenerationService] executeImg2ImgPass [${passLabel}]: success, imageBase64 length=`,
      firstImage.length,
    );
    return {
      success: true,
      imageBase64: firstImage,
      warning,
      // [2026-10-30] 仅供审计：实际挂载的条件单元（未挂载时为 undefined）
      usedConditioning: consistencyPlan?.usedConditioning,
    };
  }

  /**
   * 通过 txt2img 生成图片（文生图，无需基底图片）。
   * Spec: integrate-nl-driven-sd-models / Task 3
   *
   * POST `${endpoint}/sdapi/v1/txt2img`，请求体包含 prompt / negative_prompt / 采样参数，
   * 不包含 init_images / denoising_strength / alwayson_scripts。
   *
   * 【重点标记 - txt2img 自包含特征+LoRA 注入】
   * 本方法内部调用 applyTraitsAndLora 处理 {traits} 占位符替换与 LoRA 标签注入，
   * 使其不再依赖 generateExpression 预处理。立绘生成（AssetGenerateModal illustration
   * 模式）直接调用本方法，强制走 txt2img 路径，明确禁用 img2img，同时确保角色特征
   * tag 和 LoRA 模型被准确应用。
   *
   * 当由 generateExpression 内部分流调用时（qwen-image / flux2 无基底图），prompt
   * 尚未经过 applyTraitsAndLora 处理，此处统一处理，避免双重注入（generateExpression
   * 已将 applyTraitsAndLora 调用移至 txt2img 分支之后，仅服务 img2img 路径）。
   *
   * 行为说明：
   * - 先调用 applyTraitsAndLora 处理 prompt（{traits} 替换 + LoRA 标签注入）
   * - 若 `options.model` 提供，先调用 `/sdapi/v1/options` 切换模型；切换失败则直接返回错误
   * - 单次请求超时 120 秒
   * - 成功时返回 `images[0]`（base64，不含 data: 前缀）
   *
   * @param params 生成参数（端点 / 提示词 / 负面提示词 / 选项）
   * @returns `{ success, imageBase64?, error?, warning? }`
   */
  async generateTxt2Img(params: SDTxt2ImgParams): Promise<SDGenerationResult> {
    const modelType = this.normalizeModelType(params.options?.modelType);
    const lockKey = this.getGenerationLockKey(params.endpoint, modelType, params.options?.minimaxComfyUrl);
    return this.withGenerationLock(lockKey, () => this.generateTxt2ImgImpl(params));
  }

  private async generateTxt2ImgImpl(params: SDTxt2ImgParams): Promise<SDGenerationResult> {
    const { endpoint, prompt, negativePrompt, options = {} } = params;
    const normalizedEndpoint = this.normalizeEndpoint(endpoint);
    if (!prompt || !prompt.trim()) {
      return { success: false, error: 'prompt 不能为空' };
    }

    try {
      // [2026-10-30] Qwen 引擎判定提前：Qwen 分支绝不注入 consistency / ControlNet / ADetailer。
      // 因此一致性的能力探测与条件解析只在 SDXL 路径执行（Qwen 走空计划，零副作用）。
      // [2026-11-13] Task 2：anima 分支接入（隔离闸门 + 基线 tag + checkpoint 校验，见下方各段）。
      // [2026-11-13] Task 3：minimax-h3 委托 minimaxH3Service（ComfyUI REST），**不得**落入
      // 下方 SDXL/anima 分支（Task 1 期间该值临时落入 SDXL 分支的行为到此终止）。
      const modelType = this.normalizeModelType(options.modelType);
      if (modelType === 'minimax-h3') {
        return this.generateMinimaxH3({ prompt, negativePrompt, options });
      }
      const isQwenEngine = modelType === 'qwen-image-2.1';
      const isAnimaEngine = modelType === 'anima';

      // 【隔离闸门 - [2026-11-13] Task 2】Anima 不支持角色一致性注入（IP-Adapter/ControlNet）
      // 与 ADetailer：显式开启时只记 warn 并整体忽略（不探测能力、不产 units、不注入
      // alwayson_scripts），与 Qwen 分支同一套「逐字段核对整个请求体」的隔离方法
      //（v1.4.2 参数泄漏教训）。
      if (isAnimaEngine) {
        if (options.consistency?.enabled) {
          console.warn('[SDGenerationService] generateTxt2Img: Anima 不支持角色一致性注入，已忽略');
        }
        if (options.adetailerEnabled === true) {
          console.warn('[SDGenerationService] generateTxt2Img: Anima 不支持 ADetailer，已忽略');
        }
      }

      const plan: ResolvedConsistencyRequest = isQwenEngine || isAnimaEngine
        ? { units: [] }
        : await this.resolvePlanForRequest('txt2img', normalizedEndpoint, options);

      // 【重点标记 - txt2img 自包含特征+LoRA 注入】
      // 处理 {traits} 占位符替换 + LoRA 标签注入，使 txt2img 路径独立可用
      const processedPrompt = this.applyTraitsAndLora(prompt, options, {
        consistencyEnabled: isQwenEngine || isAnimaEngine ? false : !!options.consistency?.enabled,
        ipAdapterActive: !!plan.usedConditioning?.ipAdapter,
        ipAdapterWeight: plan.usedConditioning?.ipAdapter?.weight,
      });

      // 【Spec: enhance-conversation-image-auditability / Task 2.2】落盘完整请求快照
      // 在 applyTraitsAndLora 返回最终 prompt 之后、HTTP 请求发送之前，记录完整请求上下文，
      // 便于审计与回溯图片生成链路（含 sourceContext 区分对话 vs 素材管理来源）。
      // [2026-10-30] 追加 usedConditioning / consistencyPreset，便于运行时取证条件是否真的挂上。
      logger.info(
        `生成图片请求 [${options.sourceContext?.source || 'unknown'}]`,
        processedPrompt,
        {
          negativePrompt: negativePrompt || '',
          traits: options.characterTraits || [],
          loras: options.selectedLoras || [],
          steps: options.steps,
          cfgScale: options.cfgScale,
          sampler: options.sampler,
          scheduler: options.scheduler,
          width: options.width,
          height: options.height,
          model: options.model,
          sourceContext: options.sourceContext,
          consistencyPreset: options.consistency?.presetId,
          usedConditioning: plan.usedConditioning,
        }
      );

      // [2026-11-13] Task 2：Anima 生成前置处理 —— checkpoint 校验 + 基线 tag 注入。
      // 校验失败（模型缺失 / 列表拉取失败）直接返回可读错误，**不发**生成请求；
      // 校验通过结果有 TTL 缓存，不会每次生成重复往返 /sd-models。
      let animaCheckpoint: string | undefined;
      let finalPrompt = processedPrompt;
      let finalNegativePrompt = negativePrompt || '';
      if (isAnimaEngine) {
        animaCheckpoint = options.animaCheckpoint?.trim() || ANIMA_DEFAULT_CHECKPOINT;
        const verify = await this.verifyAnimaCheckpoint(normalizedEndpoint, animaCheckpoint);
        if (!verify.ok) {
          return { success: false, error: verify.error };
        }
        // 基线 tag：正向缺失项前置补入（已含不重复加）；负向与传入值合并去重（小写 tag 口径）。
        finalPrompt = applyAnimaPositiveBaseline(processedPrompt);
        finalNegativePrompt = mergeAnimaNegativeBaseline(negativePrompt || '');
      }

      // 可选模型切换
      // 【2026-10-23】qwen-image-2.1 需同时挂载文本编码器 + VAE，否则 forge 报 state dict 缺失。
      // 其他模型显式传 [] 清空 modules，避免残留的 qwen 编码器占显存或污染 SDXL 加载。
      if (options.model) {
        const modules = this.resolveAdditionalModules(options);
        const switchResult = await this.switchModel(normalizedEndpoint, options.model, modules);
        if (!switchResult.success) {
          return { success: false, error: switchResult.error };
        }
      }

      const samplerName = options.sampler ?? DEFAULT_SAMPLER;
      const schedulerName = options.scheduler ?? DEFAULT_SCHEDULER;

      // 【重点标记 - 2026-10-23 修复：Qwen 走本方法时仍在用 SDXL 采样参数】
      //
      // 背景：Qwen 的 img2img 入口会转调本方法（见 generateImg2Img 的 modelType 分支），
      // 对话模式的 Qwen 出图也直接调用本方法。而本方法此前完全按 SDXL 语义构建请求体，
      // 于是 Qwen 也被套上了 SDXL 的采样器/调度器/步数/CFG、CLIP skip 与 Hires.fix ——
      // 与 v1.4.2 修掉的「糊团 + 绿色斑块」是同一类参数泄漏（那次只修了参考图路径）。
      //
      // 处理：仅当模型类型为 qwen-image-2.1 时改用 Qwen 官方预设，并剔除 SDXL 专属项；
      // SDXL 分支保持逐字不变（isQwenEngine 为 false 时走原逻辑）。
      // （isQwenEngine 已在方法开头提前声明，供一致性注入的分流使用）
      const qwenSampling = isQwenEngine ? getQwen21SamplingParams() : null;

      const body: Record<string, unknown> = {
        prompt: finalPrompt,
        negative_prompt: finalNegativePrompt,
        // [2026-11-13] anima：未显式传时取 Anima 预设（25 / CFG 5）而非 SDXL 默认 28/7；显式传入以传入为准。
        steps: qwenSampling ? qwenSampling.steps : (options.steps ?? (isAnimaEngine ? MODEL_TYPE_PRESETS['anima'].steps : 28)),
        cfg_scale: qwenSampling ? qwenSampling.cfg_scale : (options.cfgScale ?? (isAnimaEngine ? MODEL_TYPE_PRESETS['anima'].cfgScale : 7)),
        width: this.sanitizeDimension(options.txt2imgWidth),
        height: this.sanitizeDimension(options.txt2imgHeight),
        // [2026-11-13] Task 2：anima 采样固定 Euler a + Automatic（取值依据见 ANIMA_SAMPLER_NAME 注释），
        // 不读 SDXL 设置的 sampler/scheduler，避免 v1.4.2 式参数泄漏。
        sampler_name: isAnimaEngine ? ANIMA_SAMPLER_NAME : (qwenSampling ? qwenSampling.sampler_name : samplerName),
        scheduler: isAnimaEngine ? ANIMA_SCHEDULER : (qwenSampling ? qwenSampling.scheduler : schedulerName),
        batch_size: 1,
        n_iter: 1,
        // [2026-10-24] seed：未指定则 -1（随机），由 Forge 抽出具体值并在 info.seed 回传
        seed: Number.isFinite(options.seed) ? (options.seed as number) : -1,
        // 【重点标记 - 硬件优化 + CLIP Skip override_settings（2026-07-29）】
        // 注入硬件级优化参数（ESRGAN 切块/GPU 合成/VAE Full/不量化）+
        // CLIP_stop_at_last_layers（SDXL 动漫模型推荐 2）。
        // clipSkip 可由用户在设置界面配置，覆盖默认值 2。
        //
        // [2026-10-23] Qwen 的文本编码器是 Qwen3-VL-8B，没有 CLIP 层的概念，
        // CLIP_stop_at_last_layers 会污染其文本条件编码 → Qwen 分支剔除该字段。
        // [2026-11-13] Task 2：anima 同样剔除 CLIP_stop_at_last_layers（clipSkip 是 SDXL 语义，
        // 泄漏会改变 Anima 文本编码截断），改为请求体内切换 sd_model_checkpoint
        //（override_settings 级切换，不走 POST /sdapi/v1/options，无需额外网络往返）。
        override_settings: isQwenEngine
          ? (({ CLIP_stop_at_last_layers: _ignored, ...rest }) => ({ ...rest }))(HARDWARE_OVERRIDE_SETTINGS)
          : isAnimaEngine
            ? {
                ...(({ CLIP_stop_at_last_layers: _ignored, ...rest }) => ({ ...rest }))(
                  HARDWARE_OVERRIDE_SETTINGS
                ),
                sd_model_checkpoint: animaCheckpoint,
                // [2026-11-13] Task 7：denoiser-only 底模无内嵌 VAE/TE，必须经
                // forge_additional_modules 挂载附加模块，否则 loader.py:156 断言 500
                forge_additional_modules: options.animaAdditionalModules?.length
                  ? options.animaAdditionalModules
                  : [...ANIMA_DEFAULT_ADDITIONAL_MODULES],
              }
            : {
                ...HARDWARE_OVERRIDE_SETTINGS,
                CLIP_stop_at_last_layers: options.clipSkip ?? DEFAULT_CLIP_SKIP,
              },
      };

      if (isQwenEngine) {
        console.log(
          '[SDGenerationService] generateTxt2Img: 检测到 Qwen 引擎，改用官方预设参数',
          `sampler=${qwenSampling!.sampler_name}`,
          `scheduler=${qwenSampling!.scheduler}`,
          `steps=${qwenSampling!.steps}`,
          `cfg=${qwenSampling!.cfg_scale}`,
          `已剔除 CLIP_stop_at_last_layers=${options.clipSkip ?? DEFAULT_CLIP_SKIP}`,
        );
      }

      // 【Hires.fix 修复与放大】注入高分辨率修复参数
      // [2026-10-23] Qwen 分支禁用 Hires.fix：其 hr_* 参数同样是 SDXL 语义
      //（含 hr_cfg / hr_sampler_name / denoising_strength），套到 flow-matching 引擎上只会劣化。
      // [2026-11-13] Task 2：anima 同样禁用（hr_* 全套为 SDXL 语义，Anima 预设 1024² 直出）。
      if (options.hrFixEnabled && !isQwenEngine && !isAnimaEngine) {
        body.enable_hr = true;
        // 【重点标记 - ESRGAN 放大器升级（2026-07-29）】
        // 从 Latent 改为 4x-AnimeSharp（动漫模型最佳放大器），细节锐利度显著提升。
        // 用户也可在设置中选择 BSRGAN / ESRGAN_4x 等。
        body.hr_upscaler = options.hrUpscaler || '4x-AnimeSharp';
        body.hr_second_pass_steps = options.hrSteps ?? 50;
        body.hr_scale = options.hrScale ?? 2.0;
        body.denoising_strength = options.hrDenoisingStrength ?? 0.55;

        // 【重点标记 - hr_cfg 默认 1.0 陷阱修复（2026-07-29）】
        // Forge Neo 的 hr_cfg 默认值为 1.0，意味着 Hires 第二阶段不使用负提示，
        // 导致细节大幅丢失。显式设为 5.0 恢复负提示引导。
        body.hr_cfg = options.hrCfg ?? 5.0;

        // 【重点标记 - Hires 独立采样器/调度器（2026-07-29）】
        // Hires 第二阶段使用独立的高质量采样器（默认 DPM++ 2M SDE + Karras）
        body.hr_sampler_name = options.hrSamplerName || 'DPM++ 2M SDE';
        body.hr_scheduler = options.hrScheduler || 'Karras';

        if (options.hrPrompt) body.hr_prompt = options.hrPrompt;
        if (options.hrNegativePrompt) body.hr_negative_prompt = options.hrNegativePrompt;

        // 【重点标记 - hr_additional_modules None bug 修复】
        body.hr_additional_modules = ['Use same choices'];

        console.log('[SDGenerationService] Hires.fix enabled (txt2img):', {
          upscaler: body.hr_upscaler,
          hr_second_pass_steps: body.hr_second_pass_steps,
          scale: body.hr_scale,
          denoising_strength: body.denoising_strength,
          hr_cfg: body.hr_cfg,
          hr_sampler: body.hr_sampler_name,
          hr_scheduler: body.hr_scheduler,
        });
      }

      // [2026-10-30] ADetailer 与条件单元（ControlNet / IP-Adapter）按键合并注入。
      // - Qwen 分支绝不注入（保持改造前形态）；
      // - SDXL 且 adetailerEnabled !== false 时启用 ADetailer（与 img2img 共用构造逻辑）；
      // - consistency 未启用 / 无参考图 / 能力缺失时 plan.units 为 []，此时只有 ADetailer。
      // [2026-11-13] Task 2：anima 分支绝不注入（隔离闸门已在方法开头记 warn 忽略
      // consistency / ADetailer，plan 恒为 { units: [] }，此处整体跳过）。
      if (!isQwenEngine && !isAnimaEngine) {
        const adetailerArgs =
          options.adetailerEnabled !== false
            ? this.buildAdetailerArgs(processedPrompt, negativePrompt || '', options)
            : undefined;
        const scripts = buildAlwaysOnScripts({
          adetailerArgs,
          controlNetUnits: plan.units,
        });
        if (scripts) {
          body.alwayson_scripts = scripts;
          console.log(
            '[SDGenerationService] generateTxt2Img: 注入 alwayson_scripts',
            'adetailer=',
            !!adetailerArgs,
            'controlNetUnits=',
            plan.units.length,
          );
        }
      }

      // [2026-11-13] Task 2：anima 走网络错误退避重试（≤2 次补试）；SDXL/Qwen 保持原单次请求。
      const response = isAnimaEngine
        ? await this.postGenerationWithAnimaRetry(
            `${normalizedEndpoint}/sdapi/v1/txt2img`,
            body
          )
        : await this.fetchWithTimeout(
            `${normalizedEndpoint}/sdapi/v1/txt2img`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            },
            GENERATION_TIMEOUT_MS
          );

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        return { success: false, error: this.formatHttpError(response, errorText) };
      }

      const data = await response.json();
      if (!data.images || data.images.length === 0) {
        return { success: false, error: 'SD WebUI 返回空图片' };
      }

      const firstImage = data.images[0];
      if (typeof firstImage !== 'string' || !firstImage) {
        return {
          success: false,
          error: 'SD WebUI 返回的图像格式无效（期望 base64 字符串）',
        };
      }

      console.log(
        '[SDGenerationService] generateTxt2Img: success, imageBase64 length=',
        firstImage.length
      );
      // 【Spec: enhance-conversation-image-auditability / Task 4.3】回传最终 prompt
      // （applyTraitsAndLora 处理后的完整字符串），供渲染进程快照到 ImageHistoryItem.usedPrompt
      // [2026-10-24] 同时回传实际 seed（请求 -1 时由 Forge 抽取具体值）
      // [2026-10-30] 回传 usedConditioning；条件降级（无参考图 / 缺 SDXL 模型）时附带 warning
      return {
        success: true,
        imageBase64: firstImage,
        // [2026-11-13] Task 2：回传**实际发送**的 prompt（anima 含基线 tag），供审计快照
        finalPrompt,
        seed: this.extractSeed(data),
        usedConditioning: plan.usedConditioning,
        // 未启用一致性时 plan.warning 为 undefined → 不产生该字段（返回结构与改造前一致）
        ...(plan.warning ? { warning: plan.warning } : {}),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[SDGenerationService] generateTxt2Img failed:', message);
      // 【Spec: enhance-conversation-image-auditability / Task 2.3】落盘失败请求快照
      // 记录错误信息 + sourceContext + 原始 prompt，便于审计失败原因与来源
      logger.error(
        `生成图片失败 [${options.sourceContext?.source || 'unknown'}]`,
        error instanceof Error ? error.message : String(error),
        { sourceContext: options.sourceContext, prompt: prompt }
      );
      return { success: false, error: message };
    }
  }

  /**
   * [2026-10-23] 使用 Qwen-Image 2.1 原生参考图能力生成图片。
   *
   * Spec: qwen-image-2-1-… （续：原生参考图集成）
   *
   * ================== 与 generateTxt2Img / generateExpression 的边界 ==================
   *
   * 本方法是 Qwen 参考图**唯一入口**，与 SDXL 路径彻底隔离：
   *  - 不接收 `baseImageBase64`，不做 img2img，不传 `init_images`；
   *  - 不注入 ADetailer、不传 `denoising_strength`、不传 `init_features`；
   *  - 参考图通过 `alwayson_scripts["ImageStitch Integrated"]` 传入，
   *    由 Forge `qwen21` 引擎编码进文本条件（实证见 qwen21ReferenceBuilder.ts）。
   *
   * 当参考图被用户关闭或为空时，退化为普通 txt2img 自然语言出图（仍不碰 SDXL 逻辑）。
   *
   * @returns 与 generateTxt2Img 相同的结构，附加 `usedReferences` 便于前端审计
   */
  async generateQwenWithReferences(
    params: SDQwenReferenceParams
  ): Promise<SDGenerationResult & { usedReferences?: number }> {
    const modelType = this.normalizeModelType(params.options?.modelType);
    const lockKey = this.getGenerationLockKey(params.endpoint, modelType, params.options?.minimaxComfyUrl);
    return this.withGenerationLock(lockKey, () => this.generateQwenWithReferencesImpl(params));
  }

  private async generateQwenWithReferencesImpl(
    params: SDQwenReferenceParams
  ): Promise<SDGenerationResult & { usedReferences?: number }> {
    const { endpoint, prompt, negativePrompt, options = {} } = params;
    const normalizedEndpoint = this.normalizeEndpoint(endpoint);

    // [2026-11-13] Task 3：minimax-h3 复用本入口做「参考图编辑」——参考图经 /upload/image
    // 转 ComfyUI 文件名后走 edit 工作流。上限取 MiniMax 自己的 16 张（不受 Qwen 5 张截断影响）；
    // referenceEnabled === false 或无有效参考图时退化为纯文生图（与 Qwen 入口语义一致）。
    if (this.normalizeModelType(options.modelType) === 'minimax-h3') {
      const minimaxRefs =
        params.referenceEnabled === false
          ? []
          : normalizeReferenceImages(params.references, MINIMAX_MAX_REFERENCE_IMAGES).map((r) => r.base64);
      return this.generateMinimaxH3({ prompt, negativePrompt, references: minimaxRefs, options });
    }

    // 参考图规整：剥前缀 / 去重 / 截断上限
    const references = normalizeReferenceImages(params.references);
    const useReference = shouldUseQwenReference({
      modelType: 'qwen-image-2.1',
      references,
      referenceEnabled: params.referenceEnabled,
    });

    // [2026-10-23 新增] LoRA 标签必须注入 —— LoRA 与提示词范式无关：
    // Forge 通过 prompt 里的 `<lora:名字:权重>` 标签加载 LoRA，SDXL 与 Qwen21 两条
    // 引擎路径走的是同一个解析器（见 loraPromptTags 模块头部的实测证据）。
    // 改造前 Qwen 路径完全忽略 options.selectedLoras，导致素材管理里选了 LoRA 也不生效。
    //
    // 放在 try 之前：catch 里的失败快照也要能记录「实际送出的 prompt」。
    const loraTags = buildLoraPromptTags(options.selectedLoras);
    const finalPrompt = prependLoraTags(prompt, options.selectedLoras);

    try {
      if (!prompt || !prompt.trim()) {
        return { success: false, error: 'prompt 不能为空' };
      }

      // 【重点标记】Qwen 路径不调用 applyTraitsAndLora：
      // 该方法会注入 SDXL 的 `{traits}` 占位符与 LoRA 标签语法，而 Qwen 用自然语言。
      // 特征已在上层（qwenPromptBuilder）翻译成中文描述并拼进 prompt（LoRA 已在上方单独注入）。
      if (loraTags) {
        console.log(
          '[SDGenerationService] generateQwenWithReferences: 注入 LoRA 标签',
          loraTags,
        );
      }

      // [2026-10-23] 日志必须反映**实际生效**的采样参数。
      // 原实现打的是 options.steps/cfgScale/sampler（SDXL 设置值），但请求体已改用 Qwen 官方预设，
      // 两边不一致会让排查日志时被误导。改为在请求体构建后统一打印（见下方「采样参数」日志）。
      logger.info('生成图片请求 [qwen-reference]', finalPrompt, {
        negativePrompt: negativePrompt || '',
        width: this.sanitizeDimension(options.txt2imgWidth),
        height: this.sanitizeDimension(options.txt2imgHeight),
        model: options.model,
        referenceCount: useReference ? references.length : 0,
        references: describeQwenReferences(references),
        // [2026-10-23] 落盘实际使用的 LoRA，便于事后核对「选了却没用上」的问题
        loras: options.selectedLoras || [],
        sourceContext: options.sourceContext,
      });

      // 模型切换（Qwen 需要挂载文本编码器 + VAE）
      if (options.model) {
        const modules = this.resolveAdditionalModules(options);
        const switchResult = await this.switchModel(normalizedEndpoint, options.model, modules);
        if (!switchResult.success) {
          return { success: false, error: switchResult.error };
        }
      }

      // [2026-10-23] Qwen 采样参数**不再从 SDXL 设置读取**，改用 Forge 官方 qwen21 预设
      // （见 qwen21ReferenceBuilder 的 QWEN21_SAMPLER / SCHEDULER / STEPS / CFG_SCALE）。
      // 原实现用 options.sampler / options.scheduler / options.steps，那些值来自设置页 SDXL 配置区，
      // 套到 flow-matching 的 Qwen 上会导致画面糊散、色彩溢出成块（用户实测的绿色斑块即此症状）。
      const qwenSampling = getQwen21SamplingParams();

      // 【重点标记】请求体只包含 Qwen 自然语言出图所需字段。
      // 刻意不包含：init_images / denoising_strength / init_features / alwayson_scripts(ADetailer)
      //
      // [2026-10-23 修复] override_settings 不再展开 HARDWARE_OVERRIDE_SETTINGS 中的
      // `CLIP_stop_at_last_layers`。该参数是 SDXL 动漫模型（NoobAI 等）的经验值（=2），
      // 语义是「跳过 CLIP 的最后 N 层」；Qwen-Image 2.1 的文本编码器是 Qwen3-VL-8B，
      // 不存在 CLIP 层的概念，把该值传给它会污染文本条件编码，属于 SDXL 参数泄漏。
      // 这里只保留与模型无关的硬件级优化项。
      const { CLIP_stop_at_last_layers: _clipSkipIgnored, ...qwenSafeOverrides } = HARDWARE_OVERRIDE_SETTINGS;
      const body: Record<string, unknown> = {
        // [2026-10-23] 用注入了 LoRA 标签的 finalPrompt（而不是原始 prompt）
        prompt: finalPrompt,
        negative_prompt: negativePrompt || '',
        steps: qwenSampling.steps,
        cfg_scale: qwenSampling.cfg_scale,
        width: this.sanitizeDimension(options.txt2imgWidth),
        height: this.sanitizeDimension(options.txt2imgHeight),
        sampler_name: qwenSampling.sampler_name,
        scheduler: qwenSampling.scheduler,
        batch_size: 1,
        n_iter: 1,
        // [2026-10-24] seed：未指定则 -1（随机）。Qwen 路径同样由 Forge 回传实际值
        seed: Number.isFinite(options.seed) ? (options.seed as number) : -1,
        override_settings: {
          ...qwenSafeOverrides,
        },
      };

      console.log(
        '[SDGenerationService] generateQwenWithReferences: 采样参数',
        `sampler=${qwenSampling.sampler_name}`,
        `scheduler=${qwenSampling.scheduler}`,
        `steps=${qwenSampling.steps}`,
        `cfg=${qwenSampling.cfg_scale}`,
        `size=${options.txt2imgWidth ?? 1024}x${options.txt2imgHeight ?? 1024}`,
        '（Qwen 官方预设，不读 SDXL 设置）'
      );

      // 参考图：唯一的注入点，且仅在确有参考图时附加
      if (useReference) {
        const scripts = buildQwen21ReferenceScripts(references);
        if (scripts) {
          body.alwayson_scripts = scripts;
          console.log(
            '[SDGenerationService] generateQwenWithReferences: 注入参考图',
            describeQwenReferences(references)
          );
        }
      } else {
        console.log(
          '[SDGenerationService] generateQwenWithReferences: 未使用参考图（'
            + (params.referenceEnabled === false ? '用户已关闭' : '无可用参考图')
            + '），退化为纯自然语言出图'
        );
      }

      const response = await this.fetchWithTimeout(
        `${normalizedEndpoint}/sdapi/v1/txt2img`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        // [2026-10-23] Qwen 参考图路径用**独立超时**，不再共用 SDXL 的 120s。
        //
        // 实测（本机 98GB 卡，生产配置 1024×1024 / steps=32 / Euler+Simple / maxDim=1024）：
        //   参考图 3 张 → 87.3s（已经贴着 120s 红线）
        //   参考图 6 张 → 用户实测触发「请求超时（120秒）」失败
        //   参考图 10 张 → 307.2s 仍失败
        // 原因：ImageStitch 把 N 张参考图拼成更大的画布交给 Qwen3-VL 编码，开销随 N 增长；
        // 再叠加 32 步去噪，120s 远远不够。参考图上限已降为 5 张
        // （见 QWEN21_MAX_REFERENCE_IMAGES），这里给 300s 留足余量。
        QWEN_REFERENCE_TIMEOUT_MS
      );

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        return { success: false, error: this.formatHttpError(response, errorText) };
      }

      const data = await response.json();
      if (!data.images || data.images.length === 0) {
        return { success: false, error: 'SD WebUI 返回空图片' };
      }

      const firstImage = data.images[0];
      if (typeof firstImage !== 'string' || !firstImage) {
        return {
          success: false,
          error: 'SD WebUI 返回的图像格式无效（期望 base64 字符串）',
        };
      }

      console.log(
        '[SDGenerationService] generateQwenWithReferences: success, imageBase64 length=',
        firstImage.length,
        'references=',
        useReference ? references.length : 0
      );
      const actualSeed = this.extractSeed(data);
      console.log(
        '[SDGenerationService] generateQwenWithReferences: seed=',
        actualSeed,
        'requested=',
        Number.isFinite(options.seed) ? options.seed : -1
      );
      return {
        success: true,
        imageBase64: firstImage,
        // [2026-10-23] 回传含 LoRA 标签的最终 prompt，供历史记录审计「实际送出的内容」
        finalPrompt,
        usedReferences: useReference ? references.length : 0,
        // [2026-10-24] 回传实际 seed，供渲染进程显示与「保存固定到角色卡素材管理」
        seed: actualSeed,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[SDGenerationService] generateQwenWithReferences failed:', message);
      logger.error(
        '生成图片失败 [qwen-reference]',
        error instanceof Error ? error.message : String(error),
        { sourceContext: options.sourceContext, prompt: finalPrompt, references: describeQwenReferences(references) }
      );
      return { success: false, error: message };
    }
  }

  /**
   * 取消正在进行的生成任务。
   * Spec: add-ai-expression-generation / Task 1
   *
   * POST `${endpoint}/sdapi/v1/interrupt`，向 SD WebUI 发送中断信号。
   * 注意：这是 SD WebUI 服务端的中断，会停止当前正在进行的 img2img 任务。
   * 由于 HTTP 请求本身无法被外部 abort（除非调用方持有 AbortController），
   * 此方法主要用于停止「队列中」或「服务端正在处理」的任务。
   *
   * @param endpoint SD WebUI API 端点
   * @returns Promise，resolve 表示中断请求已发送（不保证当前任务已停止）
   */
  async cancelGeneration(endpoint: string): Promise<void> {
    const ep = this.normalizeEndpoint(endpoint);
    const url = `${ep}/sdapi/v1/interrupt`;

    try {
      console.log('[SDGenerationService] cancelGeneration: POST', url);
      const response = await this.fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        },
        SHORT_TIMEOUT_MS
      );

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        console.error(
          '[SDGenerationService] cancelGeneration: HTTP',
          response.status,
          response.statusText,
          errorText
        );
      } else {
        console.log('[SDGenerationService] cancelGeneration: interrupt signal sent');
      }
    } catch (error) {
      // 取消请求失败不应影响调用方主流程，仅记录日志
      const message = error instanceof Error ? error.message : String(error);
      console.error('[SDGenerationService] cancelGeneration failed:', message);
    }
  }
}

export const sdGenerationService = new SDGenerationService();
