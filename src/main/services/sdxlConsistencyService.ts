/**
 * SDXL 条件通道能力探测 + 条件单元构建 + 场景预设
 *
 * Spec: implement-sdxl-character-consistency-pipeline / Task 2、3、4
 *
 * 背景与取舍（详见 .trae/specs/implement-sdxl-character-consistency-pipeline/spec.md）：
 * - Forge Neo 没有独立的 IP-Adapter 端点（`/sdapi/v1/ipadapter/models` 返回 404），
 *   IP-Adapter 是 ControlNet 的一个 control_type，因此能力与单元都以 `/controlnet/control_types`
 *   与 `/sdapi/v1/script-info` 为准；
 * - 本机现状：IP-Adapter model_list 只有 `ip-adapter-plus_sd15`，SDXL 变体全部缺失。
 *   缺 SDXL 模型时**绝不**挂载 SD1.5 单元（会报错或出废图），一律降级为「固定 seed + 特征 tag」；
 * - 兽人 / 拟人角色无法使用 InstantID / FaceID（依赖 InsightFace 人脸检测），
 *   故 P0 只做 IP-Adapter Plus（CLIP 图像嵌入，不依赖人脸）；
 * - 探测失败不抛异常，返回降级对象，避免阻断出图。
 *
 * 本模块零依赖：使用 Node 原生 fetch（项目运行于 Node 24），不引入 axios 等新依赖。
 */

export interface SdxlConditionCapabilities {
  controlNetScriptAvailable: boolean;
  ipAdapterAvailable: boolean;
  sdxlIpAdapterModels: string[];
  sdxlControlNetModels: string[];
  instantIdAvailable: boolean;
  missingSdxlModels: string[];
  fallbackReason?: string;
  probedAt?: number;
}

/** 缺失时提示用户下载的 SDXL IP-Adapter 模型（IP-Adapter Plus 走 CLIP 图像嵌入，不依赖人脸） */
export const RECOMMENDED_SDXL_IPADAPTER_MODELS: string[] = [
  'ip-adapter-plus_sdxl_vit-h.safetensors',
  'ip-adapter_sdxl_vit-h.safetensors',
];

/** 缺失时提示用户下载的 SDXL ControlNet 模型（canny / depth / scribble(xinsir) 等） */
export const RECOMMENDED_SDXL_CONTROLNET_MODELS: string[] = [
  'controlnet-canny-sdxl-1.0',
  'controlnet-depth-sdxl-1.0',
  'xinsir-controlnet-scribble-sdxl-1.0',
  'controlnet-union-sdxl-1.0-promax',
];

const RECOMMENDED_IPADAPTER_FALLBACK_REASON =
  '未检测到 SDXL 版 IP-Adapter 模型，已降级为固定 seed + 特征 tag';

/**
 * IP-Adapter 预处理 module 名。
 *
 * 【重点标记 - 不能臆造 module 名】
 * Forge Neo 的 IP-Adapter 预处理注册名只有两个（源码 `sd_forge_ipadapter/scripts/forge_ipadapter.py:76-80`）：
 *   - `CLIP-ViT-H (IPAdapter)`   → 加载 CLIP-ViT-H-14（SD1.5 与 `*_sdxl_vit-h` 都用它）
 *   - `CLIP-ViT-bigG (IPAdapter)` → 加载 CLIP-ViT-bigG（`ip-adapter_sdxl` 原版）
 * A1111 生态常见的 `ip-adapter_clip_sdxl` 在本机 Forge **不存在**，填错会导致请求 200 但 IPA 完全不生效。
 */
const IPADAPTER_MODULE_VIT_H = 'CLIP-ViT-H (IPAdapter)';
const IPADAPTER_MODULE_BIGG = 'CLIP-ViT-bigG (IPAdapter)';
const DEFAULT_IPADAPTER_WEIGHT = 0.7;
const DEFAULT_IPADAPTER_GUIDANCE_START = 0;
const DEFAULT_IPADAPTER_GUIDANCE_END = 0.9;
const DEFAULT_CONTROLNET_WEIGHT = 0.45;
const DEFAULT_CONTROLNET_GUIDANCE_END = 0.7;
const PROBE_TIMEOUT_MS = 8000;

