/**
 * [2026-11-13] MiniMax-H3-Image 的 ComfyUI API 工作流构造器（纯函数，无网络、无状态）。
 *
 * Spec: integrate-minimax-h3-and-anima-image-models / Task 3
 *
 * ================== 权威依据 ==================
 *
 * 节点图**逐字段对齐** `G:\AI\minimax-H3 image\webui\workflows.py`
 * （本机已验证可出图的官方部署自带实现，2026-11-12 实测通过）：
 *  - `_loaders()`：UNETLoader("1") / CLIPLoader("2", type='minimax') / VAELoader("3")
 *  - `_sampler()`：ConditioningZeroOut("6") / KSampler("7") / VAEDecode("8") / SaveImage("9")
 *  - `build_t2i()` / `build_edit()`：MiniMaxH3ImageConditioning("5")
 *  - 编辑模式参考图 LoadImage 节点 id 为 `3{i}`，条件输入名 `images.image_{i}`（**带下划线**）
 *
 * 踩坑约束（对方技术文档 §9.4 / §9.7，必须实现）：
 *  - DynamicCombo 类输入名带前缀：条件节点参考图输入是 `images.image_1`（prefix "image_"），
 *    与文本扩写器节点的 `images.image1`（不带下划线）不同——本模块不接扩写器，只用前者；
 *  - ComfyUI 对完全相同的 prompt 图做缓存秒回（§9.7）：**seed 必须由调用方每次随机**，
 *    本模块只负责把传入的 seed 写进 KSampler，不做缓存策略；
 *  - 模型不支持负面提示词（6 步蒸馏、CFG 固定 1）：KSampler 的 negative 输入
 *    是 ConditioningZeroOut（正条件的零化），**不是**用户的 negativePrompt。
 *
 * 采样固定值（对方技术文档 §6，蒸馏模型不接受改动）：
 *   sampler_name='euler'、scheduler='simple'、steps=6、cfg=1.0、denoise=1.0。
 *
 * 权重文件名（本机 `G:\AI\minimax-H3 image\models\` 磁盘实证 + workflows.py 常量）：
 *   DiT INT8（默认）  minimax_h3_image_pruned_int8_convrot.safetensors
 *   DiT BF16（高画质）minimax_h3_image_pruned_bf16.safetensors
 *   文本编码器（两种 DiT 共用）qwen3vl_32b_minimax_h3_int8_convrot.safetensors
 *   VAE（两种 DiT 共用）minimax_h3_image_vae_fp16.safetensors
 * 注：`sdGenerationService` 的 Anima/Qwen 权重与本模块无关；本模块**绝不**读取 SDXL 设置。
 */

// ==================== 常量 ====================

/** DiT 精度（对应两份官方转换权重，text_enc / vae 共用不随之变化） */
export type MiniMaxPrecision = 'int8' | 'bf16';

/** 默认 DiT（INT8 精简版，约 21GB，对方技术文档标注「推荐」） */
export const MINIMAX_DEFAULT_DIT_INT8 = 'minimax_h3_image_pruned_int8_convrot.safetensors';
/** 高画质 DiT（BF16 精简版，约 40GB） */
export const MINIMAX_DEFAULT_DIT_BF16 = 'minimax_h3_image_pruned_bf16.safetensors';
/** 文本编码器（Qwen3-VL-32B MiniMax-H3 版，INT8 convrot） */
export const MINIMAX_DEFAULT_TEXT_ENCODER = 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors';
/** VAE */
export const MINIMAX_DEFAULT_VAE = 'minimax_h3_image_vae_fp16.safetensors';

/**
 * 单次生成最多送入的参考图数量。
 * 官方 README（对方技术文档 §1）：「最多 16 张参考图，提示词中以 <Picture 1>…<Picture 16> 引用」。
 */
export const MINIMAX_MAX_REFERENCE_IMAGES = 16;

/** SaveImage 的 filename_prefix（与 workflows.py 保持一致，输出落 ComfyUI output 目录） */
export const MINIMAX_SAVE_IMAGE_PREFIX = 'minimax_h3';

/** 宽高对齐单位（模型硬约束：32 对齐） */
export const MINIMAX_SIZE_ALIGNMENT = 32;

/** targetSize 面积下限（512×512；低于此值出图质量明显下降，对方技术文档 §6） */
const MINIMAX_MIN_AREA = 512 * 512;

/** targetSize 单边上限（2048；应用内素材场景不追求原生 16MP，控制显存与耗时） */
const MINIMAX_MAX_SIDE = 2048;

