/**
 * [2026-11-13] Anima 引擎基线提示词 tag（纯函数模块，便于单测）。
 *
 * Spec: integrate-minimax-h3-and-anima-image-models / Task 2（SubTask 2.3）
 *
 * 来源：本机 Anima 系底模自带推荐配置 `novaFurryAM_v20.json`
 * （models/Stable-diffusion/Anima/ 下与 checkpoint 同名的元数据文件）。
 * Anima 是标签范式底模，与 SDXL 共用标签提示词链路，但质量 tag 体系不同：
 * 使用 `score_*` 系列（Anima/NovelAI 血统的训练质量标签），而非 SDXL 的
 * `rating` 系。生成前必须注入这组基线 tag，否则出图质量显著劣化。
 *
 * 设计约束：
 * - 本模块**不依赖** sdGenerationService（避免循环引用），只做字符串处理；
 * - 正向基线：逐 tag 判定（大小写/多余空格归一后），用户 prompt 已含则不重复加，
 *   缺失的前置补入；
 * - 负向基线：与调用方传入的 negativePrompt 合并去重（按小写 tag），基线在前、
 *   用户独有 tag 保持原顺序在后。
 */

/** Anima 正向质量基线（模型自带推荐配置，顺序即注入顺序） */
export const ANIMA_POSITIVE_BASELINE = 'masterpiece, best quality, score_9, very aesthetic';

/** Anima 负向基线（模型自带推荐配置） */
export const ANIMA_NEGATIVE_BASELINE =
  'worst quality, low quality, score_1, score_2, score_3, jpeg artifacts, blurry, bad anatomy, bad hands, extra fingers, deformed, disfigured, censored';

/**
 * 把逗号分隔的 tag 串拆为规范化数组：
 * trim + 连续空白折叠为单空格（"best  quality" 与 "best quality" 视为同一 tag）。
 * 不做 toLowerCase（保留原样用于输出），比较时再各自 toLowerCase。
 */
function splitTags(prompt: string): string[] {
  return prompt
    .split(',')
    .map((tag) => tag.replace(/\s+/g, ' ').trim())
    .filter((tag) => tag.length > 0);
}

/**
 * 正向基线注入：缺失的基线 tag 前置补入；全部已存在则原样返回（零改动）。
 *
 * 判定口径：按「逗号切分 + 大小写/空格归一」逐 tag 比对，
 * 因此 `(best quality:1.2)` 这类带权重的写法**不会**被识别为已有基线 tag
 * （权重语法是 SDXL 语义，Anima 链路不解析；宁可重复注入也不漏）。
 */
export function applyAnimaPositiveBaseline(prompt: string): string {
  const baselineTags = splitTags(ANIMA_POSITIVE_BASELINE);
  const userKeys = new Set(splitTags(prompt || '').map((tag) => tag.toLowerCase()));
  const missing = baselineTags.filter((tag) => !userKeys.has(tag.toLowerCase()));
  if (missing.length === 0) {
    return prompt;
  }
  const head = missing.join(', ');
  const rest = (prompt || '').trim();
  return rest.length > 0 ? `${head}, ${rest}` : head;
}

/**
 * 负向基线合并：基线 tag + 用户 negativePrompt tag，按小写 tag 去重。
 * 基线在前（保证质量负向权重位置稳定），用户独有 tag 保持原顺序追加。
 */
export function mergeAnimaNegativeBaseline(negativePrompt: string | undefined): string {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const tag of [...splitTags(ANIMA_NEGATIVE_BASELINE), ...splitTags(negativePrompt || '')]) {
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(tag);
  }
  return merged.join(', ');
}
