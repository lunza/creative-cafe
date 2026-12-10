/**
 * [2026-10-23] Qwen-Image 2.1 参考图（Reference / Image Edit）请求构建器。
 *
 * Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75（续：原生参考图集成）
 *
 * ================== 为什么必须有这个独立模块 ==================
 *
 * Qwen-Image 2.1 与 SDXL 是**两种根本不同的出图范式**：
 *
 * | 维度 | SDXL | Qwen-Image 2.1 |
 * |---|---|---|
 * | 提示词 | Danbooru 标签（逗号分隔、下划线、权重语法） | 自然语言完整句子 |
 * | 参考图 | img2img + `init_images` + 降噪强度，**靠重绘程度控制** | **原生 reference 通道**，靠语义理解锁定主体 |
 * | 人脸修复 | ADetailer 后处理，单独重建脸部 | 不需要（参考图已提供身份） |
 * | 视角控制 | 标签（`from_above` / `from_behind`） | 自然语言描述 |
 *
 * 因此**绝对不能在 SDXL 的 img2img 请求体上打补丁**：任何混用都会导致
 *  - SDXL 路径被 qwen 的 `alwayson_scripts` 污染（Forge 会尝试加载不存在的脚本参数）；
 *  - qwen 路径被 `init_features` / ADetailer / denoising 等 SDXL 语义污染（源码里
 *    `qwen21_do_reference` 的说明就是 "enable Edit ; disable img2img"，两者互斥）。
 *
 * 本模块只负责**构建 Qwen 参考图分支的请求体片段**，不读写任何 SDXL 状态，
 * 由 `sdGenerationService` 的 qwen 专属方法调用。
 *
 * ================== Forge 侧实证依据（本机 G:\AI\sd-webui-forge-neo） ==================
 *
 * 1. `backend/diffusion_engine/qwen21.py`
 *    - `_get_references()`：`ref_latents` + 可选 `ini_latent` 组成参考列表；
 *    - `get_learned_conditioning()`：`if opts.qwen21_do_reference and _references`
 *      → 走 `get_learned_conditioning_with_image()`，把参考图编码进文本条件；
 *    - `encode_first_stage()`：`dynamic_args.is_referencing` 为真时 append 到
 *      `ref_latents`（多参考图），否则存入 `ini_latent`（img2img 初始图）。
 * 2. `modules/shared_options.py:264`
 *    `"qwen21_do_reference": OptionInfo(True, "[Qwen 2.1] Enable Reference")`
 *    `.info("enable Edit ; disable img2img")` → 默认开启，且 Edit 与 img2img 互斥。
 * 3. Forge 内置扩展 `sd_forge_image_stitch`（`extensions-builtin/.../image_stitch.py`）
 *    - 脚本 title = "ImageStitch Integrated"，`show()` 返回 `scripts.AlwaysVisible`，
 *      故可通过 API 的 `alwayson_scripts` 传参；
 *    - `ui()` 返回 `[enable, references, max_dim]`，**无 `api_info()`**，
 *      因此 API 参数顺序就是这三个：`[true, [base64...], maxDim]`；
 *    - `process()` 在 `enable && references && dynamic_args.can_reference()` 时才注入，
 *      `can_reference()` 对 `qwen21` 返回真；
 *    - `extract_images()` 支持 base64 字符串数组（`api.decode_base64_to_image`）。
 *
 * 结论：`/sdapi/v1/txt2img` + `alwayson_scripts.{"ImageStitch Integrated": {args:[true,[b64],1024]}}`
 * 即可在 Qwen 2.1 上实现原生参考图出图，**无需 img2img、无需 init_images**。
 */

/** Forge 内置 ImageStitch 脚本在 API 中的注册名（与其 `title()` 完全一致） */
export const QWEN21_REFERENCE_SCRIPT_NAME = 'ImageStitch Integrated';

/**
 * 参考图编码时的最大边长（px），对应 ImageStitch 的 `max_dim` 参数。
 * 1024 与 Qwen 2.1 的训练分辨率一致；过大只增加显存占用，不提升一致性。
 * 传 0 表示不限制（会显著吃显存），故此处不暴露 0。
 */
export const QWEN21_REFERENCE_MAX_DIM = 1024;