// ==================== 模型识别 ====================

/** 判断 IP-Adapter 模型属于 SDXL / SD1.5 / 未知（文件名匹配，`sd15` 优先判负） */
export function classifyIpadapterModel(name: string): 'sdxl' | 'sd15' | 'unknown' {
  const lower = (name ?? '').trim().toLowerCase();
  if (!lower) return 'unknown';
  if (lower.includes('sd15')) return 'sd15';
  if (
    lower.includes('sdxl') ||
    lower.includes('_xl') ||
    lower.includes('vit-h') ||
    lower.includes('vit_h')
  ) {
    return 'sdxl';
  }
  return 'unknown';
}

/** 判断 ControlNet 模型是否 SDXL 变体（`sd15` 一律排除，xinsir / union / promax 视为 SDXL） */
export function isSdxlControlNetModel(name: string): boolean {
  const lower = (name ?? '').trim().toLowerCase();
  if (!lower) return false;
  if (lower.includes('sd15')) return false;
  return (
    lower.includes('sdxl') ||
    lower.includes('_xl') ||
    lower.includes('xinsir') ||
    lower.includes('controlnet-union') ||
    lower.includes('promax')
  );
}

function collectNonNoneModels(list: string[] | undefined): string[] {
  return (list ?? [])
    .map((item) => (item ?? '').trim())
    .filter((item) => item.length > 0 && item.toLowerCase() !== 'none');
}

// ==================== 能力评估 ====================

export interface EvaluateCapabilitiesInput {
  controlTypes?: Record<string, { model_list?: string[]; module_list?: string[] }>;
  scripts?: Array<{ name?: string; is_alwayson?: boolean }>;
  error?: string;
}

/**
 * 把 Forge 的原始探测响应归一为能力对象。
 * 纯函数，便于单测；`probedAt` 由 probe 层填充。
 */
export function evaluateCapabilities(
  input: EvaluateCapabilitiesInput
): SdxlConditionCapabilities {
  const controlTypes = input.controlTypes ?? {};
  const scripts = input.scripts ?? [];
  const categoryKeys = Object.keys(controlTypes);

  const isIpadapterCategory = (key: string) => /ip[-_ ]?adapter/.test(key);
  const isInstantIdCategory = (key: string) => /instant[-_ ]?id/.test(key);

  const collectCategoryModels = (
    matcher: (lowerKey: string) => boolean
  ): string[] => {
    const models: string[] = [];
    for (const key of categoryKeys) {
      if (!matcher(key.toLowerCase())) continue;
      models.push(...collectNonNoneModels(controlTypes[key]?.model_list));
    }
    return models;
  };

  const ipAdapterModels = collectCategoryModels(isIpadapterCategory);
  const instantIdModels = collectCategoryModels(isInstantIdCategory);

  // ControlNet 模型列表排除 IP-Adapter / Instant-ID 分类：
  // IP-Adapter 文件名同样可能含 `sdxl`，混入会被误判成 ControlNet 可用。
  // 同时排除 `All` 聚合分类（2026-10-30 实测真实响应含该键）：它是所有模型的合集，
  // 会把 IP-Adapter 模型算进 ControlNet，造成「ControlNet 已有」的假阳性。
  const controlNetCandidateModels: string[] = [];
  for (const key of categoryKeys) {
    const lowerKey = key.toLowerCase();
    if (lowerKey === 'all') continue;
    if (isIpadapterCategory(lowerKey) || isInstantIdCategory(lowerKey)) continue;
    controlNetCandidateModels.push(
      ...collectNonNoneModels(controlTypes[key]?.model_list)
    );
  }

  const sdxlIpAdapterModels = ipAdapterModels.filter(
    (model) => classifyIpadapterModel(model) === 'sdxl'
  );
  const sdxlControlNetModels = controlNetCandidateModels.filter(isSdxlControlNetModel);

  const ipAdapterAvailable = ipAdapterModels.length > 0;

  const hasControlNetScript = scripts.some(
    (script) =>
      typeof script?.name === 'string' &&
      script.name.toLowerCase().includes('controlnet')
  );
  const hasAnyControlTypeModel = categoryKeys.some(
    (key) => collectNonNoneModels(controlTypes[key]?.model_list).length > 0
  );

  const instantIdAvailable = instantIdModels.some(
    (model) =>
      classifyIpadapterModel(model) === 'sdxl' || isSdxlControlNetModel(model)
  );

  const missingSdxlModels: string[] = [];
  if (sdxlIpAdapterModels.length === 0) {
    missingSdxlModels.push(...RECOMMENDED_SDXL_IPADAPTER_MODELS);
  }
  if (sdxlControlNetModels.length === 0) {
    missingSdxlModels.push(...RECOMMENDED_SDXL_CONTROLNET_MODELS);
  }

  const reasons: string[] = [];
  if (sdxlIpAdapterModels.length === 0) {
    reasons.push(RECOMMENDED_IPADAPTER_FALLBACK_REASON);
  }
  if (input.error) {
    reasons.push(`探测失败：${input.error}`);
  }

  return {
    controlNetScriptAvailable: hasControlNetScript || hasAnyControlTypeModel,
    ipAdapterAvailable,
    sdxlIpAdapterModels,
    sdxlControlNetModels,
    instantIdAvailable,
    missingSdxlModels,
    fallbackReason: reasons.length > 0 ? reasons.join('；') : undefined,
  };
}

