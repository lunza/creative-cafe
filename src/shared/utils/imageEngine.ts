/**
 * 图片生成引擎判定（渲染层与主进程共用的单一真源）。
 *
 * Spec:
 *  - qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75
 *  - integrate-minimax-h3-and-anima-image-models
 *
 * 当前仅支持四类最新引擎标识，历史/未知值一律按 SDXL 处理：
 *   - 'sdxl'           标签（tag）范式
 *   - 'anima'          标签（tag）范式
 *   - 'qwen-image-2.1' 自然语言范式
 *   - 'minimax-h3'     自然语言范式
 */

export type ImageEngineType = 'sdxl' | 'qwen-image-2.1' | 'anima' | 'minimax-h3';

/** 把任意 modelType 值归一到当前支持的四类（未知值 → 'sdxl'）。 */
export function normalizeImageEngine(modelType: unknown): ImageEngineType {
  if (modelType === 'qwen-image-2.1') return 'qwen-image-2.1';
  if (modelType === 'anima') return 'anima';
  if (modelType === 'minimax-h3') return 'minimax-h3';
  return 'sdxl';
}

/** 当前引擎是否为 Qwen-Image 2.1（自然语言控制）。 */
export function isQwenImageEngine(modelType: unknown): boolean {
  return normalizeImageEngine(modelType) === 'qwen-image-2.1';
}

/** 当前引擎是否为「自然语言」范式（qwen-image-2.1 与 minimax-h3）。 */
export function isNaturalLanguageEngine(modelType: unknown): boolean {
  const engine = normalizeImageEngine(modelType);
  return engine === 'qwen-image-2.1' || engine === 'minimax-h3';
}

/** 引擎的展示名（UI 上的引擎标识）。 */
export function describeImageEngine(modelType: unknown): string {
  switch (normalizeImageEngine(modelType)) {
    case 'qwen-image-2.1':
      return 'Qwen-Image 2.1';
    case 'anima':
      return 'Anima';
    case 'minimax-h3':
      return 'MiniMax-H3-Image';
    default:
      return 'SDXL';
  }
}

/** 引擎的控制范式说明（UI 提示文案）。 */
export function describeImageEngineParadigm(modelType: unknown): string {
  switch (normalizeImageEngine(modelType)) {
    case 'qwen-image-2.1':
    case 'minimax-h3':
      return '自然语言描述';
    default:
      // sdxl / anima 均为标签范式
      return '标签（tag）控制';
  }
}