/**
 * 单次生成最多送入的参考图数量。
 *
 * ================== 变更史（每次都基于实测，不看感觉） ==================
 *
 * 原值 3 → 2026-10-23 用户要求「参考图应包含一般图像与三视图」后提到 10 →
 * **同日用户实测 6 张直接 120 秒超时，遂定为 5**。
 *
 * 【重点标记 - 上一轮的估算错在哪】
 * 我曾用 `steps=6 / 768×768` 测出「约 +6.5s/张、10 张 70.6s」，并据此认为 10 张可行。
 * 但**生产配置是 `steps=32 / 1024×1024`**：参考图条件是**每步注入**的，
 * 步数 5.3 倍 → 单张成本从约 +5.4s 涨到约 +23s。串行实测（队列空闲，避免并发污染）：
 *
 * | 参考图 | 0 张 | 1 张 | 3 张 | 5 张 | 6 张 |
 * |--------|------|------|------|------|------|
 * | 耗时   | 16.0s| 35.2s| 85.5s| 145.5s| 推算 ~154s（用户实测 >120s 超时）|
 *
 * **教训：压测必须用生产参数（步数/分辨率），否则结论只对玩具配置成立。**
 *
 * 结论：上限取 **5**（用户拍板），并把 Qwen 请求超时从 120s 提高到 300s
 * （见 sdGenerationService 的 QWEN_REFERENCE_TIMEOUT_MS），留出约 2 倍余量。
 */
export const QWEN21_MAX_REFERENCE_IMAGES = 5;

/** 参考图角色：用于 UI 与日志区分来源 */
export type QwenReferenceRole = 'avatar' | 'asset' | 'manual';

export interface QwenReferenceInput {
  /** 纯 base64（不含 `data:image/...;base64,` 前缀）；带前缀会被 Forge 解析失败 */
  base64: string;
  /** 来源角色（仅用于日志与调试，不参与请求体） */
  role?: QwenReferenceRole;
  /** 人类可读描述（仅用于日志，如「角色卡头像」「已上传立绘」） */
  label?: string;
}

/**
 * 剥离 `data:image/xxx;base64,` 前缀。
 *
 * Forge 的 `decode_base64_to_image` 走标准 base64 解码，**不接受 data URI 前缀**，
 * 传入带前缀的字符串会在服务端抛异常。UI 层的图片普遍以 data URI 形式存在，
 * 因此这里统一做防御性剥离。
 */
export function stripDataUriPrefix(input: string): string {
  const text = (input || '').trim();
  if (!text) return '';
  const commaIdx = text.indexOf(',');
  if (text.startsWith('data:') && commaIdx > 0) {
    return text.slice(commaIdx + 1);
  }
  return text;
}

/**
 * [2026-10-23] Qwen-Image 2.1 的**官方采样参数**（与 SDXL 完全独立）。
 *
 * 来源：本机 Forge 源码 `modules_forge/presets.py` 的 `PresetArch.qwen21` 条目，实证：
 *   SAMPLERS[qwen21]  = "Euler"
 *   SCHEDULERS[qwen21] = "Simple"
 *   STEPS[qwen21]     = 32
 *   CFG[qwen21]       = 2.5
 *
 * 【重点标记 - 修复「表情生成糊成一团 + 绿色斑块」】
 * 用户实测出图质量崩坏，根因之一是**采样参数没有隔离**：
 * 原实现直接使用 `options.sampler / options.scheduler / options.steps`，
 * 而这些值来自设置页的 **SDXL 配置区**（`buildSdOptions()` 读 `sdConfig`）。
 *
 * Qwen-Image 2.1 是 **flow-matching** 架构（见 `qwen21.py` 的 `set_shift()`：
 * 它按 `width*height/256` 动态重算 shift），与 SDXL 的 DDPM/DPM 采样族机制不同：
 *   - SDXL 侧常用 `Euler a`（祖先采样，带随机噪声注入）或 `DPM++ 2M Karras`；
 *   - 这类采样器用在 flow-matching 模型上会破坏轨迹，表现为画面糊散、色彩溢出成块。
 * 因此 Qwen 必须固定使用官方预设，**不读取任何 SDXL 采样设置**。
 */
export const QWEN21_SAMPLER = 'Euler';
export const QWEN21_SCHEDULER = 'Simple';
export const QWEN21_STEPS = 32;
export const QWEN21_CFG_SCALE = 2.5;

/**
 * Qwen 专用采样参数的完整集合。
 * 单一真源：`sdGenerationService.generateQwenWithReferences` 只从这里取值，
 * 确保任何 SDXL 设置都无法渗入 Qwen 请求。
 */
export interface Qwen21SamplingParams {
  sampler_name: string;
  scheduler: string;
  steps: number;
  cfg_scale: number;
}

/** 取得 Qwen-Image 2.1 的官方采样参数（每次调用返回新对象，避免被意外修改） */
export function getQwen21SamplingParams(): Qwen21SamplingParams {
  return {
    sampler_name: QWEN21_SAMPLER,
    scheduler: QWEN21_SCHEDULER,
    steps: QWEN21_STEPS,
    cfg_scale: QWEN21_CFG_SCALE,
  };
}

