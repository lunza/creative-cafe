/**
 * [2026-10-23] 图片生成引擎判定（单一真源）。
 *
 * Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75
 *       （Task 1 TR-1.1 / Task 4 NFR-1「两个功能共同读取当前引擎」）
 *
 * 【为什么要单独一个文件】
 * 「角色卡素材管理」（AssetGenerateModal）与「对话模式图片生成」（useImageGeneration）
 * 必须对「当前引擎是什么」给出完全一致的判断，否则会出现「一个功能已切到自然语言、
 * 另一个还在拼标签」的错乱（AC-9）。因此把判定收拢到本文件，两处都从这里取。
 *
 * 【与持久化的关系】
 * 引擎选择本身持久化在 `setting.sdWebui.modelType`（由设置页写入、settingsFileIO 落盘），
 * 本文件**只负责判定**，不保存任何状态（TR-3.1 由既有设置持久化链路保证）。
 *
 * 【与主进程的关系】
 * 主进程 `sdGenerationService.normalizeModelType()` 负责在生成时把旧配置值归一到
 * 可用类型（Qwen 系 → 'qwen-image-2.1'，其余 → 'sdxl'）。本文件镜像同一套归一规则，
 * 保证渲染进程的分支判断与主进程实际走的生成路径一致；归一规则变更时两处需同步。
 *
 * [2026-11-13] 引擎从两值扩为四值：追加 'anima'（标签范式）与 'minimax-h3'（自然语言范式，
 * ComfyUI 后端）。Spec: integrate-minimax-h3-and-anima-image-models / Task 1。
 * 旧值归一规则逐字不变；新增 `isNaturalLanguageEngine` 作为范式路由判定，
 * `isQwenImageEngine` 保留原语义（仍只对 qwen-image-2.1 为 true）供既有调用点使用。
 */

/**
 * 生成引擎标识（与 `setting.sdWebui.modelType` 的字面量联合一致）。
 * 这里内联声明而非从主进程 import：渲染层不应为类型引入对主进程模块的依赖。
 */
export type ImageEngineType = 'sdxl' | 'qwen-image-2.1' | 'anima' | 'minimax-h3';

/**
 * 把可能来自旧配置的 modelType 归一到当前支持的四类。
 *
 * 与主进程 normalizeModelType 保持一致的归一规则：
 *   - 'qwen-image-2.1'                → 'qwen-image-2.1'
 *   - 'anima' / 'minimax-h3'          → 直接识别（[2026-11-13]）
 *   - 已移除的 'qwen-image' / 'qwen-image-edit' → 'qwen-image-2.1'
 *   - 其它任何值（含 undefined / 未知值）        → 'sdxl'
 */
export function normalizeImageEngine(modelType: unknown): ImageEngineType {
  if (modelType === 'qwen-image-2.1') return 'qwen-image-2.1';
  // [2026-11-13] 新增引擎标识直接识别（生成路径分支由后续任务接入）
  if (modelType === 'anima') return 'anima';
  if (modelType === 'minimax-h3') return 'minimax-h3';
  const legacyQwen: readonly string[] = ['qwen-image', 'qwen-image-edit'];
  if (typeof modelType === 'string' && legacyQwen.includes(modelType)) return 'qwen-image-2.1';
  return 'sdxl';
}

/** 当前引擎是否为 Qwen-Image 2.1（自然语言控制）。[2026-11-13] 语义不变：仅对 qwen-image-2.1 为 true */
export function isQwenImageEngine(modelType: unknown): boolean {
  return normalizeImageEngine(modelType) === 'qwen-image-2.1';
}

/**
 * 当前引擎是否为「自然语言」范式（[2026-11-13] Spec: integrate-minimax-h3-and-anima-image-models / Task 1）。
 *
 * qwen-image-2.1 与 minimax-h3 均以自然语言描述出提示词（共用 qwenPromptBuilder 路由）；
 * sdxl 与 anima 属标签（tag）范式。旧函数 isQwenImageEngine 不扩语义，保留给既有调用点。
 */
export function isNaturalLanguageEngine(modelType: unknown): boolean {
  const engine = normalizeImageEngine(modelType);
  return engine === 'qwen-image-2.1' || engine === 'minimax-h3';
}

/** 引擎的展示名（用于 UI 上的引擎标识，NFR-4「用户能看出当前使用的是哪个引擎」；[2026-11-13] 覆盖四值） */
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

/** 引擎的控制范式说明（用于 UI 提示文案；[2026-11-13] 覆盖四值） */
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
