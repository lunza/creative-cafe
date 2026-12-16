// 角色对话业务逻辑Hooks

import { useCallback, useRef, useEffect, useMemo, useState } from 'react';
import { message } from 'antd';
import { useSettingStore } from '../../../stores/settingStore';
import { useCharacterChatStore } from '../../../stores/characterChatStore';
import { useLogStore } from '../../../stores/logStore';
// 【Phase 1 - conversation-mode-optimization-report】stores 三件套（H2）
// 消息/流式状态收敛到 useChatGenerationStore（H3 消除双真相源），
// UI 瞬态收敛到 useChatUIStore，会话级 config/personas 收敛到 useChatSessionStore。
import { useChatGenerationStore } from './stores/useChatGenerationStore';
import { useChatUIStore } from './stores/useChatUIStore';
import { useChatSessionStore } from './stores/useChatSessionStore';
// 【Phase 1 / H1】IPC 统一服务封装，组件/hook 禁止直接裸调 window.electronAPI
import { avatar as avatarService, characterConfig as characterConfigService, characterChat as characterChatService, ai as aiService, character as characterService, context as contextService, chatHistory as chatHistoryService, memory as memoryService, chatVersion as chatVersionService, asset as assetService, characterState as characterStateService, worldBook as worldBookService, check as checkService } from '../../../services/characterChatService';
// 表情显示系统状态（Spec: add-character-expression-system / Task 9）
// 使用 useExpressionStore.getState() 在非 React 上下文（requestAIResponse 回调内）命令式读取可用情绪键
import { useExpressionStore } from '../../../stores/expressionStore';
import { ChatMessage, CharacterInfo, UserPersona, EffectiveAIParams, deriveThinkTagMode, ImageAttachment } from './CharacterDialogueChat.types';
// 注意：chatReducer 纯函数已收敛进 useChatGenerationStore 作为状态迁移函数，
// hook 不再通过 useReducer 持有消息状态（Phase 1 / H3）。
import { ChatEngineFactory } from '../../Common/ChatEngine/ChatEngine.factory';
import { ChatEngine } from '../../Common/ChatEngine/ChatEngine';
import { AIEngineConfig, AIResponse, getDefaultEngineCapabilities } from '../../Common/ChatEngine/ChatEngine.types';
import { usePromptBuilder } from './usePromptBuilder';
import { buildAssistModePrompt, buildStopSequences, buildRoleAnchorMessage, buildContinueNudgePrompt, buildLengthGuidancePrompt, buildLanguagePrompt, buildUserReplySystemPrompt, buildStopSequencesForUserReply, buildPolishInputSystemPrompt, buildExpressionPrompt, buildNarrativeAgencyPrompt, buildStateBehaviorPrompt, buildStateUpdateInstruction, DEFAULT_USER_NAME, DIALOGUE_ENDING_GUARD } from './PromptBuilder';
// [2026-12-08] 角色自驱（时间轴推进）纯函数
import {
  buildSelfDrivePrompt,
  normalizeSelfDriveHours,
  normalizeSegmentCount,
  splitSegments,
} from './selfDrivePrompts';
// Spec: refactor-memory-table-to-narrative-timeline / Task 4 —— 叙事记忆写入协议（与主进程解析器共用同一份文案）
import { buildMemoryWriteInstruction } from '../../../../shared/utils/narrativeMemoryProtocol';
// Spec: optimize-dialogue-state-system-and-coordination / Task 9（数值状态系统注入层）
// Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 6（标签效果统一抽象：选项/表情/状态收敛为 TagEffect + runTagEffects）
import { runTagEffects, optionsEffect, expressionEffect, stateEffect, TagEffect } from './tagEffects';
import { AFFINITY_STATE_DEF } from '../../../../shared/characterState/presets';
import { isFirstRound, validateMatchedInitialValues, defaultValuesFrom, buildPersonaMatchPrompt, parsePersonaMatchResult } from '../../../../shared/characterState/initialValueMatcher';
import type { PersonaMatchKind } from '../../../../shared/characterState/initialValueMatcher';
// [2026-10-24] 首轮前若角色卡初始值仍为出厂默认 → 先执行一次「AI 定义角色初始值」（与状态配置面板同一实现）
import { hasUnsetInitialValues } from '../../../../shared/characterState/aiInitialValues';
import { aiDefineInitialValues } from '../characterInitialValuesAI';
// [2026-10-25] 角色卡初始消息为空时，依据「角色卡 + 所选人设」自动生成开场白
import { aiGenerateFirstMessage } from '../characterFirstMessageAI';
import { shouldGenerateFirstMessage } from './firstMessagePrompts';
import type { CharacterStateDef, RuntimeState } from '../../../../shared/characterState/types';
// Spec: optimize-dialogue-state-system-and-coordination / Task 12（跨阶段世界书触发 + 可选衰减）
import { triggeredWorldBookPaths, buildTriggeredWorldBookPrompt } from '../../../../shared/characterState/stateTrigger';
import { stageIndex, getScale } from '../../../../shared/characterState/stageCalc';
import { TokenCounter, ContextTruncator, DEFAULT_MAX_TOKENS } from './TokenManagement';
import { summarizeRagHits } from './utils/ragProvenance';
// Spec: analyze-llamacpp-model-compatibility（兜底值与模型系列模板同源）
import { GENERIC_MODEL_PARAMS, getModelSeriesPreset } from '../../../../shared/modelParameterPresets';
// Spec: enforce-forbidden-words-and-dialogue-naturalness（对话自然度：去AI味词表注入）
import { withHumanizerDialogueRules } from '../../../../shared/prompts/humanizerPolish';
// Spec: enforce-forbidden-words-and-dialogue-naturalness（禁词线上接线 + 输出合规硬执行）
import { buildForbiddenWordsPrompt } from './forbiddenWordsPrompt';
// 随机点数鉴定提示词（主进程产出 1-100 点数，注入系统提示供 AI 判定概率事件）
import { buildRandomCheckPrompt } from './checkPrompts';
import {
  checkCompliance,
  replaceForbiddenWords,
  resolveEnforcement,
  resolveReplacementText,
  resolveMaxRetries,
} from './utils/complianceChecker';
import type { ForbiddenWordsConfig } from '@shared/types/forbiddenWords';
import type { TruncationConfig } from './TokenManagement/types';
import {
  shouldCompact,
  splitMessages,
  buildSummaryPrompt,
  createSummaryMessage,
  KEEP_RECENT_ROUNDS,
} from './contextCompactor';
// 【Phase 3 / L3 - conversation-mode-optimization-report】消息版本恢复统一服务（R4）
import {
  guardStreaming,
  truncateBeforeLastAssistant,
  normalizeVersionMessages,
  buildPendingAssistantMessage,
  restoreTableSnapshot,
  restoreStateSnapshot,
} from './messageVersionService';
import { nGramJaccard, overlapRate } from './utils/similarityUtils';
import { stripThinkingTags } from './utils/messageProcessor';
import {
  shouldTriggerRagRetrieval,
  shouldTriggerIncrementalVectorize,
  extractRecentMessagesForVectorize,
} from './utils/chatHistoryRagUtils';
// Spec: reduce-dialogue-ai-flavor-and-repetition / Phase 3（防重复提示词层）
import {
  extractStyleFingerprint,
  buildStyleAvoidancePrompt,
  buildCreativeRotationPrompt,
  hashString,
  STYLE_FINGERPRINT_WINDOW,
} from './utils/styleFingerprint';
// Spec: reduce-dialogue-ai-flavor-and-repetition / Phase 1（多样性诊断指标）
import { computeDiversityReport, formatDiversityReport } from './utils/diversityMetrics';
// [2026-10-25] Spec: optimize-example-dialogue-character-consistency / Task 2.4 + Task 3.3
// 示例对话画像：请求级一次解析 → 历史后语音提醒（最后一条 user 消息副本）+ 生成后一致性校验。
import {
  buildExampleVoiceProfile,
  renderVoiceAnchorCompact,
  appendVoiceAnchorToLastUserMessage,
} from './utils/exampleDialogueProfile';
import { checkVoiceConsistency, buildVoiceFeedback } from './utils/voiceConsistency';
// 【重点标记 - FL-3 死代码修复】Agent 模式状态（H-7）
import { useAgentMode } from '../../../hooks/useAgentMode';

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
interface DedupConfig {
  previousResponse?: string;
  retryCount?: number;
  maxRetries?: number;
  injectContinueNudge?: boolean;
  complianceFeedback?: string;
  complianceRetryCount?: number;
  voiceFeedback?: string;
  voiceRetryCount?: number;
}

/**
 * 默认最大重试次数（spec 约定）。
 *
 * Spec: optimize-chat-ai-intelligence / Scenario: 重试去重
 * "自动重新生成（最多 2 次）" → 总生成次数上限 = 1（首次）+ 2（重试）= 3 次。
 */
const DEFAULT_MAX_DEDUP_RETRIES = 2;

/**
 * [2026-10-25] 角色一致性纠正重试上限（Spec: optimize-example-dialogue-character-consistency / Task 3.3）。
 * 只允许 1 次：重写是"重新生成"成本，且与禁词合规 / 去重重试各自独立计数，避免重试风暴。
 */
const VOICE_MAX_RETRIES = 1;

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
function applySamplingPreset(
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
const RETRY_SIMILARITY_THRESHOLD = 0.8;

/**
 * 续写去重重叠率阈值（spec 约定）。
 *
 * overlapRate > 0.6 视为"AI 原样重写已有内容"，触发 continue_nudge_prompt 重新生成。
 */
const CONTINUE_OVERLAP_THRESHOLD = 0.6;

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

// ==================== 旧图片消息迁移（Spec: enhance-conversation-image-bubble / Task 2） ====================

/**
 * 迁移旧的独立图片消息为新格式的 imageAttachment（Spec: enhance-conversation-image-bubble / Task 2）
 *
 * 旧格式：`isImageMessage=true` + `generatedImage=assetId` 的独立 ChatMessage
 * 新格式：父文本消息的 `imageAttachment` 字段（嵌套附属）
 *
 * 迁移规则：
 * - 遍历消息，对每个 `isImageMessage=true` 的消息，定位其**前一条**消息（原列表中紧邻的前一条）。
 * - 若前一条是 `role='assistant'` 且 `!isImageMessage` 的文本消息：
 *     - 若父消息**已有** `imageAttachment`（幂等场景）：直接移除该独立图片消息，不重复写入。
 *     - 否则：将 `generatedImage`（assetId）转换为父消息的 `imageAttachment`：
 *         - `currentAssetId = assetId`
 *         - `emotion = 父消息 emotion || 'default'`
 *         - `createdAt = 图片消息 timestamp`
 *         - `history = [{ assetId, createdAt: 图片消息 timestamp }]`
 *         - `currentIndex = 0`
 *         - `status = 'idle'`
 *       并从列表中移除该独立图片消息。
 * - 若前一条不存在或不是 assistant 非图片消息（如 user/system/图片消息/列表首条）：
 *   跳过迁移，保留该图片消息原样（不丢失数据）。调用方可记录警告日志。
 *
 * 实现要点：
 * - 纯函数，不修改原数组（创建浅拷贝），不依赖 addLog / IPC。
 * - 遍历时维护"上一条 assistant 非图片消息"在结果数组中的索引，用于定位父消息写入 imageAttachment。
 * - 返回 `migrated` 布尔值表示是否发生了迁移（含幂等移除场景）。
 *
 * @param messages 原始消息列表
 * @returns { messages: 迁移后的消息列表, migrated: 是否发生了迁移 }
 */
export function migrateLegacyImageMessages(messages: ChatMessage[]): { messages: ChatMessage[]; migrated: boolean } {
  const result: ChatMessage[] = [];
  let migrated = false;
  // 上一条 assistant 非图片消息在 result 中的索引（用于定位 imageAttachment 写入目标）
  let lastAssistantNonImageIdx = -1;

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];

    if (msg.isImageMessage) {
      // 定位原列表中紧邻的前一条消息
      const prev = i > 0 ? messages[i - 1] : null;
      const isPrevAssistantNonImage = !!prev && prev.role === 'assistant' && !prev.isImageMessage;

      if (isPrevAssistantNonImage && lastAssistantNonImageIdx >= 0) {
        // 前一条是 assistant 非图片消息 → 找到 result 中的父消息（必然是 lastAssistantNonImageIdx 指向的项）
        const parent = result[lastAssistantNonImageIdx];
        if (parent.imageAttachment) {
          // 幂等场景：父消息已有 imageAttachment，直接移除该图片消息（不重复写入）
          migrated = true;
          continue;
        }
        // 正常迁移：将 generatedImage 转换为父消息的 imageAttachment
        const assetId = msg.generatedImage || '';
        parent.imageAttachment = {
          currentAssetId: assetId,
          emotion: parent.emotion || 'default',
          createdAt: msg.timestamp,
          history: [{ assetId, createdAt: msg.timestamp }],
          currentIndex: 0,
          status: 'idle',
        };
        migrated = true;
        continue;
      }

      // 无前驱 assistant 非图片消息 → 跳过迁移，保留原样（不丢失数据）
      result.push({ ...msg });
      // 注意：保留的图片消息不计入 lastAssistantNonImageIdx（它不是 assistant 非图片消息）
      continue;
    }

    // 非图片消息：浅拷贝后追加，并维护 lastAssistantNonImageIdx
    const newMsg: ChatMessage = { ...msg };
    result.push(newMsg);
    if (newMsg.role === 'assistant') {
      lastAssistantNonImageIdx = result.length - 1;
    }
  }

  return { messages: result, migrated };
}

// ==================== 角色配置 Hook ====================

const STORAGE_KEY_PREFIX = 'character-session-';

// [2026-10-20] 角色状态变更事件：任何状态落库路径（首轮初始化 / AI 每轮更新 / 清空重置 / 版本回退）
// 派发后，StatePanel 监听并静默重拉快照，修复「数值更新后角色状态页签不及时刷新」的问题。
export const CHARACTER_STATE_UPDATED_EVENT = 'creative-cafe:character-state-updated';

function dispatchStateUpdated(chatId: string): void {
  window.dispatchEvent(new CustomEvent(CHARACTER_STATE_UPDATED_EVENT, { detail: { chatId } }));
}

