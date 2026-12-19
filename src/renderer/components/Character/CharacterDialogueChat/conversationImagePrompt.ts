/**
 * [2026-10-23] 对话出图正/负提示词构建（纯函数）。
 *
 * 从 `useImageGeneration.ts` 拆出（P1-3 巨型文件拆分），行为与拆分前完全一致；
 * `useImageGeneration.ts` 仍再导出本文件的全部符号，旧调用方与测试无需改动。
 *
 * Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75（Task 8 / AC-5 / NFR-3）
 */
import { buildAssetPromptTemplate } from './PromptBuilder';
import { isNaturalLanguageEngine, type ImageEngineType } from './imageEngine';
import {
  buildQwenAssetPrompt,
  buildQwenNegativePrompt,
  buildQwenConversationScene,
} from './qwenPromptBuilder';

export interface ConversationPromptsInput {
  // [2026-11-13] 扩为四值（Spec: integrate-minimax-h3-and-anima-image-models Task 4.3）：
  // 分支判断走 isNaturalLanguageEngine（Qwen ∪ MiniMax 共用自然语言构建），sdxl/anima 走标签模板
  engine: ImageEngineType;
  characterName?: string;
  /**
   * 角色特征。
   *
   * [2026-10-23] 新增可选 `categoryId`：Qwen 路径需要按分类分段
   * （衣物/饰品/动作/表情/背景分别成句，外观类在启用参考图时整体忽略）。
   * 不传也不会丢内容 —— `groupQwenTraits` 会把无分类项归入外观组兜底。
   */
  traits: Array<{ text: string; weight?: number; categoryId?: string }>;
  /** [2026-10-23] 角色外观描述（自然语言原文）；Qwen 路径优先使用它而非逐条翻译标签 */
  appearanceDescription?: string;
  emotionKey?: string;
  conversationContext: string;
  /** LLM 改写出的画面描述；空串表示降级 */
  rewrittenScene?: string;
  /**
   * [2026-10-24] 角色个性 / 气质短语（来自角色卡的 personality / 正文，≤90 字）。
   *
   * 对话内自动出图走的是 `general` 场景，此前完全不携带角色性格，
   * 出图只是「某个长相的人在说话」。现在与素材弹窗共用 `extractPersonaCues` 的结果，
   * 由 `buildQwenAssetPrompt` 作为最后一句注入。空串/未传时构建器整段省略。
   */
  personaClause?: string;
  sdNegativePrompt?: string;
  customNegativePrompt?: string;
}

/** SDXL 默认负面提示词（与改造前逐字一致，AC-8） */
export const SDXL_DEFAULT_NEGATIVE_PROMPT =
  'deformed, ugly, bad_anatomy, bad_hands, missing_fingers, extra_digits, low_quality, worst_quality, normal_quality, jpeg_artifacts, blurry, watermark';

/**
 * [2026-10-23] 按引擎构建对话出图的正/负提示词（纯函数，便于单测）。
 *
 * Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75（Task 8 / AC-5 / NFR-3）
 * - sdxl：沿用 general 标签模板（含 {traits} 占位符，由主进程替换）+ SDXL 默认负面 tag 串。
 *   行为与改造前完全相同。
 * - qwen：完整中文描述（意图 + 外貌 + 情绪 + 情境），负面为中文否定句。
 *   两条路径互不共享构建函数，避免「标签换皮」。
 */
export function buildConversationPrompts(input: ConversationPromptsInput): {
  prompt: string;
  negativePrompt: string;
} {
  if (!isNaturalLanguageEngine(input.engine)) {
    return {
      prompt: buildAssetPromptTemplate('general', undefined),
      negativePrompt: input.sdNegativePrompt || SDXL_DEFAULT_NEGATIVE_PROMPT,
    };
  }
  return {
    prompt: buildQwenAssetPrompt('general', {
      characterName: input.characterName,
      traits: input.traits,
      // [2026-10-23] 优先使用外观描述（自然语言），标签仅作补充
      appearanceDescription: input.appearanceDescription,
      emotionKey: input.emotionKey,
      // [2026-10-24] 角色个性注入（与素材弹窗同一提取器，换角色卡自动生效）
      personaClause: input.personaClause,
      extraDescription: buildQwenConversationScene({
        conversationContext: input.conversationContext,
        emotionKey: input.emotionKey,
        characterName: input.characterName || '',
        rewrittenScene: input.rewrittenScene,
      }),
    }),
    negativePrompt: buildQwenNegativePrompt(undefined, input.customNegativePrompt),
  };
}