// ==================== 在线探测 ====================

interface ForgeScriptInfo {
  name?: string;
  is_alwayson?: boolean;
}

async function fetchJson(
  url: string,
  signal: AbortSignal
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    return { ok: false, status: response.status, data: undefined };
  }
  try {
    return { ok: true, status: response.status, data: await response.json() };
  } catch {
    return { ok: false, status: response.status, data: undefined };
  }
}

/**
 * 探测本机 Forge 的 ControlNet / IP-Adapter 能力。
 *
 * 并发请求 `/controlnet/control_types` 与 `/sdapi/v1/script-info`；
 * 任一失败或超时（默认 8000ms）都返回降级对象，绝不抛出异常。
 */
export async function probeSdxlConditionCapabilities(
  endpoint: string,
  timeoutMs: number = PROBE_TIMEOUT_MS
): Promise<SdxlConditionCapabilities> {
  const base = endpoint.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const [controlTypesResult, scriptsResult] = await Promise.all([
      fetchJson(`${base}/controlnet/control_types`, controller.signal),
      fetchJson(`${base}/sdapi/v1/script-info`, controller.signal),
    ]);

    const errors: string[] = [];
    let controlTypes: EvaluateCapabilitiesInput['controlTypes'] | undefined;
    let scripts: ForgeScriptInfo[] = [];

    if (controlTypesResult.ok && controlTypesResult.data && typeof controlTypesResult.data === 'object') {
      // 【重点标记 - 真实响应是包了一层的（2026-10-30 实测）】
      // Forge Neo 的 `/controlnet/control_types` 实际返回 `{ "control_types": { "IP-Adapter": {...}, ... } }`，
      // 而不是顶层直接就是分类表。若直接当分类表解析，只会看到唯一键 `control_types`，
      // 导致即使装好了 SDXL 模型也永远判定为「缺失」→ 一直降级、IP-Adapter 永不生效。
      // 这里同时兼容两种形态（有 `control_types` 键则解包，否则按旧形态直接用）。
      const raw = controlTypesResult.data as Record<string, unknown>;
      const inner = raw.control_types;
      controlTypes = (
        inner && typeof inner === 'object' ? inner : raw
      ) as EvaluateCapabilitiesInput['controlTypes'];
    } else {
      errors.push(
        `control_types HTTP ${controlTypesResult.status || '请求失败'}`
      );
    }

    if (scriptsResult.ok) {
      const raw = scriptsResult.data;
      if (Array.isArray(raw)) {
        scripts = raw as ForgeScriptInfo[];
      } else if (raw && typeof raw === 'object' && Array.isArray((raw as { scripts?: unknown }).scripts)) {
        scripts = (raw as { scripts: ForgeScriptInfo[] }).scripts;
      }
    } else {
      errors.push(`script-info HTTP ${scriptsResult.status || '请求失败'}`);
    }

    return {
      ...evaluateCapabilities({
        controlTypes,
        scripts,
        error: errors.length > 0 ? errors.join(' / ') : undefined,
      }),
      probedAt: Date.now(),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ...evaluateCapabilities({ error: message }),
      probedAt: Date.now(),
    };
  } finally {
    clearTimeout(timer);
  }
}

