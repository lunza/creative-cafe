// 角色对话 hook 工具函数：重试去重配置、采样预设覆盖、回复长度强化判定

import type { EffectiveAIParams } from '../CharacterDialogueChat.types';
import { getModelSeriesPreset } from '../../../../../shared/modelParameterPresets';

// ==================== 去重检测配置（Spec: optimize-chat-ai-intelligence / Task 5） ====================

/**
 * 去重检测配置。
 *
 * 重试 retryMessage 与续写 continueConversation 的去重增强参数，作为
 * requestAIResponse 的可选第 5 参数注入，不改变主流程签名。
 *
 * - previousResponse：重试去重时与新生成回复比较的"上一条 assistant 回复"
 *   （Spec: 与上一条 assistant 回复相似度 > 0.8 时自动重新生成）
 * - retryCount：当前重试次数（0 = 首次生成，1/2 = 第 1/2 次重试）
 * - maxRetries：最大重试次数（默认 2，spec 约定，避免无限循环）
 * - injectContinueNudge：续写去重重试时是否注入 continue_nudge_prompt system 消息
 *   （Task 8.2 已完善：buildContinuationPrompt 末尾已含 nudge 段落，重试时再追加
 *    system 消息形成"system prompt 段落 + 消息数组末尾 system 消息"双重提示）
 *
 * 续写去重（overlapRate > 0.6）的触发不依赖 previousResponse，而是由
 * promptType === 'continuation' && initialContent 非空 自动启用。
 *
 * Spec: enforce-forbidden-words-and-dialogue-naturalness — 合规重试复用本机制：
 * - complianceFeedback：合规重试时拼到最后一条 user 消息末尾的违规反馈
 *   （"上一条回复包含禁词 X，请重写并避开"——不能用 system 消息，
 *   ChatEngine.sanitizeChatHistory 会剔除 system 角色）
 * - complianceRetryCount：合规重试已进行次数（与去重重试计数独立）
 *
 * [2026-10-25] Spec: optimize-example-dialogue-character-consistency / Task 3.2
 * - voiceFeedback：角色一致性重试时拼到最后一条 user 消息末尾的纠正反馈
 *   （与 complianceFeedback 同款载体，二者可叠加，语音反馈在后）
 * - voiceRetryCount：角色一致性重试已进行次数（上限 1，独立于去重/合规计数）
 */
export interface DedupConfig {
  previousResponse?: string;
  retryCount?: number;
  maxRetries?: number;
  injectContinueNudge?: boolean;
  complianceFeedback?: string;
  complianceRetryCount?: number;
  voiceFeedback?: string;
  voiceRetryCount?: number;
  /** [2026-12-18 v2.4.5] 角色自驱「剥离标签后正文为空」自动重试计数（上限 1，独立于其他重试） */
  selfDriveRetryCount?: number;
}

/**
 * 默认最大重试次数（spec 约定）。
 *
 * Spec: optimize-chat-ai-intelligence / Scenario: 重试去重
 * "自动重新生成（最多 2 次）" → 总生成次数上限 = 1（首次）+ 2（重试）= 3 次。
 */
export const DEFAULT_MAX_DEDUP_RETRIES = 2;

/**
 * [2026-10-25] 角色一致性纠正重试上限（Spec: optimize-example-dialogue-character-consistency / Task 3.3）。
 * 只允许 1 次：重写是"重新生成"成本，且与禁词合规 / 去重重试各自独立计数，避免重试风暴。
 */
export const VOICE_MAX_RETRIES = 1;

// ==================== 对话采样预设（Spec: enforce-forbidden-words-and-dialogue-naturalness / Task 6） ====================

/**
 * 按模型系列预设覆盖对话请求的采样参数（请求级，不改引擎持久化配置）。
 *
 * 预设来源：MODEL_SERIES_PRESETS（Spec: analyze-llamacpp-model-compatibility 产物，
 * 各系列官方推荐值，见 docs/llamacpp-model-compat-analysis.md §2.2/§5.1）。
 * 系列判定：优先引擎显式标记的 model_series；无标记时按 model_name 前缀推断兜底。
 * 未匹配系列 / 开关关闭：原样返回（请求体与改动前完全一致）。
 *
 * ⚠ 0 是合法预设值（qwen min_p=0、dry_multiplier=0），覆盖逻辑不得用 || 兜底吞 0。
 */
export function applySamplingPreset(
  params: EffectiveAIParams,
  opts: { modelName?: string; modelSeries?: string | null; enabled: boolean }
): { applied: boolean; seriesId?: string } {
  if (!opts.enabled) return { applied: false };
  // 系列判定：显式标记优先，model_name 前缀兜底
  let seriesId = opts.modelSeries || undefined;
  if (!seriesId && opts.modelName) {
    const name = opts.modelName.toLowerCase();
    if (name.includes('qwen')) seriesId = 'qwen-thinking';
    else if (name.includes('gemma')) seriesId = 'gemma';
    else if (name.includes('glm')) seriesId = 'glm';
    else if (name.includes('muse') || name.includes('glimmer')) seriesId = 'muse-glimmer';
    // Hemmingway-1（Qwen3.8-27B 写作微调）名字不含 qwen，须单独匹配
    else if (name.includes('hemmingway')) seriesId = 'hemmingway';
  }
  const preset = getModelSeriesPreset(seriesId);
  if (!preset) return { applied: false };

  const p = preset.params;
  params.temperature = p.temperature;
  params.top_p = p.top_p;
  params.top_k = p.top_k;
  params.min_p = p.min_p;
  params.frequency_penalty = p.frequency_penalty;
  params.presence_penalty = p.presence_penalty;
  params.repetition_penalty = p.repetition_penalty;
  params.dry_multiplier = p.dry_multiplier;
  params.dry_base = p.dry_base;
  params.dry_allowed_length = p.dry_allowed_length;
  params.no_repeat_ngram_size = p.no_repeat_ngram_size;
  return { applied: true, seriesId: preset.id };
}

/**
 * 重试去重相似度阈值（spec 约定）。
 *
 * n-gram Jaccard > 0.8 视为"几乎相同的回复"，触发重新生成。
 */
export const RETRY_SIMILARITY_THRESHOLD = 0.8;

/**
 * 续写去重重叠率阈值（spec 约定）。
 *
 * overlapRate > 0.6 视为"AI 原样重写已有内容"，触发 continue_nudge_prompt 重新生成。
 */
export const CONTINUE_OVERLAP_THRESHOLD = 0.6;

/**
 * 判断是否需要强化回复长度约束。
 *
 * Spec: fix-ai-response-length-degradation / Task 4
 * 当历史记录中最近 3 轮回复字符数均低于阈值时返回 true，
 * 触发 buildLengthGuidancePrompt 的强化模式。
 *
 * 自动恢复机制（Task 4.4）：本函数基于历史动态判定，无需显式清除标志。
 * 当下一轮回复字符数 >= threshold 时，最近 3 轮不再全部低于阈值，
 * shouldStrengthenLength 自动返回 false，强化约束随之失效。
 *
 * @param history 最近 N 轮回复字符数数组（responseLengthHistoryRef.current）
 * @param threshold 最小回复字数阈值（min_response_chars）
 * @returns 是否需要强化约束
 */
export function shouldStrengthenLength(history: number[], threshold: number): boolean {
  if (!Array.isArray(history) || history.length < 3) return false;
  if (!threshold || threshold <= 0) return false;
  const last3 = history.slice(-3);
  return last3.every(len => typeof len === 'number' && len > 0 && len < threshold);
}