// ==================== 类型 ====================

/** ComfyUI API 格式（prompt 图）的单个节点 */
export interface ComfyWorkflowNode {
  class_type: string;
  inputs: Record<string, unknown>;
}

/** ComfyUI `POST /prompt` 的 prompt 字段：节点 id -> 节点定义 */
export type ComfyWorkflow = Record<string, ComfyWorkflowNode>;

export interface BuildWorkflowBaseArgs {
  /** 自然语言正面提示词（MiniMax 不支持标签范式，也不支持负面提示词） */
  prompt: string;
  /** 期望输出宽度（px），内部经 targetSize 规整 */
  width: number;
  /** 期望输出高度（px），内部经 targetSize 规整 */
  height: number;
  /** 随机种子（调用方保证每次随机，规避 ComfyUI 缓存秒回） */
  seed: number;
  /** DiT 精度，默认 'int8' */
  precision?: MiniMaxPrecision;
  /** 显式指定 DiT 文件名（覆盖 precision 推导；用于用户自定义权重） */
  unetName?: string;
}

export interface BuildT2iWorkflowArgs extends BuildWorkflowBaseArgs {}

export interface BuildEditWorkflowArgs extends BuildWorkflowBaseArgs {
  /**
   * /upload/image 返回的文件名列表（可能形如 "subfolder/name.png"），
   * 顺序即 <Picture 1..N>；超过 16 张截断。
   */
  refNames: string[];
}

// ==================== 纯函数 ====================

/** 解析 DiT 文件名：显式 unetName 优先，其次按 precision 取默认值 */
export function resolveDitName(precision?: MiniMaxPrecision, unetName?: string): string {
  const explicit = (unetName || '').trim();
  if (explicit) return explicit;
  return precision === 'bf16' ? MINIMAX_DEFAULT_DIT_BF16 : MINIMAX_DEFAULT_DIT_INT8;
}

/**
 * 目标尺寸规整：32 对齐 + 面积 ≥ 512×512 + 单边 ≤ 2048（等比缩放，不改宽高比）。
 *
 * 处理顺序（先约束后对齐，避免对齐把尺寸推回越界）：
 *  1. 非法输入（NaN/≤0）回退 512×512；
 *  2. 单边 > 2048 → 等比缩到最长边 = 2048；
 *  3. 面积 < 512×512 → 等比放大到面积下限；
 *  4. 各边四舍五入对齐到 32 的倍数（最小 32）。
 */
export function targetSize(width: number, height: number): { width: number; height: number } {
  let w = Number.isFinite(width) && width > 0 ? width : 512;
  let h = Number.isFinite(height) && height > 0 ? height : 512;

  const long = Math.max(w, h);
  if (long > MINIMAX_MAX_SIDE) {
    const s = MINIMAX_MAX_SIDE / long;
    w *= s;
    h *= s;
  }
  const area = w * h;
  if (area < MINIMAX_MIN_AREA) {
    const s = Math.sqrt(MINIMAX_MIN_AREA / area);
    w *= s;
    h *= s;
  }

  const align = (v: number) => Math.max(MINIMAX_SIZE_ALIGNMENT, Math.round(v / MINIMAX_SIZE_ALIGNMENT) * MINIMAX_SIZE_ALIGNMENT);
  return { width: align(w), height: align(h) };
}

/**
 * 编辑提示词自动补 `Edit <Picture 1>. ` 前缀（对齐 workflows.py build_edit 的判定）：
 * 去首尾空白后，若已以小写 `edit <picture` 开头则原样返回（幂等，不重复加），
 * 否则补前缀。refCount < 1 时（无参考图 = 文生图语义）不做任何加工。
 */
export function ensurePicturePrefix(prompt: string, refCount: number): string {
  if (refCount < 1) return prompt;
  const text = (prompt || '').trim();
  if (text.toLowerCase().startsWith('edit <picture')) return text;
  return `Edit <Picture 1>. ${text}`;
}

/** 权重加载三节点（workflows.py `_loaders`，节点 id 1/2/3） */
function loaders(unetName: string): ComfyWorkflow {
  return {
    '1': { class_type: 'UNETLoader', inputs: { unet_name: unetName, weight_dtype: 'default' } },
    '2': { class_type: 'CLIPLoader', inputs: { clip_name: MINIMAX_DEFAULT_TEXT_ENCODER, type: 'minimax', device: 'default' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: MINIMAX_DEFAULT_VAE } },
  };
}