// ==================== 场景预设 ====================

export type SdxlConsistencyPresetId =
  | 'reference-portrait'
  | 'reference-fullbody'
  | 'reference-three-view'
  | 'edit-subtle'
  | 'edit-outfit'
  | 'edit-inpaint';

export interface SdxlConsistencyPreset {
  id: SdxlConsistencyPresetId;
  /** 中文展示名 */
  label: string;
  scene: 'txt2img' | 'img2img';
  /** 仅 img2img 使用；低于 0.3 改不动，高于 0.6 易换脸 */
  denoisingStrength?: number;
  ipAdapter: {
    weight: number;
    weightType: 'linear' | 'style transfer' | 'composition';
    guidanceStart: number;
    guidanceEnd: number;
  };
  controlNet?: { module: string; weight: number; guidanceEnd: number };
  seedPolicy: 'lock' | 'random';
  inpaint?: { fullRes: boolean; padding: number; maskBlur: number };
}

/**
 * 六个人物一致性场景预设。
 * 参数取自 spec 的调研结论（近景 0.75~0.85 / 全身 0.55~0.7 / 编辑 0.55~0.65，
 * ControlNet weight 0.35~0.6 且 guidance_end 0.6~0.8）。
 */
export const SDXL_CONSISTENCY_PRESETS: Record<
  SdxlConsistencyPresetId,
  SdxlConsistencyPreset
> = {
  'reference-portrait': {
    id: 'reference-portrait',
    label: '参考图 · 近景 / 半身',
    scene: 'txt2img',
    ipAdapter: { weight: 0.8, weightType: 'linear', guidanceStart: 0.0, guidanceEnd: 0.9 },
    seedPolicy: 'lock',
  },
  'reference-fullbody': {
    id: 'reference-fullbody',
    label: '参考图 · 全身',
    scene: 'txt2img',
    ipAdapter: { weight: 0.62, weightType: 'linear', guidanceStart: 0.0, guidanceEnd: 0.85 },
    controlNet: { module: 'lineart_anime', weight: 0.45, guidanceEnd: 0.7 },
    seedPolicy: 'lock',
  },
  'reference-three-view': {
    id: 'reference-three-view',
    label: '参考图 · 三视图',
    scene: 'txt2img',
    ipAdapter: { weight: 0.58, weightType: 'linear', guidanceStart: 0.0, guidanceEnd: 0.8 },
    controlNet: { module: 'depth_anything', weight: 0.5, guidanceEnd: 0.75 },
    seedPolicy: 'lock',
  },
  'edit-subtle': {
    id: 'edit-subtle',
    label: '二次编辑 · 微调',
    scene: 'img2img',
    denoisingStrength: 0.35,
    ipAdapter: { weight: 0.65, weightType: 'linear', guidanceStart: 0.0, guidanceEnd: 0.9 },
    seedPolicy: 'lock',
  },
  'edit-outfit': {
    id: 'edit-outfit',
    label: '二次编辑 · 换装',
    scene: 'img2img',
    denoisingStrength: 0.5,
    ipAdapter: { weight: 0.6, weightType: 'linear', guidanceStart: 0.0, guidanceEnd: 0.85 },
    seedPolicy: 'lock',
  },
  'edit-inpaint': {
    id: 'edit-inpaint',
    label: '二次编辑 · 局部重绘',
    scene: 'img2img',
    denoisingStrength: 0.55,
    ipAdapter: { weight: 0.55, weightType: 'linear', guidanceStart: 0.0, guidanceEnd: 0.85 },
    seedPolicy: 'lock',
    inpaint: { fullRes: true, padding: 32, maskBlur: 12 },
  },
};

/** 按预设 id 取预设；未知 id 返回 undefined（调用方自行降级到默认行为） */
export function getConsistencyPreset(
  id: string | undefined
): SdxlConsistencyPreset | undefined {
  if (!id) return undefined;
  if (!Object.prototype.hasOwnProperty.call(SDXL_CONSISTENCY_PRESETS, id)) {
    return undefined;
  }
  return SDXL_CONSISTENCY_PRESETS[id as SdxlConsistencyPresetId];
}