/**
 * 计算 base64 内容的轻量指纹（长度 + 多点采样），用于去重。
 *
 * 【2026-10-23 修正】原实现只取「前 64 字符 + 长度」作为键，实测会**误判两张不同图片为重复**：
 * PNG 文件的 base64 头部固定为 `iVBORw0KGgoAAAANSUhEUg...`，大量图片前 64 字符相同，
 * 若尺寸又恰好一致（如都是 1024×1024），长度也相同 → 第二张被静默丢弃，
 * 用户会看到「明明选了两张参考图却只有一张生效」。
 *
 * 现改为**多点采样**（头/1/4/1/2/3/4/尾各取一段）+ 总长度。
 * 采样而非全量哈希：全量哈希需遍历数 MB 字符串，而参考图在生成热路径上，
 * 多点采样对真实图片碰撞概率极低（除非两图几乎完全相同，那种情况去重本就是对的）。
 */
function fingerprintBase64(base64: string): string {
  const len = base64.length;
  if (len <= 128) {
    // 短内容直接全量比较，避免采样退化
    return `short:${base64}`;
  }
  const take = (start: number, size: number) => base64.slice(start, start + size);
  return [
    `len:${len}`,
    take(0, 40),
    take(Math.floor(len / 4), 40),
    take(Math.floor(len / 2), 40),
    take(Math.floor((len * 3) / 4), 40),
    take(len - 40, 40),
  ].join('|');
}

/**
 * 校验并规整参考图列表：剥离前缀 → 丢弃空项 → 去重 → 截断到上限。
 * 去重按内容指纹判定（见 `fingerprintBase64`）。
 */
export function normalizeReferenceImages(
  references: QwenReferenceInput[] | undefined,
  maxCount: number = QWEN21_MAX_REFERENCE_IMAGES,
): QwenReferenceInput[] {
  const seen = new Set<string>();
  const result: QwenReferenceInput[] = [];

  for (const ref of references || []) {
    const base64 = stripDataUriPrefix(ref?.base64 ?? '');
    if (!base64) continue;

    const key = fingerprintBase64(base64);
    if (seen.has(key)) continue;
    seen.add(key);

    result.push({ base64, role: ref.role, label: ref.label });
    if (result.length >= maxCount) break;
  }

  return result;
}

/**
 * 构建 Qwen 2.1 参考图脚本参数。
 *
 * @returns 可直接放入 `body.alwayson_scripts` 的对象；无有效参考图时返回 `undefined`
 *          （**不要**传 `[false, [], 1024]`：Forge 侧 `enable=false` 虽然会跳过，
 *          但会让请求体带上无用字段，且部分版本会对空 gallery 报错）
 */
export function buildQwen21ReferenceScripts(
  references: QwenReferenceInput[] | undefined,
): Record<string, { args: [boolean, string[], number] }> | undefined {
  const normalized = normalizeReferenceImages(references);
  if (normalized.length === 0) return undefined;

  return {
    [QWEN21_REFERENCE_SCRIPT_NAME]: {
      // 顺序严格对应 ImageStitch.ui() 的返回值：[enable, references, max_dim]
      args: [true, normalized.map((r) => r.base64), QWEN21_REFERENCE_MAX_DIM],
    },
  };
}

/**
 * 判断当前请求是否应走 Qwen 参考图分支。
 *
 * 三重条件缺一不可：
 *  1. 引擎是 qwen-image-2.1（SDXL 永远不走这里 —— 引擎隔离的第一道闸）；
 *  2. 至少有一张有效参考图；
 *  3. 非显式关闭参考（用户可在 UI 取消勾选「参考角色卡图」）。
 */
export function shouldUseQwenReference(args: {
  modelType: unknown;
  references?: QwenReferenceInput[];
  referenceEnabled?: boolean;
}): boolean {
  if (args.modelType !== 'qwen-image-2.1') return false;
  if (args.referenceEnabled === false) return false;
  return normalizeReferenceImages(args.references).length > 0;
}

/**
 * 供日志/UI 展示的参考图摘要（**绝不输出 base64 全文**，避免日志文件爆炸）。
 */
export function describeQwenReferences(
  references: QwenReferenceInput[] | undefined,
): string {
  const normalized = normalizeReferenceImages(references);
  if (normalized.length === 0) return '无参考图';
  return normalized
    .map((r, i) => `#${i + 1}${r.label ? `(${r.label})` : ''} ${Math.round(r.base64.length / 1024)}KB`)
    .join('、');
}