/**
 * 采样与输出四节点（workflows.py `_sampler`，节点 id 6/7/8/9）。
 *
 * 【重点标记 - 为什么 negative 是 ConditioningZeroOut】
 * MiniMax-H3 是 6 步蒸馏、CFG 固定 1 的模型，**不支持负面提示词**：
 * workflows.py 把 positive 零化后填进 negative 输入（CFG=1 时 negative 实际不参与
 * 引导，但节点 schema 要求该输入必须连线）。任何调用方传入的 negativePrompt
 * 都必须在服务层丢弃，绝不能流到这里（语义无效且会误导排查）。
 */
function sampler(condNode: string, seed: number): ComfyWorkflow {
  // [2026-11-14] 最后一道防线：ComfyUI KSampler seed 要求 INT ≥ 0，负数会 400
  // （`Value -1 smaller than min of 0`）。随机归一由 minimaxH3Service.resolveComfySeed 负责，
  // 这里只做确定性夹取，保证任何调用路径写进工作流的 seed 都合法。
  const safeSeed = Number.isFinite(seed) ? Math.max(0, Math.min(Math.floor(seed), Number.MAX_SAFE_INTEGER)) : 0;
  return {
    '6': { class_type: 'ConditioningZeroOut', inputs: { conditioning: [condNode, 0] } },
    '7': {
      class_type: 'KSampler',
      inputs: {
        model: ['1', 0],
        positive: [condNode, 0],
        negative: ['6', 0],
        latent_image: [condNode, 1],
        seed: safeSeed,
        steps: 6,
        cfg: 1.0,
        sampler_name: 'euler',
        scheduler: 'simple',
        denoise: 1.0,
      },
    },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['7', 0], vae: ['3', 0] } },
    '9': { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: MINIMAX_SAVE_IMAGE_PREFIX } },
  };
}

/** MiniMaxH3ImageConditioning 公共输入（clip/vae/prompt/width/height） */
function conditioningBase(prompt: string, width: number, height: number): Record<string, unknown> {
  return {
    clip: ['2', 0],
    vae: ['3', 0],
    prompt,
    width,
    height,
  };
}

/**
 * 文生图工作流（workflows.py `build_t2i`，expand=False 形态——不接提示词扩写器）。
 * 尺寸经 targetSize 规整后写入条件节点。
 */
export function buildT2iWorkflow(args: BuildT2iWorkflowArgs): ComfyWorkflow {
  const { prompt, seed, precision, unetName } = args;
  const { width, height } = targetSize(args.width, args.height);
  const wf: ComfyWorkflow = { ...sampler('5', seed), ...loaders(resolveDitName(precision, unetName)) };
  wf['5'] = {
    class_type: 'MiniMaxH3ImageConditioning',
    inputs: conditioningBase(prompt, width, height),
  };
  return wf;
}

/**
 * 图像编辑工作流（workflows.py `build_edit`，expand=False 形态）。
 *
 * 参考图链：LoadImage 节点 id `3{i}`（i 从 1 起，与 workflows.py `f"3{i}"` 一致），
 * 条件输入名 `images.image_{i}`（**带下划线**，来自节点 prefix，§9.4 踩坑）。
 * 提示词经 ensurePicturePrefix 自动补 `Edit <Picture 1>. `。
 * 超过 16 张截断（官方上限）。
 */
export function buildEditWorkflow(args: BuildEditWorkflowArgs): ComfyWorkflow {
  const { prompt, seed, precision, unetName } = args;
  const refNames = (args.refNames || []).filter((n) => typeof n === 'string' && n.trim()).slice(0, MINIMAX_MAX_REFERENCE_IMAGES);
  const { width, height } = targetSize(args.width, args.height);

  const wf: ComfyWorkflow = { ...sampler('5', seed), ...loaders(resolveDitName(precision, unetName)) };

  const imageNodes: string[] = [];
  refNames.forEach((name, idx) => {
    const nodeId = `3${idx + 1}`;
    wf[nodeId] = { class_type: 'LoadImage', inputs: { image: name } };
    imageNodes.push(nodeId);
  });

  const condInputs = conditioningBase(ensurePicturePrefix(prompt, imageNodes.length), width, height);
  imageNodes.forEach((nodeId, idx) => {
    condInputs[`images.image_${idx + 1}`] = [nodeId, 0];
  });
  wf['5'] = { class_type: 'MiniMaxH3ImageConditioning', inputs: condInputs };
  return wf;
}