// ==================== 条件单元构建 ====================

/** 剥掉 `data:image/...;base64,` 前缀；Forge 的 `image` 字段只接受裸 base64 */
function stripBase64Prefix(image: string): string {
  return (image ?? '').replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
}

/** Forge 单元权重按 0~1 保留两位小数 */
function clampUnitWeight(weight: number): number {
  const value = Number.isFinite(weight) ? weight : 0;
  const clamped = Math.min(Math.max(value, 0), 1);
  return Math.round(clamped * 100) / 100;
}

/**
 * 按模型文件名选择 CLIP-Vision 预处理 module。
 *
 * `ip-adapter-plus_sdxl_vit-h` / `ip-adapter_sdxl_vit-h` 用 ViT-H 编码器；
 * 原版 `ip-adapter_sdxl` 用 ViT-bigG。文件名不含 `vit-h` 时按 bigG 处理。
 */
export function resolveIpadapterModule(model: string): string {
  const lower = (model ?? '').toLowerCase();
  return lower.includes('vit-h') || lower.includes('vit_h')
    ? IPADAPTER_MODULE_VIT_H
    : IPADAPTER_MODULE_BIGG;
}

export interface BuildIpadapterUnitParams {
  imageBase64: string;
  /** 可选覆盖；缺省按 model 文件名自动选择 */
  module?: string;
  model: string;
  weight: number;
  guidanceStart: number;
  guidanceEnd: number;
}

/**
 * 构建 Forge ControlNet 的 IP-Adapter 单元。
 *
 * 【重点标记 - 字段白名单】
 * Forge 的 `ControlNetUnit.from_dict()` 只接受 dataclass 已声明字段
 * （`lib_controlnet/external_code.py:154-176, 200-211`），未知键会被静默丢弃：
 * - `ipadapter` 子对象**不存在**（A1111 扩展的私有字段），写了也不生效；
 * - `weight_type` 在 `forge_ipadapter.py:22,45` 被写死为 `original`，无法通过 API 切换，
 *   因此身份强度只能通过顶层 `weight`（映射到 `IPAdapterApply` 的 `strength`）调节；
 * - `weight/guidance_start/guidance_end` 分别映射到 `strength / start_at / end_percent`。
 */
export function buildIpadapterControlNetUnit(
  p: BuildIpadapterUnitParams
): Record<string, unknown> {
  const image = stripBase64Prefix(p.imageBase64);
  const weight = clampUnitWeight(p.weight);

  return {
    enabled: true,
    image,
    module: p.module ?? resolveIpadapterModule(p.model),
    model: p.model,
    weight,
    guidance_start: p.guidanceStart,
    guidance_end: p.guidanceEnd,
    pixel_perfect: true,
    resize_mode: 1,
    control_mode: 0,
    hr_option: 'Both',
  };
}

export interface BuildPlainControlNetUnitParams {
  imageBase64: string;
  module: string;
  model?: string;
  weight: number;
  guidanceEnd: number;
  pixelPerfect?: boolean;
}

/** 构建普通（非 IP-Adapter）ControlNet 单元 */
export function buildPlainControlNetUnit(
  p: BuildPlainControlNetUnitParams
): Record<string, unknown> {
  return {
    enabled: true,
    image: stripBase64Prefix(p.imageBase64),
    module: p.module,
    model: p.model ?? '',
    weight: clampUnitWeight(p.weight),
    guidance_start: 0,
    guidance_end: p.guidanceEnd,
    pixel_perfect: p.pixelPerfect ?? true,
    resize_mode: 1,
    control_mode: 0,
  };
}

export interface BuildSecurityScriptsParams {
  capabilities: SdxlConditionCapabilities;
  /** base64 或 data URI */
  referenceImages?: string[];
  ipAdapterWeight?: number;
  ipAdapterGuidanceStart?: number;
  ipAdapterGuidanceEnd?: number;
  controlNetUnits?: Array<{
    module: string;
    model?: string;
    weight?: number;
    guidanceEnd?: number;
    pixelPerfect?: boolean;
  }>;
  /** 由调用方按 module 选可用 SDXL 模型（例如按 control_type 分类挑选） */
  controlNetModelFor?: (module: string) => string | undefined;
}