function getStoredConfig(characterCardId: string) {
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${characterCardId}`);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function saveStoredConfig(characterCardId: string, config: any) {
  try {
    localStorage.setItem(`${STORAGE_KEY_PREFIX}${characterCardId}`, JSON.stringify(config));
  } catch {
    // localStorage may be full or unavailable
  }
}

export function useCharacterConfig(characterCardId: string) {
  const setting = useSettingStore(state => state.setting);
  // 【Phase 1 / H2】config 迁入 useChatSessionStore（单一真相源）：
  // 取代原 useState + configRef 双轨模式。非 React 上下文（闭包/回调）统一通过
  // useChatSessionStore.getState().config 读取最新值，彻底消除闭包陈旧问题。
  const config = useChatSessionStore(s => s.config);
  const setConfig = useChatSessionStore(s => s.setConfig);

  useEffect(() => {
    const stored = getStoredConfig(characterCardId);
    setConfig(stored);
  }, [characterCardId, setConfig]);

  const updateConfig = useCallback((updates: Partial<Record<string, any>> | ((prev: Record<string, any> | null) => Partial<Record<string, any>>)) => {
    // 立即计算下一个状态，从 store 读取最新配置（不依赖闭包快照）
    const currentConfig = useChatSessionStore.getState().config;
    const resolvedUpdates = typeof updates === 'function' ? updates(currentConfig) : updates;
    const next = {
      ...currentConfig,
      ...resolvedUpdates,
      characterCardId,
      lastUpdated: Date.now(),
    };

    // 同步更新 store（sendMessage 等回调立即通过 getState() 读取到最新配置）
    useChatSessionStore.getState().setConfig(next);
    saveStoredConfig(characterCardId, next);
  }, [characterCardId]);

  const clearConfig = useCallback(() => {
    try {
      localStorage.removeItem(`${STORAGE_KEY_PREFIX}${characterCardId}`);
    } catch { /* ignore */ }
    useChatSessionStore.getState().setConfig(null);
  }, [characterCardId]);

  const resetParameters = useCallback(() => {
    const prev = useChatSessionStore.getState().config;
    const next = prev ? { ...prev, customParameters: undefined, lastUpdated: Date.now() } : null;
    useChatSessionStore.getState().setConfig(next);
    saveStoredConfig(characterCardId, next);
  }, [characterCardId]);

  const getEffectiveParams = useCallback((): EffectiveAIParams => {
    const currentConfig = useChatSessionStore.getState().config;
    const customParams = currentConfig?.customParameters || {};
    
    console.log(`[CharacterDialogueChat] getEffectiveParams - raw config:`, currentConfig);
    console.log(`[CharacterDialogueChat] getEffectiveParams - config.customParameters:`, currentConfig?.customParameters);
    console.log(`[CharacterDialogueChat] getEffectiveParams - customParams (processed):`, customParams);
    console.log(`[CharacterDialogueChat] getEffectiveParams - hasCustomParams:`, Object.keys(customParams).length > 0);
    
    // 获取全局配置的AI引擎参数
    const globalEngine = (() => {
      if (!setting || !setting.aiEngines || setting.aiEngines.length === 0) return null;
      if (setting.activeEngineId) {
        return setting.aiEngines.find((e: any) => e.id === setting.activeEngineId) || setting.aiEngines[0];
      }
      return setting.aiEngines[0];
    })();

    // 参数优先级：用户自定义参数 > 全局配置 > 默认值
    const hasCustomParams = Object.keys(customParams).length > 0;
    const source = hasCustomParams ? 'custom' : 'global';

    const effectiveParams: EffectiveAIParams = {
      // 兜底值取共享"通用"模型系列模板（Spec: analyze-llamacpp-model-compatibility）
      temperature: customParams.temperature ?? globalEngine?.temperature ?? GENERIC_MODEL_PARAMS.temperature,
      max_tokens: customParams.max_tokens !== undefined ? customParams.max_tokens : (globalEngine?.max_tokens !== undefined ? globalEngine.max_tokens : DEFAULT_MAX_TOKENS),
      source,
    };

    // 可选参数：top_p
    if (customParams.top_p !== undefined) {
      effectiveParams.top_p = customParams.top_p;
    } else if (globalEngine?.top_p !== undefined) {
      effectiveParams.top_p = globalEngine.top_p;
    }

    // 可选参数：frequency_penalty
    if (customParams.frequency_penalty !== undefined) {
      effectiveParams.frequency_penalty = customParams.frequency_penalty;
    } else if (globalEngine?.frequency_penalty !== undefined) {
      effectiveParams.frequency_penalty = globalEngine.frequency_penalty;
    }

    // 可选参数：presence_penalty
    if (customParams.presence_penalty !== undefined) {
      effectiveParams.presence_penalty = customParams.presence_penalty;
    } else if (globalEngine?.presence_penalty !== undefined) {
      effectiveParams.presence_penalty = globalEngine.presence_penalty;
    }

    // 可选参数：repetition_penalty（Spec: optimize-chat-ai-intelligence / Task 6.1 / 6.3）
    // 借鉴 SillyTavern textgen/Default.json (rep_pen=1.1~1.2)，硬编码默认基线为 1.1。
    // 仅当后端 supportsRepPen=true 时由 ChatEngine 注入请求体（UI 滑块也按 capabilities 显隐）。
    if (customParams.repetition_penalty !== undefined) {
      effectiveParams.repetition_penalty = customParams.repetition_penalty;
    } else if (globalEngine?.rep_pen !== undefined) {
      // 兼容 SillyTavern 风格的 aiEngines.rep_pen 字段
      effectiveParams.repetition_penalty = globalEngine.rep_pen;
    }

    // 可选参数：DRY 采样组（Spec: optimize-chat-ai-intelligence / Task 6.4 / 6.5）
    // 借鉴 SillyTavern textgen-settings.js:143；仅当 supportsDrySampler=true 时由 ChatEngine 注入。
    // 自定义值优先，其次 aiEngines 上的同名字段，最后由 ChatEngine.buildSamplingExtras 兜底默认值。
    if (customParams.dry_multiplier !== undefined) {
      effectiveParams.dry_multiplier = customParams.dry_multiplier;
    } else if (globalEngine?.dry_multiplier !== undefined) {
      effectiveParams.dry_multiplier = globalEngine.dry_multiplier;
    }
    if (customParams.dry_base !== undefined) {
      effectiveParams.dry_base = customParams.dry_base;
    } else if (globalEngine?.dry_base !== undefined) {
      effectiveParams.dry_base = globalEngine.dry_base;
    }
    if (customParams.dry_allowed_length !== undefined) {
      effectiveParams.dry_allowed_length = customParams.dry_allowed_length;
    } else if (globalEngine?.dry_allowed_length !== undefined) {
      effectiveParams.dry_allowed_length = globalEngine.dry_allowed_length;
    }
    if (customParams.no_repeat_ngram_size !== undefined) {
      effectiveParams.no_repeat_ngram_size = customParams.no_repeat_ngram_size;
    } else if (globalEngine?.no_repeat_ngram_size !== undefined) {
      effectiveParams.no_repeat_ngram_size = globalEngine.no_repeat_ngram_size;
    }
    // top_k / min_p 合并
    if (customParams.top_k !== undefined) {
      effectiveParams.top_k = customParams.top_k;
    } else if (globalEngine?.top_k !== undefined) {
      effectiveParams.top_k = globalEngine.top_k;
    }
    if (customParams.min_p !== undefined) {
      effectiveParams.min_p = customParams.min_p;
    } else if (globalEngine?.min_p !== undefined) {
      effectiveParams.min_p = globalEngine.min_p;
    }

    console.log(`[CharacterDialogueChat] === Effective Parameters ===`);
    console.log(`[CharacterDialogueChat] Parameter source: ${source}`);
    if (hasCustomParams) {
      console.log(`[CharacterDialogueChat] Custom parameters:`, customParams);
    }
    if (globalEngine) {
      console.log(`[CharacterDialogueChat] Global engine config:`, {
        id: globalEngine.id,
        name: globalEngine.name,
        max_tokens: globalEngine.max_tokens,
        temperature: globalEngine.temperature,
      });
    }
    console.log(`[CharacterDialogueChat] Effective params:`, effectiveParams);
    console.log(`[CharacterDialogueChat] ===========================`);

    return effectiveParams;
  }, [config, setting]);

  return { config, updateConfig, clearConfig, resetParameters, getEffectiveParams };
}

// ==================== 人设加载 Hook ====================

export function usePersonas(sessionKey?: string) {
  // 【Phase 1 / H2】人设列表迁入 useChatSessionStore（会话级单一真相源）
  const personas = useChatSessionStore(s => s.personas);
  const loading = useChatSessionStore(s => s.personasLoading);

  // [2026-10-27 修复] 首轮人设弹窗只剩「通用人设」的根因：
  // 下方 `[characterCardId]` 重置 effect 的 cleanup 会执行 endSession()，
  // 把 personas 清成 [] 且 personasLoading 置 true；而本 effect 原来依赖 []，
  // 仅在组件挂载时加载一次 → 会话卡 ID 变化（同窗口切换角色卡 / 卡信息分阶段到达）
  // 后人设列表永久为空，而弹窗的「通用人设」是硬编码项、用户人设依赖本列表渲染，
  // 表现为「只有通用 user 可选」。现改为随 sessionKey 重新加载。
  useEffect(() => {
    let mounted = true;
    const setPersonas = (list: UserPersona[]) => useChatSessionStore.getState().setPersonas(list);
    const setLoading = (value: boolean) => useChatSessionStore.getState().setPersonasLoading(value);
    const loadPersonas = async () => {
      // 重新加载期间先回到 loading 态，弹窗据此展示占位而不是「只有通用人设」
      setLoading(true);
      try {
        console.log('[CharacterDialogueChat] Loading personas from file system...');
        const avatarList = await avatarService.list();
        console.log('[CharacterDialogueChat] Avatar list:', avatarList);
        
        if (mounted) {
          const loadedPersonas: UserPersona[] = [];
          
          for (const avatar of avatarList) {
            if (avatar.path.endsWith('.json') && !avatar.path.includes('user-profile.json')) {
              try {
                const content = await avatarService.read(avatar.path);
                if (content) {
                  loadedPersonas.push({
                    id: content.id || avatar.name.replace('.json', ''),
                    name: content.name || '未命名',
                    description: content.description || '',
                    avatarPath: content.avatarPath || '',
                    isGeneric: content.isGeneric || false,
                    isSystem: content.isSystem || false,
                  });
                }
              } catch (error) {
                console.error(`[CharacterDialogueChat] Failed to read persona ${avatar.name}:`, error);
              }
            }
          }
          
          console.log('[CharacterDialogueChat] Loaded personas:', loadedPersonas);
          setPersonas(loadedPersonas);
        }
      } catch (error) {
        console.error('[CharacterDialogueChat] Failed to load personas:', error);
        if (mounted) {
          setPersonas([]);
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    };
    loadPersonas();
    return () => { mounted = false; };
  }, [sessionKey]);

  return { personas, loading };
}

// ==================== 主对话 Hook ====================

export function useCharacterDialogueChat(characterInfo: CharacterInfo) {
  const setting = useSettingStore(state => state.setting);
  const saveTestChat = useCharacterChatStore(s => s.saveTestChat);
  // 【Bug 修复】loadChatHistory 在「有历史但无需迁移」或「无历史且无 first_mes」场景下
  // 不会调用 saveChatToStore，导致 currentTestChat 永远为 null，sessionTraits 相关 action
  // （setSessionTraits / updateSessionTrait / addSessionTrait）因 `if (!current) return` 静默 no-op。
  // 引入 setCurrentTestChat 用于在这些场景下显式初始化 currentTestChat。
  const setCurrentTestChat = useCharacterChatStore(s => s.setCurrentTestChat);
  const addLog = useLogStore(state => state.addLog);

  useEffect(() => {
    if (setting === null) {
      useSettingStore.getState().fetchSetting();
    }
  }, []);

  // 【Phase 1 / H3】消息/流式状态迁入 useChatGenerationStore（zustand 单一真相源）。
  // 与 characterChatStore（持久化投影）的关系：本 store 是内存中的唯一消息真相源，
  // characterChatStore 仅通过 saveChatToStore 同步快照，消除原 useReducer 与
  // characterChatStore 并存的双真相源漂移问题（F2）。
  // dispatch 签名与旧 useReducer 完全一致，全部调用点无需改动。
  const state = useChatGenerationStore();
  const dispatch = useChatGenerationStore(s => s.dispatch);
  // stateRef 在每次渲染后同步更新，供异步回调（engine.onStream/onComplete/onError 等）读取最新 state，
  // 避免闭包陈旧问题（useCallback 闭包中的 state 是渲染时的快照）
  const stateRef = useRef(state);
  stateRef.current = state;

  // 【2026-11-02 修复 - 对话模式假「响应超时」】
  // requestEpochRef：每次 requestAIResponse 调用自增，用于识别「过期定时器/过期回调」。
  // streamTimeoutHandleRef：跨函数共享的超时句柄，使 cancelRequest/clearChat/rollback 等
  // 非完成路径也能清理定时器（此前超时只在 onComplete/onError 清理，取消路径必泄漏，
  // 泄漏的定时器 300 秒后还会调用 engine.cancelRequest() 误杀新请求 → 反复假超时）。
  const requestEpochRef = useRef(0);
  const streamTimeoutHandleRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 【Phase 1 / H2+H3】对话框打开时重置全局 store（store 为全局单例，须清除上一会话残留）。
  // 声明在 loadChatHistory effect 之前，确保先 reset 再加载历史消息。
  useEffect(() => {
    useChatGenerationStore.getState().reset();
    useChatUIStore.getState().resetUI();
    useChatSessionStore.getState().initSession(characterInfo.characterCardId);
    return () => {
      useChatSessionStore.getState().endSession();
    };
  }, [characterInfo.characterCardId]);

  const { config: characterConfig, updateConfig, resetParameters, getEffectiveParams } = useCharacterConfig(characterInfo.characterCardId);
  // [2026-10-27 修复] 传入角色卡 ID 作为重载键：会话卡切换后重新拉取人设，
  // 避免 endSession() 清空 personas 后无人回填（首轮人设弹窗只剩通用人设）。
  const { personas, loading: personasLoading } = usePersonas(characterInfo.characterCardId);
  // 【重点标记 - FL-3 死代码修复（H-7）】此前全仓无代码向 ChatEngine config 注入 agentModeActive，
  // 导致 ChatEngine.ts:86-100 的 AgentCore 智能体路径（需 agentModeActive===true）永远走不到，
  // 角色对话的智能体模式实际未接通。现由 useAgentMode().isActive（agentModeService 综合
  // agentModeOverride × capabilities.supportsToolCalling 计算）注入 requestAIResponse 的
  // engineConfigWithParams，接通智能体对话路径。仅主对话路径注入：用户回复/润色为单轮确定性
  // 任务，不应进入 AgentCore 循环。
  const { isActive: agentModeActive } = useAgentMode();

  const messagesRef = useRef<ChatMessage[]>([]);
  const firstMessageSentRef = useRef(false);
  const initialContentRef = useRef('');
  // 跨阶段世界书触发注入（Task 12.2）：上一轮回写后记录触发路径，本轮注入后即清空
  const stateWorldBookTriggerRef = useRef<string[]>([]);
  const streamContentRef = useRef('');
  // 思考增量累积缓冲（Spec: reasoning-content-display-for-llamacpp / Task 2）
  // 与 streamContentRef 同构：engine.onReasoning 累积 delta.reasoning_content 全文，
  // 完成后随消息持久化到 message.reasoning（think_tag_mode='strip' 时不存储）
  const streamReasoningRef = useRef('');
  const targetMessageIdRef = useRef('');
  const isSavingRef = useRef(false);
  const memoryTableEnabledRef = useRef(false);
  const memoryTableAutoOrganizeRef = useRef(false);
  const memoryTableOrganizeModeRef = useRef<'sync' | 'async'>('sync');
  // Spec: refactor-memory-table-to-narrative-timeline —— 记忆模式与写入档位
  const memoryModeRef = useRef<'narrative' | 'table' | 'off'>('off');
  const memoryWriteLevelRef = useRef<'lite' | 'structured'>('lite');
  const memoryCompactEveryTurnsRef = useRef<number>(10);
  const memoryTableDataRef = useRef<string>('');
  const isOrganizingRef = useRef(false);
  // 【Phase 1 / H2】UI 瞬态迁入 useChatUIStore（对齐 V2 useV2UIStore 范式），
  // hook 不再持有本地 UI useState。selector 订阅保证 UI 正常重渲染。
  const isOrganizing = useChatUIStore(s => s.isOrganizing);
  const setIsOrganizing = useChatUIStore(s => s.setIsOrganizing);
  // 手动整理按钮 loading 状态（Spec: add-manual-table-organize-button / Task 1）
  const manualOrganizing = useChatUIStore(s => s.manualOrganizing);
  const setManualOrganizing = useChatUIStore(s => s.setManualOrganizing);
  // 用户回复生成状态与累积缓冲（Spec: add-ai-user-reply-button / Task 2.2 + 2.3）
  // - isGeneratingUserReply：store 状态，驱动 UI 按钮态切换与 Send/textarea 禁用
  // - isGeneratingUserReplyRef：ref，cancelRequest 中同步读取避免闭包陈旧
  // - isGeneratingUserReplyAbortRef：ref，cancelRequest 触发后用于 onStream 回调早返
  // - generatedReplyAccumulatedRef：ref，流式累积 chunk，完成后供 Promise resolve 使用
  const isGeneratingUserReply = useChatUIStore(s => s.isGeneratingUserReply);
  const setIsGeneratingUserReply = useChatUIStore(s => s.setIsGeneratingUserReply);
  const generatedReplyAccumulatedRef = useRef<string>('');
  const isGeneratingUserReplyRef = useRef<boolean>(false);
  const isGeneratingUserReplyAbortRef = useRef<boolean>(false);
  // 润色输入状态与累积缓冲（Spec: refine-user-input-text / Task 2）
  // - isPolishingInput：store 状态，驱动 UI 按钮态切换与输入框禁用
  // - polishedAccumulatedRef：ref，流式累积 chunk，完成后供 Promise resolve 使用
  // - isPolishingInputRef：ref，cancelRequest 中同步读取避免闭包陈旧
  // - isPolishingInputAbortRef：ref，cancelRequest 触发后用于 onStream 回调早返
  const isPolishingInput = useChatUIStore(s => s.isPolishingInput);
  const setIsPolishingInput = useChatUIStore(s => s.setIsPolishingInput);
  const polishedAccumulatedRef = useRef<string>('');
  const isPolishingInputRef = useRef<boolean>(false);
  const isPolishingInputAbortRef = useRef<boolean>(false);

  // [2026-12-08] 当前剧情时间（叙事记忆注入时回填）：供「角色自驱」弹层展示与提示词使用
  const [currentStoryTime, setCurrentStoryTime] = useState<string | undefined>(undefined);
  const versionListRef = useRef<Array<{ fileName: string; filePath: string; sequenceNumber: number; timestamp: number; messageCount: number; versionLinkId?: string }>>([]);
  const versionIndexRef = useRef<any>(null);
  // 回复长度诊断与强化约束（Spec: fix-ai-response-length-degradation / Task 1 & 4）
  // requestStartTimeRef：记录每轮 requestAIResponse 起始时间戳，供 onComplete 计算生成耗时
  // responseLengthHistoryRef：维护最近 20 轮回复字符数，供 shouldStrengthenLength 检测连续短回复
  const requestStartTimeRef = useRef<number>(0);
  const responseLengthHistoryRef = useRef<number[]>([]);
  // 手动掷点（/roll 命令）：用户主动掷出的点数暂存于此，在下一条 dialogue 消息注入时优先消费（用后清除）
  const pendingManualRollRef = useRef<number | null>(null);

  const selectedPersonaId = characterConfig?.selectedPersonaId;
  const selectedPersona = useMemo(() => {
    if (personas.length === 0) return null;
    // 已选择人设时优先使用
    if (selectedPersonaId) {
      return personas.find(p => p.id === selectedPersonaId) || null;
    }
    // 未选择人设时回退到通用人设
    return personas.find(p => p.isGeneric) || null;
  }, [selectedPersonaId, personas]);

  const saveChatToStore = useCallback(async (messages: ChatMessage[]) => {
    if (isSavingRef.current) {
      return;
    }
    try {
      isSavingRef.current = true;
      await saveTestChat(
        characterInfo.creativeId,
        characterInfo.characterCardId,
        characterInfo.characterCardName,
        messages
      );
    } catch (error) {
      addLog(`[CharacterDialogueChat] Failed to save chat: ${error}`, 'error');
    } finally {
      isSavingRef.current = false;
    }
  }, [characterInfo, saveTestChat, addLog]);

  const saveConfig = useCallback(async () => {
    try {
      const configToSave = {
        ...characterConfig,
        characterCardId: characterInfo.characterCardId,
        characterCardName: characterInfo.characterCardName,
        lastUpdated: Date.now(),
      };

      saveStoredConfig(characterInfo.characterCardId, configToSave);

      const result = await characterConfigService.save(characterInfo.characterCardId, configToSave);
      if (result.success) {
        const timestamp = new Date().toLocaleString('zh-CN');
        const summary = JSON.stringify({
          selectedPersonaId: configToSave.selectedPersonaId,
          boundKnowledgeBaseIds: configToSave.boundKnowledgeBaseIds,
          customParameters: configToSave.customParameters,
          lastUpdated: timestamp,
        }, null, 2);

        console.log(`[CharacterDialogueChat] === Config Saved ===`);
        console.log(`[CharacterDialogueChat] Time: ${timestamp}`);
        console.log(`[CharacterDialogueChat] Character: ${characterInfo.characterCardName} (${characterInfo.characterCardId})`);
        console.log(`[CharacterDialogueChat] Config Summary:\n${summary}`);
        console.log(`[CharacterDialogueChat] ======================`);

        addLog(`[CharacterDialogueChat] Config saved for ${characterInfo.characterCardName}`, 'info');
        message.success('设置已保存');
      } else {
        message.error(`保存失败: ${result.error}`);
        addLog(`[CharacterDialogueChat] Failed to save config: ${result.error}`, 'error');
      }
    } catch (error) {
      message.error('保存设置失败');
      addLog(`[CharacterDialogueChat] Failed to save config: ${error}`, 'error');
    }
  }, [characterConfig, characterInfo, addLog]);

  const bindKnowledgeBase = useCallback((documentId: string) => {
    const currentBoundIds = characterConfig?.boundKnowledgeBaseIds || [];
    if (currentBoundIds.includes(documentId)) {
      message.info('该知识库已绑定');
      return;
    }
    updateConfig({ boundKnowledgeBaseIds: [...currentBoundIds, documentId] });
    message.success('知识库绑定成功');
    addLog(`[CharacterDialogueChat] Knowledge base bound: ${documentId}`, 'info');
  }, [characterConfig, updateConfig, addLog]);

  const unbindKnowledgeBase = useCallback((documentId: string) => {
    const currentBoundIds = characterConfig?.boundKnowledgeBaseIds || [];
    updateConfig({ boundKnowledgeBaseIds: currentBoundIds.filter(id => id !== documentId) });
    message.success('知识库解绑成功');
    addLog(`[CharacterDialogueChat] Knowledge base unbound: ${documentId}`, 'info');
  }, [characterConfig, updateConfig, addLog]);

  useEffect(() => {
    let cancelled = false;
    console.log('[CharacterDialogueChat] === useEffect triggered ===');
    console.log('[CharacterDialogueChat] creativeId:', characterInfo.creativeId);
    console.log('[CharacterDialogueChat] characterCardId:', characterInfo.characterCardId);
    console.log('[CharacterDialogueChat] first_mes exists:', !!characterInfo.first_mes);
    console.log('[CharacterDialogueChat] first_mes length:', characterInfo.first_mes?.length || 0);
    const loadChatHistory = async () => {
      try {
        const savedChat = await characterChatService.getTestChat(characterInfo.creativeId, characterInfo.characterCardId);
        if (cancelled) return;
        console.log('[CharacterDialogueChat] savedChat:', savedChat);
        if (savedChat && savedChat.messages && savedChat.messages.length > 0) {
          // 旧图片消息迁移（Spec: enhance-conversation-image-bubble / Task 2）
          // 将 isImageMessage=true + generatedImage 的独立图片消息迁移为父文本消息的 imageAttachment
          const loadedMessages = savedChat.messages as ChatMessage[];
          const { messages: migratedMessages, migrated: didMigrate } = migrateLegacyImageMessages(loadedMessages);
          const finalMessages = didMigrate ? migratedMessages : loadedMessages;
          dispatch({ type: 'UPDATE_MESSAGES', messages: finalMessages });
          messagesRef.current = finalMessages;
          addLog(`[CharacterDialogueChat] Loaded ${finalMessages.length} messages from history`, 'info');
          // 【Bug 修复】显式设置 currentTestChat，确保 sessionTraits 相关 action 可用。
          // 原代码仅在 didMigrate=true 时调用 saveChatToStore（间接设置 currentTestChat），
          // 而 saveChatToStore 在 currentTestChat 为 null 时也不会初始化它（已在 store 同步修复）。
          // 此处直接 setCurrentTestChat(savedChat) 覆盖所有子场景（迁移 / 不迁移），
          // 并做与 store.loadTestChat 一致的 sessionTraits 安全映射（浅拷贝每个 trait 避免共享引用）。
          const loadedSessionTraits = (savedChat as any).sessionTraits;
          if (Array.isArray(loadedSessionTraits)) {
            (savedChat as any).sessionTraits = loadedSessionTraits.map((t: any) => ({ ...t }));
          } else {
            (savedChat as any).sessionTraits = undefined;
          }
          setCurrentTestChat(savedChat);
          if (didMigrate) {
            // 无前驱 assistant 文本的孤立图片消息会被保留原样（SubTask 2.2 兜底），记录警告
            const orphanCount = migratedMessages.filter(m => m.isImageMessage).length;
            if (orphanCount > 0) {
              addLog(`[CharacterDialogueChat] ${orphanCount} legacy image message(s) have no preceding assistant text, kept as-is`, 'warn');
            }
            await saveChatToStore(migratedMessages);
            addLog('[CharacterDialogueChat] migrated legacy image messages to imageAttachment format', 'info');
          }
        } else if (isFirstRound(savedChat?.messages?.length ?? 0)) {
          // 真首轮（chatId 消息数 = 0）：Spec: optimize-dialogue-state-system-and-coordination / Task 10.3
          // 显式初始化空对话占位（sessionTraits action 依赖，原 Bug 修复逻辑保留），
          // 打开强制人设选择弹窗（不可跳过）；first_mes 的加载延迟到
          // handleFirstRoundPersonaSelected 完成人设匹配 + 状态初始值落库之后。
          // 非首轮（已有历史）走上方分支，运行时状态从 per-chatId 存储加载（Task 9 注入层）。
          setCurrentTestChat({
            id: `temp-${characterInfo.creativeId}-${characterInfo.characterCardId}`,
            creativeId: characterInfo.creativeId,
            characterCardId: characterInfo.characterCardId,
            characterCardName: characterInfo.characterCardName,
            messages: [],
            createdAt: Date.now(),
            updatedAt: Date.now(),
          } as any);
          setFirstRoundInitError(null);
          setFirstRoundPersonaOpen(true);
          addLog('[CharacterDialogueChat] 真首轮（消息数=0），打开强制人设选择弹窗（数值状态系统初始化）', 'info');
        }
      } catch (error) {
        addLog(`[CharacterDialogueChat] Failed to load chat history: ${error}`, 'error');
      }
    };
    loadChatHistory();
    return () => { cancelled = true; };
  }, [characterInfo.creativeId, characterInfo.characterCardId]);

  useEffect(() => {
    messagesRef.current = state.messages;
  }, [state.messages]);

  // 订阅故障转移事件
  // provider 切换时展示 toast 通知，重试时提示正在重试。
  useEffect(() => {
    const unsubscribe = aiService.onFailover((data: {
      type: 'retry' | 'switch';
      toProvider?: string;
      toModel?: string;
      reason: string;
      attempt?: number;
    }) => {
      if (data.type === 'switch') {
        message.info(`已切换到备用模型 ${data.toModel || data.toProvider || '未知'}`);
      } else if (data.type === 'retry') {
        message.warning(`请求失败，正在重试（第 ${data.attempt || 1} 次）…`);
      }
    });
    return () => { unsubscribe(); };
  }, []);

  useEffect(() => {
    memoryTableEnabledRef.current = characterConfig?.memoryTableEnabled ?? false;
    memoryTableAutoOrganizeRef.current = characterConfig?.memoryTableAutoOrganize ?? false;
    memoryTableOrganizeModeRef.current = characterConfig?.memoryTableOrganizeMode ?? 'sync';
    // Spec: refactor-memory-table-to-narrative-timeline —— 新模式优先，未设置时按旧开关回落
    memoryModeRef.current = characterConfig?.memoryMode
      ?? (characterConfig?.memoryTableEnabled ? 'table' : 'off');
    memoryWriteLevelRef.current = characterConfig?.memoryWriteLevel ?? 'lite';
    memoryCompactEveryTurnsRef.current = characterConfig?.memoryCompactEveryTurns ?? 10;
  }, [
    characterConfig?.memoryTableEnabled,
    characterConfig?.memoryTableAutoOrganize,
    characterConfig?.memoryTableOrganizeMode,
    characterConfig?.memoryMode,
    characterConfig?.memoryWriteLevel,
    characterConfig?.memoryCompactEveryTurns,
  ]);

  const getActiveEngineConfig = useCallback((): AIEngineConfig | null => {
    if (!setting || !setting.aiEngines || setting.aiEngines.length === 0) {
      return null;
    }
    if (setting.activeEngineId) {
      const engine = setting.aiEngines.find((e: any) => e.id === setting.activeEngineId);
      if (engine) return engine as AIEngineConfig;
    }
    return setting.aiEngines[0] as AIEngineConfig;
  }, [setting]);

  // ===== 首轮初始化：强制人设选择 + AI 人设匹配（Spec: optimize-dialogue-state-system-and-coordination / Task 10.3） =====
  // 声明在 getActiveEngineConfig / saveChatToStore 之后（TDZ 依赖），loadChatHistory effect 先于本渲染
  // 完成 store 置位（setFirstRoundPersonaOpen），本回调仅由弹窗点击触发。
  const firstRoundPersonaOpen = useChatUIStore(s => s.firstRoundPersonaOpen);
  const setFirstRoundPersonaOpen = useChatUIStore(s => s.setFirstRoundPersonaOpen);
  const firstRoundInitBusy = useChatUIStore(s => s.firstRoundInitBusy);
  const setFirstRoundInitBusy = useChatUIStore(s => s.setFirstRoundInitBusy);
  const firstRoundInitError = useChatUIStore(s => s.firstRoundInitError);
  const setFirstRoundInitError = useChatUIStore(s => s.setFirstRoundInitError);

  /**
   * 首轮人设选择完成回调：
   * 0. [2026-10-24] 若角色卡初始值仍是出厂默认（用户忘记配置）→ 先 AI 定义一次角色初始值
   * 1. 记录所选人设（非通用 → 更新 selectedPersonaId）
   * 2. 通用人设 → neutral（角色卡默认值）；非通用 → AI 判定 conflict/compatible 并输出各键初始值
   * 3. AI 调用失败/输出越界 → 回退角色卡默认值（不阻断对话）
   * 4. 运行时状态初始值落库（per-chatId）
   * 5. 加载 first_mes（首轮问候延迟到此，确保状态先于对话就绪）
   */
  const handleFirstRoundPersonaSelected = useCallback(async (persona: UserPersona | null) => {
    const chatId = characterInfo.characterCardName || characterInfo.characterCardId;
    if (persona && !persona.isGeneric && persona.id !== characterConfig?.selectedPersonaId) {
      updateConfig({ selectedPersonaId: persona.id });
    }
    setFirstRoundInitBusy(true);
    setFirstRoundInitError(null);
    try {
      // 角色状态定义（旧卡无 character_state 字段回退内置好感度态）
      let defs: CharacterStateDef[] = [AFFINITY_STATE_DEF];
      try {
        const cardDefs = await characterService.getCharacterState(characterInfo.characterCardId);
        if (Array.isArray(cardDefs) && cardDefs.length > 0) defs = cardDefs;
      } catch { /* 回退内置好感度态 */ }

      // [2026-10-24 新增] 首轮变更数值之前，若角色卡初始值仍是出厂默认（用户忘记配置），
      // 先执行一次「AI 定义角色初始值」（与角色卡状态配置面板同一方法，仅多一次调用），
      // 用其结果替换 defs 的 defaultValue 作为本次对话基准，再叠加人设匹配偏移。
      // 不写回角色卡：结果仅用于本次首轮。
      if (hasUnsetInitialValues(defs)) {
        const initEngine = getActiveEngineConfig();
        if (initEngine) {
          const cardContext = [
            characterInfo.characterCardName && `角色名称：${characterInfo.characterCardName}`,
            characterInfo.characterCardContent && `描述：${characterInfo.characterCardContent}`,
            characterInfo.personality && `个性：${characterInfo.personality}`,
            characterInfo.scenario && `场景：${characterInfo.scenario}`,
            characterInfo.first_mes && `开场白：${characterInfo.first_mes}`,
            characterInfo.mes_example && `示例对话：${characterInfo.mes_example}`,
            characterInfo.tags?.length ? `标签：${characterInfo.tags.join('、')}` : '',
          ].filter(Boolean).join('\n\n');
          addLog('[CharacterDialogueChat] 角色卡初始值仍为出厂默认 → 首轮前先执行 AI 定义角色初始值', 'info');
          const aiDefaults = await aiDefineInitialValues({
            defs,
            characterCardContext: cardContext,
            engine: initEngine,
            addLog,
            logTag: '[CharacterDialogueChat]',
          });
          if (aiDefaults) {
            defs = defs.map(d => (aiDefaults.values[d.key] !== undefined
              ? { ...d, defaultValue: aiDefaults.values[d.key], initialValueReason: aiDefaults.reasons[d.key] }
              : d));
            addLog(`[CharacterDialogueChat] AI 已定义角色初始值：${JSON.stringify(aiDefaults.values)}`, 'info');
          } else {
            message.warning('AI 定义角色初始值失败，本次沿用角色卡默认初始值');
          }
        }
      }

      let values = defaultValuesFrom(defs);
      let kind: PersonaMatchKind = 'neutral';
      if (persona && !persona.isGeneric) {
        const engineConfig = getActiveEngineConfig();
        if (engineConfig) {
          try {
            const profile = `${characterInfo.personality || ''} ${characterInfo.scenario || ''}`.trim().slice(0, 500);
            const prompt = buildPersonaMatchPrompt(
              characterInfo.characterCardName || 'Character',
              profile,
              persona.name,
              persona.description || '',
              defs
            );
            const engine = new ChatEngine();
            const text = await new Promise<string>((resolve) => {
              let settled = false;
              const done = (v: string) => { if (!settled) { settled = true; resolve(v); } };
              engine.onError(() => done(''));
              engine.onComplete((resp: AIResponse) => done(resp?.content || ''));
              setTimeout(() => done(''), 30000);
              engine.sendMessage(
                [{ id: `persona-match-${Date.now()}`, role: 'user' as const, content: '请判定开局匹配关系并输出 JSON。', timestamp: Date.now() }],
                prompt,
                engineConfig
              ).catch(() => done(''));
            });
            const parsed = parsePersonaMatchResult(text);
            if (parsed) {
              kind = parsed.kind;
              values = validateMatchedInitialValues(defs, parsed.kind, parsed.values);
            } else {
              addLog('[CharacterDialogueChat] AI 人设匹配输出不可解析，回退角色卡默认初始值', 'warn');
              setFirstRoundInitError('AI 人设匹配输出不可解析，已使用角色卡默认初始值');
              // [2026-10-24 修复] 错误 Alert 渲染在弹窗内部，但 finally 立即关闭弹窗 → 用户看不到，
              // 表现为「选了人设但数值没变化且无任何提示」，故补一条全局可见的 warning。
              message.warning('AI 人设匹配输出不可解析，已使用角色卡默认初始值');
            }
          } catch (matchErr) {
            addLog(`[CharacterDialogueChat] AI 人设匹配失败，回退角色卡默认初始值: ${matchErr instanceof Error ? matchErr.message : String(matchErr)}`, 'warn');
            setFirstRoundInitError('AI 人设匹配失败，已使用角色卡默认初始值');
            message.warning('AI 人设匹配失败（引擎不可用或报错），已使用角色卡默认初始值');
          }
        } else {
          // [2026-10-24 修复] 未配置可用引擎时原实现完全静默，用户只会看到「数值没变化」。
          addLog('[CharacterDialogueChat] 未配置可用 AI 引擎，无法做人设匹配，使用角色卡默认初始值', 'warn');
          setFirstRoundInitError('未配置可用 AI 引擎，已使用角色卡默认初始值');
          message.warning('未配置可用 AI 引擎，已使用角色卡默认初始值');
        }
      }

      // 运行时状态初始值落库（失败不阻断对话）
      try {
        await characterStateService.save({ chatId, values, updatedAt: Date.now() });
        dispatchStateUpdated(chatId); // [2026-10-20] 通知 StatePanel 刷新
      } catch (saveErr) {
        addLog(`[CharacterDialogueChat] 状态初始值落库失败（不阻断对话）: ${saveErr instanceof Error ? saveErr.message : String(saveErr)}`, 'warn');
      }

      // first_mes 延迟到此处加载（状态先于对话就绪）
      // [2026-10-25] 新增：角色卡初始消息为空时，依据「角色卡 + 用户所选人设」自动生成开场白。
      // 触发时机 = 用户首次进入角色卡并完成人设选择（与 first_mes 加载同一位置，
      // 保证状态数值先落库、开场白后写入）。清空对话重选人设时同样会重新生成，
      // 因为清空后的新对话也需要一条开场白，否则聊天区会一直空白。
      // Spec: refactor-memory-table-to-narrative-timeline —— 开场白写入叙事记忆首条事件
      // 说明：first_mes 通常由角色卡作者手写、不经过模型生成，因此单独在本地截取一段写为 turn=0 的初始事件，
      // 保证时间线有起点；不额外发起 AI 请求，且由 dedupe_key 保证重复进入会话不会重复记录。
      const persistOpeningMemory = async (content: string) => {
        const mode = characterConfig?.memoryMode ?? (characterConfig?.memoryTableEnabled ? 'table' : 'off');
        if (mode !== 'narrative' || !characterConfig?.memoryTableAutoOrganize) return;
        const text = (content || '').replace(/\s+/g, ' ').trim();
        if (!text) return;
        const chatId = characterInfo.characterCardName || characterInfo.characterCardId;
        const summary = `开场：${text.slice(0, 120)}`;
        try {
          const res = await memoryService.narrative.ingest(
            chatId,
            0,
            JSON.stringify({ events: [{ summary, importance: 1 }] }),
            'lite',
            { compactEveryTurns: characterConfig?.memoryCompactEveryTurns ?? 10 }
          );
          addLog(
            `[NarrativeMemory] 开场事件写入: success=${res.success}, inserted=${res.insertedEvents}, skipped=${res.skipped}`,
            res.success ? 'info' : 'warn'
          );
        } catch (error) {
          addLog(
            `[NarrativeMemory] 开场事件写入失败: ${error instanceof Error ? error.message : String(error)}`,
            'warn'
          );
        }
      };

      const firstMes = (characterInfo.first_mes || '').trim();
      if (!shouldGenerateFirstMessage(firstMes)) {
        const firstMessage: ChatMessage = {
          id: 'first-' + Date.now(),
          role: 'assistant',
          content: firstMes,
          timestamp: Date.now(),
          status: 'sent',
          speakerName: characterInfo.characterCardName,
        };
        dispatch({ type: 'UPDATE_MESSAGES', messages: [firstMessage] });
        messagesRef.current = [firstMessage];
        await saveChatToStore([firstMessage]);
        await persistOpeningMemory(firstMes);
        addLog(`[CharacterDialogueChat] First message loaded from character card (${firstMes.length} chars)`, 'info');
      } else {
        const engine = getActiveEngineConfig();
        if (!engine) {
          addLog('[CharacterDialogueChat] 角色卡初始消息为空，且未配置可用 AI 引擎，跳过自动生成开场白', 'warn');
          message.warning('角色卡没有初始消息，且未配置可用 AI 引擎，无法自动生成开场白');
        } else {
          addLog('[CharacterDialogueChat] 角色卡初始消息为空 → 开始基于角色卡与所选人设自动生成开场白', 'info');
          const generated = await aiGenerateFirstMessage({
            character: {
              name: characterInfo.characterCardName,
              description: characterInfo.characterCardContent,
              personality: characterInfo.personality,
              scenario: characterInfo.scenario,
              mesExample: characterInfo.mes_example,
              systemPrompt: characterInfo.system_prompt,
              creatorNotes: characterInfo.creator_notes,
              tags: characterInfo.tags,
            },
            persona: persona && !persona.isGeneric
              ? { name: persona.name, description: persona.description }
              : null,
            personaMatchKind: kind,
            engine,
            addLog,
            logTag: '[CharacterDialogueChat]',
          });
          if (generated) {
            const firstMessage: ChatMessage = {
              id: 'first-auto-' + Date.now(),
              role: 'assistant',
              content: generated,
              timestamp: Date.now(),
              status: 'sent',
              speakerName: characterInfo.characterCardName,
            };
            dispatch({ type: 'UPDATE_MESSAGES', messages: [firstMessage] });
            messagesRef.current = [firstMessage];
            await saveChatToStore([firstMessage]);
            await persistOpeningMemory(generated);
            addLog(`[CharacterDialogueChat] 自动生成开场白完成（${generated.length} 字）`, 'info');
          } else {
            // 失败不阻断对话：用户仍可直接输入消息开始聊天
            message.warning('开场白自动生成失败，你可以直接开始对话，或清空对话后重试');
          }
        }
      }
      addLog(`[CharacterDialogueChat] 首轮初始化完成（匹配类型: ${kind}，初始值: ${JSON.stringify(values)}）`, 'info');
    } finally {
      setFirstRoundInitBusy(false);
      setFirstRoundPersonaOpen(false);
    }
  }, [characterInfo, characterConfig, updateConfig, getActiveEngineConfig, dispatch, saveChatToStore, addLog, setFirstRoundInitBusy, setFirstRoundInitError, setFirstRoundPersonaOpen]);

  const { buildCompleteSystemPrompt, buildDialoguePrompt, buildContinuationPrompt } = usePromptBuilder(characterInfo, selectedPersona || undefined);

  const requestAIResponse = useCallback(async (
    contextMessages: ChatMessage[],
    targetMessageId: string,
    initialContent: string = '',
    promptType: 'dialogue' | 'continuation' = 'dialogue',
    dedupConfig?: DedupConfig,
    /** [2026-12-08] 角色自驱指令（Spec: add-character-self-drive）：追加在 system prompt 最末尾 */
    selfDriveInstruction?: string,
  ) => {
    console.log('========================================');
    console.log('[DEBUG] requestAIResponse CALLED');
    console.log('[DEBUG] promptType:', promptType);
    console.log('[DEBUG] contextMessages count:', contextMessages.length);
    console.log('========================================');
    console.log('[DEBUG-FLOW] === requestAIResponse START ===');

    try {
    // Spec: fix-ai-response-length-degradation / Task 1.1
    // 记录请求起始时间戳，供 engine.onComplete 计算生成耗时（durationSec）
    requestStartTimeRef.current = Date.now();
    const activeEngine = getActiveEngineConfig();
    console.log('[DEBUG-FLOW] activeEngine check done, has engine:', !!activeEngine);
    if (!activeEngine) {
      message.warning('请先在设置中配置AI引擎');
      const noEngineState = stateRef.current;
      const noEngineMsg = noEngineState.messages.find(m => m.id === targetMessageId);
      dispatch({ type: 'STREAM_ERROR', targetMessageId, content: noEngineMsg?.content || '请先配置AI引擎', error: null });
      return;
    }

    const effectiveParams = getEffectiveParams();

    // 对话采样预设（Spec: enforce-forbidden-words-and-dialogue-naturalness / Task 6）
    // 开关默认关；开启时按模型系列官方推荐值覆盖（请求级，不触碰引擎持久化）。
    // max_tokens 不覆盖（回复长度由用户/角色配置控制，与采样质量无关）。
    {
      const dnConfig = useSettingStore.getState().setting?.dialogueNaturalness;
      const presetResult = applySamplingPreset(effectiveParams, {
        modelName: activeEngine.model_name,
        modelSeries: (activeEngine as any).model_series,
        enabled: dnConfig?.samplingPresetEnabled === true,
      });
      if (presetResult.applied && presetResult.seriesId) {
        addLog(`[Sampling] ${presetResult.seriesId} 预设覆盖: temp=${effectiveParams.temperature} top_p=${effectiveParams.top_p} top_k=${effectiveParams.top_k} min_p=${effectiveParams.min_p}`, 'info');
      }
    }

    // 【Phase 2 / M8 - conversation-mode-optimization-report】流式渲染节流（P2）：
    // STREAM_CHUNK 以 50ms 间隔批量 dispatch，避免每次 token 到达都触发 React 重渲染。
    // 流结束路径（onComplete / onError / 超时 / catch）必须调用 flushStreamNow() 立即冲刷，
    // 保证最终内容不丢失、错误兜底能读到最新部分内容。
    const STREAM_FLUSH_INTERVAL_MS = 50;
    let streamFlushTimer: NodeJS.Timeout | null = null;
    const scheduleStreamFlush = () => {
      if (streamFlushTimer) return;
      streamFlushTimer = setTimeout(() => {
        streamFlushTimer = null;
        dispatch({ type: 'STREAM_CHUNK', targetMessageId, content: streamContentRef.current });
      }, STREAM_FLUSH_INTERVAL_MS);
    };
    const flushStreamNow = () => {
      if (!streamFlushTimer) return;
      clearTimeout(streamFlushTimer);
      streamFlushTimer = null;
      dispatch({ type: 'STREAM_CHUNK', targetMessageId, content: streamContentRef.current });
    };

    // 【2026-11-02 修复 - 对话模式假「响应超时」】超时语义改为「空闲超时」：
    // 请求开始时启动，每收到一次流式增量就重置；只有连续 streamTimeoutMs 无任何输出才判超时。
    // 旧实现为从 requestAIResponse 起跑的总时长（含 RAG 检索/记忆表拉取/提示词拼装等预处理），
    // 且只在下游 onComplete/onError 清理，取消/中止路径必然残留定时器。
    const myEpoch = ++requestEpochRef.current;
    const streamTimeoutMs = 300000;

    const clearStreamTimeout = () => {
      if (streamTimeoutHandleRef.current) {
        clearTimeout(streamTimeoutHandleRef.current);
        streamTimeoutHandleRef.current = null;
      }
    };

    const armStreamTimeout = () => {
      clearStreamTimeout();
      streamTimeoutHandleRef.current = setTimeout(() => {
        streamTimeoutHandleRef.current = null;
        // 过期请求的定时器不得影响当前请求：否则会 cancel 掉正在生成的新请求，
        // 造成「正常回复被掐断 → 空气泡 → 又报响应超时」的自我维持循环。
        if (myEpoch !== requestEpochRef.current) {
          addLog(`[CharacterDialogueChat] Ignored stale stream timeout (epoch ${myEpoch})`, 'info');
          return;
        }
        addLog(`[CharacterDialogueChat] Stream idle timeout reached (${streamTimeoutMs / 1000}s)`, 'warn');
        const timeoutState = stateRef.current;
        const timeoutMsg = timeoutState.messages.find(m => m.id === targetMessageId);
        // 目标消息已完成/已失败时，定时器只能清理自身，不得再判超时或取消当前请求
        if (!timeoutMsg || timeoutMsg.status !== 'sending') {
          return;
        }
        engine.cancelRequest();
        flushStreamNow(); // 【Phase 2 / M8】超时前冲刷未落屏的流式内容
        dispatch({ type: 'STREAM_ERROR', targetMessageId, content: timeoutMsg.content || '响应超时，请重试', error: '响应超时' });
        message.error('响应超时，请重试');
        initialContentRef.current = '';
      }, streamTimeoutMs);
    };

    armStreamTimeout();
    
    console.log(`[CharacterDialogueChat] === Request Assembly ===`);
    console.log(`[CharacterDialogueChat] activeEngine.max_tokens:`, activeEngine.max_tokens);
    console.log(`[CharacterDialogueChat] effectiveParams.max_tokens:`, effectiveParams.max_tokens);
    console.log(`[CharacterDialogueChat] effectiveParams.max_tokens type:`, typeof effectiveParams.max_tokens);
    
    // 辅助模式开启时，为选项块预留额外 token 空间，防止 AI 回复正文占满 max_tokens 后选项被截断
    // 选项块约需 200-300 token（3 个选项 + 标记），预留 512 token 作为安全余量
    // 注意：max_tokens=0 表示不限制，此时不需要 +512（0 会被 ChatEngine 解析为不发送 max_tokens 字段）
    const assistModeNeedsExtraTokens = characterConfig?.customParameters?.assist_mode === true;
    const adjustedMaxTokens = assistModeNeedsExtraTokens && effectiveParams.max_tokens && effectiveParams.max_tokens > 0
      ? effectiveParams.max_tokens + 512
      : effectiveParams.max_tokens;

    const engineConfigWithParams: AIEngineConfig = {
      id: activeEngine.id,
      name: activeEngine.name,
      api_url: activeEngine.api_url,
      api_key: activeEngine.api_key,
      model_name: activeEngine.model_name,
      api_mode: activeEngine.api_mode,
      api_key_transmission: activeEngine.api_key_transmission,
      max_tokens: adjustedMaxTokens,
      system_prompt: activeEngine.system_prompt,
      temperature: effectiveParams.temperature,
      // Stop sequences 防抢话（Spec: optimize-chat-ai-intelligence / Task 3.2 + 3.4）
      // 用户名来自 selectedPersona.name（缺省 'User'），与 PromptBuilder 保持一致；
      // customStopSequences 来自角色会话配置（ParameterPanel 自定义停止序列区）。
      stopSequences: buildStopSequences(
        selectedPersona?.name || 'User',
        characterConfig?.customStopSequencesEnabled
          ? characterConfig.customStopSequences
          : undefined
      ),
      // 后端能力探测（Spec: Task 3.3）：优先用引擎显式配置，缺省按 api_mode 推断默认值
      capabilities: activeEngine.capabilities || getDefaultEngineCapabilities(),
      // 能力感知透传（Spec: upgrade-ai-handler-multimodal-compatibility / Task 3.2 + 3.4）
      // 将用户思维链/工具调用开关透传给 ChatEngine，由其在 sendMessage 中按
      // supportsThinking / supportsToolCalling 做双条件守卫后再决定是否注入参数。
      enable_chain_of_thought: activeEngine.enable_chain_of_thought,
      // 思考模式透传（2026-09-08 修复：此前三处构造均未透传，引擎 thinking_mode='on'
      // 也到不了 ChatEngine，请求永远不带 enable_thinking → 混合思考模型默认不思考）
      thinking_mode: activeEngine.thinking_mode,
      use_function_calling: activeEngine.use_function_calling,
      // 【重点标记 - FL-3 死代码修复（H-7）】注入 Agent 模式状态，接通 ChatEngine 智能体路径。
      // ChatEngine 内部再按 capabilities.supportsToolCalling 做双条件守卫（降级保护）。
      agentModeActive: agentModeActive,
    };

    console.log(`[CharacterDialogueChat] engineConfigWithParams.max_tokens:`, engineConfigWithParams.max_tokens);
    console.log(`[CharacterDialogueChat] engineConfigWithParams.stopSequences:`, engineConfigWithParams.stopSequences);
    console.log(`[CharacterDialogueChat] engineConfigWithParams object:`, JSON.stringify(engineConfigWithParams, null, 2));
    console.log(`[CharacterDialogueChat] ===========================`);

    if (effectiveParams.top_p !== undefined) {
      engineConfigWithParams.top_p = Number(effectiveParams.top_p);
    }
    if (effectiveParams.frequency_penalty !== undefined) {
      engineConfigWithParams.frequency_penalty = Number(effectiveParams.frequency_penalty);
    }
    if (effectiveParams.presence_penalty !== undefined) {
      engineConfigWithParams.presence_penalty = Number(effectiveParams.presence_penalty);
    }
    // Repetition penalty + DRY 采样参数注入（Spec: optimize-chat-ai-intelligence / Task 6.5）
    // 这些字段在 ChatEngine.buildSamplingExtras 中按 capabilities 决定是否写入请求体；
    // 此处仅透传 effectiveParams 解析后的值（缺省时 buildSamplingExtras 会使用默认值）。
    if (effectiveParams.repetition_penalty !== undefined) {
      engineConfigWithParams.repetition_penalty = Number(effectiveParams.repetition_penalty);
    }
    if (effectiveParams.dry_multiplier !== undefined) {
      engineConfigWithParams.dry_multiplier = Number(effectiveParams.dry_multiplier);
    }
    if (effectiveParams.dry_base !== undefined) {
      engineConfigWithParams.dry_base = Number(effectiveParams.dry_base);
    }
    if (effectiveParams.dry_allowed_length !== undefined) {
      engineConfigWithParams.dry_allowed_length = Number(effectiveParams.dry_allowed_length);
    }
    if (effectiveParams.no_repeat_ngram_size !== undefined) {
      engineConfigWithParams.no_repeat_ngram_size = Number(effectiveParams.no_repeat_ngram_size);
    }
    if (effectiveParams.top_k !== undefined) {
      engineConfigWithParams.top_k = Number(effectiveParams.top_k);
    }
    if (effectiveParams.min_p !== undefined) {
      engineConfigWithParams.min_p = Number(effectiveParams.min_p);
    }

    initialContentRef.current = initialContent;
    streamContentRef.current = initialContent;
    // 重置思考累积缓冲（Spec: reasoning-content-display-for-llamacpp / Task 2）
    streamReasoningRef.current = '';
    targetMessageIdRef.current = targetMessageId;
    // [2026-12-07] 新一轮生成先清空上一轮的知识库命中提示（重试会复用同一条消息）
    dispatch({ type: 'SET_KNOWLEDGE_HITS', targetMessageId, count: null });

    // 步骤A：向量知识库检索 + 关键词匹配（限定在已绑定的知识库范围内）
    let vectorContextItems: Array<{ source: string; score: number; content: string }> = [];
    try {
      const boundKnowledgeBaseIds = characterConfig?.boundKnowledgeBaseIds || [];
      const lastUserMessage = [...contextMessages].reverse().find(m => m.role === 'user');
      if (lastUserMessage && lastUserMessage.content) {
        // 【角色卡世界书关联接入 - Spec: fix-dialogue-worldbook-association-and-tag-output】
        // 缺陷修复：此前 scopeIds 仅来自对话配置的知识库绑定（boundKnowledgeBaseIds），
        // 角色卡关联的世界书（data.worldBooks）在对话检索链路中无消费方——用户在角色管理
        // 里关联的世界书对话时从不触发。此处读取角色卡关联（characterCardId 即角色卡文件
        // 路径字符串，见 assetStore.ts），将启用的 worldBookPath（文件路径，可被
        // worldBookService.resolveWorldBookPaths 直接解析）并入 scopeIds。
        // 失败兜底：IPC 异常时回退仅绑定列表，不阻断对话；关联文件缺失由主进程
        // resolveWorldBookPaths warn 跳过。
        let mergedScopeIds: string[] = boundKnowledgeBaseIds.length > 0 ? [...boundKnowledgeBaseIds] : [];
        try {
          const relations = await characterService.getWorldBookRelations(characterInfo.characterCardId);
          const enabledPaths = (relations || [])
            .filter((rel: any) => rel?.enabled !== false && typeof rel?.worldBookPath === 'string' && rel.worldBookPath)
            .map((rel: any) => rel.worldBookPath as string);
          let mergedCount = 0;
          for (const wbPath of enabledPaths) {
            if (!mergedScopeIds.includes(wbPath)) {
              mergedScopeIds.push(wbPath);
              mergedCount++;
            }
          }
          if (enabledPaths.length > 0) {
            addLog(`[CharacterDialogueChat] 角色卡世界书关联: ${enabledPaths.length} 条（并入 ${mergedCount} 条新 scope）`, 'info');
          }
        } catch (relErr) {
          addLog(`[CharacterDialogueChat] 读取角色卡世界书关联失败，回退仅知识库绑定: ${relErr instanceof Error ? relErr.message : 'Unknown error'}`, 'warn');
        }

        // 使用综合检索 API：同时执行向量检索和关键词匹配
        addLog(`[CharacterDialogueChat] Calling retrieveWithKeywords with scopeIds: ${JSON.stringify(mergedScopeIds)}`, 'info');

        // 安全的序列化全局扫描数据，避免循环引用导致 Maximum call stack size exceeded
        // 注意：不包含 characterDescription/personality/depthPrompt，因为角色卡片中嵌入了完整的
        // 世界书条目表格，会导致所有关键词都产生假阳性匹配
        const safeGlobalScanData = {
          personaDescription: typeof characterConfig?.personaDescription === 'string' ? characterConfig.personaDescription : undefined,
          scenario: typeof characterConfig?.scenario === 'string' ? characterConfig.scenario : undefined,
          creatorNotes: typeof characterConfig?.creatorNotes === 'string' ? characterConfig.creatorNotes : undefined,
        };

        const contextResult = await contextService.retrieveWithKeywords(
          [...contextMessages.slice(-20), { role: 'user', content: lastUserMessage.content }],
          { topK: 5, minScore: 0.3, sources: ['worldbook', 'knowledge', 'memory'], scopeIds: mergedScopeIds.length > 0 ? mergedScopeIds : undefined },
          true,  // 启用关键词匹配
          4,     // 扫描深度：最近4条消息
          safeGlobalScanData
        );

        if (contextResult.success && contextResult.items && contextResult.items.length > 0) {
          vectorContextItems = contextResult.items.map((item: any) => ({
            source: item.source,
            score: item.score,
            content: item.content,
            metadata: item.metadata,  // 保留 metadata 用于世界书条目格式化
          }));
          const vectorCount = contextResult.vectorItems?.length || 0;
          const keywordCount = contextResult.keywordItems?.length || 0;
          addLog(`[CharacterDialogueChat] Retrieved ${vectorContextItems.length} context items (vector: ${vectorCount}, keyword: ${keywordCount})`, 'info');
          if (keywordCount > 0) {
            addLog(`[CharacterDialogueChat] Keyword matches: ${JSON.stringify(contextResult.keywordItems.map((item: any) => ({ name: item.metadata?.entryName, keys: item.metadata?.matchedKeys })))}`, 'info');
          }
        } else {
          addLog(`[CharacterDialogueChat] retrieveWithKeywords returned no items`, 'info');
        }
      }
    } catch (error) {
      addLog(`[CharacterDialogueChat] Context retrieval failed: ${error instanceof Error ? error.message : 'Unknown error'}`, 'warn');
      console.error('[CharacterDialogueChat] Context retrieval error:', error);
    }

    console.log('[DEBUG-FLOW] Step A: Context retrieval done, items:', vectorContextItems.length);

    // [2026-12-07] 检索命中时把条数写回生成占位消息，显示「查询到 X 条知识库，Generating...」
    if (vectorContextItems.length > 0) {
      dispatch({ type: 'SET_KNOWLEDGE_HITS', targetMessageId, count: vectorContextItems.length });
      addLog(`[CharacterDialogueChat] 知识库检索命中 ${vectorContextItems.length} 条，生成占位提示已更新`, 'info');
    }

    // [2026-12-11] 检索溯源：按来源文档聚合命中明细，写回该条 assistant 消息，
    // 气泡上以「检索 N 个来源」徽章展示（点击可看命中哪几本文档/世界书、各命中几条、相似度）。
    // 无命中时清空（重新生成场景会复用同一条消息，必须先清旧溯源，避免展示上一轮结果）。
    {
      const ragSources = summarizeRagHits(vectorContextItems);
      dispatch({ type: 'SET_RAG_SOURCES', targetMessageId, sources: ragSources.length > 0 ? ragSources : null });
      if (ragSources.length > 0) {
        addLog(
          `[CharacterDialogueChat] 检索溯源: ${ragSources.map(s => `${s.name}(${s.hitCount}条/${s.topScore.toFixed(2)})`).join(', ')}`,
          'info'
        );
        // 同步写入 sessionStorage，供配置面板「上次检索」摘要展示
        // （此前 KnowledgeBaseBindingPanel 只读不写，导致该摘要永远显示「尚无检索记录」）
        try {
          sessionStorage.setItem(`chat-rag-feedback-${characterInfo.characterCardId}`, JSON.stringify({
            hitCount: vectorContextItems.length,
            tokenCount: vectorContextItems.reduce((sum, item) => sum + (item.content ? item.content.length : 0), 0),
            timestamp: Date.now(),
            sources: ragSources,
          }));
        } catch {
          // sessionStorage 不可用（隐私模式/超限）时静默跳过，不影响对话
        }
      }
    }

    // ========== 步骤 A2：对话历史 RAG 检索（Spec: optimize-chat-ai-intelligence / Task 7.5） ==========
    // 长对话跨轮记忆增强：当对话历史 > 20 轮（即 contextMessages.length > 40，含 user+assistant 配对）时，
    // 调用 ChatVectorizationService.retrieveChatHistory 检索本会话历史向量相似片段（topK=3, minScore=0.6），
    // 结果格式化为"区域 2：本会话相关历史片段"段落，由 buildCompleteSystemPrompt 注入到 system prompt
    //（在"区域 1：相关背景知识"之后）。短对话（≤ 20 轮）跳过此步骤——原始消息已在上下文中。
    // 检索失败时跳过，不阻塞主流程（spec: "对话历史 RAG 检索失败不阻塞对话主流程"）。
    let chatHistoryItems: Array<{ content: string; score: number; timestamp: number }> = [];
    if (shouldTriggerRagRetrieval(contextMessages.length)) {
      try {
        const lastUserMessageForRag = [...contextMessages].reverse().find(m => m.role === 'user');
        if (lastUserMessageForRag && lastUserMessageForRag.content) {
          // chatId 与记忆表格使用的标识同源：characterCardName 优先，缺失时回退 characterCardId
          // 与 ChatVectorizationService.vectorizeChat 的 characterId 一致，保证向量检索命中
          const ragChatId = characterInfo.characterCardName || characterInfo.characterCardId;
          if (ragChatId) {
            addLog(
              `[CharacterDialogueChat] Step A2: RAG retrieval triggered (messages=${contextMessages.length} > threshold), chatId=${ragChatId}`,
              'info'
            );
            chatHistoryItems = await chatHistoryService.retrieve(
              ragChatId,
              lastUserMessageForRag.content,
              3,    // topK
              0.6   // minScore
            );
            addLog(
              `[CharacterDialogueChat] Step A2: RAG retrieval returned ${chatHistoryItems.length} history items`,
              'info'
            );
            if (chatHistoryItems.length > 0) {
              const scoreSummary = chatHistoryItems.map(h => h.score.toFixed(2)).join(', ');
              addLog(`[CharacterDialogueChat] Step A2: history scores=[${scoreSummary}]`, 'info');
            }
          } else {
            addLog('[CharacterDialogueChat] Step A2: chatId is empty, skipping RAG retrieval', 'warn');
          }
        }
      } catch (error) {
        // spec: 检索失败降级——跳过该步骤，对话主流程不受影响
        addLog(
          `[CharacterDialogueChat] Step A2: RAG retrieval failed (degraded, skipping): ${error instanceof Error ? error.message : 'Unknown error'}`,
          'warn'
        );
        console.error('[CharacterDialogueChat] Step A2: RAG retrieval error:', error);
        chatHistoryItems = [];
      }
    } else {
      addLog(
        `[CharacterDialogueChat] Step A2: skipping RAG retrieval (messages=${contextMessages.length} ≤ threshold, short conversation)`,
        'info'
      );
    }

    console.log('[DEBUG-FLOW] Step A2: Chat history RAG retrieval done, items:', chatHistoryItems.length);

    // ========== 记忆表格数据获取 ==========
    console.log('[DEBUG-FLOW] Step B: Starting memory table data fetch');
    console.log('[DEBUG-MEMORY-TABLE] Step 1: Checking memory table enable status');
    console.log('[DEBUG-MEMORY-TABLE] memoryTableEnabledRef.current =', memoryTableEnabledRef.current);
    console.log('[DEBUG-MEMORY-TABLE] characterConfig.memoryTableEnabled =', characterConfig?.memoryTableEnabled);
    
    addLog(`[CharacterDialogueChat] memoryTableEnabledRef.current = ${memoryTableEnabledRef.current}, characterConfig.memoryTableEnabled = ${characterConfig?.memoryTableEnabled}`, 'info');
    
    let memoryTableData = '';
    let tableStructure: { sheets: string[]; headers: Record<string, string[]>; descriptions: Record<string, string> } | undefined;
    const memoryMode = memoryModeRef.current;
    // Spec: refactor-memory-table-to-narrative-timeline / Task 5 —— narrative 模式走预算化叙事注入
    if (memoryMode === 'narrative') {
      try {
        const chatId = characterInfo.characterCardName || characterInfo.characterCardId;
        addLog(`[NarrativeMemory] narrative 模式，请求注入上下文: chatId=${chatId}`, 'info');
        const narrative = await memoryService.narrative.getContext(chatId, {
          maxContextTokens: characterConfig?.maxContextTokens ?? 256000,
        });
        if (narrative.success && narrative.text && narrative.text.trim()) {
          memoryTableData = narrative.text;
          // [2026-12-08] 回填当前剧情时间，供自驱弹层显示起点
          setCurrentStoryTime(narrative.currentStoryTime);
          addLog(
            `[NarrativeMemory] 注入上下文: tokens=${narrative.tokens}/${narrative.budget}, events=${narrative.includedEvents}, arcs=${narrative.includedArcs}, facts=${narrative.includedFacts}, currentTime=${narrative.currentStoryTime ?? '未记录'}, truncated=${narrative.truncated}`,
            'info'
          );
        } else {
          addLog(
            `[NarrativeMemory] 无可用记忆（尚未整理或为空）: ${narrative.error ?? 'empty'}`,
            'info'
          );
        }
      } catch (error) {
        addLog(`[NarrativeMemory] 获取叙事记忆失败（本轮无记忆注入）: ${error}`, 'warn');
      }
    } else if (memoryTableEnabledRef.current) {
      console.log('[DEBUG-MEMORY-TABLE] Step 2: Memory table is ENABLED, fetching data...');
      try {
        addLog('[CharacterDialogueChat] Memory table enabled, fetching data...', 'info');
        const chatId = characterInfo.characterCardName || characterInfo.characterCardId;
        addLog(`[CharacterDialogueChat] Requesting table data for chatId: ${chatId}`, 'info');
        console.log('[DEBUG-MEMORY-TABLE] Using chatId:', chatId);
        const tableResult = await memoryService.getTableData(chatId);
        console.log('[DEBUG-MEMORY-TABLE] tableResult:', tableResult);
        console.log('[DEBUG-MEMORY-TABLE] tableResult.data:', tableResult?.data);
        console.log('[DEBUG-MEMORY-TABLE] tableResult.data type:', typeof tableResult?.data);
        console.log('[DEBUG-MEMORY-TABLE] tableResult.data keys:', tableResult?.data ? Object.keys(tableResult.data) : 'N/A');
        console.log('[DEBUG-FLOW] Step B: getTableData returned successfully');
        addLog(`[CharacterDialogueChat] tableResult received: ${JSON.stringify({ hasResult: !!tableResult, sheets: tableResult?.sheets, hasHeaders: !!tableResult?.headers, hasData: !!tableResult?.data, hasDescriptions: !!tableResult?.sheetDescriptions }, null, 2)}`, 'info');
        
        // 提取表格结构信息（供异步整理模式使用，包含描述）
        if (tableResult && tableResult.sheets && tableResult.sheets.length > 0 && tableResult.headers) {
          tableStructure = {
            sheets: [...tableResult.sheets],
            headers: { ...tableResult.headers },
            descriptions: { ...(tableResult.sheetDescriptions || {}) }
          };
          addLog(`[CharacterDialogueChat] 表格结构信息已提取: ${tableStructure.sheets.join(', ')}`, 'info');
          if (tableStructure.descriptions && Object.keys(tableStructure.descriptions).length > 0) {
            addLog(`[CharacterDialogueChat] 表格描述信息已提取: ${JSON.stringify(tableStructure.descriptions)}`, 'info');
          }
        }
        
        if (tableResult && tableResult.sheets && tableResult.sheets.length > 0 && tableResult.data) {
          memoryTableData = '# 记忆表格数据\n\n';
          for (const sheetName of tableResult.sheets) {
            const sheetHeaders = tableResult.headers?.[sheetName] || [];
            const sheetRows = tableResult.data?.[sheetName] || [];
            console.log(`[DEBUG-MEMORY-TABLE] Sheet "${sheetName}":`, {
              headers: sheetHeaders,
              rows: sheetRows,
              rawRowData: tableResult.data?.[sheetName],
              rowDataType: typeof tableResult.data?.[sheetName],
              isArray: Array.isArray(tableResult.data?.[sheetName])
            });
            memoryTableData += `## 表格: ${sheetName}\n\n`;
            if (sheetHeaders.length > 0) {
              memoryTableData += '| ' + sheetHeaders.join(' | ') + ' |\n';
              memoryTableData += '| ' + sheetHeaders.map(() => '---').join(' | ') + ' |\n';
            }
            if (sheetRows.length > 0) {
              for (const row of sheetRows) {
                console.log(`[DEBUG-MEMORY-TABLE] Row data for sheet "${sheetName}":`, JSON.stringify(row));
                console.log(`[DEBUG-MEMORY-TABLE] Row keys:`, Object.keys(row));
                
                const cells = sheetHeaders.map((h, columnIndex) => {
                  // Access data by numeric index (0, 1, 2, etc.) since that's how it's stored in JSON
                  const val = row[columnIndex.toString()];
                  console.log(`[DEBUG-MEMORY-TABLE]   Header "${h}" (column ${columnIndex}) value:`, val, `(type: ${typeof val})`);
                  return val !== undefined && val !== null ? String(val) : '';
                });
                
                console.log(`[DEBUG-MEMORY-TABLE] Generated cells:`, cells);
                memoryTableData += '| ' + cells.join(' | ') + ' |\n';
              }
            }
            memoryTableData += '\n';
          }
          const totalRows = tableResult.sheets.reduce((sum: number, sn: string) => sum + (tableResult.data?.[sn]?.length || 0), 0);
          addLog(`[CharacterDialogueChat] Memory table data included: ${tableResult.sheets.length} sheets, ${totalRows} rows, final data length: ${memoryTableData.length}`, 'info');
        } else {
          addLog(`[CharacterDialogueChat] Memory table data is empty or invalid: sheets=${tableResult?.sheets?.length || 0}, hasData=${!!tableResult?.data}`, 'warn');
        }
      } catch (error) {
        addLog(`[CharacterDialogueChat] Failed to load memory table data (will use empty data): ${error}`, 'error');
        // 继续执行，memoryTableData 为空字符串，不影响对话
      }
    } else {
      addLog('[CharacterDialogueChat] Memory table is disabled, skipping data fetch', 'info');
    }

    console.log('[DEBUG-FLOW] Step B: Memory table data fetch complete, memoryTableData length:', memoryTableData.length);

    addLog('[CharacterDialogueChat] 记忆表格数据处理完成，继续构建系统提示词', 'info');

    // 准备发送给 AI 的上下文消息（不修改 messages state，仅修改发送给 AI 的内容）
    let messagesToSend = [...contextMessages];

    // 构建完整的 system prompt
    console.log('[DEBUG-FLOW] Step C: Starting buildCompleteSystemPrompt');
    const finalSystemPrompt = await buildCompleteSystemPrompt(
      promptType,
      vectorContextItems,
      memoryTableData,
      // Spec: refactor-memory-table-to-narrative-timeline —— narrative 模式不再追加旧表格异步指令
      // （写入协议已在上方按叙事格式单独注入）
      memoryModeRef.current === 'narrative' ? undefined : memoryTableOrganizeModeRef.current,
      tableStructure,
      // Task 7.5: 本会话相关历史片段（仅在长对话时由 Step A2 检索得到，短对话为空数组）
      chatHistoryItems,
      // [2026-12-08] 角色自驱：追加在 system prompt 最末尾，覆盖「回复用户」的默认任务
      selfDriveInstruction
    );

    // 拼接全局system_prompt到角色提示词
    const globalSystemPrompt = activeEngine.system_prompt?.trim();
    let effectiveSystemPrompt = globalSystemPrompt
      ? globalSystemPrompt + '\n\n' + finalSystemPrompt
      : finalSystemPrompt;

    // Spec: refactor-memory-table-to-narrative-timeline / Task 4
    // narrative + 自动整理：注入无索引写入协议（替代表格 tableEdit 协议），由模型在正文末输出 <memoryEdit>
    // sync / async 都走「随本轮回复内联写入」，不再另起一次表格整理调用
    if (
      memoryModeRef.current === 'narrative'
      && memoryTableAutoOrganizeRef.current
    ) {
      effectiveSystemPrompt += '\n\n' + buildMemoryWriteInstruction(memoryWriteLevelRef.current);
      addLog('[NarrativeMemory] 已注入叙事记忆写入协议', 'info');
    }

    // [2026-10-25] Spec: optimize-example-dialogue-character-consistency / Task 2.4 + Task 3.3
    // 示例对话画像：请求级解析一次，供两处复用——
    // 1. 历史后语音提醒（追加到最后一条 user 消息副本，system 消息会被 sanitizeChatHistory 剔除）
    // 2. 生成后角色一致性校验（onComplete 内，最多 1 次纠正重试）
    // 仅 dialogue 模式：续写需与已有文本风格一致，追加语音约束反而破坏连贯性。
    const voiceProfileForRound = promptType === 'dialogue'
      ? buildExampleVoiceProfile({
          mesExample: characterInfo.mes_example,
          charName: characterInfo.characterCardName || 'Character',
          userName: DEFAULT_USER_NAME,
        })
      : null;
    if (voiceProfileForRound) {
      addLog(
        `[VoiceProfile] 示例画像已构建：examples=${voiceProfileForRound.turnCount} ` +
        `avgLine=${voiceProfileForRound.avgLineChars} ` +
        `tics=${voiceProfileForRound.verbalTics.length} ` +
        `actions=${voiceProfileForRound.actionPerLine}`,
        'info'
      );
    }

    // 结构化指令区开标签（Spec: propose-unified-prompt-structure-format / 阶段 4）
    // 把后续所有指令层（状态驱动/叙事主动/长度/语言/辅助/表情/禁词/humanizer/风格规避）
    // 包进 <instructions> 边界，与 <role_identity>（区 A）、<reference_materials readonly>（区 B）显式分离。
    // 优先级顺序已在角色设定区 <priority_note>（primacy 位）声明，此处仅补指令栈结构边界。
    effectiveSystemPrompt += '\n\n<instructions>';

    // ==================== 提示词分层注入（Spec: optimize-dialogue-state-system-and-coordination / Task 2.4） ====================
    // 六层优先级顺序（越靠前优先级越高，替换原 10+ 层无序追加）：
    //   第 1 层 character-core       角色核心（finalSystemPrompt 内模板指令 + 角色上下文 + 人设 + 冲突处理规则）
    //   第 2 层 state-driven         状态驱动（数值状态系统当前阶段行为指令）
    //   第 3 层 narrative-agency     叙事主动性（主动推进剧情）
    //   第 4 层 expression-style     表达风格（长度引导 / 语言 / 辅助模式 / 表情 / 禁词 / humanizer / 风格规避与创意轮换）
    //   第 5 层 format               格式（对话引号 / 动作星号，已内嵌于第 1 层模板，injectDialogueFormatInstructions 守卫）
    //   第 6 层 background-knowledge 背景知识（buildFinalSystemPrompt 区域 1/2/3，最低优先级，仅供参考）
    // 【第 2 层：状态驱动】（Spec: optimize-dialogue-state-system-and-coordination / Task 9.3）
    // 请求前加载角色卡状态定义（character_state 字段）与 per-chatId 运行时状态，
    // 注入当前阶段行为指令 + 度量衡更新指令。仅 dialogue 模式（continuation 续写
    // 需与原文风格一致，不附加状态标签指令）。加载失败不阻断对话（状态系统降级为无注入）。
    // stateDefsForRound / stateRuntimeForRound 供 onComplete 闭包复用（回写链路）。
    let stateDefsForRound: CharacterStateDef[] = [];
    let stateRuntimeForRound: RuntimeState | null = null;
    let stateMaxDeltaForRound = 10;
    let stateDecayForRound: { enabled: boolean; step: number } | null = null;
    let statePrevStages: Record<string, number> | null = null;
    if (promptType === 'dialogue') {
      const stateChatId = characterInfo.characterCardName || characterInfo.characterCardId;
      try {
        const cardDefs = await characterService.getCharacterState(characterInfo.characterCardId);
        stateDefsForRound = Array.isArray(cardDefs) && cardDefs.length > 0
          ? cardDefs
          : [AFFINITY_STATE_DEF];
        stateRuntimeForRound = await characterStateService.load(stateChatId, stateDefsForRound);
        // 单轮 delta 钳制上限：全局设置 dialogueNaturalness.stateMaxDelta（默认 10）
        stateMaxDeltaForRound = useSettingStore.getState().setting?.dialogueNaturalness?.stateMaxDelta ?? 10;
        // 可选衰减（Task 12.4）：全局设置 dialogueNaturalness.stateDecay（默认关闭，步长 2）
        const decayCfg = useSettingStore.getState().setting?.dialogueNaturalness?.stateDecay;
        stateDecayForRound = decayCfg
          ? { enabled: !!decayCfg.enabled, step: typeof decayCfg.step === 'number' && decayCfg.step > 0 ? decayCfg.step : 2 }
          : null;
        // 本轮更新前各键阶段索引（Task 12.2 跨阶段世界书触发判定用）
        statePrevStages = {};
        for (const d of stateDefsForRound) {
          const v = stateRuntimeForRound?.values?.[d.key];
          if (typeof v === 'number' && Number.isFinite(v)) statePrevStages[d.key] = stageIndex(v, getScale(d));
        }
        const behaviorPrompt = buildStateBehaviorPrompt(stateRuntimeForRound, stateDefsForRound);
        if (behaviorPrompt) {
          effectiveSystemPrompt += behaviorPrompt;
        }
        effectiveSystemPrompt += buildStateUpdateInstruction(stateMaxDeltaForRound, stateDefsForRound);
        addLog(`[CharacterDialogueChat] 状态驱动层已注入（分层结构第 2 层，${stateDefsForRound.length} 个数值，maxDelta=${stateMaxDeltaForRound}）`, 'info');
        // 跨阶段世界书触发注入（Task 12.2）：上一轮数值跨阶段触发的世界书，本轮强制注入后清空
        if (stateWorldBookTriggerRef.current.length > 0) {
          try {
            const entriesByPath: Record<string, { name: string; content: string }[]> = {};
            for (const wbPath of stateWorldBookTriggerRef.current) {
              // H1：渲染层经 characterChatService.worldBook 封装走 IPC worldBook:read（禁直接 import 主进程 service）
              const wbData = await worldBookService.read(wbPath);
              if (wbData?.entries && typeof wbData.entries === 'object') {
                const entries = Object.values(wbData.entries).map((e: any) => ({
                  name: String(e?.name || e?.key || ''),
                  content: String(e?.content || ''),
                })).filter((e: { name: string; content: string }) => e.content.trim());
                if (entries.length > 0) entriesByPath[wbPath] = entries;
              }
            }
            const triggerPrompt = buildTriggeredWorldBookPrompt(entriesByPath);
            if (triggerPrompt) {
              effectiveSystemPrompt += triggerPrompt;
              addLog(`[CharacterDialogueChat] 跨阶段世界书已强制注入（${stateWorldBookTriggerRef.current.length} 条路径）`, 'info');
            }
          } catch (wbErr) {
            addLog(`[CharacterDialogueChat] 跨阶段世界书读取失败（跳过注入）: ${wbErr instanceof Error ? wbErr.message : String(wbErr)}`, 'warn');
          }
          stateWorldBookTriggerRef.current = [];
        }
      } catch (stateErr) {
        addLog(`[CharacterDialogueChat] 状态系统加载失败，本轮跳过状态注入: ${stateErr instanceof Error ? stateErr.message : String(stateErr)}`, 'warn');
      }
    }

    // 【第 3 层：叙事主动性】（根因 R2 修复：原管线无任何主动推进指令，剧情完全依赖用户引导）
    {
      const charName = characterInfo.characterCardName || 'Character';
      effectiveSystemPrompt += buildNarrativeAgencyPrompt(charName);
      addLog('[CharacterDialogueChat] 叙事主动性层已注入（分层结构第 3 层）', 'info');
    }

    // Spec: fix-ai-response-length-degradation / Task 3.4 + Task 4.2
    // 注入回复长度引导约束：读取 customParameters.min_response_chars（默认 300），
    // 并基于 responseLengthHistoryRef 判定是否启用强化模式（连续 3 轮短回复时 strengthenLength=true）。
    // buildLengthGuidancePrompt 在 minResponseChars<=0 时返回空串，此处二次守护避免无意义拼接。
    const minResponseChars = characterConfig?.customParameters?.min_response_chars ?? 300;
    const strengthenLength = shouldStrengthenLength(responseLengthHistoryRef.current, minResponseChars);
    if (minResponseChars > 0) {
      const charName = characterInfo.characterCardName || 'Character';
      effectiveSystemPrompt += buildLengthGuidancePrompt(minResponseChars, strengthenLength, charName);
      if (strengthenLength) {
        addLog(
          `[CharacterDialogueChat] Length guidance STRENGTHENED (last 3 rounds < ${minResponseChars} chars threshold)`,
          'warn'
        );
      }
    }

    // 语言要求：默认中文（undefined 视为中文）
    const language = characterConfig?.customParameters?.language ?? 'zh';
    effectiveSystemPrompt += buildLanguagePrompt(language);

    // 辅助模式：默认关闭，显式设为 true 时开启
    const assistMode = characterConfig?.customParameters?.assist_mode === true;
    if (assistMode) {
      const charName = characterInfo.characterCardName || 'Character';
      // [2026-12-07] 传入用户名：选项必须以用户第一人称书写，不能变成角色台词
      effectiveSystemPrompt += buildAssistModePrompt(charName, selectedPersona?.name || DEFAULT_USER_NAME);
      addLog(`[CharacterDialogueChat] 辅助模式已开启，已注入提示词约束`, 'info');
    }

    // 表情系统（Spec: add-character-expression-system / Task 9.1 + 9.2）
    // 永久开启：注入 buildExpressionPrompt，要求 AI 在回复末尾输出 <<<EXPRESSION>>>key<<<END_EXPRESSION>>>
    // 解析后写入 ChatMessage.emotion 并驱动表情立绘渲染。
    // 注意：useExpressionStore 不能作为 React hook 在本函数内调用（非组件上下文），
    // 使用 .getState() 命令式读取 store（Zustand 原生支持）。
    {
      const charName = characterInfo.characterCardName || 'Character';
      const availableEmotionKeys = useExpressionStore.getState().getAvailableEmotionKeys();
      effectiveSystemPrompt += buildExpressionPrompt(charName, availableEmotionKeys);
      addLog(`[CharacterDialogueChat] 表情提示词已注入（${availableEmotionKeys.length} 个可用情绪键）`, 'info');
    }

    // ========== 禁词线上接线（Spec: enforce-forbidden-words-and-dialogue-naturalness / Task 1） ==========
    // 根因修复：ForbiddenWordsPromptProvider 只注册在休眠 pipeline（hooks.new 未接线），
    // 线上路径此前从未注入 forbiddenWords——用户配置的内容约束形同虚设。
    // 此处直接复用其纯函数 buildForbiddenWordsPrompt（含锚点防重复守卫语义：已含则跳过）。
    // 覆盖 dialogue / continuation（user-reply 在 generateUserReply 内单独注入）。
    let forbiddenWordsConfig: ForbiddenWordsConfig | undefined;
    {
      const fwConfig = useSettingStore.getState().setting?.forbiddenWords;
      if (fwConfig?.enabled && fwConfig.categories.length > 0) {
        const fwPrompt = buildForbiddenWordsPrompt(fwConfig);
        if (fwPrompt && !effectiveSystemPrompt.includes('Forbidden Word List (Strict Constraints)')) {
          effectiveSystemPrompt += '\n\n' + fwPrompt;
          addLog(`[ForbiddenWords] 已注入 ${fwConfig.categories.length} 个类别（线上路径接线修复）`, 'info');
        }
        forbiddenWordsConfig = fwConfig;
      }
    }

    // ========== 对话去AI味词表注入（Spec: enforce-forbidden-words-and-dialogue-naturalness / Task 5） ==========
    // 仅 dialogue 模式：continuation 需与已有内容风格一致（与防重复层同样的模式限定）。
    // RP 词表 + 完整 27 模式指南（完整接入不简写），开关 AppSetting.dialogueNaturalness.deAiEnabled（默认开）。
    if (promptType === 'dialogue') {
      const deAiEnabled = useSettingStore.getState().setting?.dialogueNaturalness?.deAiEnabled !== false;
      const promptBeforeDialogueRules = effectiveSystemPrompt.length;
      effectiveSystemPrompt = withHumanizerDialogueRules(effectiveSystemPrompt, deAiEnabled);
      if (effectiveSystemPrompt.length > promptBeforeDialogueRules) {
        addLog(`[CharacterDialogueChat] 对话去AI味词表已注入（+${effectiveSystemPrompt.length - promptBeforeDialogueRules} 字符，开关=${deAiEnabled ? '开' : '关'}）`, 'info');
      }
    }

    // ========== 防重复提示词层（Spec: reduce-dialogue-ai-flavor-and-repetition / Phase 3） ==========
    // 仅 dialogue 模式注入：continuation（续写）需与原文风格一致，注入规避/轮换指令反而有害。
    // 两道防线均为纯提示词层（无额外生成成本）：
    // 1. 风格指纹规避：最近 N 条 assistant 回复出现句式重复信号时注入描述性规避指令
    // 2. 创意轮换：按 seed（末条用户消息哈希 + 重试次数）轮换注入表达策略建议，
    //    重试时 seed 变化自动换策略，避免坏指令重复
    if (promptType === 'dialogue') {
      const recentAssistantReplies = messagesToSend
        .filter(m => m.role === 'assistant' && m.content)
        .slice(-STYLE_FINGERPRINT_WINDOW)
        .map(m => m.content);

      if (recentAssistantReplies.length >= 3) {
        const fingerprint = extractStyleFingerprint(recentAssistantReplies);
        const avoidancePrompt = buildStyleAvoidancePrompt(fingerprint);
        if (avoidancePrompt) {
          effectiveSystemPrompt += avoidancePrompt;
          addLog(
            `[CharacterDialogueChat] 风格规避指令已注入（基于最近 ${recentAssistantReplies.length} 条回复指纹）`,
            'info'
          );
        }
      }

      const lastUserMessage = [...messagesToSend].reverse().find(m => m.role === 'user')?.content || '';
      const rotationSeed = hashString(lastUserMessage) + (dedupConfig?.retryCount ?? 0) * 97;
      effectiveSystemPrompt += buildCreativeRotationPrompt(rotationSeed);
    }

    // ========== 随机点数鉴定（主进程公平随机数 → 系统提示一行） ==========
    // 仅 dialogue 模式：优先消费 /roll 手动掷出的点数（只生效一次），否则每条用户消息自动掷一次 1-100 点数。
    // continuation（续写）不注入，避免续写片段出现新的判定指令。
    if (promptType === 'dialogue') {
      // 先取出并清除暂存的手动点数，保证它只作用于紧接着的这一条消息
      const manualRoll = pendingManualRollRef.current;
      if (manualRoll !== null) pendingManualRollRef.current = null;
      try {
        let rollValue: number | null = null;
        if (manualRoll !== null) {
          rollValue = manualRoll;
          addLog(`[RandomCheck] 使用手动点数=${manualRoll}`, 'info');
        } else {
          const res = await checkService.roll();
          if (res.success && typeof res.value === 'number') {
            rollValue = res.value;
            addLog(`[RandomCheck] 本回合判定点数=${res.value}`, 'info');
          } else {
            addLog(`[RandomCheck] 生成随机数失败，本轮不做概率判定: ${res.error ?? '点数缺失'}`, 'warn');
          }
        }
        if (rollValue !== null) {
          effectiveSystemPrompt += '\n\n' + buildRandomCheckPrompt(rollValue);
        }
      } catch (error) {
        addLog(`[RandomCheck] 生成随机数异常，本轮不做概率判定: ${error instanceof Error ? error.message : String(error)}`, 'warn');
      }
    }

    // 结构化指令区闭合标签（Spec: propose-unified-prompt-structure-format / 阶段 4）
    effectiveSystemPrompt += '\n</instructions>';

    // [2026-12-05] 台词收尾硬约束放在 system 最末尾：
    // 覆盖去 AI 味 #30 正例"多收一张门票吗？"与状态描述"经常使用询问句"的叠加影响。
    effectiveSystemPrompt += DIALOGUE_ENDING_GUARD;

    // Spec: refactor-memory-table-to-narrative-timeline —— 末尾提醒
    // 原因（2026-12-04 日志取证）：写入协议位于 system 中部，模型把 <memoryEdit> 排到了
    // STATE_UPDATE/SUGGESTED_OPTIONS 之后，回复被 max_tokens 截断，记忆标签从未输出。
    if (memoryModeRef.current === 'narrative' && memoryTableAutoOrganizeRef.current) {
      effectiveSystemPrompt += '\n\n【记忆写入顺序（最后提醒）】正文写完后，先输出 <memoryEdit>{"events":[...]}</memoryEdit>，再输出状态更新、推荐选项、表情等系统标签；不要把 <memoryEdit> 放在它们之后。';
    }

    // Debug: 显示提示词末尾（背景知识注入位置）
    const promptTail = effectiveSystemPrompt.substring(Math.max(0, effectiveSystemPrompt.length - 500));
    addLog(`[CharacterDialogueChat] System prompt length: ${effectiveSystemPrompt.length}, tail: ...${promptTail}`, 'info');
    console.log('[DEBUG-FLOW] Step C: buildCompleteSystemPrompt done, length:', effectiveSystemPrompt.length);

    addLog('[CharacterDialogueChat] 提示词构建完成，开始 Token 管理', 'info');
    console.log('[DEBUG-FLOW] Step D: Starting token management');

    // ========== Token管理与上下文截断 ==========
    const tokenManagementEnabled = characterConfig?.tokenManagementEnabled ?? false;
    const truncationConfig: TruncationConfig = {
      enabled: tokenManagementEnabled,
      maxContextTokens: characterConfig?.maxContextTokens ?? 256000,
      reservedForResponse: characterConfig?.reservedForResponse ?? 4096,
      minMessagesToKeep: characterConfig?.minMessagesToKeep ?? 3,
      maxMessagesToKeep: characterConfig?.maxMessagesToKeep ?? 60,
    };

    let messagesToUse = messagesToSend;

    if (tokenManagementEnabled) {
      // 预热精确 Token 计数缓存（批量 IPC 一次拉取，避免 ContextTruncator 内部逐条 IPC）。
      // 之后同步 countSystemPromptTokens / ContextTruncator.truncateMessages 全部命中缓存，
      // 走 cl100k_base 精确路径；IPC 失败时缓存为空，自动回退字节估算。
      try {
        await Promise.all([
          TokenCounter.precountMessages(messagesToSend),
          TokenCounter.precountSystemPrompt(effectiveSystemPrompt),
        ]);
      } catch (err) {
        console.warn('[TokenManagement] precount failed, falling back to byte estimation:', err);
      }

      const systemPromptTokens = TokenCounter.countSystemPromptTokens(effectiveSystemPrompt);

      // 角色深度锚定（depth_prompt）消息构建（Spec: optimize-chat-ai-intelligence / Task 4.4）
      // 借鉴 SillyTavern `data.extensions.depth_prompt` 机制：当裁剪后对话历史 token > 50% 阈值时，
      // 在 depth=4 位置注入角色精简摘要 system 消息，防止长上下文截断后角色性格漂移。
      // characterInfo 字段映射：characterCardName → name，personality → personality，characterCardContent → description
      //
      // ⚠️ [2026-10-25] 已知失效（Spec: optimize-example-dialogue-character-consistency / Task 4.1）：
      // ContextTruncator 注入的这条锚定消息 role='system'，而 ChatEngine.sanitizeChatHistory（ChatEngine.ts
      // `if (msg.role === 'system') continue`）会无条件剔除全部 system 历史消息 —— 该 depth=4 锚定
      // 实际从未送达模型。本次示例画像不依赖此载体（改用系统提示 + 最后一条 user 消息副本），
      // 此处保留调用与既有测试不动，待后续单独修复 sanitize 策略时再处理。
      const roleAnchorMessage = buildRoleAnchorMessage(
        {
          name: characterInfo.characterCardName,
          personality: characterInfo.personality,
          description: characterInfo.characterCardContent,
        },
        selectedPersona?.name || 'User'
      );

      const truncatedMessages = ContextTruncator.truncateMessages(
        messagesToSend,
        systemPromptTokens,
        truncationConfig,
        undefined, // requiredItems：使用默认必填项（含 roleAnchor=0 占位，ContextTruncator 内部按需注入真实 token）
        roleAnchorMessage
      );

      const truncationAnalysis = ContextTruncator.analyzeTruncation(
        messagesToSend,
        truncatedMessages,
        systemPromptTokens,
        truncationConfig
      );

      // 检测 roleAnchor 是否实际注入（depth=4 位置存在 system 消息即视为注入）
      const hasRoleAnchor = truncatedMessages.some(
        m => m.role === 'system' && typeof m.content === 'string' && m.content.startsWith('[角色锚定]')
      );
      if (hasRoleAnchor) {
        addLog(
          `[TokenManagement] Role anchor injected at depth=4 (long conversation detected): ` +
          `${truncatedMessages.length} messages after truncation`,
          'info'
        );
      }

      if (truncationAnalysis.wasTruncated) {
        addLog(
          `[TokenManagement] Context truncated: ${truncationAnalysis.originalCount} -> ${truncationAnalysis.truncatedCount} messages, ` +
          `tokens: ${truncationAnalysis.originalTokens} -> ${truncationAnalysis.truncatedTokens} ` +
          `(system: ${systemPromptTokens}, budget: ${truncationConfig.maxContextTokens})`,
          'warn'
        );
      } else {
        addLog(
          `[TokenManagement] Context within budget: ${truncatedMessages.length} messages, ` +
          `${truncationAnalysis.truncatedTokens} tokens (system: ${systemPromptTokens}, budget: ${truncationConfig.maxContextTokens})`,
          'info'
        );
      }

      // 上下文窗口守卫：dispatch token 用量（Spec: optimize-agent-interaction-from-openclaw / M3-Task11）
      dispatch({
        type: 'SET_TOKEN_USAGE',
        usage: {
          used: truncationAnalysis.truncatedTokens,
          total: truncationConfig.maxContextTokens,
        },
      });

      messagesToUse = truncatedMessages;
    } else {
      // 🐛 Bug修复（重点，2026-07-26）：TokenManagement 关闭时的安全网。
      // 原实现直接发送所有消息，长对话会耗尽模型上下文窗口（如 32K），
      // 导致 finish_reason=length 截断。此处增加消息数量软限制：
      // 超过 maxMessagesToKeep（默认 60）时，仅保留最近 N 条，防止上下文溢出。
      const maxMsgs = characterConfig?.maxMessagesToKeep ?? 60;
      if (messagesToSend.length > maxMsgs) {
        messagesToUse = messagesToSend.slice(-maxMsgs);
        // 确保以 user 消息开头（丢弃开头的 assistant 消息）
        if (messagesToUse.length > 0 && messagesToUse[0].role === 'assistant') {
          messagesToUse = messagesToUse.slice(1);
        }
        addLog(
          `[TokenManagement] Token management disabled but message count (${messagesToSend.length}) exceeds safety limit (${maxMsgs}). ` +
          `Auto-truncated to last ${messagesToUse.length} messages to prevent context window exhaustion.`,
          'warn'
        );
      } else {
        addLog(`[TokenManagement] Token management disabled, sending all ${messagesToSend.length} messages`, 'info');
      }
    }

    console.log('[DEBUG-FLOW] Step D: Token management done, messagesToUse count:', messagesToUse.length);
    console.log('[DEBUG-FLOW] Step E: Creating engine');

    const engine = ChatEngineFactory.getInstance().getOrCreateDefaultEngine(engineConfigWithParams);

    console.log('[DEBUG-FLOW] Step E: Engine created, calling sendMessage');

    engine.onStream((chunk, isDone) => {
      if (chunk) {
        // 【2026-11-02 修复】收到流式增量即重置空闲超时，避免长回复被固定总时长误杀
        armStreamTimeout();
        streamContentRef.current += chunk;
        const currentContent = streamContentRef.current;

        const streamState = stateRef.current;
        const targetMsg = streamState.messages.find(m => m.id === targetMessageId);
        if (!targetMsg) return;

        const expectedPrefix = initialContentRef.current;
        if (currentContent !== expectedPrefix && !currentContent.startsWith(expectedPrefix)) {
          addLog(`[CharacterDialogueChat] Content validation warning: content mismatch detected`, 'warn');
        }

        // 【Phase 2 / M8】节流：50ms 批量 dispatch，取代每 token 一次 dispatch
        scheduleStreamFlush();
      } else if (isDone) {
        // 流结束信号：立即冲刷最后一批内容并清理超时定时器
        clearStreamTimeout();
        flushStreamNow();
      }
    });

    // 思考增量通道（Spec: reasoning-content-display-for-llamacpp / Task 2）。
    // llama-server --reasoning on/auto 等推理后端先推 delta.reasoning_content（思考期）
    // 再推 delta.content（正文期）。按 think_tag_mode 决定去留：
    //   - 'strip'（默认）：不 dispatch、不存储（对齐"移除"语义）
    //   - 'strip_render'：dispatch 更新 message.reasoning（存储保留，渲染层不显示）
    //   - 'fold'：dispatch + 气泡折叠块实时展示
    // chunk 为本批次增量（与 onStream 的 chunk 语义一致），hooks 侧累积为全文。
    const reasoningThinkMode = deriveThinkTagMode(characterConfig?.customParameters);
    engine.onReasoning((chunk: string) => {
      if (!chunk || reasoningThinkMode === 'strip') return;
      streamReasoningRef.current += chunk;
      dispatch({ type: 'STREAM_REASONING', targetMessageId, reasoning: streamReasoningRef.current });
    });

    engine.onComplete(async (response: AIResponse) => {
      console.log('[DEBUG-COMPLETE] === engine.onComplete called ===');
      console.log('[DEBUG-COMPLETE] response?.content length:', response?.content?.length || 0);
      console.log('[DEBUG-COMPLETE] response?.content contains tableEdit:', response?.content?.includes('tableEdit') || false);
      console.log('[DEBUG-COMPLETE] streamContentRef.current length:', streamContentRef.current?.length || 0);
      clearStreamTimeout();
      flushStreamNow(); // 【Phase 2 / M8】完成前冲刷，确保空回复检测读到最新内容
      const accumulatedContent = streamContentRef.current;
      const serverContent = response?.content || '';
      const hasInitialContent = initialContentRef.current.length > 0;

      let finalContent: string;

      if (hasInitialContent) {
        if (accumulatedContent.length > initialContentRef.current.length) {
          finalContent = accumulatedContent;
          addLog(`[CharacterDialogueChat] Continue: preserved ${initialContentRef.current.length} chars, added ${accumulatedContent.length - initialContentRef.current.length} chars`, 'info');
        } else if (serverContent.length > 0) {
          finalContent = initialContentRef.current + serverContent;
          addLog(`[CharacterDialogueChat] Continue: used initial content + server response fallback`, 'info');
        } else {
          finalContent = initialContentRef.current;
          addLog(`[CharacterDialogueChat] Continue: no new content received, keeping original`, 'warn');
        }
      } else {
        finalContent = serverContent || accumulatedContent;
      }

      if (!finalContent) {
        const emptyState = stateRef.current;
        const emptyMsg = emptyState.messages.find(m => m.id === targetMessageId);
        dispatch({ type: 'STREAM_ERROR', targetMessageId, content: emptyMsg?.content || 'AI returned empty response', error: null });
        message.warning('AI returned empty response');
        return;
      }

      // ===== 上下文窗口耗尽检测（finish_reason=length） =====
      // 当 AI 因上下文窗口耗尽或 max_tokens 达到上限被截断时，finish_reason="length"。
      // 此时输出内容不完整，需告知用户并提示启用 TokenManagement 裁剪历史。
      const finishReason = response?.finishReason || 'stop';
      if (finishReason === 'length') {
        const tokenMgmtEnabled = characterConfig?.tokenManagementEnabled === true;
        const hint = tokenMgmtEnabled
          ? '已启用上下文管理但仍被截断，请尝试增大 maxContextTokens 或减小 maxMessagesToKeep'
          : '建议在右侧面板启用「Token 管理」以自动裁剪历史对话，为 AI 输出预留足够空间';
        addLog(`[CharacterDialogueChat] AI 回复被截断（finish_reason=length），上下文窗口或 max_tokens 耗尽。${hint}`, 'warn');
        message.warning({
          content: `AI 回复被截断（达到长度上限）。${hint}`,
          duration: 8,
        });
      }

      // ===== Think 标签后处理（Spec: handle-think-tags-overflow） =====
      // 针对 deepseek3.2 等老模型返回的 think、thinking、thought 推理标签，
      // 在写入存储 / RAG / 回传上下文前剥离其内容。默认开启（undefined 视为开启），
      // 显式设为 false 时跳过剥离（渲染层仍由 processMessage 兜底剥离）。
      // 注意：流式 onStream 阶段不剥离，避免未闭合标签误删后续正文。
      // 【重点标记】修复：记录 thinkTagsStripped 标志，供后续内容保护检查跳过此场景，
      // 否则剥离后 displayContent 变短会触发内容保护检查导致状态不更新、UI 卡死。
      let thinkTagsStripped = false;
      let optionsStripped = false;
      if (deriveThinkTagMode(characterConfig?.customParameters) === 'strip') {
        const beforeStripLen = finalContent.length;
        finalContent = stripThinkingTags(finalContent);
        if (finalContent.length !== beforeStripLen) {
          thinkTagsStripped = true;
          addLog(`[CharacterDialogueChat] think 标签已剥离，原始长度: ${beforeStripLen}, 剥离后: ${finalContent.length}`, 'info');
        }
      }

      // ============================================================
      // 【思考模型标签定性诊断 + 单次补发 - Spec: fix-dialogue-worldbook-association-and-tag-output / Task 4】
      // ============================================================
      // 定性判据：正文完全不含 EXPRESSION/OPTIONS 关键字 → 模型未生成标签；
      // 含关键字但后续解析失败 → 解析问题（由解析段的诊断日志定位，不在此处理）。
      // - finish_reason=length → 标签位于输出末尾最先被截断，仅告警不补发（补发同样截断）
      // - finish_reason=stop   → 思考模型（qwen3.8-next-flash 等）常发：格式指令被
      //   思维链"吸收"后正文直接 stop。自动发起【一次】标签补发请求（短提示词 +
      //   请求级关闭思考 chat_template_kwargs.enable_thinking=false，防补发再次被
      //   思维链吸收），成功后将标签行追加至正文，由下方现有解析器正常解析。
      //   补发失败/仍无标签 → warn 保持现状，不循环重试。
      {
        const assistModeNow = characterConfig?.customParameters?.assist_mode === true;
        const contentUpper = finalContent.toUpperCase();
        // 【debug: dialogue-state-tag-loss】STATE_UPDATE 与表情/选项同等纳入补发检测——
        //   真实日志（ai-service_20261019_154224.log）证明主回复可能 0 标签（finish=stop），
        //   原补发只救表情+选项、漏状态更新标签，导致数值系统每轮停摆。此处把状态标签补进兜底集合。
        const stateDrivenNow = promptType === 'dialogue' && stateDefsForRound.length > 0;
        const missingStateUpdate = stateDrivenNow && !contentUpper.includes('STATE_UPDATE');
        const missingExpression = !contentUpper.includes('EXPRESSION');
        const missingOptions = assistModeNow && !contentUpper.includes('OPTIONS');
        if (missingExpression || missingOptions || missingStateUpdate) {
          if (finishReason === 'length') {
            addLog('[CharacterDialogueChat] 标签缺失定性：输出预算截断（finish_reason=length）导致标签丢失，不发起补发。建议提升 max_tokens 或请求级关闭思考', 'warn');
          } else {
            addLog(`[CharacterDialogueChat] 标签缺失定性：模型未生成（缺表情=${missingExpression}, 缺选项=${missingOptions}, 缺状态=${missingStateUpdate}），发起一次标签补发`, 'warn');
            try {
              const availableEmotionKeys = useExpressionStore.getState().getAvailableEmotionKeys();
              const contentTail = finalContent.substring(Math.max(0, finalContent.length - 400));
              const repairUserParts: string[] = [
                '以下是一段 AI 回复的结尾，它缺少系统要求的标签。请只输出标签行，不要输出任何正文、解释或其他文字：',
                '',
              ];
              // 按 STATE_UPDATE → 选项 → 表情 的末尾顺序编号，与【系统提醒】声明的标签集合对齐
              let repairStep = 1;
              if (missingStateUpdate) {
                const stateLabels = stateDefsForRound.map(d => `${d.label}(${d.key})`).join('、');
                repairUserParts.push(
                  `${repairStep++}. 必须输出状态更新标签：<<<STATE_UPDATE>>>键名:增减值;键名:增减值<<<END_STATE_UPDATE>>>`,
                  `   可调整的键：${stateLabels}（本轮剧情无实质影响的键值输出 none）`,
                );
              }
              if (missingOptions) {
                repairUserParts.push(
                  `${repairStep++}. 必须输出选项块：<<<SUGGESTED_OPTIONS>>> 换行 3 个选项（每行一个，必须以用户第一人称写，不能替角色说话） 换行 <<<END_OPTIONS>>>`,
                );
              }
              if (missingExpression) {
                repairUserParts.push(
                  `${repairStep++}. 必须输出表情标签：<<<EXPRESSION>>>情绪键名<<<END_EXPRESSION>>>`,
                  `   情绪键名必须从中选择：${availableEmotionKeys.join(', ')}（情绪中性时用 neutral）`,
                );
              }
              repairUserParts.push('', '--- 回复结尾 ---', contentTail);
              // 补发配置：复制引擎参数并请求级关闭思考（嵌套 chat_template_kwargs 协议，
              // 由 ChatEngine 的 thinking_mode 注入机制实现），避免补发内容再次被思维链吸收
              const repairConfig: AIEngineConfig = { ...engineConfigWithParams, thinking_mode: 'off' };
              const repairEngine = new ChatEngine();
              const repairText = await new Promise<string | null>((resolve) => {
                let settled = false;
                const done = (v: string | null) => { if (!settled) { settled = true; resolve(v); } };
                repairEngine.onError(() => done(null));
                repairEngine.onComplete((resp: AIResponse) => done(resp?.content || ''));
                // 30s 超时兜底，防止补发挂起阻塞消息后处理
                setTimeout(() => done(null), 30000);
                repairEngine.sendMessage(
                  [{ id: `tag-repair-${Date.now()}`, role: 'user' as const, content: repairUserParts.join('\n'), timestamp: Date.now() }],
                  '你是格式修复助手。只输出要求的标签行，不要输出任何解释、正文或其他文字。',
                  repairConfig
                ).catch(() => done(null));
              });
              const repairUpper = (repairText || '').toUpperCase();
              const repairedState = missingStateUpdate && repairUpper.includes('STATE_UPDATE');
              const repairedOptions = missingOptions && repairUpper.includes('OPTIONS');
              const repairedExpression = missingExpression && repairUpper.includes('EXPRESSION');
              if (repairText && (repairedState || repairedOptions || repairedExpression)) {
                finalContent = `${finalContent}\n\n${repairText.trim()}`;
                addLog(`[CharacterDialogueChat] 标签补发成功（状态=${repairedState}, 选项=${repairedOptions}, 表情=${repairedExpression}，${repairText.trim().length} chars），已追加至正文交由解析器处理`, 'info');
              } else {
                addLog(`[CharacterDialogueChat] 标签补发失败或仍缺标签（需补: 状态=${missingStateUpdate}, 选项=${missingOptions}, 表情=${missingExpression}），保持现状（不循环重试）`, 'warn');
              }
            } catch (repairErr) {
              addLog(`[CharacterDialogueChat] 标签补发异常: ${repairErr instanceof Error ? repairErr.message : 'Unknown error'}`, 'warn');
            }
          }
        }
      }

      // ===== 标签效果统一执行：选项 → 表情 → 状态（Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 6） =====
      // 原三处手写"解析标签 → 剥离 → 应用/落库"收敛为 TagEffect + runTagEffects（见 tagEffects.ts）。
      // 注册顺序与迁移前一致（options → expression → state），逐层剥离，前一 effect 的 cleanedContent 作为后一输入。
      //   - optionsEffect：仅辅助模式开启时注册（原 if (assistModeEnabled) 门控）
      //   - expressionEffect：表情系统永久开启，始终注册（原无条件块）
      //   - stateEffect：仅 dialogue 轮且存在状态定义时注册（原 if (promptType==='dialogue' && stateDefsForRound.length>0) 门控）
      // 跨标签污染守卫已内建于 parseExpressionFromContent / parseStateUpdateTag，复用原解析器即保留。
      // 剥离标志 optionsStripped/emotionStripped/stateTagStripped 由 runTagEffects 汇总，供下方内容保护检查跳过。
      // suggestedOptions/parsedEmotion 经 applyOptions/applyExpression 回写，供消息更新与持久化。
      // 下方 tableEdit（8 种正则 + 异步整理）较复杂，暂不迁移，作为后续 TagEffect 扩展点。
      let suggestedOptions: string[] = [];
      let parsedEmotion: string | null = null;
      let emotionStripped = false;
      let stateTagStripped = false;
      const assistModeEnabled = characterConfig?.customParameters?.assist_mode === true;
      const tagEffectsList: TagEffect<any>[] = [];
      if (assistModeEnabled) tagEffectsList.push(optionsEffect);
      tagEffectsList.push(expressionEffect);
      if (promptType === 'dialogue' && stateDefsForRound.length > 0) tagEffectsList.push(stateEffect);
      const { cleanedContent, strippedFlags } = await runTagEffects(finalContent, tagEffectsList, {
        chatId: characterInfo.characterCardName || characterInfo.characterCardId,
        addLog,
        stateDefs: stateDefsForRound,
        stateMaxDelta: stateMaxDeltaForRound,
        stateDecay: stateDecayForRound,
        statePrevValues: stateRuntimeForRound?.values,
        characterStateUpdate: (cid, defs, deltas, maxDelta, decay) =>
          characterStateService.update(cid, defs, deltas, maxDelta, decay),
        onStateApplied: (_prevValues, newValues) => {
          // [2026-10-20] 每轮 AI 状态更新落库后通知 StatePanel 实时刷新
          dispatchStateUpdated(characterInfo.characterCardName || characterInfo.characterCardId);
          // 跨阶段世界书触发（Task 12.2）：本轮数值跨阶段且配置了关联世界书 → 记录路径，下一轮强制注入
          if (statePrevStages) {
            const triggerPaths = triggeredWorldBookPaths(
              stateDefsForRound,
              stateRuntimeForRound?.values ?? {},
              newValues
            );
            if (triggerPaths.length > 0) {
              stateWorldBookTriggerRef.current = triggerPaths;
              addLog(`[CharacterDialogueChat] 状态跨阶段触发世界书（${triggerPaths.length} 条），下轮强制注入: ${triggerPaths.join(', ')}`, 'info');
            }
          }
        },
        applyExpression: (emotion) => { parsedEmotion = emotion; },
        applyOptions: (options) => { suggestedOptions = options; },
      });
      finalContent = cleanedContent;
      optionsStripped = strippedFlags.includes('options');
      emotionStripped = strippedFlags.includes('emotion');
      stateTagStripped = strippedFlags.includes('stateTag');
      // 【重点标记 - 反复修复】诊断日志：未匹配到情绪标记时输出末尾 300 字 + 是否含 EXPRESSION 字样，
      // 用于区分"AI 未生成标记"与"生成了标记但正则未匹配"两种场景（迁移前位于表情块内，现迁移至此）。
      if (parsedEmotion === null) {
        const tailContent = finalContent.substring(Math.max(0, finalContent.length - 300));
        const hasExpressionKeyword = finalContent.includes('EXPRESSION') || finalContent.includes('expression');
        addLog(
          `[CharacterDialogueChat] 未匹配到情绪标记，回退默认表情。` +
          `含 EXPRESSION 关键字: ${hasExpressionKeyword}，回复末尾 300 字: ${JSON.stringify(tailContent)}`,
          'warn'
        );
        console.warn('[ExpressionParse] 未匹配到情绪标记。末尾 300 字:', JSON.stringify(tailContent));
      }

      // ===== 异步整理模式：检测并执行tableEdit命令（保留原始内容，HTML注释对用户不可见） =====
      let displayContent = finalContent;
      let hasAsyncCommands = false;

      console.log('[DEBUG-ASYNC-ORG] memoryTableAutoOrganizeRef.current:', memoryTableAutoOrganizeRef.current);
      console.log('[DEBUG-ASYNC-ORG] memoryTableOrganizeModeRef.current:', memoryTableOrganizeModeRef.current);
      console.log('[DEBUG-ASYNC-ORG] characterConfig?.memoryTableAutoOrganize:', characterConfig?.memoryTableAutoOrganize);
      console.log('[DEBUG-ASYNC-ORG] characterConfig?.memoryTableOrganizeMode:', characterConfig?.memoryTableOrganizeMode);
      console.log('[DEBUG-ASYNC-ORG] Condition check:', memoryTableAutoOrganizeRef.current && memoryTableOrganizeModeRef.current === 'async');

      const memoryTurn = contextMessages.filter(m => m.role === 'user').length;
      // Spec: refactor-memory-table-to-narrative-timeline —— narrative 模式 sync/async 均随回复内联写入
      const narrativeAsync = memoryModeRef.current === 'narrative' && memoryTableAutoOrganizeRef.current;

      if (narrativeAsync) {
        // Spec: refactor-memory-table-to-narrative-timeline / Task 4 —— 叙事记忆异步写入
        const memMatch = finalContent.match(/<memoryEdit[^>]*>([\s\S]*?)<\/memoryEdit>/i);
        const memoryChatId = characterInfo.characterCardName || characterInfo.characterCardId;
        const level = memoryWriteLevelRef.current;

        if (!memMatch) {
          // 兜底：模型没按协议输出（常见于小模型/回复被截断）时，用正文前 80 字记一条低优先级事件，
          // 保证「勾选自动记录后一定有内容」；重要性 0，压缩时最先被并入摘要。
          const fallbackText = finalContent
            .replace(/\s+/g, ' ')
            .replace(/^[*"'“「]+|[*"'”」]+$/g, '')
            .trim();
          if (fallbackText.length >= 10) {
            const summary = `本轮：${fallbackText.slice(0, 80)}`;
            addLog('[NarrativeMemory] 未检测到 <memoryEdit>，写入本地兜底事件（正文前 80 字）', 'warn');
            void (async () => {
              try {
                const res = await memoryService.narrative.ingest(
                  memoryChatId,
                  memoryTurn,
                  JSON.stringify({ events: [{ summary, importance: 0 }] }),
                  'lite',
                  { compactEveryTurns: memoryCompactEveryTurnsRef.current }
                );
                addLog(
                  `[NarrativeMemory] 兜底事件写入: success=${res.success}, inserted=${res.insertedEvents}, skipped=${res.skipped}`,
                  res.success ? 'info' : 'warn'
                );
              } catch (error) {
                addLog(
                  `[NarrativeMemory] 兜底事件写入异常: ${error instanceof Error ? error.message : String(error)}`,
                  'error'
                );
              }
            })();
          } else {
            addLog('[NarrativeMemory] 未检测到 <memoryEdit> 且正文过短，跳过写入', 'info');
          }
        } else {
          hasAsyncCommands = true;
          displayContent = finalContent
            .replace(/<memoryEdit[^>]*>[\s\S]*?<\/memoryEdit>/gi, '')
            .replace(/\n{3,}/g, '\n\n')
            .replace(/\s+$/g, '')
            .trim();

          const payloadText = memMatch[1];
          addLog(
            `[NarrativeMemory] 检测到 <memoryEdit>，异步写入: chatId=${memoryChatId}, turn=${memoryTurn}, level=${level}`,
            'info'
          );

          void (async () => {
            try {
              const res = await memoryService.narrative.ingest(memoryChatId, memoryTurn, payloadText, level, {
                compactEveryTurns: memoryCompactEveryTurnsRef.current,
              });
              if (res.success) {
                addLog(
                  `[NarrativeMemory] 异步写入成功: events+${res.insertedEvents}, facts+${res.upsertedFacts}, skipped=${res.skipped}, total=${res.stats?.events ?? '?'}`,
                  'info'
                );
              } else {
                addLog(`[NarrativeMemory] 异步写入失败: ${res.errors?.join('; ') || '未知错误'}`, 'warn');
              }
            } catch (error) {
              addLog(
                `[NarrativeMemory] 异步写入异常: ${error instanceof Error ? error.message : String(error)}`,
                'error'
              );
            }
          })();
        }
      } else if (memoryTableAutoOrganizeRef.current && memoryTableOrganizeModeRef.current === 'async') {
        addLog('[CharacterDialogueChat] 进入异步整理模式，开始检测tableEdit标签...', 'info');
        console.log('[DEBUG-ASYNC-ORG] 进入异步整理模式分支');

        // 多种正则模式按优先级匹配，兼容AI可能的变体输出
        const tableEditPatterns = [
          { regex: /<!--\s*<tableEdit>([\s\S]*?)<\/tableEdit>\s*-->/gi, name: '标准格式(HTML注释+标签)' },
          { regex: /<tableEdit>([\s\S]*?)<\/tableEdit>/gi, name: '无注释格式(纯标签)' },
          { regex: /<!--\s*tableEdit\s*-->([\s\S]*?)<!--\s*\/tableEdit\s*-->/gi, name: '注释分隔格式' },
          // 松散/变体格式：兼容AI可能产出的各种格式
          { regex: /<\s*tableEdit\s*>([\s\S]*?)<\s*\/\s*tableEdit\s*>/gi, name: '松散标签格式(含空格)' },
          { regex: /\[tableEdit\]\s*([\s\S]*?)\s*\[\/tableEdit\]/gi, name: '方括号标记格式' },
          { regex: /【tableEdit】\s*([\s\S]*?)\s*【\/tableEdit】/gi, name: '中文方括号标记格式' },
          { regex: /tableEdit\s*[:：]\s*([\s\S]*)$/gi, name: '纯文本前缀格式(tableEdit:)' },
          { regex: /命令\s*[:：]\s*([\s\S]*)$/gi, name: '纯文本前缀格式(命令：)' },
        ];

        let match: RegExpExecArray | null = null;
        let matchedPatternName = '';
        for (const pattern of tableEditPatterns) {
          pattern.regex.lastIndex = 0;
          const m = pattern.regex.exec(finalContent);
          if (m) {
            match = m;
            matchedPatternName = pattern.name;
            break;
          }
        }

        if (match) {
          addLog(`[CharacterDialogueChat] 正则匹配成功 [${matchedPatternName}]，匹配到的命令文本: ${match[1].substring(0, 200)}...`, 'info');
          hasAsyncCommands = true;
          const rawCommandsText = match[1];
          // 从显示内容中移除tableEdit标签（用户不可见）
          // 直接使用正则替换移除，更可靠且兼容各种格式变体
          const beforeLength = finalContent.length;
          displayContent = finalContent
            // 尝试移除所有可能存在的tableEdit标签格式
            .replace(/<!--\s*<tableEdit>[\s\S]*?<\/tableEdit>\s*-->/gi, '')
            .replace(/<tableEdit>[\s\S]*?<\/tableEdit>/gi, '')
            .replace(/<!--\s*tableEdit\s*-->[\s\S]*?<!--\s*\/tableEdit\s*-->/gi, '')
            .replace(/<\s*tableEdit\s*>[\s\S]*?<\s*\/\s*tableEdit\s*>/gi, '')  // 松散标签格式
            .replace(/\[tableEdit\][\s\S]*?\[\/tableEdit\]/gi, '')  // 方括号标记格式
            .replace(/【tableEdit】[\s\S]*?【\/tableEdit】/gi, '')  // 中文方括号标记格式
            .replace(/tableEdit\s*[:：][\s\S]*$/gi, '')  // 纯文本前缀格式(tableEdit:)
            .replace(/命令\s*[:：][\s\S]*$/gi, '')  // 纯文本前缀格式(命令：)
            // 清理残留的空行和多余空格
            .replace(/\n{3,}/g, '\n\n')
            .replace(/\s+$/g, '')
            .trim();
          
          addLog(`[CharacterDialogueChat] tableEdit标签已从显示内容移除，原始长度: ${beforeLength}, 显示长度: ${displayContent.length}, 移除长度: ${beforeLength - displayContent.length}`, 'info');

          // 检查命令内容是否为空
          if (!rawCommandsText || !rawCommandsText.trim()) {
            addLog('[CharacterDialogueChat] 匹配到tableEdit标签但命令内容为空，跳过异步整理', 'warn');
            // 注意：此处不重置 hasAsyncCommands，标签已从 displayContent 移除，
            // 需保持 isAsyncMode=true 跳过内容保护检查，避免 UI 卡死
          } else {
            // 异步解析和执行（不阻塞UI更新）
            (async () => {
              try {
                const chatId = characterInfo.characterCardName || characterInfo.characterCardId;
                if (!chatId) {
                  addLog('[CharacterDialogueChat] 异步整理失败: chatId为空', 'error');
                  return;
                }

                // 重新包装为标准格式供解析器处理
                const wrappedContent = `<tableEdit><!--\n${rawCommandsText}\n--></tableEdit>`;
                addLog(`[CharacterDialogueChat] 调用parseTableEdit, 包装后长度: ${wrappedContent.length}`, 'info');
                const parseResult = await memoryService.parseTableEdit(wrappedContent);
                addLog(`[CharacterDialogueChat] parseTableEdit结果: 成功=${parseResult.success}, 命令数=${parseResult.commands.length}, 错误数=${parseResult.errors.length}`, 'info');

                // 解析失败降级处理：记录日志，不阻塞 UI 更新
                if (!parseResult.success) {
                  addLog(`[CharacterDialogueChat] parseTableEdit 解析失败，降级处理: ${parseResult.errors.join('; ') || '未知错误'}`, 'warn');
                  if (parseResult.commands.length === 0) {
                    return; // 无有效命令，跳过执行
                  }
                }

                if (parseResult.errors.length > 0) {
                  addLog(`[CharacterDialogueChat] 解析错误详情: ${parseResult.errors.join('; ')}`, 'warn');
                }

                if (parseResult.commands.length > 0) {
                  addLog(`[CharacterDialogueChat] 解析到 ${parseResult.commands.length} 个tableEdit命令，chatId=${chatId}，开始执行...`, 'info');
                  const execResult = await memoryService.executeTableEditCommands(chatId, parseResult.commands);
                  if (execResult.success) {
                    addLog(`[CharacterDialogueChat] 异步整理完成: 成功执行 ${execResult.executed} 个命令`, 'info');

                    // 刷新表格数据，确保后续对话使用最新上下文
                    try {
                      let refreshedData = await memoryService.getTableData(chatId);
                      if (refreshedData?.data) {
                        memoryTableDataRef.current = refreshedData.data;
                        addLog('[CharacterDialogueChat] 表格数据已刷新，后续对话将使用最新上下文', 'info');
                      } else {
                        addLog('[CharacterDialogueChat] 刷新表格数据失败: getTableData 返回空数据', 'warn');
                      }
                    } catch (refreshError) {
                      const refreshErrMsg = refreshError instanceof Error ? refreshError.message : String(refreshError);
                      addLog(`[CharacterDialogueChat] 刷新表格数据失败: ${refreshErrMsg}`, 'warn');
                    }
                  } else {
                    addLog(`[CharacterDialogueChat] 异步整理有错误: ${execResult.errors?.join('; ') || '未知错误'}`, 'warn');
                  }
                } else {
                  addLog('[CharacterDialogueChat] 未解析到有效的tableEdit命令（AI可能未生成整理指令）', 'info');
                }
              } catch (error) {
                const errorMsg = error instanceof Error ? error.message : String(error);
                addLog(`[CharacterDialogueChat] 异步整理异常: ${errorMsg}`, 'error');
              }
            })();
          }
        } else {
          addLog('[CharacterDialogueChat] 未检测到tableEdit标签（任何格式），跳过异步整理', 'warn');
        }
      }

      // ===== 输出合规硬执行（Spec: enforce-forbidden-words-and-dialogue-naturalness / Task 4）=====
      // 检测顺序在去重检测之前：禁词命中优先处理（违规内容必须重写，相似度是次级问题）。
      // 三档执行模式（AppSetting.forbiddenWords.enforcement，缺省 retry-and-replace）：
      // - prompt-only:        仅记录不处理（软约束现状）
      // - retry:              命中 → 带违规反馈重试（≤maxRetries）→ 超限保留原文
      // - retry-and-replace:  重试超限 → 硬替换命中词（唯一保证 100% 合规的模式）
      // 重试复用去重重试的流式重置 + requestAIResponse 自引用模式；流式期间用户
      // 不会看到中间脏内容（重置为 initialContent 前缀 + sending 状态）。
      if (forbiddenWordsConfig) {
        const enforcement = resolveEnforcement(forbiddenWordsConfig);
        const complianceReport = checkCompliance(displayContent, forbiddenWordsConfig);
        const complianceRetryCount = dedupConfig?.complianceRetryCount ?? 0;
        const complianceMaxRetries = resolveMaxRetries(forbiddenWordsConfig);
        const roundNum = contextMessages.filter(m => m.role === 'user').length;

        if (!complianceReport.clean) {
          const hitWords = Array.from(new Set(complianceReport.hits.map(h => h.word))).join('、');
          const canRetry = (enforcement === 'retry' || enforcement === 'retry-and-replace')
            && complianceRetryCount < complianceMaxRetries;

          if (canRetry) {
            // 合规重试：违规反馈随 DedupConfig 传递，在消息组装处拼到最后一条 user 消息末尾
            //（system 消息会被 ChatEngine.sanitizeChatHistory 剔除，不能用）
            const complianceFeedback =
              `\n\n【系统反馈】你刚才的回复包含禁词（${hitWords}）。请重新生成整条回复，` +
              `严格避开所有禁词及同类表达，其余内容保持自然。`;
            addLog(
              `[Compliance] round=${roundNum} hit=${hitWords} mode=${enforcement} ` +
              `retries=${complianceRetryCount + 1}/${complianceMaxRetries} result=retrying`,
              'warn'
            );
            // 重置流式累积与消息状态（与去重重试同款：防中间脏内容闪烁）
            streamContentRef.current = initialContentRef.current;
            const complianceRetryState = stateRef.current;
            const complianceRetryMessages = complianceRetryState.messages.map(msg =>
              msg.id === targetMessageId
                ? { ...msg, content: initialContentRef.current, status: 'sending' as const }
                : msg
            );
            dispatch({ type: 'UPDATE_MESSAGES', messages: complianceRetryMessages });
            dispatch({ type: 'SET_LOADING', isLoading: true, isStreaming: true });
            requestAIResponse(contextMessages, targetMessageId, initialContentRef.current, promptType, {
              ...dedupConfig,
              complianceRetryCount: complianceRetryCount + 1,
              complianceFeedback,
            }).catch(err => {
              const errMsg = err instanceof Error ? err.message : String(err);
              addLog(`[CharacterDialogueChat] Compliance retry failed: ${errMsg}`, 'error');
              message.error(`合规重试失败: ${errMsg}`);
            });
            return;
          }

          // 重试超限（或 retry 模式耗尽）：替换兜底 / 保留原文
          if (enforcement === 'retry-and-replace') {
            const replacementText = resolveReplacementText(forbiddenWordsConfig);
            const replacedContent = replaceForbiddenWords(displayContent, forbiddenWordsConfig, replacementText);
            addLog(
              `[Compliance] round=${roundNum} hit=${hitWords} mode=${enforcement} ` +
              `retries=${complianceRetryCount}/${complianceMaxRetries} result=replaced`,
              'warn'
            );
            displayContent = replacedContent;
          } else {
            // retry 超限保留原文 / prompt-only 仅记录
            addLog(
              `[Compliance] round=${roundNum} hit=${hitWords} mode=${enforcement} ` +
              `retries=${complianceRetryCount}/${complianceMaxRetries} result=kept-original`,
              'warn'
            );
          }
        } else {
          // 干净：若本轮是合规重试产物则标记 clean-by-retry（A/B 对比指标依据）
          const cleanResult = complianceRetryCount > 0 ? 'clean-by-retry' : 'clean';
          addLog(
            `[Compliance] round=${roundNum} hit=- mode=${enforcement} retries=${complianceRetryCount} result=${cleanResult}`,
            'info'
          );
        }
      }

      // ===== 角色一致性校验 + 最多一次纠正重试（Spec: optimize-example-dialogue-character-consistency / Task 3.3）=====
      // 检测顺序：禁词合规（硬合规）→ 角色一致性（人设表现）→ 去重（内容重复）。
      // 仅 dialogue：continuation 需延续既有文本风格，重写会破坏连贯性。
      // 仅硬违规（助手腔 / 元声明 / 语言错配 / 动作描写缺失）触发重试；软信号（Markdown / 句长漂移）只记录。
      // 重试复用合规重试的流式重置 + requestAIResponse 自引用模式，反馈随 DedupConfig 传给消息组装处。
      if (promptType === 'dialogue' && voiceProfileForRound) {
        const voiceRetryCount = dedupConfig?.voiceRetryCount ?? 0;
        const voiceCheck = checkVoiceConsistency(displayContent, voiceProfileForRound);
        const hardViolations = voiceCheck.violations.filter(v => v.severity === 'hard');
        const softCodes = voiceCheck.violations.filter(v => v.severity === 'soft').map(v => v.code);
        const voiceRoundNum = contextMessages.filter(m => m.role === 'user').length;

        if (hardViolations.length > 0 && voiceRetryCount < VOICE_MAX_RETRIES) {
          const voiceFeedback = buildVoiceFeedback(
            hardViolations,
            voiceProfileForRound,
            characterInfo.characterCardName || 'Character'
          );
          addLog(
            `[VoiceConsistency] round=${voiceRoundNum} violations=${hardViolations.map(v => v.code).join(',')} ` +
            `retries=${voiceRetryCount + 1}/${VOICE_MAX_RETRIES} result=retrying`,
            'warn'
          );
          // 重置流式累积与消息状态（与合规/去重重试同款：防中间脏内容闪烁）
          streamContentRef.current = initialContentRef.current;
          const voiceRetryState = stateRef.current;
          const voiceRetryMessages = voiceRetryState.messages.map(msg =>
            msg.id === targetMessageId
              ? { ...msg, content: initialContentRef.current, status: 'sending' as const }
              : msg
          );
          dispatch({ type: 'UPDATE_MESSAGES', messages: voiceRetryMessages });
          dispatch({ type: 'SET_LOADING', isLoading: true, isStreaming: true });
          requestAIResponse(contextMessages, targetMessageId, initialContentRef.current, promptType, {
            ...dedupConfig,
            voiceRetryCount: voiceRetryCount + 1,
            voiceFeedback,
          }).catch(err => {
            const errMsg = err instanceof Error ? err.message : String(err);
            addLog(`[CharacterDialogueChat] Voice consistency retry failed: ${errMsg}`, 'error');
            message.error(`角色一致性重试失败: ${errMsg}`);
          });
          return;
        }

        // 无硬违规 / 重试耗尽：记录本轮结果（耗尽时保留最后结果，避免无限重试）
        const voiceResult = hardViolations.length === 0
          ? (voiceRetryCount > 0 ? 'clean-by-retry' : 'clean')
          : 'kept-original';
        addLog(
          `[VoiceConsistency] round=${voiceRoundNum} ` +
          `violations=${hardViolations.map(v => v.code).join(',') || '-'} ` +
          `${softCodes.length > 0 ? `soft=${softCodes.join(',')} ` : ''}` +
          `retries=${voiceRetryCount} result=${voiceResult}`,
          hardViolations.length === 0 ? 'info' : 'warn'
        );
      }

      // ===== 去重检测（Spec: optimize-chat-ai-intelligence / Task 5.2 + 5.3）=====
      // 在最终 setState 前检查：
      // - 重试去重：nGramJaccard(previousResponse, displayContent) > 0.8 → 重新生成
      // - 续写去重：overlapRate(newPart, initialContent) > 0.6 → 重新生成（注入 continue_nudge_prompt）
      // 最多重试 2 次（spec 约定），耗尽后保留最后一次结果并 toast 提示。
      // 注意：不改变 retryMessage / continueConversation 现有签名，去重作为 onComplete 后的增强。
      const dedupRetryCount = dedupConfig?.retryCount ?? 0;
      const dedupMaxRetries = dedupConfig?.maxRetries ?? DEFAULT_MAX_DEDUP_RETRIES;
      let shouldDedupRetry = false;
      let dedupReason = '';
      let nextDedupConfig: DedupConfig | undefined = undefined;

      if (dedupConfig?.previousResponse && displayContent) {
        // 重试去重：与上一条 assistant 回复比较 4-gram Jaccard 相似度
        const similarity = nGramJaccard(dedupConfig.previousResponse, displayContent, 4);
        addLog(
          `[CharacterDialogueChat] Retry dedup check: similarity=${similarity.toFixed(3)} ` +
          `(threshold=${RETRY_SIMILARITY_THRESHOLD}, attempt ${dedupRetryCount + 1}/${dedupMaxRetries + 1})`,
          'info'
        );
        if (similarity > RETRY_SIMILARITY_THRESHOLD) {
          if (dedupRetryCount < dedupMaxRetries) {
            shouldDedupRetry = true;
            dedupReason = `similarity=${similarity.toFixed(2)}`;
            // [2026-10-25] 一致性反馈只服务一次纠正重试：去重重试时清空，避免把已过期的
            // "上一条偏离示例"反馈重复注入到新一轮生成。
            nextDedupConfig = { ...dedupConfig, retryCount: dedupRetryCount + 1, voiceFeedback: undefined };
          } else {
            // 重试耗尽：保留最后一次结果，toast 提示
            message.info(`已尝试 ${dedupMaxRetries + 1} 次，回复相似度较高`);
            addLog(
              `[CharacterDialogueChat] Retry dedup exhausted after ${dedupMaxRetries + 1} attempts ` +
              `(similarity=${similarity.toFixed(2)}, keeping last result)`,
              'warn'
            );
          }
        }
      } else if (promptType === 'continuation' && initialContentRef.current && displayContent) {
        // 续写去重：检测 AI 是否原样重写 initialContent（而非添加新内容）
        const initial = initialContentRef.current;
        // 剥离 initialContent 前缀，得到 AI 实际生成的"新部分"
        // 若 displayContent 不以 initial 开头（异常情况），整体作为 newPart 参与计算
        const newPart = displayContent.startsWith(initial) ? displayContent.slice(initial.length) : displayContent;
        const overlap = overlapRate(newPart, initial);
        addLog(
          `[CharacterDialogueChat] Continue dedup check: overlap=${overlap.toFixed(3)} ` +
          `(threshold=${CONTINUE_OVERLAP_THRESHOLD}, attempt ${dedupRetryCount + 1}/${dedupMaxRetries + 1})`,
          'info'
        );
        if (overlap > CONTINUE_OVERLAP_THRESHOLD) {
          if (dedupRetryCount < dedupMaxRetries) {
            shouldDedupRetry = true;
            dedupReason = `overlap=${overlap.toFixed(2)}`;
            // 续写重试注入 continue_nudge_prompt（Task 8.2 已完善：
            // buildContinuationPrompt 末尾已含 nudge 段落，重试时再追加 system 消息）
            nextDedupConfig = { retryCount: dedupRetryCount + 1, injectContinueNudge: true };
          } else {
            message.info(`已尝试 ${dedupMaxRetries + 1} 次，续写重叠率较高`);
            addLog(
              `[CharacterDialogueChat] Continue dedup exhausted after ${dedupMaxRetries + 1} attempts ` +
              `(overlap=${overlap.toFixed(2)}, keeping last result)`,
              'warn'
            );
          }
        }
      }

      if (shouldDedupRetry) {
        addLog(
          `[CharacterDialogueChat] Dedup retry triggered: ${dedupReason} ` +
          `(next attempt ${dedupRetryCount + 2}/${dedupMaxRetries + 1})`,
          'info'
        );
        // 重置流式累积缓冲，使下一次生成从 initialContent 重新开始
        streamContentRef.current = initialContentRef.current;
        // 将目标消息重置为 sending 状态（保留 initialContent 作为内容前缀，避免内容闪烁）
        const dedupRetryState = stateRef.current;
        const dedupRetryMessages = dedupRetryState.messages.map(msg =>
          msg.id === targetMessageId
            ? { ...msg, content: initialContentRef.current, status: 'sending' as const }
            : msg
        );
        dispatch({ type: 'UPDATE_MESSAGES', messages: dedupRetryMessages });
        dispatch({ type: 'SET_LOADING', isLoading: true, isStreaming: true });
        // 触发重试（fire-and-forget，错误由 onError / catch 处理）
        // 注：requestAIResponse 在 useCallback 闭包内可访问自身引用
        requestAIResponse(contextMessages, targetMessageId, initialContentRef.current, promptType, nextDedupConfig).catch(err => {
          const errMsg = err instanceof Error ? err.message : String(err);
          addLog(`[CharacterDialogueChat] Dedup retry failed: ${errMsg}`, 'error');
          message.error(`重试失败: ${errMsg}`);
        });
        // 不进入最终 setState 流程，等待重试完成
        return;
      }

      const completeState = stateRef.current;
      const targetMessage = completeState.messages.find(msg => msg.id === targetMessageId);
      if (!targetMessage) {
        addLog(`[CharacterDialogueChat] Target message ${targetMessageId} not found in current messages`, 'error');
        return;
      }

      const existingContent = targetMessage.content;
      // 异步模式下，tableEdit标签从显示内容中移除导致内容变短，需要跳过内容保护检查
      // Spec: refactor-memory-table-to-narrative-timeline —— 叙事模式移除 <memoryEdit> 同样需要跳过
      const isAsyncMode = hasAsyncCommands && (
        (memoryTableAutoOrganizeRef.current && memoryTableOrganizeModeRef.current === 'async')
        || memoryModeRef.current === 'narrative'
      );
      // 【重点标记】修复：think 标签剥离导致的合法内容缩短也不应触发保护检查，
      // 否则状态不更新 → UI 卡死在"正在生成中"（Spec: fix-think-strip-content-protection）
      // 【重点标记】修复：辅助模式选项块剥离同样会导致合法内容缩短，需跳过保护检查（Spec: add-assist-mode-options）
      // 【重点标记】修复：表情显示情绪标记剥离同样会导致合法内容缩短，需跳过保护检查
      // （Spec: add-character-expression-system / Task 9.5）
      // 【重点标记】修复：stop sequences 或 max_tokens 截断会导致 finalContent 短于流式累积的
      // existingContent。此时 displayContent 是 AI 实际完成的回复（被后端合法截断），
      // 不应误判为内容丢失。容差阈值：displayContent 不少于 existingContent 的 30% 即视为合法截断。
      const stopTruncated = existingContent.length > 0
        && displayContent.length < existingContent.length
        && displayContent.length >= existingContent.length * 0.3;
      if (!isAsyncMode && !thinkTagsStripped && !optionsStripped && !emotionStripped && !stateTagStripped && !stopTruncated && existingContent.length > 0 && displayContent.length < existingContent.length) {
        addLog(`[CharacterDialogueChat] Content protection: preventing content loss (${existingContent.length} -> ${displayContent.length})`, 'error');
        return;
      }

      const finalMessages = completeState.messages.map(msg => {
        if (msg.id !== targetMessageId) return msg;
        return {
          ...msg,
          content: displayContent,
          status: 'sent' as const,
          suggestedOptions: suggestedOptions.length > 0 ? suggestedOptions : undefined,
          emotion: parsedEmotion || undefined,
        };
      });

      // 【重点标记 - 反复修复】诊断日志：确认 emotion 字段在 dispatch 前的最终值
      // 用于排查"表情渲染从第 3 条消息起失效"问题——确认是解析层还是渲染层的问题
      const finalTargetMsg = finalMessages.find(m => m.id === targetMessageId);
      console.log('[ExpressionDebug] STREAM_COMPLETE 即将 dispatch:', {
        messageId: targetMessageId,
        parsedEmotion,
        finalEmotion: finalTargetMsg?.emotion,
        hasContent: !!finalTargetMsg?.content,
        contentLength: finalTargetMsg?.content?.length,
      });

      // 保存聊天记录 - 注意：不在 dispatch 后立即调用异步函数，使用 setTimeout 延迟
      // 使用 clean 副本避免 IPC 序列化错误
      const messagesToSave = finalMessages.map(msg => ({
        id: msg.id,
        role: msg.role,
        content: msg.content,
        timestamp: msg.timestamp,
        status: msg.status,
        speakerName: msg.speakerName,
        speakerAvatar: msg.speakerAvatar,
        // 保存辅助模式推荐选项，使刷新/重启后仍可展示（Spec: add-assist-mode-options）
        suggestedOptions: msg.suggestedOptions,
        // 保存情绪键名，使刷新/重启后表情仍可还原（Spec: add-character-expression-system / Task 9.4）
        emotion: msg.emotion,
        // 保存思考过程全文，刷新/重启后折叠块仍可展示
        // （Spec: reasoning-content-display-for-llamacpp / Task 2；strip 模式下
        //  onReasoning 未累积，msg.reasoning 为 undefined 自然不落盘）
        reasoning: msg.reasoning,
        // 【Bug 4 修复】图片消息字段透传（Spec: fix-conversation-image-generation-bugs）
        generatedImage: msg.generatedImage,
        isImageMessage: msg.isImageMessage,
        // 图片附属内容透传（Spec: enhance-conversation-image-bubble / Task 1）
        // 取代独立图片消息，作为父文本消息的嵌套字段持久化
        imageAttachment: msg.imageAttachment,
        // [2026-12-08] 自驱标记透传（Spec: add-character-self-drive），刷新后气泡标签仍可还原
        selfDrive: msg.selfDrive,
      }));

      // 使用 setTimeout 延迟保存，避免在状态更新过程中执行异步操作
      setTimeout(() => {
        saveChatToStore(messagesToSave).catch(err => {
          addLog(`[CharacterDialogueChat] Failed to save chat: ${err instanceof Error ? err.message : 'Unknown error'}`, 'error');
        });
      }, 0);

      dispatch({ type: 'STREAM_COMPLETE', messages: finalMessages });

      if (memoryTableAutoOrganizeRef.current && memoryTableOrganizeModeRef.current === 'sync' && !isOrganizingRef.current && memoryModeRef.current !== 'narrative') {
        addLog('[CharacterDialogueChat] Auto-organize triggered for memory table (sync mode)', 'info');
        // 防抖：延迟 2000ms 触发，避免高频请求
        setTimeout(async () => {
          try {
            isOrganizingRef.current = true;
            setIsOrganizing(true);
            const chatId = characterInfo.characterCardName || characterInfo.characterCardId;
            const activeEngine = getActiveEngineConfig();
            if (activeEngine) {
              // 使用新的 options 参数，继续从上次位置处理，最小间隔 3000ms
              await memoryService.processChatProgressive(chatId, '', {
                apiKey: activeEngine.api_key || '',
                apiUrl: activeEngine.api_url || '',
                modelName: activeEngine.model_name || '',
                apiMode: activeEngine.api_mode || 'chat_completion'
              }, { continueFromLast: true, minInterval: 3000 });
              addLog('[CharacterDialogueChat] Memory table auto-organization completed', 'info');
            } else {
              addLog('[CharacterDialogueChat] Skip auto-organize: no active engine configured', 'warn');
            }
          } catch (error) {
            addLog(`[CharacterDialogueChat] Memory table auto-organization failed: ${error}`, 'error');
          } finally {
            isOrganizingRef.current = false;
            setIsOrganizing(false);
          }
        }, 2000);
      }

      // ========== 增量向量化触发（Spec: optimize-chat-ai-intelligence / Task 7.6） ==========
      // 每 5 轮（即 10 条 user+assistant 消息）自动调用 ChatVectorizationService.vectorizeIncremental
      // 增量向量化本会话最近消息，为后续轮次的 RAG 检索（Step A2）积累向量数据。
      //
      // 触发条件：shouldTriggerIncrementalVectorize(contextMessages.length)
      //   = (contextMessages.length + 1) % 10 === 0
      //   - contextMessages = 进入 requestAIResponse 时的消息数组（含本轮 user，不含 AI placeholder）
      //   - +1 = 本轮 AI 响应（displayContent）—— onComplete 时已生成完毕
      //   - 故 (contextMessages.length + 1) = 本轮结束后总消息数（含 user + AI 配对）
      //   - 例：第 5 轮结束 → contextMessages.length=9 → 9+1=10 → 触发；第 10 轮 → 19+1=20 → 触发
      //
      // fire-and-forget（不 await），不阻塞 UI；失败仅记录日志。
      // recentMessages = 最后 10 条消息（contextMessages 末尾 + 本轮 AI 响应）。
      if (shouldTriggerIncrementalVectorize(contextMessages.length)) {
        try {
          const incrementalChatId = characterInfo.characterCardName || characterInfo.characterCardId;
          if (incrementalChatId) {
            // 构造最近 10 条消息：contextMessages 末尾 9 条 + 本轮 AI 响应
            const recentMessagesForVectorize = extractRecentMessagesForVectorize(
              contextMessages,
              displayContent,
              targetMessageId,
              10
            );

            addLog(
              `[CharacterDialogueChat] Step A2-incremental: triggering vectorizeIncremental ` +
              `(total=${contextMessages.length + 1}, recent=${recentMessagesForVectorize.length}, chatId=${incrementalChatId})`,
              'info'
            );
            // fire-and-forget：不 await，错误由 .catch 内部记录
            // 【Phase 1 / H1】IPC 走服务封装层
            chatHistoryService
              .vectorizeIncremental(incrementalChatId, recentMessagesForVectorize)
              .catch(err => {
                addLog(
                  `[CharacterDialogueChat] Step A2-incremental: vectorizeIncremental failed (fire-and-forget): ` +
                  `${err instanceof Error ? err.message : String(err)}`,
                  'warn'
                );
              });
          }
        } catch (error) {
          addLog(
            `[CharacterDialogueChat] Step A2-incremental: trigger setup failed: ` +
            `${error instanceof Error ? error.message : 'Unknown error'}`,
            'warn'
          );
        }
      }

      initialContentRef.current = '';
      targetMessageIdRef.current = '';

      // ========== 回复长度诊断与历史记录（Spec: fix-ai-response-length-degradation / Task 1 & 4） ==========
      // Task 4.3：更新回复长度历史（在诊断日志之前 push，供 shouldStrengthenLength 下一轮判定）
      // 维护最近 20 轮字符数，超过 20 轮时 shift 出队（FIFO）
      if (finalContent && finalContent.length > 0) {
        responseLengthHistoryRef.current.push(finalContent.length);
        if (responseLengthHistoryRef.current.length > 20) {
          responseLengthHistoryRef.current.shift();
        }
      }

      // ========== 多样性诊断日志（Spec: reduce-dialogue-ai-flavor-and-repetition / Phase 1 / Task 1.3） ==========
      // 对"含本轮在内的最近 10 条 assistant 回复"计算 5 项表达多样性指标并写日志，
      // 用于基线采集与改造效果对比。纯诊断，计算失败不阻塞主流程。
      // 样本 = contextMessages 中 assistant 回复 + 本轮 finalContent（contextMessages 不含本轮）。
      try {
        const assistantReplies = contextMessages
          .filter(m => m.role === 'assistant' && m.content)
          .map(m => m.content)
          .concat(finalContent && finalContent.length > 0 ? [finalContent] : [])
          .slice(-10);
        if (assistantReplies.length >= 2) {
          const report = computeDiversityReport(assistantReplies);
          const metricsLog = formatDiversityReport(report);
          console.log(metricsLog);
          addLog(metricsLog, 'info');
        }
      } catch (e) {
        console.warn('[Diversity] diagnostic logging failed:', e);
      }

      // Task 1.2 + 1.3：回复长度诊断日志
      // 记录每轮回复的字符数、token 估算、生成耗时、关键采样参数，便于定位长度递减拐点
      // 自动恢复（Task 4.4）：shouldStrengthenLength 基于 responseLengthHistoryRef 动态判定，
      // 当某轮回复 >= min_response_chars 时，最近 3 轮不再全部低于阈值，强化约束自动失效。
      try {
        const durationSec = requestStartTimeRef.current > 0
          ? (Date.now() - requestStartTimeRef.current) / 1000
          : 0;
        const chars = finalContent.length;
        // 粗略 token 估算（中文约 1.3 token/字）；精确计数为异步，诊断日志用估算即可
        const tokensEstimate = Math.ceil(chars * 1.3);
        const diagEffectiveParams = getEffectiveParams();
        const roundNum = responseLengthHistoryRef.current.length;
        const logMsg = `[ResponseLength] round=${roundNum}, chars=${chars}, tokens≈${tokensEstimate}, duration=${durationSec.toFixed(1)}s, max_tokens=${diagEffectiveParams.max_tokens}, freq_pen=${diagEffectiveParams.frequency_penalty ?? 'N/A'}, pres_pen=${diagEffectiveParams.presence_penalty ?? 'N/A'}, dry=${diagEffectiveParams.dry_multiplier ?? 'N/A'}`;
        console.log(logMsg);
        addLog(logMsg, 'info');
      } catch (e) {
        console.warn('[ResponseLength] diagnostic logging failed:', e);
      }
    });

    engine.onError((error) => {
      clearStreamTimeout();
      flushStreamNow(); // 【Phase 2 / M8】错误前冲刷，保证错误兜底读到最新部分内容
      const errorState = stateRef.current;
      const errorMsg = errorState.messages.find(m => m.id === targetMessageId);
      dispatch({ type: 'STREAM_ERROR', targetMessageId, content: errorMsg?.content ? `${errorMsg.content}\n\nError: ${error.message}` : `Error: ${error.message}`, error: error.message });
      message.error(`AI response failed: ${error.message}`);
      initialContentRef.current = '';
    });

    // 异步整理模式：在用户消息末尾拼接简短的整理指令
    // Spec: refactor-memory-table-to-narrative-timeline —— narrative 模式已由 system 协议约束，不再追加表格指令
    if (
      memoryTableAutoOrganizeRef.current
      && memoryTableOrganizeModeRef.current === 'async'
      && memoryModeRef.current !== 'narrative'
    ) {
      addLog('[CharacterDialogueChat] 异步整理模式：在用户消息末尾拼接固定整理指令', 'info');

      // 找到最后一条用户消息的索引
      let lastUserMsgIndex = -1;
      for (let i = messagesToSend.length - 1; i >= 0; i--) {
        if (messagesToSend[i].role === 'user') {
          lastUserMsgIndex = i;
          break;
        }
      }

      if (lastUserMsgIndex >= 0) {
        const lastMsg = messagesToSend[lastUserMsgIndex];
        const fixedCommand = `\n\n然后进行表格整理`;

        messagesToSend[lastUserMsgIndex] = {
          ...lastMsg,
          content: lastMsg.content + fixedCommand
        };

        addLog(`[CharacterDialogueChat] 固定指令已拼接到用户消息，长度: ${lastMsg.content.length} -> ${messagesToSend[lastUserMsgIndex].content.length}`, 'info');
      } else {
        addLog('[CharacterDialogueChat] 警告：未找到用户消息，跳过指令拼接', 'warn');
      }
    }

    // 续写去重重试：注入 continue_nudge_prompt system 消息到对话末尾
    // Spec: optimize-chat-ai-intelligence / Task 5.3 + Task 8.2 + Scenario: 续写去重
    // Task 8.2 实现：buildContinuationPrompt 末尾已含 nudge 段落（Task 8.1），
    //   重试时通过 injectContinueNudge=true 在消息数组末尾追加 system 消息，
    //   形成"system prompt 段落 + 消息数组末尾 system 消息"双重提示，强化 AI 不重复已有内容。
    // 注：buildContinuationPrompt 在 Step B 已构建 effectiveSystemPrompt 时调用，
    //   重试时 requestAIResponse 重新进入会再次构建（始终含 nudge 段落）。
    let messagesToSendFinal = messagesToUse;
    if (dedupConfig?.injectContinueNudge) {
      const nudgePrompt = buildContinueNudgePrompt();
      messagesToSendFinal = [
        ...messagesToUse,
        {
          id: `continue-nudge-${Date.now()}`,
          role: 'system' as const,
          content: nudgePrompt,
          timestamp: Date.now(),
        },
      ];
      addLog(`[CharacterDialogueChat] Continue dedup retry: injected continue_nudge_prompt as system message (${nudgePrompt.length} chars)`, 'info');
    }

    // 【重点标记 - 推理模型兼容性】注入标签输出提醒
    // 问题：DeepSeek-V4-Pro / x-deepseek-reasoner 等推理模型在长系统提示词下，
    //   生成思考内容 + 故事正文后倾向于直接停止（finish_reason=stop），
    //   不输出 <<<EXPRESSION>>> 和 <<<SUGGESTED_OPTIONS>>> 标签。
    // 修复：将标签提醒追加到最后一条 user 消息末尾（不能用 system 消息，
    //   因为 ChatEngine.sanitizeChatHistory 会剔除所有 system 角色消息）。
    // 测试验证：注入提醒后标签返回率从 0% 提升至 100%。
    // 【续写模式扩展 - Spec: fix-dialogue-worldbook-association-and-tag-output】
    // 提醒注入范围从仅 dialogue 扩展到 continuation：表情提示词对续写同样注入
    // （hooks.ts 表情提示词段无 promptType 判断），且 continuation 模板白名单已豁免
    // 表情/选项标签——注入范围必须与表情提示词一致，否则续写场景下指令矛盾
    //（模板曾禁止标签但表情提示词要求输出）。
    if ((promptType === 'dialogue' || promptType === 'continuation') && messagesToSendFinal.length > 0) {
      const assistModeEnabled = characterConfig?.customParameters?.assist_mode === true;
      // 【Spec: fix-dialogue-wildcard-and-state-update-tags / Task 2】按"回复末尾标签顺序"构造提醒：
      //   STATE_UPDATE → 选项（辅助模式）→ 表情，只列实际启用的标签。
      //   此前提醒只提表情+选项、漏了 STATE_UPDATE——推理模型遵循最近一条消息的线索，
      //   于是只输出表情+选项、丢弃 STATE_UPDATE。把 STATE_UPDATE 纳入同一末尾顺序提醒后，
      //   三类标签每轮稳定返回。stateDrivenEnabled 用第 1877 行同款判定（dialogue 且存在状态定义；
      //   dialogue 模式下 stateDefsForRound 至少含默认 affinity，恒非空）。
      const stateDrivenEnabled = promptType === 'dialogue' && stateDefsForRound.length > 0;
      const tagOrder: string[] = [];
      if (stateDrivenEnabled) {
        tagOrder.push('状态更新标签 <<<STATE_UPDATE>>>键名:增减值;键名:增减值<<<END_STATE_UPDATE>>>（无实质影响时键值输出 none）');
      }
      if (assistModeEnabled) {
        tagOrder.push('选项块 <<<SUGGESTED_OPTIONS>>>…<<<END_OPTIONS>>>（3个选项，必须以用户第一人称写，不能是角色的台词或行动，含结束标记）');
      }
      tagOrder.push('表情标签 <<<EXPRESSION>>>情绪键名<<<END_EXPRESSION>>>');
      const tagReminder = '\n\n【系统提醒】请在回复正文末尾严格按以下顺序、严格格式逐行输出启用的标签（每个标签单独成行，不要额外解释）：\n' + tagOrder.map((t, i) => `${i + 1}. ${t}`).join('\n');

      // 找到最后一条 user 消息并追加提醒
      let lastUserIdx = -1;
      for (let i = messagesToSendFinal.length - 1; i >= 0; i--) {
        if (messagesToSendFinal[i].role === 'user') {
          lastUserIdx = i;
          break;
        }
      }
      if (lastUserIdx >= 0) {
        const lastMsg = messagesToSendFinal[lastUserIdx];
        messagesToSendFinal = [...messagesToSendFinal];
        messagesToSendFinal[lastUserIdx] = {
          ...lastMsg,
          content: lastMsg.content + tagReminder,
        };
        addLog(`[CharacterDialogueChat] 已注入标签输出提醒到末尾 user 消息 (${tagReminder.length} chars, stateUpdate=${stateDrivenEnabled}, assistMode=${assistModeEnabled})`, 'info');
      }
    }

    // ========== 合规重试反馈注入（Spec: enforce-forbidden-words-and-dialogue-naturalness / Task 4） ==========
    // 合规重试时（dedupConfig.complianceFeedback 由 onComplete 硬执行层构造），
    // 将违规反馈拼到最后一条 user 消息末尾——与标签提醒同款注入模式
    //（system 消息会被 sanitizeChatHistory 剔除，不可用）。
    if (dedupConfig?.complianceFeedback && messagesToSendFinal.length > 0) {
      let lastUserIdxCompliance = -1;
      for (let i = messagesToSendFinal.length - 1; i >= 0; i--) {
        if (messagesToSendFinal[i].role === 'user') {
          lastUserIdxCompliance = i;
          break;
        }
      }
      if (lastUserIdxCompliance >= 0) {
        const lastMsg = messagesToSendFinal[lastUserIdxCompliance];
        messagesToSendFinal = [...messagesToSendFinal];
        messagesToSendFinal[lastUserIdxCompliance] = {
          ...lastMsg,
          content: lastMsg.content + dedupConfig.complianceFeedback,
        };
        addLog(`[Compliance] 违规反馈已注入到末尾 user 消息 (${dedupConfig.complianceFeedback.length} chars)`, 'info');
      }
    }

    // ========== 角色一致性反馈 / 语音提醒注入（Spec: optimize-example-dialogue-character-consistency / Task 3.4 + Task 2.4） ==========
    // 载体结论（已取证）：ChatEngine.sanitizeChatHistory 剔除所有 role='system' 历史消息，
    // 因此"历史记录后指令"只能用最后一条 user 消息承载。
    // - 一致性重试时：注入具体的违规反馈（voiceFeedback），要求按示例特征重写
    // - 普通轮次：注入紧凑语音提醒（[角色语音提醒]），保证每轮都有示例特征约束在场
    // 均为副本注入，不修改 UI state；无 user 消息时跳过。
    if (messagesToSendFinal.length > 0) {
      if (dedupConfig?.voiceFeedback) {
        messagesToSendFinal = appendVoiceAnchorToLastUserMessage(messagesToSendFinal, dedupConfig.voiceFeedback);
        addLog(`[VoiceConsistency] 一致性反馈已注入到末尾 user 消息 (${dedupConfig.voiceFeedback.length} chars)`, 'info');
      } else if (voiceProfileForRound) {
        const voiceAnchor = renderVoiceAnchorCompact(voiceProfileForRound);
        if (voiceAnchor) {
          messagesToSendFinal = appendVoiceAnchorToLastUserMessage(messagesToSendFinal, voiceAnchor);
          addLog(`[VoiceProfile] 语音提醒已注入到末尾 user 消息 (${voiceAnchor.length} chars)`, 'info');
        }
      }
    }

    // 【{{char}}/{{user}} 单一权威替换点】（Spec: unify-prompt-injection-and-remove-dead-pipeline，2026-10-19）
    // 这是渲染进程对 {{char}}/{{user}} 通配符的【唯一】替换位置——统一语义为「发送前替换变量」，
    // 覆盖所有来源：模板输出（replaceVariables 对未声明 {{char}} 保留待替换）+ 硬编码回退
    // （promptAssembly.ts 的 {{char}} 字面量）+ 角色卡正文 + 世界书 + 引擎 sp（本进程副本）。
    // 分工契约：本处处理渲染进程能拿到 charName/userName 的全部文本；主进程 AIService.enrichSystemPrompt
    // 仅对 config.systemPrompt 这份「跨进程副本」做正则反推兜底替换（它拿不到角色名）。二者非重复，
    // 是同一「替换变量」语义下按进程边界的分工。用 split/join 做字面替换，避免角色名含正则元字符的转义问题。
    {
      const charNameForReplace = characterInfo.characterCardName || 'Character';
      const userNameForReplace = selectedPersona?.name || 'User';
      const hasWildcard = (s: string): boolean => s.includes('{{char}}') || s.includes('{{user}}');
      const replaceWildcards = (s: string): string =>
        s.split('{{char}}').join(charNameForReplace).split('{{user}}').join(userNameForReplace);
      if (hasWildcard(effectiveSystemPrompt)) {
        effectiveSystemPrompt = replaceWildcards(effectiveSystemPrompt);
      }
      messagesToSendFinal = messagesToSendFinal.map(m =>
        typeof m.content === 'string' && hasWildcard(m.content) ? { ...m, content: replaceWildcards(m.content) } : m
      );
    }

    try {
      console.log('[DEBUG-FLOW] Step E: Calling engine.sendMessage');
      await engine.sendMessage(messagesToSendFinal, effectiveSystemPrompt, engineConfigWithParams);
      console.log('[DEBUG-FLOW] Step E: engine.sendMessage returned successfully');
      console.log('[DEBUG-FLOW] === requestAIResponse END ===');
    } catch (error) {
      console.error('[DEBUG-FLOW] Step E: engine.sendMessage threw error:', error);
      clearStreamTimeout(); // 【2026-11-02 修复】异常路径同样清理定时器
      flushStreamNow(); // 【Phase 2 / M8】异常前冲刷未落屏的流式内容
      const errorMessage = error instanceof Error ? error.message : 'Failed to send message';
      const catchState = stateRef.current;
      const catchMsg = catchState.messages.find(m => m.id === targetMessageId);
      dispatch({ type: 'STREAM_ERROR', targetMessageId, content: catchMsg?.content ? `${catchMsg.content}\n\nError: ${errorMessage}` : `Error: ${errorMessage}`, error: errorMessage });
      message.error(`Failed: ${errorMessage}`);
      initialContentRef.current = '';
    }
  } catch (error) {
    console.error('[DEBUG-FLOW] !!! requestAIResponse UNCAUGHT EXCEPTION:', error);
    console.error('[DEBUG-FLOW] !!! error stack:', error instanceof Error ? error.stack : 'N/A');
    // 【2026-11-02 修复】兜底路径清理定时器（此作用域无法访问 clearStreamTimeout）
    if (streamTimeoutHandleRef.current) {
      clearTimeout(streamTimeoutHandleRef.current);
      streamTimeoutHandleRef.current = null;
    }
    dispatch({ type: 'STREAM_ERROR', targetMessageId, content: `错误: ${error instanceof Error ? error.message : '未知错误'}`, error: error instanceof Error ? error.message : '未知错误' });
    message.error(`对话请求失败: ${error instanceof Error ? error.message : '未知错误'}`);
  }
  }, [getActiveEngineConfig, getEffectiveParams, buildDialoguePrompt, buildContinuationPrompt, saveChatToStore, addLog, characterConfig, selectedPersona, agentModeActive]);

  /**
   * 生成用户回复（Spec: add-ai-user-reply-button / Task 2）
   *
   * 以当前用户人设为基准，调用 AI 模型生成下一句用户侧对话内容。
   * 复用 requestAIResponse 的引擎调用与参数注入模式，但：
   *   - 系统提示改用 buildUserReplySystemPrompt（指示 AI 仅生成用户回复）
   *   - 停止序列改用 buildStopSequencesForUserReply（角色名变体，防止越权生成角色回复）
   *   - 不向 state.messages 添加 placeholder 消息（生成内容仅填入输入框）
   *   - 流式累积到 generatedReplyAccumulatedRef，完成后通过 Promise resolve 返回
   *
   * @returns 生成的用户回复文本；前置校验失败时返回空串
   */
  const generateUserReply = useCallback(async (userInstruction?: string): Promise<string> => {
    // 前置校验：未选择用户人设
    if (!selectedPersona) {
      message.warning('请先在右侧面板选择用户人设');
      return '';
    }
    // 避免并发：流式生成中 / 表格整理中 / 已在生成用户回复中
    if (state.isStreaming || isOrganizing || isGeneratingUserReplyRef.current) {
      return '';
    }

    const activeEngine = getActiveEngineConfig();
    if (!activeEngine) {
      message.warning('请先在设置中配置AI引擎');
      return '';
    }

    // 设置生成中状态：state 用于 UI 重渲染，ref 用于 cancelRequest 同步读取
    setIsGeneratingUserReply(true);
    isGeneratingUserReplyRef.current = true;
    generatedReplyAccumulatedRef.current = '';
    isGeneratingUserReplyAbortRef.current = false;

    const effectiveParams = getEffectiveParams();
    const charName = characterInfo.characterCardName || 'Character';
    const customStopSequencesEnabled = characterConfig?.customStopSequencesEnabled === true;
    const customStopSequences = customStopSequencesEnabled
      ? (characterConfig?.customStopSequences || [])
      : undefined;

    // 构建 preliminary 系统提示（不含对话历史，Spec: fix-user-reply-persona-echo / Task 2.1）
    // 仅用于 token 计数与裁剪预算估算（镜像 polishInput 的 preliminary 模式）；
    // 最终发送给引擎的系统提示在裁剪后构建（含嵌入的对话历史）
    // 与 requestAIResponse 不同：不拼接全局 system_prompt，避免淡化"仅生成用户回复"约束
    // userInstruction: 输入框中的内容作为用户指令，引导 AI 按用户意图生成回复
    const preliminarySystemPrompt = buildUserReplySystemPrompt(
      {
        characterCardName: characterInfo.characterCardName,
        personality: characterInfo.personality,
        characterCardContent: characterInfo.characterCardContent,
        scenario: characterInfo.scenario,
        mes_example: characterInfo.mes_example,
        system_prompt: characterInfo.system_prompt,
        creator_notes: characterInfo.creator_notes,
      },
      selectedPersona,
      characterConfig?.userReplyPerson,  // 人称视角（Spec: add-person-attribute-to-ai-reply / Task 2）
      userInstruction                    // 用户指令（输入框内容，可选）
    );

    // 构造 engineConfigWithParams（复用 requestAIResponse 的参数注入模式）
    // 关键差异：stopSequences 改用 buildStopSequencesForUserReply（角色名变体），
    // 防止 AI 越权代替角色发言；其余字段（含 DRY 采样组）与 requestAIResponse 完全一致。
    const engineConfigWithParams: AIEngineConfig = {
      id: activeEngine.id,
      name: activeEngine.name,
      api_url: activeEngine.api_url,
      api_key: activeEngine.api_key,
      model_name: activeEngine.model_name,
      api_mode: activeEngine.api_mode,
      api_key_transmission: activeEngine.api_key_transmission,
      max_tokens: effectiveParams.max_tokens,
      system_prompt: activeEngine.system_prompt,
      temperature: effectiveParams.temperature,
      // Stop sequences（Spec: add-ai-user-reply-button / Task 1.2）
      // 角色名变体阻断 AI 越权生成角色回复；customStopSequences 来自角色会话配置
      stopSequences: buildStopSequencesForUserReply(charName, customStopSequences),
      // 后端能力探测：优先用引擎显式配置，缺省按 api_mode 推断默认值
      capabilities: activeEngine.capabilities || getDefaultEngineCapabilities(),
      // 能力感知透传（Spec: upgrade-ai-handler-multimodal-compatibility / Task 3.2 + 3.4）
      // 将用户思维链/工具调用开关透传给 ChatEngine，由其按 supportsThinking / supportsToolCalling 守卫。
      enable_chain_of_thought: activeEngine.enable_chain_of_thought,
      // 思考模式透传（2026-09-08 修复：构造均未透传导致引擎 thinking_mode 失效）
      thinking_mode: activeEngine.thinking_mode,
      use_function_calling: activeEngine.use_function_calling,
    };

    if (effectiveParams.top_p !== undefined) {
      engineConfigWithParams.top_p = Number(effectiveParams.top_p);
    }
    if (effectiveParams.frequency_penalty !== undefined) {
      engineConfigWithParams.frequency_penalty = Number(effectiveParams.frequency_penalty);
    }
    if (effectiveParams.presence_penalty !== undefined) {
      engineConfigWithParams.presence_penalty = Number(effectiveParams.presence_penalty);
    }
    // Repetition penalty + DRY 采样参数注入（与 requestAIResponse 一致）
    if (effectiveParams.repetition_penalty !== undefined) {
      engineConfigWithParams.repetition_penalty = Number(effectiveParams.repetition_penalty);
    }
    if (effectiveParams.dry_multiplier !== undefined) {
      engineConfigWithParams.dry_multiplier = Number(effectiveParams.dry_multiplier);
    }
    if (effectiveParams.dry_base !== undefined) {
      engineConfigWithParams.dry_base = Number(effectiveParams.dry_base);
    }
    if (effectiveParams.dry_allowed_length !== undefined) {
      engineConfigWithParams.dry_allowed_length = Number(effectiveParams.dry_allowed_length);
    }
    if (effectiveParams.no_repeat_ngram_size !== undefined) {
      engineConfigWithParams.no_repeat_ngram_size = Number(effectiveParams.no_repeat_ngram_size);
    }
    if (effectiveParams.top_k !== undefined) {
      engineConfigWithParams.top_k = Number(effectiveParams.top_k);
    }
    if (effectiveParams.min_p !== undefined) {
      engineConfigWithParams.min_p = Number(effectiveParams.min_p);
    }

    // 取最近对话历史作为 contextMessages（排除 system 消息，避免与 userReplySystemPrompt 冲突）
    let contextMessages = messagesRef.current.filter(msg => msg.role !== 'system');

    // 上下文裁剪（如启用 token 管理）——参考 requestAIResponse 的裁剪调用，
    // 但不注入 roleAnchorMessage（角色锚定仅适用于角色回复生成场景）
    const tokenManagementEnabled = characterConfig?.tokenManagementEnabled ?? false;
    if (tokenManagementEnabled) {
      const truncationConfig: TruncationConfig = {
        enabled: true,
        maxContextTokens: characterConfig?.maxContextTokens ?? 256000,
        reservedForResponse: characterConfig?.reservedForResponse ?? 4096,
        minMessagesToKeep: characterConfig?.minMessagesToKeep ?? 3,
        maxMessagesToKeep: characterConfig?.maxMessagesToKeep ?? 60,
      };
      try {
        // 预热精确 Token 计数缓存（与 requestAIResponse 一致）
        // 使用 preliminary 提示（不含历史）：历史 token 已由 contextMessages 侧计入
        await Promise.all([
          TokenCounter.precountMessages(contextMessages),
          TokenCounter.precountSystemPrompt(preliminarySystemPrompt),
        ]);
      } catch (err) {
        console.warn('[TokenManagement] generateUserReply precount failed, falling back to byte estimation:', err);
      }
      const systemPromptTokens = TokenCounter.countSystemPromptTokens(preliminarySystemPrompt);
      const truncatedMessages = ContextTruncator.truncateMessages(
        contextMessages,
        systemPromptTokens,
        truncationConfig,
        undefined,
        undefined  // 不注入 roleAnchorMessage（角色锚定不适用于用户回复生成）
      );
      const truncationAnalysis = ContextTruncator.analyzeTruncation(
        contextMessages,
        truncatedMessages,
        systemPromptTokens,
        truncationConfig
      );
      if (truncationAnalysis.wasTruncated) {
        addLog(
          `[CharacterDialogueChat] generateUserReply context truncated: ${truncationAnalysis.originalCount} -> ${truncationAnalysis.truncatedCount} messages`,
          'warn'
        );
      }
      contextMessages = truncatedMessages;
    }

    // 裁剪后构建最终系统提示：将裁剪后的对话历史嵌入"## 对话历史"段落
    // （Spec: fix-user-reply-persona-echo / Task 2.3）
    const userReplySystemPrompt = buildUserReplySystemPrompt(
      {
        characterCardName: characterInfo.characterCardName,
        personality: characterInfo.personality,
        characterCardContent: characterInfo.characterCardContent,
        scenario: characterInfo.scenario,
        mes_example: characterInfo.mes_example,
        system_prompt: characterInfo.system_prompt,
        creator_notes: characterInfo.creator_notes,
      },
      selectedPersona,
      characterConfig?.userReplyPerson,  // 人称视角（Spec: add-person-attribute-to-ai-reply / Task 2）
      userInstruction,                   // 用户指令（输入框内容，可选）
      contextMessages                    // 裁剪后的对话历史（嵌入系统提示）
    );

    // ========== 禁词注入 — user-reply（Spec: enforce-forbidden-words-and-dialogue-naturalness / Task 1） ==========
    // 用户侧回复也是对话型输出，同样受内容约束；仅提示词注入（无重试基础设施），
    // 输出侧在 onComplete 做替换级兜底（见下）。
    let userReplyForbiddenConfig: ForbiddenWordsConfig | undefined;
    let userReplyFinalSystemPrompt = userReplySystemPrompt;
    {
      const fwConfig = useSettingStore.getState().setting?.forbiddenWords;
      if (fwConfig?.enabled && fwConfig.categories.length > 0) {
        const fwPrompt = buildForbiddenWordsPrompt(fwConfig);
        if (fwPrompt && !userReplyFinalSystemPrompt.includes('Forbidden Word List (Strict Constraints)')) {
          userReplyFinalSystemPrompt = userReplyFinalSystemPrompt + '\n\n' + fwPrompt;
          addLog(`[ForbiddenWords] user-reply 已注入 ${fwConfig.categories.length} 个类别`, 'info');
        }
        userReplyForbiddenConfig = fwConfig;
      }
    }

    // 获取引擎实例
    const engine = ChatEngineFactory.getInstance().getOrCreateDefaultEngine(engineConfigWithParams);

    addLog(
      `[CharacterDialogueChat] generateUserReply started (charName=${charName}, persona=${selectedPersona.name}, context=${contextMessages.length} msgs)`,
      'info'
    );

    // 返回 Promise，在 onComplete 中 resolve，onError 中 reject
    return new Promise<string>((resolve, reject) => {
      engine.onStream((chunk: string) => {
        // 取消后忽略后续 chunk，避免污染 generatedReplyAccumulatedRef
        if (isGeneratingUserReplyAbortRef.current) return;
        if (chunk) {
          generatedReplyAccumulatedRef.current += chunk;
        }
      });

      engine.onComplete((response: AIResponse) => {
        // 优先使用 server 返回的 content，回退到本地流式累积（与 requestAIResponse 一致）
        let finalContent = response?.content || generatedReplyAccumulatedRef.current;
        addLog(`[CharacterDialogueChat] generateUserReply completed: ${finalContent.length} chars`, 'info');

        // 输出合规兜底 — user-reply（Spec: enforce-forbidden-words-and-dialogue-naturalness / Task 4）
        // Promise 结构无重试基础设施，命中时仅做替换级兜底（保证 100% 合规）；
        // retry / prompt-only 模式仅记录不处理，与主对话链行为一致。
        if (userReplyForbiddenConfig) {
          const cr = checkCompliance(finalContent, userReplyForbiddenConfig);
          const mode = resolveEnforcement(userReplyForbiddenConfig);
          if (!cr.clean) {
            const hitWords = Array.from(new Set(cr.hits.map(h => h.word))).join('、');
            if (mode === 'retry-and-replace') {
              finalContent = replaceForbiddenWords(
                finalContent, userReplyForbiddenConfig, resolveReplacementText(userReplyForbiddenConfig)
              );
              addLog(`[Compliance] user-reply hit=${hitWords} mode=${mode} result=replaced`, 'warn');
            } else {
              addLog(`[Compliance] user-reply hit=${hitWords} mode=${mode} result=kept-original`, 'warn');
            }
          } else {
            addLog(`[Compliance] user-reply hit=- mode=${mode} result=clean`, 'info');
          }
        }
        resolve(finalContent);
      });

      engine.onError((error) => {
        console.error('[CharacterDialogueChat] generateUserReply error:', error);
        message.error(`生成用户回复失败: ${error.message}`);
        addLog(`[CharacterDialogueChat] generateUserReply error: ${error.message}`, 'error');
        reject(new Error(error.message));
      });

      // 用户回复请求 user 消息：明确指示 AI 扮演用户生成下一句回复
      // （Spec: fix-user-reply-persona-echo / Task 2.4）
      // 真实对话历史已嵌入 userReplySystemPrompt 的"## 对话历史"段落，
      // engine.sendMessage 的 messages 数组仅含此单条 user 消息，
      // 消除此前以 assistant 消息结尾的 messages 数组被后端视为
      // 续写前缀（prefill）导致的回显问题
      const userName = selectedPersona.name.trim();
      const userReplyRequestMessages: ChatMessage[] = [{
        id: `user-reply-request-${Date.now()}`,
        role: 'user',
        content: `请以 ${userName} 的身份，直接输出下一句回复内容本身。`,
        timestamp: Date.now(),
        status: 'sent',
      }];
      engine.sendMessage(userReplyRequestMessages, userReplyFinalSystemPrompt, engineConfigWithParams).catch((err: any) => {
        console.error('[CharacterDialogueChat] generateUserReply sendMessage threw:', err);
        message.error(`生成用户回复失败: ${err?.message || '未知错误'}`);
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    }).finally(() => {
      // 无论成功/失败/取消，都重置生成中状态
      setIsGeneratingUserReply(false);
      isGeneratingUserReplyRef.current = false;
      generatedReplyAccumulatedRef.current = '';
    });
  }, [selectedPersona, state.isStreaming, isOrganizing, characterInfo, characterConfig, getActiveEngineConfig, getEffectiveParams, addLog]);

  /**
   * 润色用户输入文本（Spec: refine-user-input-text / Task 2）
   *
   * 以当前用户人设为基准，调用 AI 模型对用户输入的原始文本进行润色。
   * 复用 generateUserReply 的引擎调用与参数注入模式，但：
   *   - 系统提示改用 buildPolishInputSystemPrompt（指示 AI 仅润色给定文本，
   *     保持原意与视角，不改写为对话回复）
   *   - 停止序列仍使用 buildStopSequencesForUserReply（角色名变体，防止越权生成角色回复）
   *   - 不向 state.messages 添加 placeholder 消息（生成内容仅填入输入框）
   *   - 流式累积到 polishedAccumulatedRef，完成后通过 Promise resolve 返回
   *
   * @param originalText 待润色的原始用户输入文本
   * @returns 润色后的文本；前置校验失败时返回空串
   */
  const polishInput = useCallback(async (originalText: string): Promise<string> => {
    // 前置校验：原始文本为空或仅空白
    if (!originalText || !originalText.trim()) {
      message.warning('请先输入需要润色的文本');
      return '';
    }
    // 前置校验：未选择用户人设
    if (!selectedPersona) {
      message.warning('请先在右侧面板选择用户人设');
      return '';
    }
    // 避免并发：流式生成中 / 表格整理中 / 已在生成用户回复中 / 已在润色输入中
    if (state.isStreaming || isOrganizing || isGeneratingUserReply || isPolishingInputRef.current) {
      return '';
    }

    const activeEngine = getActiveEngineConfig();
    if (!activeEngine) {
      message.warning('请先在设置中配置AI引擎');
      return '';
    }

    // 设置润色中状态：state 用于 UI 重渲染，ref 用于 cancelRequest 同步读取
    setIsPolishingInput(true);
    isPolishingInputRef.current = true;
    polishedAccumulatedRef.current = '';
    isPolishingInputAbortRef.current = false;

    const effectiveParams = getEffectiveParams();
    const charName = characterInfo.characterCardName || 'Character';
    const customStopSequencesEnabled = characterConfig?.customStopSequencesEnabled === true;
    const customStopSequences = customStopSequencesEnabled
      ? (characterConfig?.customStopSequences || [])
      : undefined;

    // 取最近对话历史作为 contextMessages（排除 system 消息，避免与 polishSystemPrompt 冲突）
    // Spec: fix-polish-context-isolation - 对话历史将嵌入系统提示的"## 对话历史参考"段落，
    // 而非作为 messages 数组传给 engine，避免以 assistant 结尾的对话历史触发 AI 续写本能
    let contextMessages = messagesRef.current.filter(msg => msg.role !== 'system');

    // 构建 preliminary 润色系统提示（不含对话历史），仅用于 token 计数与裁剪预算估算
    // Spec: fix-polish-context-isolation - 实际系统提示需在裁剪后构建（含裁剪后的对话历史），
    // 此处先构建不含历史的版本供 TokenCounter 估算 base 系统提示 token 占用
    const polishSystemPromptForCounting = buildPolishInputSystemPrompt(
      {
        characterCardName: characterInfo.characterCardName,
        personality: characterInfo.personality,
        characterCardContent: characterInfo.characterCardContent,
        scenario: characterInfo.scenario,
        mes_example: characterInfo.mes_example,
        system_prompt: characterInfo.system_prompt,
        creator_notes: characterInfo.creator_notes,
      },
      selectedPersona,
      originalText,
      characterConfig?.userReplyPerson  // 人称视角（与 generateUserReply 一致）
      // 故意不传 conversationHistory，用于估算 base 系统提示 token
    );

    // 构造 engineConfigWithParams（复用 generateUserReply 的参数注入模式）
    // 关键差异：stopSequences 仍使用 buildStopSequencesForUserReply（角色名变体），
    // 防止 AI 越权代替角色发言；其余字段（含 DRY 采样组）与 generateUserReply 完全一致。
    const engineConfigWithParams: AIEngineConfig = {
      id: activeEngine.id,
      name: activeEngine.name,
      api_url: activeEngine.api_url,
      api_key: activeEngine.api_key,
      model_name: activeEngine.model_name,
      api_mode: activeEngine.api_mode,
      api_key_transmission: activeEngine.api_key_transmission,
      max_tokens: effectiveParams.max_tokens,
      system_prompt: activeEngine.system_prompt,
      temperature: effectiveParams.temperature,
      // Stop sequences：角色名变体阻断 AI 越权生成角色回复
      stopSequences: buildStopSequencesForUserReply(charName, customStopSequences),
      // 后端能力探测：优先用引擎显式配置，缺省按 api_mode 推断默认值
      capabilities: activeEngine.capabilities || getDefaultEngineCapabilities(),
      // 能力感知透传（Spec: upgrade-ai-handler-multimodal-compatibility / Task 3.2 + 3.4）
      // 将用户思维链/工具调用开关透传给 ChatEngine，由其按 supportsThinking / supportsToolCalling 守卫。
      enable_chain_of_thought: activeEngine.enable_chain_of_thought,
      // 思考模式透传（2026-09-08 修复：构造均未透传导致引擎 thinking_mode 失效）
      thinking_mode: activeEngine.thinking_mode,
      use_function_calling: activeEngine.use_function_calling,
    };

    if (effectiveParams.top_p !== undefined) {
      engineConfigWithParams.top_p = Number(effectiveParams.top_p);
    }
    if (effectiveParams.frequency_penalty !== undefined) {
      engineConfigWithParams.frequency_penalty = Number(effectiveParams.frequency_penalty);
    }
    if (effectiveParams.presence_penalty !== undefined) {
      engineConfigWithParams.presence_penalty = Number(effectiveParams.presence_penalty);
    }
    // Repetition penalty + DRY 采样参数注入（与 generateUserReply 一致）
    if (effectiveParams.repetition_penalty !== undefined) {
      engineConfigWithParams.repetition_penalty = Number(effectiveParams.repetition_penalty);
    }
    if (effectiveParams.dry_multiplier !== undefined) {
      engineConfigWithParams.dry_multiplier = Number(effectiveParams.dry_multiplier);
    }
    if (effectiveParams.dry_base !== undefined) {
      engineConfigWithParams.dry_base = Number(effectiveParams.dry_base);
    }
    if (effectiveParams.dry_allowed_length !== undefined) {
      engineConfigWithParams.dry_allowed_length = Number(effectiveParams.dry_allowed_length);
    }
    if (effectiveParams.no_repeat_ngram_size !== undefined) {
      engineConfigWithParams.no_repeat_ngram_size = Number(effectiveParams.no_repeat_ngram_size);
    }
    // top_k / min_p 注入（与 requestAIResponse / generateUserReply 一致）
    if (effectiveParams.top_k !== undefined) {
      engineConfigWithParams.top_k = Number(effectiveParams.top_k);
    }
    if (effectiveParams.min_p !== undefined) {
      engineConfigWithParams.min_p = Number(effectiveParams.min_p);
    }

    // 上下文裁剪（如启用 token 管理）——参考 generateUserReply 的裁剪调用，
    // 但不注入 roleAnchorMessage（角色锚定仅适用于角色回复生成场景）
    // Spec: fix-polish-context-isolation - 裁剪仍针对真实对话历史操作；
    // 使用 polishSystemPromptForCounting 估算 base 系统提示 token 占用，
    // 裁剪后的 contextMessages 将嵌入实际系统提示的"## 对话历史参考"段落
    const tokenManagementEnabled = characterConfig?.tokenManagementEnabled ?? false;
    if (tokenManagementEnabled) {
      const truncationConfig: TruncationConfig = {
        enabled: true,
        maxContextTokens: characterConfig?.maxContextTokens ?? 256000,
        reservedForResponse: characterConfig?.reservedForResponse ?? 4096,
        minMessagesToKeep: characterConfig?.minMessagesToKeep ?? 3,
        maxMessagesToKeep: characterConfig?.maxMessagesToKeep ?? 60,
      };
      try {
        // 预热精确 Token 计数缓存（与 generateUserReply 一致）
        await Promise.all([
          TokenCounter.precountMessages(contextMessages),
          TokenCounter.precountSystemPrompt(polishSystemPromptForCounting),
        ]);
      } catch (err) {
        console.warn('[TokenManagement] polishInput precount failed, falling back to byte estimation:', err);
      }
      const systemPromptTokens = TokenCounter.countSystemPromptTokens(polishSystemPromptForCounting);
      const truncatedMessages = ContextTruncator.truncateMessages(
        contextMessages,
        systemPromptTokens,
        truncationConfig,
        undefined,
        undefined  // 不注入 roleAnchorMessage（角色锚定不适用于用户输入润色）
      );
      const truncationAnalysis = ContextTruncator.analyzeTruncation(
        contextMessages,
        truncatedMessages,
        systemPromptTokens,
        truncationConfig
      );
      if (truncationAnalysis.wasTruncated) {
        addLog(
          `[CharacterDialogueChat] polishInput context truncated: ${truncationAnalysis.originalCount} -> ${truncationAnalysis.truncatedCount} messages`,
          'warn'
        );
      }
      contextMessages = truncatedMessages;
    }

    // 构建实际润色系统提示（含裁剪后的对话历史）
    // Spec: refine-user-input-text / Task 1 - 不拼接全局 system_prompt，避免淡化"仅润色文本"约束
    // Spec: fix-polish-context-isolation - 将裁剪后的对话历史作为 conversationHistory 参数传入，
    // 嵌入"## 对话历史参考"段落，避免以 assistant 结尾的对话历史触发 AI 续写本能
    const polishSystemPrompt = buildPolishInputSystemPrompt(
      {
        characterCardName: characterInfo.characterCardName,
        personality: characterInfo.personality,
        characterCardContent: characterInfo.characterCardContent,
        scenario: characterInfo.scenario,
        mes_example: characterInfo.mes_example,
        system_prompt: characterInfo.system_prompt,
        creator_notes: characterInfo.creator_notes,
      },
      selectedPersona,
      originalText,
      characterConfig?.userReplyPerson,  // 人称视角（与 generateUserReply 一致）
      contextMessages  // 裁剪后的对话历史作为系统提示参考（Spec: fix-polish-context-isolation）
    );

    // 获取引擎实例
    const engine = ChatEngineFactory.getInstance().getOrCreateDefaultEngine(engineConfigWithParams);

    addLog(
      `[CharacterDialogueChat] polishInput started (charName=${charName}, persona=${selectedPersona.name}, context=${contextMessages.length} msgs, original=${originalText.length} chars)`,
      'info'
    );

    // 返回 Promise，在 onComplete 中 resolve，onError 中 reject
    return new Promise<string>((resolve, reject) => {
      engine.onStream((chunk: string) => {
        // 取消后忽略后续 chunk，避免污染 polishedAccumulatedRef
        if (isPolishingInputAbortRef.current) return;
        if (chunk) {
          polishedAccumulatedRef.current += chunk;
        }
      });

      engine.onComplete((response: AIResponse) => {
        // 优先使用 server 返回的 content，回退到本地流式累积（与 generateUserReply 一致）
        let finalContent = response?.content || polishedAccumulatedRef.current;
        // ===== Think 标签后处理 =====
        // 润色结果按 think_tag_mode 处理，避免污染用户输入框。
        if (deriveThinkTagMode(characterConfig?.customParameters) === 'strip') {
          finalContent = stripThinkingTags(finalContent);
        }
        addLog(`[CharacterDialogueChat] polishInput completed: ${finalContent.length} chars`, 'info');
        resolve(finalContent);
      });

      engine.onError((error) => {
        console.error('[CharacterDialogueChat] polishInput error:', error);
        message.error(`润色输入失败: ${error.message}`);
        addLog(`[CharacterDialogueChat] polishInput error: ${error.message}`, 'error');
        reject(new Error(error.message));
      });

      // 润色请求 user 消息：明确指示 AI 执行润色任务，避免对话历史触发"回复"本能
      // （Spec: fix-polish-context-isolation）
      // 真实对话历史已嵌入 polishSystemPrompt 的"## 对话历史参考"段落，
      // engine.sendMessage 的 messages 数组仅含此单条 user 消息，
      // 使 AI 收到的消息结构为 [system(含历史参考+待润色文本+约束), user(润色请求)]
      const polishRequestMessages: ChatMessage[] = [{
        id: `polish-request-${Date.now()}`,
        role: 'user',
        content: '请润色上述 <polish_target> 标签内的文本，直接输出润色后的文本本身。',
        timestamp: Date.now(),
        status: 'sent',
      }];
      engine.sendMessage(polishRequestMessages, polishSystemPrompt, engineConfigWithParams).catch((err: any) => {
        console.error('[CharacterDialogueChat] polishInput sendMessage threw:', err);
        message.error(`润色输入失败: ${err?.message || '未知错误'}`);
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    }).finally(() => {
      // 无论成功/失败/取消，都重置润色中状态
      setIsPolishingInput(false);
      isPolishingInputRef.current = false;
      polishedAccumulatedRef.current = '';
    });
  }, [selectedPersona, state.isStreaming, isOrganizing, isGeneratingUserReply, characterInfo, characterConfig, getActiveEngineConfig, getEffectiveParams, addLog]);

  const sendMessage = useCallback(async (content: string) => {
    if (!content.trim() || state.isStreaming) return;
    // 【Phase 3 / L8 - conversation-mode-optimization-report】压缩与消息发送互斥（P4）：
    // 压缩过程中发送消息会基于即将被摘要替换的消息列表构建上下文，导致不一致。压缩中禁止发送。
    if (useChatUIStore.getState().isCompressing) {
      message.warning('上下文压缩中，请等待完成后再发送消息');
      return;
    }

    const userId = Date.now().toString() + Math.random().toString(36).substr(2, 9);
    const userMessage: ChatMessage = {
      id: userId,
      role: 'user',
      content: content.trim(),
      timestamp: Date.now(),
      status: 'sent',
      speakerName: selectedPersona?.name || characterInfo.characterCardName,
    };

    const aiMessageId = Date.now().toString() + Math.random().toString(36).substr(2, 9);
    const newMessages = [...state.messages, userMessage, {
      id: aiMessageId,
      role: 'assistant',
      content: '',
      timestamp: Date.now(),
      status: 'sending' as const,
      speakerName: characterInfo.characterCardName,
    }];

    dispatch({ type: 'SEND_MESSAGE', messages: newMessages });

    await requestAIResponse(
      [...state.messages, userMessage],
      aiMessageId,
      '',
      'dialogue',
    );
  }, [state.messages, state.isStreaming, requestAIResponse, selectedPersona, characterInfo.characterCardName]);

  const continueConversation = useCallback(async () => {
    if (state.isStreaming) {
      message.warning('请等待当前回复完成');
      return;
    }

    const currentMessages = messagesRef.current;
    if (currentMessages.length === 0) {
      message.warning('请先开始对话');
      return;
    }

    const lastMessage = currentMessages[currentMessages.length - 1];
    if (lastMessage.role !== 'assistant') {
      message.warning('请先发送消息，等待AI回复后再使用续写功能');
      return;
    }

    if (lastMessage.status === 'sending') {
      message.warning('请等待当前回复完成');
      return;
    }

    const targetMessageId = lastMessage.id;
    const existingContent = lastMessage.content || '';

    addLog(`[CharacterDialogueChat] Continue conversation: message has ${existingContent.length} chars`, 'info');

    const continueMessages = messagesRef.current.map(msg =>
      msg.id === targetMessageId ? { ...msg, status: 'sending' as const } : msg
    );
    dispatch({ type: 'SEND_MESSAGE', messages: continueMessages });

    await requestAIResponse(currentMessages, targetMessageId, existingContent, 'continuation');
  }, [state.isStreaming, requestAIResponse, addLog]);

  /**
   * [2026-12-08] 角色自驱（Spec: add-character-self-drive）
   *
   * 让 AI 角色脱离「回复用户」的被动模式，按时间轴自主叙述接下来一段时间内的行动。
   * 用户已确认的设计：相对时长、单段/多段可选、纯 AI 自驱（不插入用户消息）。
   *
   * 实现要点：
   *  - 复用 requestAIResponse 全链路（RAG / 记忆 / 状态 / 去重 / SSE），只在 system 末尾追加自驱指令；
   *  - 不新增 user 消息，直接创建 assistant 占位消息并标记 selfDrive；
   *  - 多段时逐段串行生成，每段基于已生成内容继续推进。
   */
  const selfDrive = useCallback(async (options: {
    hours: number;
    segments?: number;
    fromStoryTime?: string;
  }) => {
    if (state.isStreaming) {
      message.warning('请等待当前回复完成');
      return;
    }
    if (useChatUIStore.getState().isCompressing) {
      message.warning('上下文压缩中，请等待完成后再推进时间');
      return;
    }

    const hours = normalizeSelfDriveHours(options.hours);
    const segmentCount = normalizeSegmentCount(options.segments ?? 1);
    const segments = splitSegments(hours, segmentCount);
    const charName = characterInfo.characterCardName || 'Character';
    const userName = selectedPersona?.name || DEFAULT_USER_NAME;

    addLog(
      `[SelfDrive] 开始时间轴推进: hours=${hours}, segments=${segmentCount}, from=${options.fromStoryTime ?? 'auto'}`,
      'info'
    );

    for (let i = 0; i < segments.length; i += 1) {
      const segmentHours = segments[i];
      const aiMessageId = Date.now().toString() + Math.random().toString(36).substr(2, 9);
      const placeholder: ChatMessage = {
        id: aiMessageId,
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
        status: 'sending' as const,
        speakerName: charName,
        selfDrive: {
          hours: segmentHours,
          ...(options.fromStoryTime ? { fromStoryTime: options.fromStoryTime } : {}),
          segmentIndex: segmentCount > 1 ? i + 1 : undefined,
          segmentTotal: segmentCount > 1 ? segmentCount : undefined,
        },
      };

      // 纯 AI 自驱：不插入 user 消息，直接追加 assistant 占位
      dispatch({ type: 'SEND_MESSAGE', messages: [...messagesRef.current, placeholder] });

      const instruction = buildSelfDrivePrompt(charName, userName, {
        hours: segmentHours,
        fromStoryTime: options.fromStoryTime,
      }, segmentCount > 1 ? { index: i + 1, total: segmentCount, hours: segmentHours } : undefined);

      await requestAIResponse(
        messagesRef.current.filter(m => m.id !== aiMessageId),
        aiMessageId,
        '',
        'dialogue',
        undefined,
        instruction,
      );
    }

    addLog(`[SelfDrive] 时间轴推进完成: ${segmentCount} 段`, 'info');
  }, [state.isStreaming, requestAIResponse, characterInfo.characterCardName, selectedPersona?.name, addLog]);

  // 手动掷点（/roll 命令）：立即生成 1-100 点数并提示，暂存供下一条 dialogue 消息优先消费（只生效一次）
  const rollDice = useCallback(async () => {
    if (guardStreaming(state.isStreaming)) return;
    try {
      const roll = await checkService.roll();
      if (roll.success && typeof roll.value === 'number') {
        pendingManualRollRef.current = roll.value;
        message.success(`本轮判定点数：${roll.value}（下一条消息生效）`);
        addLog(`[RandomCheck] 手动掷点=${roll.value}，将在下一条消息生效`, 'info');
      } else {
        message.error(`掷点失败：${roll.error ?? '随机数不可用'}`);
      }
    } catch (error) {
      message.error(`掷点异常：${error instanceof Error ? error.message : String(error)}`);
    }
  }, [state.isStreaming, addLog]);

  const retryMessage = useCallback(async (messageId: string) => {
    // 【Phase 3 / L3 - conversation-mode-optimization-report】流式守卫改用 messageVersionService（R4）
    if (guardStreaming(state.isStreaming)) return;

    const existingMessage = messagesRef.current.find(m => m.id === messageId);
    if (!existingMessage) {
      message.error('Message not found');
      return;
    }

    const messagesBeforeRetry = messagesRef.current.filter(m => m.id !== messageId);

    const newRetryMessage: ChatMessage = {
      id: messageId,
      role: 'assistant',
      content: '',
      timestamp: Date.now(),
      status: 'sending',
    };

    dispatch({ type: 'UPDATE_MESSAGES', messages: [...messagesBeforeRetry, newRetryMessage] });
    dispatch({ type: 'SET_LOADING', isLoading: true, isStreaming: true });

    // 去重检测配置（Spec: optimize-chat-ai-intelligence / Task 5.2）
    // 捕获原回复内容作为去重比较基准；requestAIResponse 在 onComplete 中
    // 计算 nGramJaccard(原回复, 新回复, 4) > 0.8 时自动重新生成（最多 2 次）。
    const dedupConfig: DedupConfig = {
      previousResponse: existingMessage.content || '',
    };

    // ===== 数值状态跟随回退（Spec: add-state-version-rollback / Task 4）=====
    // 重新生成某条 assistant 消息前，把状态回退到该消息所在轮次之前（即上一条消息时间点），
    // 使重生成从干净的状态点出发。与表格行为解耦（本路径本就不回退表格）。
    {
      const chatId = characterInfo.characterCardName || characterInfo.characterCardId;
      const lastTs = messagesBeforeRetry.length > 0 ? messagesBeforeRetry[messagesBeforeRetry.length - 1].timestamp : undefined;
      await restoreStateSnapshot(
        chatId,
        { targetTimestamp: lastTs },
        { restoreFromVersion: (cid, opts) => characterStateService.restoreFromVersion(cid, opts), addLog }
      );
      dispatchStateUpdated(chatId); // [2026-10-20] 回退后通知 StatePanel 刷新
    }

    // ===== 叙事记忆跟随重新生成（2026-12-05）=====
    // 重新生成第 N 轮前，先删掉该轮已写入的记忆，避免旧结果与新结果叠加。
    if (memoryModeRef.current === 'narrative') {
      const chatId = characterInfo.characterCardName || characterInfo.characterCardId;
      const index = messagesRef.current.findIndex(m => m.id === messageId);
      const isLast = index === messagesRef.current.length - 1;
      if (!isLast) {
        addLog('[NarrativeMemory] 重新生成的不是末条消息，跳过记忆回退（避免误删后续轮次）', 'warn');
      } else {
        const cutoffTurn = messagesRef.current.slice(0, index).filter(m => m.role === 'user').length;
        if (cutoffTurn > 0) {
          try {
            const result = await memoryService.narrative.rollback(chatId, cutoffTurn);
            addLog(
              `[NarrativeMemory] 重新生成前回退记忆: cutoffTurn=${cutoffTurn}, events-${result.deletedEvents}, facts~${result.restoredFacts}/-${result.removedFacts}, arcs-${result.deletedArcs}`,
              result.success ? 'info' : 'warn'
            );
          } catch (error) {
            addLog(
              `[NarrativeMemory] 重新生成前回退记忆失败: ${error instanceof Error ? error.message : String(error)}`,
              'warn'
            );
          }
        }
      }
    }

    await requestAIResponse(messagesBeforeRetry, messageId, '', 'dialogue', dedupConfig);
  }, [state.isStreaming, requestAIResponse, characterInfo, addLog]);

  const clearChat = useCallback(async () => {
    if (state.isStreaming) {
      const engine = ChatEngineFactory.getInstance().getOrCreateDefaultEngine(
        getActiveEngineConfig() || {} as AIEngineConfig
      );
      engine.cancelRequest();
      // 【2026-11-02 修复】清空对话同样要作废代次并清理超时定时器，避免残留定时器 5 分钟后误报
      requestEpochRef.current += 1;
      if (streamTimeoutHandleRef.current) {
        clearTimeout(streamTimeoutHandleRef.current);
        streamTimeoutHandleRef.current = null;
      }
    }

    dispatch({ type: 'CLEAR_MESSAGES' });
    messagesRef.current = [];
    await saveChatToStore([]);
    addLog('[CharacterDialogueChat] Chat cleared', 'info');

    // [2026-12-07] 清空对话同步清空对话范围记忆（用户报障：记忆表格没有跟随清空）
    const stateChatId = characterInfo.characterCardName || characterInfo.characterCardId;
    try {
      const cleared = await memoryService.clearConversation(stateChatId);
      addLog(
        `[CharacterDialogueChat] 对话范围记忆已清空（表格=${cleared.tableCleared}, 叙事=${cleared.narrativeCleared}）${cleared.errors.length ? `，错误：${cleared.errors.join('; ')}` : ''}`,
        cleared.errors.length ? 'warn' : 'info'
      );
    } catch (memoryClearErr) {
      addLog(
        `[CharacterDialogueChat] 对话范围记忆清空失败（不阻断清空）: ${memoryClearErr instanceof Error ? memoryClearErr.message : String(memoryClearErr)}`,
        'warn'
      );
    }

    // 新对话状态重置（Task 12.3）：清空历史后运行时状态回退角色卡默认初始值（失败不阻断）
    try {
      const cardDefs = await characterService.getCharacterState(characterInfo.characterCardId);
      const resetDefs = Array.isArray(cardDefs) && cardDefs.length > 0 ? cardDefs : [AFFINITY_STATE_DEF];
      await characterStateService.reset(stateChatId, resetDefs);
      addLog('[CharacterDialogueChat] 状态系统已重置为角色卡默认初始值（新对话）', 'info');
      dispatchStateUpdated(stateChatId); // [2026-10-20] 重置后通知 StatePanel 刷新
    } catch (stateResetErr) {
      addLog(`[CharacterDialogueChat] 状态重置失败（不阻断清空）: ${stateResetErr instanceof Error ? stateResetErr.message : String(stateResetErr)}`, 'warn');
    }
    // [2026-10-24 修复] 清空对话 = 回到「真首轮」，必须重新触发强制人设选择（初始数值来源）。
    // 回归根因：17e047d 重构把 first_mes 的加载从 loadChatHistory 挪进了
    // handleFirstRoundPersonaSelected，而本函数（对话清空/新对话，共 4 个入口）
    // 只清消息 + 重置数值，既不重开弹窗也不放开场白 —— 表现为「清空后无法再选择
    // 人设/初始数值，且角色开场白消失」。此处显式重开弹窗，选中人设后由该回调
    // 重新算初始值并重新写入 first_mes。
    setFirstRoundInitError(null);
    setFirstRoundPersonaOpen(true);
    addLog('[CharacterDialogueChat] 对话已清空 → 重新触发首轮人设选择（初始数值初始化）', 'info');
    message.success('对话已清空，请重新选择人设以初始化角色数值');
  }, [state.isStreaming, getActiveEngineConfig, saveChatToStore, addLog, characterInfo, setFirstRoundInitError, setFirstRoundPersonaOpen]);

  // Task 21: 清除错误状态（错误恢复 UI 的「关闭」按钮使用）
  const clearError = useCallback(() => {
    dispatch({ type: 'CLEAR_ERROR' });
  }, []);

  const cancelRequest = useCallback(() => {
    // 中断用户回复生成（Spec: add-ai-user-reply-button / Task 2.6）
    // 先于 engine.cancelRequest() 设置 abort 标志，确保 onStream 回调立即早返，
    // 不再向 generatedReplyAccumulatedRef 累积半截内容；engine.cancelRequest()
    // 会触发 onError 或 onComplete，由 generateUserReply 的 finally 块重置 state。
    if (isGeneratingUserReplyRef.current) {
      isGeneratingUserReplyAbortRef.current = true;
      isGeneratingUserReplyRef.current = false;
      setIsGeneratingUserReply(false);
      addLog('[CharacterDialogueChat] User reply generation cancelled', 'info');
    }
    // 润色中断（Spec: refine-user-input-text / Task 2.6）
    // 仅设置 abort 标志，engine.cancelRequest() 已在下方统一调用，
    // 由 polishInput 的 finally 块重置 isPolishingInput / isPolishingInputRef
    if (isPolishingInputRef.current) {
      isPolishingInputAbortRef.current = true;
      addLog('[CharacterDialogueChat] Polish input cancelled', 'info');
    }
    const engine = ChatEngineFactory.getInstance().getOrCreateDefaultEngine(
      getActiveEngineConfig() || {} as AIEngineConfig
    );
    engine.cancelRequest();
    // 【2026-11-02 修复】取消即作废当前请求代次并清理超时定时器：
    // ChatEngine 取消时会吞掉 complete/error 回调（isCancelled 早返），
    // 若此处不清定时器，5 分钟后残留定时器会在新请求进行中触发，误杀新请求并报“响应超时”。
    requestEpochRef.current += 1;
    if (streamTimeoutHandleRef.current) {
      clearTimeout(streamTimeoutHandleRef.current);
      streamTimeoutHandleRef.current = null;
    }
    dispatch({ type: 'SET_LOADING', isLoading: false, isStreaming: false });
    addLog('[CharacterDialogueChat] Request cancelled', 'info');
    initialContentRef.current = '';
  }, [getActiveEngineConfig, addLog]);

  const editMessage = useCallback((messageId: string, newContent: string) => {
    const updatedMessages = messagesRef.current.map(msg =>
      msg.id === messageId ? { ...msg, content: newContent, timestamp: Date.now() } : msg
    );
    saveChatToStore(updatedMessages);
    addLog(`[CharacterDialogueChat] Message ${messageId} edited`, 'info');
    dispatch({ type: 'UPDATE_MESSAGES', messages: updatedMessages });
  }, [saveChatToStore, addLog]);

  /**
   * 插入图片消息到对话流（Spec: add-conversation-image-generation）
   * 在指定消息之后插入一条图片消息，不触发 AI 响应。
   *
   * @deprecated 已被 `updateImageAttachment` 取代（Spec: enhance-conversation-image-bubble / Task 10）。
   * 新架构将图片作为父文本消息的 `imageAttachment` 嵌套字段，而非独立消息插入对话流。
   * 保留函数体仅为向后兼容与旧数据兜底，新代码不应调用此函数。
   */
  const addImageMessage = useCallback(async (afterMessageId: string, imageBase64: string, characterCardId: string) => {
    const currentMessages = messagesRef.current;
    const insertIndex = currentMessages.findIndex(msg => msg.id === afterMessageId);
    if (insertIndex === -1) {
      addLog(`[CharacterDialogueChat] addImageMessage: message ${afterMessageId} not found`, 'warn');
      return;
    }

    // 【Bug 4 修复】将 base64 图片保存到磁盘，消息中仅存储 assetId（Spec: fix-conversation-image-generation-bugs）
    const assetId = `conv_${Date.now()}`;
    let generatedImageRef: string = imageBase64; // fallback: 若保存失败则直接存 base64
    try {
      const saveResult = await assetService.save({
        characterCardId,
        assetType: 'general',
        assetId,
        imageBase64,
      });
      if (saveResult?.success) {
        generatedImageRef = assetId; // 存储 assetId 而非 base64 data URL
      } else {
        addLog(`[CharacterDialogueChat] addImageMessage: asset save failed, falling back to base64`, 'warn');
      }
    } catch (e) {
      addLog(`[CharacterDialogueChat] addImageMessage: asset save error: ${e}`, 'warn');
    }

    const imageMessage: ChatMessage = {
      id: Date.now().toString() + Math.random().toString(36).substr(2, 9),
      role: 'assistant',
      content: '[生成图片]',
      timestamp: Date.now(),
      status: 'sent',
      speakerName: characterInfo.characterCardName,
      isImageMessage: true,
      generatedImage: generatedImageRef,
    };
    const updatedMessages = [
      ...currentMessages.slice(0, insertIndex + 1),
      imageMessage,
      ...currentMessages.slice(insertIndex + 1),
    ];
    messagesRef.current = updatedMessages;
    dispatch({ type: 'UPDATE_MESSAGES', messages: updatedMessages });
    saveChatToStore(updatedMessages);
  }, [saveChatToStore, addLog, characterInfo.characterCardName]);

  /**
   * 通用工具：更新指定消息的 imageAttachment 字段（Spec: enhance-conversation-image-bubble / Task 10.1）
   *
   * 读取消息 → 应用 updater → dispatch UPDATE_MESSAGES → saveChatToStore。
   * 供 Task 9（handleGenerateImage 阶段状态更新）以及 deleteImageAttachment /
   * navigateImageHistory 等内部函数复用。
   *
   * @param messageId 父文本消息 ID
   * @param updater 接收旧 imageAttachment（可能 undefined），返回新的 imageAttachment
   *                （返回 undefined 表示清除该字段）
   */
  const updateImageAttachment = useCallback(async (
    messageId: string,
    updater: (prev: ImageAttachment | undefined) => ImageAttachment | undefined
  ) => {
    const currentMessages = messagesRef.current;
    const msgIndex = currentMessages.findIndex(m => m.id === messageId);
    if (msgIndex === -1) {
      addLog(`[CharacterDialogueChat] updateImageAttachment: message ${messageId} not found`, 'warn');
      return;
    }
    const msg = currentMessages[msgIndex];
    const nextAttachment = updater(msg.imageAttachment);
    const updatedMessages = currentMessages.map((m, i) =>
      i === msgIndex ? { ...m, imageAttachment: nextAttachment } : m
    );
    messagesRef.current = updatedMessages;
    dispatch({ type: 'UPDATE_MESSAGES', messages: updatedMessages });
    saveChatToStore(updatedMessages);
  }, [saveChatToStore, addLog]);

  /**
   * 删除图片附件（Spec: enhance-conversation-image-bubble / Task 10.3）
   *
   * 遍历 `imageAttachment.history` 逐个调用 `asset:delete` 删除磁盘 PNG 文件 + manifest 条目，
   * 然后清空父消息的 `imageAttachment` 字段（设为 undefined）。
   * 单个 asset 删除失败仅记录警告，不中断流程（尽力删除）。
   *
   * @param messageId 父文本消息 ID
   */
  const deleteImageAttachment = useCallback(async (messageId: string) => {
    const currentMessages = messagesRef.current;
    const msg = currentMessages.find(m => m.id === messageId);
    if (!msg?.imageAttachment) {
      addLog(`[CharacterDialogueChat] deleteImageAttachment: no imageAttachment on message ${messageId}`, 'warn');
      return;
    }
    const attachment = msg.imageAttachment;
    const characterCardId = characterInfo.characterCardId;
    // 遍历 history 逐个删除磁盘文件 + manifest
    for (const item of attachment.history) {
      try {
        await assetService.delete({
          characterCardId,
          assetType: 'general',
          assetId: item.assetId,
        });
      } catch (e) {
        addLog(`[CharacterDialogueChat] deleteImageAttachment: failed to delete asset ${item.assetId}: ${e}`, 'warn');
      }
    }
    // 清空 imageAttachment 字段
    await updateImageAttachment(messageId, () => undefined);
    addLog(`[CharacterDialogueChat] deleteImageAttachment: deleted ${attachment.history.length} image(s) for message ${messageId}`, 'info');
  }, [updateImageAttachment, addLog, characterInfo.characterCardId]);

  /**
   * 历史图片导航（Spec: enhance-conversation-image-bubble / Task 10.4）
   *
   * 切换 `currentIndex` 与 `currentAssetId`，用于查看重新生成历史中的过往图片。
   * 边界保护：越界时保持当前索引不变（不报错、不抛异常）。
   *
   * @param messageId 父文本消息 ID
   * @param direction 'prev' 上一张 | 'next' 下一张
   */
  const navigateImageHistory = useCallback(async (messageId: string, direction: 'prev' | 'next') => {
    await updateImageAttachment(messageId, (prev) => {
      if (!prev) return prev;
      const newIndex = direction === 'prev' ? prev.currentIndex - 1 : prev.currentIndex + 1;
      // 边界保护：越界时保持不变
      if (newIndex < 0 || newIndex >= prev.history.length) return prev;
      return {
        ...prev,
        currentIndex: newIndex,
        currentAssetId: prev.history[newIndex].assetId,
      };
    });
  }, [updateImageAttachment]);

  const memoryTableEnabled = characterConfig?.memoryTableEnabled ?? false;
  const memoryTableAutoOrganize = characterConfig?.memoryTableAutoOrganize ?? false;
  const memoryTableOrganizeMode = (characterConfig?.memoryTableOrganizeMode ?? 'sync') as 'sync' | 'async';

  const fetchMemoryTableData = useCallback(async () => {
    if (!memoryTableEnabled) {
      memoryTableDataRef.current = '';
      return;
    }
    try {
      // 使用 characterCardName 而不是 characterCardId，因为表格整理功能使用 characterCardName 保存文件
      const chatId = characterInfo.characterCardName || characterInfo.characterCardId;
      console.log('[DEBUG-MEMORY-TABLE] fetchMemoryTableData using chatId:', chatId);
      const tableResult = await memoryService.getTableData(chatId);
      if (tableResult && tableResult.sheets && tableResult.sheets.length > 0 && tableResult.data) {
        let formattedData = '# 记忆表格数据\n\n';
        for (const sheetName of tableResult.sheets) {
          const sheetHeaders = tableResult.headers?.[sheetName] || [];
          const sheetRows = tableResult.data?.[sheetName] || [];
          formattedData += `## 表格: ${sheetName}\n\n`;
          if (sheetHeaders.length > 0) {
            formattedData += '| ' + sheetHeaders.join(' | ') + ' |\n';
            formattedData += '| ' + sheetHeaders.map(() => '---').join(' | ') + ' |\n';
          }
          if (sheetRows.length > 0) {
            for (const row of sheetRows) {
              const cells = sheetHeaders.map(h => {
                const val = row[h];
                return val !== undefined && val !== null ? String(val) : '';
              });
              formattedData += '| ' + cells.join(' | ') + ' |\n';
            }
          }
          formattedData += '\n';
        }
        memoryTableDataRef.current = formattedData;
        const totalRows = tableResult.sheets.reduce((sum: number, sn: string) => sum + (tableResult.data?.[sn]?.length || 0), 0);
        addLog(`[CharacterDialogueChat] Memory table data loaded: ${tableResult.sheets.length} sheets, ${totalRows} rows`, 'info');
      } else {
        memoryTableDataRef.current = '';
        addLog('[CharacterDialogueChat] No memory table data found', 'info');
      }
    } catch (error) {
      memoryTableDataRef.current = '';
      addLog(`[CharacterDialogueChat] Failed to load memory table data: ${error}`, 'warn');
    }
  }, [memoryTableEnabled, characterInfo.characterCardId, addLog]);

  const rollbackToMessage = useCallback(async (messageId: string): Promise<string> => {
    const currentMessages = messagesRef.current;
    const messageIndex = currentMessages.findIndex(msg => msg.id === messageId);
    if (messageIndex === -1) {
      addLog(`[CharacterDialogueChat] Rollback failed: message ${messageId} not found`, 'warn');
      return '';
    }

    const targetMessage = currentMessages[messageIndex];
    if (targetMessage.role !== 'user') {
      addLog(`[CharacterDialogueChat] Rollback failed: message ${messageId} is not a user message`, 'warn');
      return '';
    }

    const rolledBackContent = targetMessage.content;
    const updatedMessages = currentMessages.slice(0, messageIndex);
    const removedCount = currentMessages.length - messageIndex;

    // 若正在流式生成，先取消
    if (state.isStreaming) {
      cancelRequest();
    }

    // 同步更新 messagesRef（避免闭包陈旧）
    messagesRef.current = updatedMessages;

    dispatch({ type: 'UPDATE_MESSAGES', messages: updatedMessages });
    dispatch({ type: 'SET_LOADING', isLoading: false, isStreaming: false });
    dispatch({ type: 'CLEAR_ERROR' });

    saveChatToStore(updatedMessages);
    addLog(`[CharacterDialogueChat] Rolled back to message ${messageId}, removed ${removedCount} messages`, 'info');

    // ===== 表格跟随回退 =====
    // 【Phase 3 / L3 - conversation-mode-optimization-report】表格快照恢复改用 messageVersionService（R4）
    const chatId = characterInfo.characterCardName || characterInfo.characterCardId;
    await restoreTableSnapshot(
      chatId,
      { versionIndex: versionIndexRef.current, targetTimestamp: targetMessage.timestamp },
      { memoryService, fetchMemoryTableData, addLog }
    );

    // ===== 数值状态跟随回退（Spec: add-state-version-rollback / Task 4）=====
    // 按目标消息时间戳取该点之前最近的数值版本快照并写回，与表格回退并列、互不阻塞。
    await restoreStateSnapshot(
      chatId,
      { versionIndex: versionIndexRef.current, targetTimestamp: targetMessage.timestamp },
      { restoreFromVersion: (cid, opts) => characterStateService.restoreFromVersion(cid, opts), addLog }
    );
    dispatchStateUpdated(chatId); // [2026-10-20] 回退后通知 StatePanel 刷新

    // ===== 叙事记忆跟随回退（2026-12-05）=====
    // 卷回后剩余 N 条用户消息 → 删除 turn >= N+1 的记忆（该用户消息及其后的轮次）。
    if (memoryModeRef.current === 'narrative') {
      const remainingUserCount = updatedMessages.filter(m => m.role === 'user').length;
      const cutoffTurn = remainingUserCount + 1;
      try {
        const result = await memoryService.narrative.rollback(chatId, cutoffTurn);
        addLog(
          `[NarrativeMemory] 卷回记忆: cutoffTurn=${cutoffTurn}, events-${result.deletedEvents}, facts~${result.restoredFacts}/-${result.removedFacts}, arcs-${result.deletedArcs}`,
          result.success ? 'info' : 'warn'
        );
      } catch (error) {
        addLog(
          `[NarrativeMemory] 卷回记忆失败: ${error instanceof Error ? error.message : String(error)}`,
          'warn'
        );
      }
    }

    return rolledBackContent;
  }, [state.isStreaming, cancelRequest, saveChatToStore, addLog, characterInfo, fetchMemoryTableData]);

  const handleMemoryTableToggle = useCallback((enabled: boolean) => {
    updateConfig({ memoryTableEnabled: enabled });
    addLog(`[CharacterDialogueChat] Memory table ${enabled ? 'enabled' : 'disabled'}`, 'info');
  }, [updateConfig, addLog]);

  // Spec: refactor-memory-table-to-narrative-timeline / Task 7 —— 记忆模式切换
  const memoryMode = (characterConfig?.memoryMode
    ?? (characterConfig?.memoryTableEnabled ? 'table' : 'off')) as 'narrative' | 'table' | 'off';
  const memoryWriteLevel = (characterConfig?.memoryWriteLevel ?? 'lite') as 'lite' | 'structured';
  const memoryCompactEveryTurns = characterConfig?.memoryCompactEveryTurns ?? 10;

  const handleMemoryModeChange = useCallback((mode: 'narrative' | 'table' | 'off') => {
    updateConfig({ memoryMode: mode });
    addLog(`[CharacterDialogueChat] Memory mode changed to ${mode}`, 'info');
  }, [updateConfig, addLog]);

  const handleMemoryWriteLevelChange = useCallback((level: 'lite' | 'structured') => {
    updateConfig({ memoryWriteLevel: level });
    addLog(`[CharacterDialogueChat] Memory write level changed to ${level}`, 'info');
  }, [updateConfig, addLog]);

  const handleMemoryCompactEveryTurnsChange = useCallback((turns: number) => {
    const safe = Number.isFinite(turns) ? Math.max(2, Math.floor(turns)) : 10;
    updateConfig({ memoryCompactEveryTurns: safe });
    addLog(`[CharacterDialogueChat] Memory compact interval changed to ${safe} turns`, 'info');
  }, [updateConfig, addLog]);

  const handleMemoryTableAutoOrganizeToggle = useCallback((enabled: boolean) => {
    updateConfig({ memoryTableAutoOrganize: enabled });
    addLog(`[CharacterDialogueChat] Memory table auto-organize ${enabled ? 'enabled' : 'disabled'}`, 'info');
  }, [updateConfig, addLog]);

  const handleMemoryTableOrganizeModeChange = useCallback((mode: 'sync' | 'async') => {
    updateConfig({ memoryTableOrganizeMode: mode });
    addLog(`[CharacterDialogueChat] Memory table organize mode changed to ${mode === 'sync' ? '同步整理' : '异步整理'}`, 'info');
  }, [updateConfig, addLog]);

  const handleMemoryTableTemplateAssociate = useCallback((templateId: string, templateName: string) => {
    updateConfig({ memoryTableTemplateId: templateId, memoryTableTemplateName: templateName });
    addLog(`[CharacterDialogueChat] Memory table template associated: ${templateName} (${templateId})`, 'info');
  }, [updateConfig, addLog]);

  // 手动触发表格整理（Spec: add-manual-table-organize-button / Task 1）
  // 未启用实时整理时，用户可通过按钮对未整理的对话记录执行一次性整理。
  // 调用参数与同步整理（onComplete 自动触发）完全一致，保证整理算法与结果一致性；
  // continueFromLast: true 确保仅处理上次整理位置之后的未整理记录。
  const handleManualOrganize = useCallback(async () => {
    if (isOrganizingRef.current) {
      message.warning('表格整理正在进行中，请稍候');
      return;
    }
    const activeEngine = getActiveEngineConfig();
    if (!activeEngine) {
      message.error('未找到可用的 AI 引擎配置，无法执行表格整理');
      addLog('[CharacterDialogueChat] Manual organize skipped: no active engine configured', 'warn');
      return;
    }
    const chatId = characterInfo.characterCardName || characterInfo.characterCardId;
    // Spec: refactor-memory-table-to-narrative-timeline —— narrative 模式不跑旧表格整理，
    // 改为一次性迁移旧表格数据（幂等；无旧数据则直接返回）
    if (memoryModeRef.current === 'narrative') {
      try {
        const migrated = await memoryService.narrative.migrateFromTable(chatId);
        if (migrated.success) {
          message.success(
            migrated.alreadyMigrated
              ? '叙事记忆已就绪（旧表格此前已迁移）'
              : `旧表格已迁移：${migrated.events ?? 0} 条事件 / ${migrated.facts ?? 0} 条事实`
          );
        } else {
          message.error(`迁移失败：${migrated.error ?? '未知错误'}`);
        }
      } catch (error) {
        message.error(`迁移失败：${error instanceof Error ? error.message : String(error)}`);
      }
      return;
    }
    isOrganizingRef.current = true;
    setManualOrganizing(true);
    try {
      addLog('[CharacterDialogueChat] Manual table organize triggered', 'info');
      const result = await memoryService.processChatProgressive(chatId, '', {
        apiKey: activeEngine.api_key || '',
        apiUrl: activeEngine.api_url || '',
        modelName: activeEngine.model_name || '',
        apiMode: activeEngine.api_mode || 'chat_completion'
      }, { continueFromLast: true, minInterval: 3000 });
      if (result.success) {
        message.success(`表格整理完成，共处理 ${result.processedCount} 条记录`);
      } else {
        message.error(`表格整理失败${result.errors?.length ? `：${result.errors[0]}` : ''}`);
      }
      addLog(`[CharacterDialogueChat] Manual table organize finished: processed=${result.processedCount}, errors=${result.errorCount}`, 'info');
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      message.error(`表格整理失败：${errMsg}`);
      addLog(`[CharacterDialogueChat] Manual table organize failed: ${errMsg}`, 'error');
    } finally {
      isOrganizingRef.current = false;
      setManualOrganizing(false);
    }
  }, [characterInfo.characterCardName, characterInfo.characterCardId, getActiveEngineConfig, addLog]);

  const tokenManagementConfig = useMemo(() => ({
    enabled: characterConfig?.tokenManagementEnabled ?? false,
    maxContextTokens: characterConfig?.maxContextTokens ?? 256000,
    reservedForResponse: characterConfig?.reservedForResponse ?? 4096,
    minMessagesToKeep: characterConfig?.minMessagesToKeep ?? 3,
    maxMessagesToKeep: characterConfig?.maxMessagesToKeep ?? 60,
  }), [characterConfig]);

  const handleTokenManagementConfigChange = useCallback((config: Partial<typeof tokenManagementConfig>) => {
    const { enabled, ...rest } = config;
    const mappedConfig: Partial<typeof characterConfig> = {
      ...rest,
      ...(enabled !== undefined && { tokenManagementEnabled: enabled }),
    };
    updateConfig(mappedConfig);
    addLog(`[CharacterDialogueChat] Token management config updated: enabled=${enabled ?? characterConfig?.tokenManagementEnabled}`, 'info');
  }, [updateConfig, addLog, characterConfig]);

  const handleStopOrganizing = useCallback(async () => {
    const chatId = characterInfo.characterCardName || characterInfo.characterCardId;
    try {
      addLog(`[CharacterDialogueChat] Stopping organize task for: ${chatId}`, 'info');
      const result = await memoryService.stopOrganizing(chatId);
      if (result.success) {
        isOrganizingRef.current = false;
        setIsOrganizing(false);
        addLog('[CharacterDialogueChat] Organize task stopped successfully', 'info');
        message.success('已停止表格整理');
      } else {
        addLog('[CharacterDialogueChat] No active organize task to stop', 'warn');
        message.warning('当前没有正在执行的整理任务');
      }
    } catch (error) {
      addLog(`[CharacterDialogueChat] Failed to stop organizing: ${error}`, 'error');
      message.error('停止整理失败');
    }
  }, [characterInfo.characterCardName, characterInfo.characterCardId, addLog]);

  const loadVersions = useCallback(async () => {
    try {
      const versions = await chatVersionService.getVersions(characterInfo.characterCardName);
      versionListRef.current = versions.sort((a, b) => a.timestamp - b.timestamp);
      
      try {
        const index = await chatVersionService.getVersionIndex(characterInfo.characterCardName);
        versionIndexRef.current = index;
      } catch {
        versionIndexRef.current = null;
      }
      
      addLog(`[CharacterDialogueChat] Loaded ${versions.length} versions`, 'info');
    } catch (error) {
      addLog(`[CharacterDialogueChat] Failed to load versions: ${error}`, 'warn');
      versionListRef.current = [];
      versionIndexRef.current = null;
    }
  }, [characterInfo.characterCardName, addLog]);

  useEffect(() => {
    loadVersions();
  }, [loadVersions]);

  const getVersionInfoForMessage = useCallback((message: ChatMessage): typeof message['versionInfo'] => {
    if (message.role !== 'assistant') return undefined;
    if (!versionListRef.current || versionListRef.current.length === 0) return undefined;

    const versions = versionListRef.current;
    const latestVersion = versions[versions.length - 1];
    const index = versionIndexRef.current;

    const getTableSnapshotExists = (vlid: string | undefined) => {
      if (!vlid || !index?.versions) return false;
      const record = index.versions.find((vr: any) => vr.versionLinkId === vlid);
      return record?.tableSnapshot?.exists ?? false;
    };

    const getConsistencyStatus = (vlid: string | undefined) => {
      if (!vlid || !index?.versions) return undefined;
      const record = index.versions.find((vr: any) => vr.versionLinkId === vlid);
      return record?.consistencyStatus as 'matched' | 'mismatched' | 'partial' | undefined;
    };

    for (let i = versions.length - 1; i >= 0; i--) {
      const v = versions[i];
      if (v.timestamp <= message.timestamp + 1000 && v.timestamp >= message.timestamp - 1000) {
        return {
          versionFilePath: v.filePath,
          isLatestVersion: v === latestVersion,
          versionSequenceNumber: v.sequenceNumber,
          versionLinkId: v.versionLinkId,
          tableSnapshotExists: getTableSnapshotExists(v.versionLinkId),
          consistencyStatus: getConsistencyStatus(v.versionLinkId),
          allVersions: versions.map(vv => ({
            fileName: vv.fileName,
            filePath: vv.filePath,
            sequenceNumber: vv.sequenceNumber,
            timestamp: vv.timestamp,
            messageCount: vv.messageCount,
            versionLinkId: vv.versionLinkId,
            tableSnapshotExists: getTableSnapshotExists(vv.versionLinkId),
          })),
        };
      }
    }

    if (message === messagesRef.current[messagesRef.current.length - 1] && message.status === 'sent') {
      return {
        versionFilePath: latestVersion?.filePath || '',
        isLatestVersion: true,
        versionSequenceNumber: latestVersion?.sequenceNumber || 0,
        versionLinkId: latestVersion?.versionLinkId,
        tableSnapshotExists: getTableSnapshotExists(latestVersion?.versionLinkId),
        consistencyStatus: getConsistencyStatus(latestVersion?.versionLinkId),
        allVersions: versions.map(vv => ({
          fileName: vv.fileName,
          filePath: vv.filePath,
          sequenceNumber: vv.sequenceNumber,
          timestamp: vv.timestamp,
          messageCount: vv.messageCount,
          versionLinkId: vv.versionLinkId,
          tableSnapshotExists: getTableSnapshotExists(vv.versionLinkId),
        })),
      };
    }

    return undefined;
  }, []);

  const retryMessageFromVersion = useCallback(async (versionFilePath: string) => {
    // 【Phase 3 / L3 - conversation-mode-optimization-report】版本恢复逻辑改用 messageVersionService（R4）
    if (guardStreaming(state.isStreaming)) return;

    try {
      addLog(`[CharacterDialogueChat] Restoring from version: ${versionFilePath}`, 'info');
      const versionData = await chatVersionService.getVersionContent(versionFilePath);
      if (!versionData || !versionData.messages) {
        message.error('版本数据无效');
        return;
      }

      const restoredMessages = normalizeVersionMessages(versionData.messages);
      const { before: messagesBeforeRetry, last: lastMessage } = truncateBeforeLastAssistant(restoredMessages);

      if (!lastMessage || lastMessage.role !== 'assistant') {
        message.warning('版本数据格式不正确');
        return;
      }

      // ===== 表格跟随回退：恢复对应版本的表格快照 =====
      const chatId = characterInfo.characterCardName || characterInfo.characterCardId;
      await restoreTableSnapshot(
        chatId,
        { versionLinkId: versionData.versionLinkId },
        { memoryService, fetchMemoryTableData, addLog }
      );

      // ===== 数值状态跟随回退（Spec: add-state-version-rollback / Task 4）=====
      // 状态版本按 timestamp 记录（无 versionLinkId），故用版本时间戳走 restoreAt 取该点之前最近快照。
      await restoreStateSnapshot(
        chatId,
        { targetTimestamp: versionData.timestamp },
        { restoreFromVersion: (cid, opts) => characterStateService.restoreFromVersion(cid, opts), addLog }
      );
      dispatchStateUpdated(chatId); // [2026-10-20] 回退后通知 StatePanel 刷新

      const newEmptyMessage = buildPendingAssistantMessage(characterInfo.characterCardName);

      messagesRef.current = [...messagesBeforeRetry, newEmptyMessage];
      dispatch({ type: 'SEND_MESSAGE', messages: [...messagesBeforeRetry, newEmptyMessage] });

      await requestAIResponse(messagesBeforeRetry, newEmptyMessage.id, '', 'dialogue');
    } catch (error) {
      addLog(`[CharacterDialogueChat] Failed to restore from version: ${error}`, 'error');
      message.error('从版本恢复失败');
    }
  }, [state.isStreaming, requestAIResponse, addLog, characterInfo, fetchMemoryTableData]);

  const stateWithVersionInfo = useMemo(() => {
    const messagesWithVersion = state.messages.map((msg) => {
      const versionInfo = getVersionInfoForMessage(msg);
      return { ...msg, versionInfo };
    });

    return { ...state, messages: messagesWithVersion };
  }, [state, getVersionInfoForMessage]);

  // 手动触发上下文压缩（Spec: optimize-agent-interaction-from-openclaw / M3-Task9）
  // 【Phase 1 / H2】isCompressing 迁入 useChatUIStore
  const isCompressing = useChatUIStore(s => s.isCompressing);
  const setIsCompressing = useChatUIStore(s => s.setIsCompressing);
  const compressContext = useCallback(async () => {
    // 【Phase 3 / L8 - conversation-mode-optimization-report】压缩与消息发送互斥（P4）：
    // 流式生成中压缩会截断正在使用的上下文，导致上下文不一致。发送中禁止压缩。
    if (stateRef.current.isStreaming) {
      message.warning('消息发送中，请等待完成后再压缩上下文');
      return;
    }
    setIsCompressing(true);
    try {
      const currentMessages = messagesRef.current;
      if (currentMessages.length === 0) {
        message.info('没有可压缩的对话历史');
        return;
      }

      // 获取当前 token 用量
      const tokenUsage = stateRef.current.tokenUsage;
      if (!tokenUsage) {
        message.info('请先发送消息后再使用压缩功能');
        return;
      }

      // 检查是否需要压缩（SubTask 9.2：token > maxContextTokens * 0.7 时触发）
      if (!shouldCompact(tokenUsage.used, tokenUsage.total)) {
        message.info('当前对话历史在合理范围内，无需压缩');
        return;
      }

      addLog(
        `[Context] Starting context compaction: ${currentMessages.length} messages, ` +
        `${tokenUsage.used}/${tokenUsage.total} tokens`,
        'info'
      );

      // 分割消息：保留近期 N 轮原文，较早消息生成摘要（SubTask 9.2）
      const { toSummarize, toKeep } = splitMessages(currentMessages, KEEP_RECENT_ROUNDS);

      if (toSummarize.length === 0) {
        message.info('没有需要压缩的旧对话');
        return;
      }

      // 获取引擎配置
      const activeEngine = getActiveEngineConfig();
      if (!activeEngine) {
        message.warning('请先配置 AI 引擎');
        return;
      }

      // 构建摘要 prompt（SubTask 9.3）
      const summaryPrompt = buildSummaryPrompt(toSummarize);

      // 构建引擎配置（使用低 temperature 保证摘要质量）
      const engineConfig: AIEngineConfig = {
        id: activeEngine.id,
        name: activeEngine.name,
        api_url: activeEngine.api_url,
        api_key: activeEngine.api_key,
        model_name: activeEngine.model_name,
        api_mode: activeEngine.api_mode,
        api_key_transmission: activeEngine.api_key_transmission,
        max_tokens: 2000, // 摘要不需要太长
        system_prompt: activeEngine.system_prompt,
        temperature: 0.3, // 低温度保证摘要忠实度
        capabilities: activeEngine.capabilities || getDefaultEngineCapabilities(),
      };

      // 调用 AI 生成摘要（复用 ChatEngine 基础设施）
      const engine = ChatEngineFactory.getInstance().getOrCreateDefaultEngine(engineConfig);

      const summary = await new Promise<string>((resolve, reject) => {
        let accumulated = '';
        engine.onStream((chunk: string) => {
          if (chunk) accumulated += chunk;
        });
        engine.onComplete((response: AIResponse) => {
          resolve(response?.content || accumulated);
        });
        engine.onError((error) => {
          reject(new Error(error.message));
        });

        // 发送摘要请求：system prompt 为摘要指令，user 消息为待摘要的对话内容
        const requestMessages: ChatMessage[] = [{
          id: `compaction-request-${Date.now()}`,
          role: 'user',
          content: summaryPrompt,
          timestamp: Date.now(),
          status: 'sent',
        }];
        engine.sendMessage(
          requestMessages,
          '你是一个对话摘要助手。请严格按照要求总结对话内容。',
          engineConfig
        ).catch((err: unknown) => {
          reject(err instanceof Error ? err : new Error(String(err)));
        });
      });

      // 构建压缩后的消息列表（SubTask 9.4：摘要作为 system 消息注入，替换原始消息）
      const summaryMessage = createSummaryMessage(summary);
      const compactedMessages = [summaryMessage, ...toKeep];

      addLog(
        `[Context] Compaction complete: ${currentMessages.length} -> ${compactedMessages.length} messages, ` +
        `summarized ${toSummarize.length} messages, kept ${toKeep.length} recent messages`,
        'info'
      );

      // 更新状态
      dispatch({ type: 'UPDATE_MESSAGES', messages: compactedMessages });
      messagesRef.current = compactedMessages;
      await saveChatToStore(compactedMessages);

      // 更新 token 用量
      const newUsed = TokenCounter.countMessagesTokens(compactedMessages);
      dispatch({ type: 'SET_TOKEN_USAGE', usage: { used: newUsed, total: tokenUsage.total } });

      message.success(`对话历史已压缩：${currentMessages.length} → ${compactedMessages.length} 条消息`);
    } catch (error) {
      // SubTask 9.5：压缩失败降级为直接裁剪（ContextTruncator 会在下次请求时自动裁剪）
      const errorMsg = error instanceof Error ? error.message : String(error);
      addLog(`[Context] Compaction failed, falling back to truncation: ${errorMsg}`, 'warn');
      message.warning(`压缩失败，已降级为裁剪模式：${errorMsg}`);
    } finally {
      setIsCompressing(false);
    }
  }, [getActiveEngineConfig, addLog, saveChatToStore]);

  return {
    state,
    stateWithVersionInfo,
    sendMessage,
    continueConversation,
    // [2026-12-08] 角色自驱（时间轴推进）
    selfDrive,
    /** 当前剧情时间（来自叙事记忆，可能为空） */
    currentStoryTime,
    rollDice,
    retryMessage,
    retryMessageFromVersion,
    editMessage,
    rollbackToMessage,
    addImageMessage,
    // 图片附件管理（Spec: enhance-conversation-image-bubble / Task 10）
    // - updateImageAttachment：通用工具，更新指定消息的 imageAttachment 字段（供 Task 9 阶段状态更新调用）
    // - deleteImageAttachment：删除图片附件（磁盘文件 + manifest + 清空字段）
    // - navigateImageHistory：历史图片导航（切换 currentIndex / currentAssetId）
    updateImageAttachment,
    deleteImageAttachment,
    navigateImageHistory,
    clearChat,
    clearError,
    cancelRequest,
    selectedPersona,
    personas,
    personasLoading,
    characterConfig,
    updateConfig,
    saveConfig,
    resetParameters,
    getEffectiveParams,
    getActiveEngineConfig,
    bindKnowledgeBase,
    unbindKnowledgeBase,
    memoryTableEnabled,
    memoryTableAutoOrganize,
    memoryTableOrganizeMode,
    // Spec: refactor-memory-table-to-narrative-timeline
    memoryMode,
    memoryWriteLevel,
    memoryCompactEveryTurns,
    handleMemoryModeChange,
    handleMemoryWriteLevelChange,
    handleMemoryCompactEveryTurnsChange,
    memoryTableTemplateId: characterConfig?.memoryTableTemplateId ?? null,
    memoryTableTemplateName: characterConfig?.memoryTableTemplateName ?? '',
    isOrganizing,
    // 用户回复生成（Spec: add-ai-user-reply-button / Task 2.5）
    generateUserReply,
    isGeneratingUserReply,
    // 用户输入润色（Spec: refine-user-input-text / Task 2）
    polishInput,
    isPolishingInput,
    fetchMemoryTableData,
    handleMemoryTableToggle,
    handleMemoryTableAutoOrganizeToggle,
    handleMemoryTableOrganizeModeChange,
    handleMemoryTableTemplateAssociate,
    // 手动触发表格整理（Spec: add-manual-table-organize-button / Task 1）
    manualOrganizing,
    handleManualOrganize,
    tokenManagementConfig,
    handleTokenManagementConfigChange,
    handleStopOrganizing,
    getMemoryTableData: () => memoryTableDataRef.current,
    // Token 用量与上下文压缩
    tokenUsage: state.tokenUsage,
    compressContext,
    isCompressing,
    // 首轮初始化（Spec: optimize-dialogue-state-system-and-coordination / Task 10）
    firstRoundPersonaOpen,
    firstRoundInitBusy,
    firstRoundInitError,
    handleFirstRoundPersonaSelected,
  };
}

// 【Phase 2 / M1 - conversation-mode-optimization-report】hook 返回值类型别名。
// 子组件/子 hook 以整体 chat 对象透传（props 透传范式），避免逐字段解构导致编排层膨胀。
export type ChatHook = ReturnType<typeof useCharacterDialogueChat>;
