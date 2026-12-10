/**
 * [2026-10-23] LoRA prompt 标签构建（单一真源）。
 *
 * ================== 为什么需要这个模块 ==================
 *
 * Forge Neo 通过 **prompt 里的 `<lora:名字:权重>` 标签**加载 LoRA，没有独立的 API 字段。
 * 改造前这段拼接逻辑只存在于 SDXL 的 `applyTraitsAndLora` 里，Qwen 路径完全没有，
 * 于是「Qwen 能不能用 LoRA」取决于调用方有没有自己拼标签 —— 事实上没有。
 *
 * 现在抽成单一真源，SDXL / Qwen 两条路径都从这里取，避免两处实现漂移。
 *
 * ================== 运行时实证（2026-10-23） ==================
 *
 * 结论不是从源码推断的，而是用运行中的 Forge（`/sdapi/v1/txt2img`）实测得到的：
 *
 * 1. **Forge 的 Qwen21 引擎确实支持该格式的 LoRA**。
 *    证据：`pussyV2.safetensors` 元数据 `base_model=Qwen/Qwen-Image-2.1`、pEFT 命名
 *    （`transformer_blocks.N.attn.to_k.lora_A.default.weight`）；Forge 侧
 *    `modules_forge/packages/comfy/lora.py` 的 `model_lora_keys_unet` 有专门的
 *    `if "qwen" in _model_name:` 分支（还特判了 Qwen-Image 2.1 的 `img_mlp.gate_up`），
 *    `weight_adapter/lora.py` 支持 `lora_B.default.weight` 后缀。
 *
 * 2. **标签会被正确剥离，不会污染文本条件**。
 *    证据（同种子像素级比对，逐字节哈希会因 PNG 内嵌参数文本而误判）：
 *    提示词追加 `<lora:__no_such_lora__:1>` 与不追加 → 平均像素差 **0.000**。
 *    （若标签进入 Qwen3-VL 文本编码，必然产生差异。）
 *
 * 3. **权重真实生效且单调**。
 *    证据：`pussyV2` 强度 0 / 0.5 / 1 / 2 → 与基准的平均像素差
 *    0.196 / 1.749 / 4.438 / 6.537。
 *
 * ================== 约束 ==================
 *
 * - 生成的是**标签语法**，只对 Forge 系（A1111 兼容）后端有效，调用方需自行保证引擎匹配。
 * - 名字里若含 `:`、`<`、`>` 会破坏标签解析，直接跳过并告警，不做猜测性清洗
 *   （清洗后的名字在 Forge 里可能查找失败，反而更难排查）。
 */

/** 一条 LoRA 选择项（与设置/角色卡存储的字段一致） */
export interface LoraSelection {
  name: string;
  weight?: number;
}

/** 权重下限（负权重用于「反向」LoRA，Forge 支持） */
export const LORA_WEIGHT_MIN = -4;
/** 权重上限（再大基本只会烧图） */
export const LORA_WEIGHT_MAX = 4;

/**
 * 规整权重：非有限值回落 1，越界钳制，保留至多 3 位小数。
 *
 * 保留 3 位是为了避免 `0.30000000000000004` 这类浮点噪声被写进 prompt，
 * 虽然 Forge 能解析，但会让请求体与日志难以比对。
 */
export function normalizeLoraWeight(weight?: number): number {
  if (typeof weight !== 'number' || !Number.isFinite(weight)) return 1;
  const clamped = Math.min(LORA_WEIGHT_MAX, Math.max(LORA_WEIGHT_MIN, weight));
  return Number(clamped.toFixed(3));
}

/**
 * 校验 LoRA 名字是否可安全写入标签。
 *
 * @returns 不可用原因；可用时返回 null
 */
export function validateLoraName(name: string): string | null {
  const trimmed = (name || '').trim();
  if (!trimmed) return '名字为空';
  // 标签分隔符 / 尖括号会截断解析；换行会把标签拆成两行
  if (/[:<>]/.test(trimmed)) return '名字含 : < > 会破坏标签语法';
  if (/[\r\n]/.test(trimmed)) return '名字含换行';
  return null;
}

/**
 * 把 LoRA 选择列表构建成 prompt 前缀标签串。
 *
 * - 同名（忽略大小写）只保留**最后一条**：与用户在 UI 里「改权重」的直觉一致，
 *   若都保留，Forge 会叠加两次补丁，实际强度变成和，难以预期。
 * - 输入为空 / 全部非法时返回空串，调用方据此跳过前缀拼接（不留多余空格）。
 *
 * @example buildLoraPromptTags([{name:'pussyV2', weight:1}]) → '<lora:pussyV2:1>'
 */
export function buildLoraPromptTags(loras?: LoraSelection[] | null): string {
  if (!Array.isArray(loras) || loras.length === 0) return '';

  const picked = new Map<string, string>();
  for (const lora of loras) {
    if (!lora || typeof lora.name !== 'string') continue;
    const problem = validateLoraName(lora.name);
    if (problem) {
      console.warn('[LoraPromptTags] 跳过无效 LoRA:', { name: lora.name, reason: problem });
      continue;
    }
    const name = lora.name.trim();
    // Map 保留插入顺序，但同名覆盖时位置不变；对 Forge 而言顺序无影响
    picked.set(name.toLowerCase(), name);
  }

  if (picked.size === 0) return '';

  // 需要按 weight 组装，重新按输入顺序取最后一条的权重
  const finalWeights = new Map<string, number>();
  for (const lora of loras) {
    if (!lora || typeof lora.name !== 'string') continue;
    if (validateLoraName(lora.name)) continue;
    finalWeights.set(lora.name.trim().toLowerCase(), normalizeLoraWeight(lora.weight));
  }

  const tags: string[] = [];
  for (const [key, name] of picked) {
    tags.push(`<lora:${name}:${finalWeights.get(key) ?? 1}>`);
  }
  return tags.join(' ');
}

/**
 * 把 LoRA 标签前置到提示词前。
 *
 * 标签放在最前面（与 SDXL 既有行为一致）：Forge 的解析与位置无关，
 * 但放前面让「最终 prompt」日志一眼能看出用了哪些 LoRA。
 */
export function prependLoraTags(prompt: string, loras?: LoraSelection[] | null): string {
  const tags = buildLoraPromptTags(loras);
  if (!tags) return prompt;
  return `${tags} ${prompt}`;
}