/**
 * 构建注入 `alwayson_scripts.ControlNet.args[0]` 的条件单元数组。
 *
 * 安全约束：无可用 SDXL IP-Adapter 模型时**不建立任何 IP-Adapter 单元**
 * （本机 Forge 只装了 SD1.5 变体，强行挂载会报错 / 出废图）；
 * 普通 ControlNet 单元同样要求解析到 SDXL 模型，否则跳过。全部不可用时返回 `[]`。
 */
export function buildConditioningControlNetUnits(
  params: BuildSecurityScriptsParams
): Record<string, unknown>[] {
  const units: Record<string, unknown>[] = [];
  const references = (params.referenceImages ?? []).filter(
    (ref) => typeof ref === 'string' && ref.trim().length > 0
  );
  const ipAdapterModel = params.capabilities.sdxlIpAdapterModels[0];

  if (ipAdapterModel) {
    // 多参考图 → 多个 IP-Adapter 单元（Forge 侧按 concat/average 混合）
    for (const reference of references) {
      units.push(
        buildIpadapterControlNetUnit({
          imageBase64: reference,
          model: ipAdapterModel,
          weight: params.ipAdapterWeight ?? DEFAULT_IPADAPTER_WEIGHT,
          guidanceStart:
            params.ipAdapterGuidanceStart ?? DEFAULT_IPADAPTER_GUIDANCE_START,
          guidanceEnd:
            params.ipAdapterGuidanceEnd ?? DEFAULT_IPADAPTER_GUIDANCE_END,
        })
      );
    }
  }

  const controlImage = references[0];
  if (!controlImage) return units;

  for (const unit of params.controlNetUnits ?? []) {
    const model = params.controlNetModelFor?.(unit.module) ?? unit.model;
    // 只接受可识别的 SDXL 模型；SD1.5 模型一律跳过
    if (!model || !isSdxlControlNetModel(model)) continue;
    units.push(
      buildPlainControlNetUnit({
        imageBase64: controlImage,
        module: unit.module,
        model,
        weight: unit.weight ?? DEFAULT_CONTROLNET_WEIGHT,
        guidanceEnd: unit.guidanceEnd ?? DEFAULT_CONTROLNET_GUIDANCE_END,
        pixelPerfect: unit.pixelPerfect,
      })
    );
  }

  return units;
}

/**
 * [2026-10-31] 按预处理器 module 从已探测的 SDXL ControlNet 模型里挑一个可用模型。
 *
 * 修复的缺陷：`resolveConsistencyRequest` 合并预设的 ControlNet 单元时只带了
 * module / weight / guidanceEnd，没有解析 `model`；而 `buildConditioningControlNetUnits`
 * 对 `model` 为空或非 SDXL 的单元会直接跳过 —— 结果**预设的 ControlNet 永远不生效**，
 * 即使用户装了 SDXL ControlNet 模型。
 *
 * 匹配规则（按 module 关键词，命中即用；union 多合一模型作兜底）：
 * - lineart / scribble / sketch / anime → 含 lineart / scribble / sketch / anime 的模型
 * - depth → 含 depth 的模型
 * - canny / edge → 含 canny / edge 的模型
 * - openpose / dwpose / pose → 含 openpose / dwpose / pose 的模型
 * - 其余或无命中 → union 系列
 */
export function resolveControlNetModelForModule(
  module: string,
  models: string[]
): string | undefined {
  const candidates = (models ?? []).filter(isSdxlControlNetModel);
  if (candidates.length === 0) return undefined;

  const lowerModule = (module ?? '').toLowerCase();
  let patterns: string[] = [];
  if (/lineart|scribble|sketch|anime/.test(lowerModule)) {
    patterns = ['lineart', 'scribble', 'sketch', 'anime'];
  } else if (/depth/.test(lowerModule)) {
    patterns = ['depth'];
  } else if (/canny|edge/.test(lowerModule)) {
    patterns = ['canny', 'edge'];
  } else if (/openpose|dwpose|pose/.test(lowerModule)) {
    patterns = ['openpose', 'dwpose', 'pose'];
  }

  for (const pattern of patterns) {
    const hit = candidates.find((model) => (model ?? '').toLowerCase().includes(pattern));
    if (hit) return hit;
  }
  // 兜底：union promax 一个模型可服务多数 module
  return candidates.find((model) => (model ?? '').toLowerCase().includes('union'));
}

/** 生成结果中回传的实际条件使用情况（供审计 / 排障） */
export interface UsedConditioning {
  ipAdapter?: { model: string; weight: number };
  controlNetUnits?: number;
  presetId?: string;
  fallbackReason?: string;
}

// ==================== 请求级条件解析 ====================

/**
 * 组装 Forge 请求体的 `alwayson_scripts`。
 *
 * 【重点标记 - 合并而非覆盖】改造前 img2img 是整体赋值 `alwayson_scripts = {ADetailer: ...}`，
 * 一旦挂上 ControlNet（含 IP-Adapter）就会把 ADetailer 顶掉。这里按键合并，缺一不影响其余。
 * 两者都没有时返回 undefined，调用方不赋值（保持改造前的请求体形态）。
 */
export function buildAlwaysOnScripts(params: {
  adetailerArgs?: Record<string, unknown>;
  controlNetUnits?: Record<string, unknown>[];
}): Record<string, unknown> | undefined {
  const scripts: Record<string, unknown> = {};

  if (params.adetailerArgs) {
    scripts.ADetailer = { args: [true, params.adetailerArgs] };
  }
  if (Array.isArray(params.controlNetUnits) && params.controlNetUnits.length > 0) {
    // Forge ControlNet 脚本的参数是「单元数组」，见 buildConditioningControlNetUnits
    scripts.ControlNet = { args: params.controlNetUnits };
  }

  return Object.keys(scripts).length > 0 ? scripts : undefined;
}

export interface ConsistencyControlNetUnitInput {
  module: string;
  model?: string;
  weight?: number;
  guidanceEnd?: number;
  pixelPerfect?: boolean;
}

export interface ConsistencyRequestInput {
  scene: 'txt2img' | 'img2img';
  consistency?: {
    presetId?: string;
    enabled?: boolean;
    referenceImages?: string[];
    ipAdapter?: {
      weight?: number;
      guidanceStart?: number;
      guidanceEnd?: number;
      module?: string;
      model?: string;
    };
    controlNetUnits?: ConsistencyControlNetUnitInput[];
    maskBase64?: string;
    inpaintFullRes?: boolean;
    inpaintFullResPadding?: number;
    maskBlur?: number;
  };
  capabilities: SdxlConditionCapabilities;
  baseDenoisingStrength?: number;
}

export interface ResolvedConsistencyRequest {
  /** img2img：有预设用预设的 denoisingStrength，否则沿用调用方传入值 */
  denoisingStrength?: number;
  units: Record<string, unknown>[];
  mask?: {
    maskBase64: string;
    inpaintFullRes: boolean;
    inpaintFullResPadding: number;
    maskBlur: number;
  };
  usedConditioning?: UsedConditioning;
  warning?: string;
}

const NO_REFERENCE_WARNING = '未提供参考图，已跳过 IP-Adapter / ControlNet 条件注入';
const DEFAULT_INPAINT_FULL_RES = true;
const DEFAULT_INPAINT_PADDING = 32;
const DEFAULT_INPAINT_MASK_BLUR = 12;

/**
 * 把「UI 侧的 consistency 配置 + 端点能力」解析成可直接注入请求体的计划。
 *
 * 纯函数（不联网、不读全局）。规则：
 * - 未启用 / 缺省 → 零副作用（units 为空，denoise 原样返回，不产生 mask / warning / usedConditioning）；
 * - 有 presetId → 采用预设的 IPA 权重与区间、ControlNet 单元；用户显式传值覆盖预设；
 * - 参考图为空 → 不挂任何单元并给出 warning（文本前置条件）；
 * - 无 SDXL IP-Adapter 模型 → 不挂任何单元，warning 取能力探测的降级原因（绝不挂 SD1.5 单元）；
 * - mask 仅在 img2img 且给了 maskBase64 时产生；
 * - usedConditioning 仅在实际挂上单元时回传。
 */
export function resolveConsistencyRequest(
  params: ConsistencyRequestInput
): ResolvedConsistencyRequest {
  const { scene, consistency, capabilities, baseDenoisingStrength } = params;

  if (!consistency || consistency.enabled === false) {
    return { units: [], denoisingStrength: baseDenoisingStrength };
  }

  const preset = getConsistencyPreset(consistency.presetId);
  const denoisingStrength = preset?.denoisingStrength ?? baseDenoisingStrength;

  const references = (consistency.referenceImages ?? []).filter(
    (ref) => typeof ref === 'string' && ref.trim().length > 0
  );

  const maskRaw = consistency.maskBase64;
  const mask =
    scene === 'img2img' && typeof maskRaw === 'string' && maskRaw.trim().length > 0
      ? {
          maskBase64: maskRaw,
          inpaintFullRes:
            consistency.inpaintFullRes ?? preset?.inpaint?.fullRes ?? DEFAULT_INPAINT_FULL_RES,
          inpaintFullResPadding:
            consistency.inpaintFullResPadding ??
            preset?.inpaint?.padding ??
            DEFAULT_INPAINT_PADDING,
          maskBlur: consistency.maskBlur ?? preset?.inpaint?.maskBlur ?? DEFAULT_INPAINT_MASK_BLUR,
        }
      : undefined;

  const base: ResolvedConsistencyRequest = { units: [], denoisingStrength, mask };

  // 文本前置条件：没有参考图就没有图像条件
  if (references.length === 0) {
    return { ...base, warning: NO_REFERENCE_WARNING };
  }

  // 参考图存在即请求了 IP-Adapter；缺 SDXL 变体时整体不挂载（SD1.5 单元会报错 / 出废图）
  if (capabilities.sdxlIpAdapterModels.length === 0) {
    return {
      ...base,
      warning:
        capabilities.fallbackReason ??
        '未检测到 SDXL 版 IP-Adapter 模型，已降级为固定 seed + 特征 tag',
    };
  }

  const explicitIpa = consistency.ipAdapter;
  const userUnits = consistency.controlNetUnits ?? [];

  // 预设的 ControlNet 单元：用户显式传了同 module 的单元时以用户为准
  const mergedControlNetUnits: ConsistencyControlNetUnitInput[] = [];
  if (preset?.controlNet && !userUnits.some((unit) => unit.module === preset.controlNet!.module)) {
    mergedControlNetUnits.push({
      module: preset.controlNet.module,
      weight: preset.controlNet.weight,
      guidanceEnd: preset.controlNet.guidanceEnd,
      // [2026-10-31] 必须解析 model，否则 buildConditioningControlNetUnits 会跳过该单元
      model: resolveControlNetModelForModule(
        preset.controlNet.module,
        capabilities.sdxlControlNetModels
      ),
    });
  }
  mergedControlNetUnits.push(...userUnits);

  const units = buildConditioningControlNetUnits({
    capabilities,
    referenceImages: references,
    ipAdapterWeight: explicitIpa?.weight ?? preset?.ipAdapter.weight,
    ipAdapterGuidanceStart: explicitIpa?.guidanceStart ?? preset?.ipAdapter.guidanceStart,
    ipAdapterGuidanceEnd: explicitIpa?.guidanceEnd ?? preset?.ipAdapter.guidanceEnd,
    controlNetUnits: mergedControlNetUnits,
  });

  if (units.length === 0) {
    return base;
  }

  const firstUnit = units[0];
  const firstModule = typeof firstUnit.module === 'string' ? firstUnit.module : '';
  const firstIsIpadapter = /ip[-_ ]?adapter/i.test(firstModule);

  const usedConditioning: UsedConditioning = {
    ...(firstIsIpadapter && typeof firstUnit.model === 'string'
      ? { ipAdapter: { model: firstUnit.model, weight: Number(firstUnit.weight) } }
      : {}),
    controlNetUnits: units.length,
    presetId: preset?.id,
    fallbackReason: capabilities.fallbackReason,
  };

  return { ...base, units, usedConditioning };
}
