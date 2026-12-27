// 角色对话业务逻辑Hooks

import { useCallback, useRef, useEffect, useMemo, useState } from 'react';
import { Modal, message } from 'antd';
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
import { characterConfig as characterConfigService, characterChat as characterChatService, ai as aiService, character as characterService, context as contextService, chatHistory as chatHistoryService, memory as memoryService, chatVersion as chatVersionService, asset as assetService, characterState as characterStateService, check as checkService, styleLearn } from '../../../services/characterChatService';
// [2026-12-18] 单模型自适应适配：统一提示词编译器 / 统一协议解析 / 确定性校验与同模型修复
import { buildPromptCore } from './promptCore';
import { compilePrompt } from '../../../../shared/prompt/compilePrompt';
import { normalizeAdaptationSettings, matchModelProfile } from '../../../../shared/modelAdaptation/matchProfile';
import { getSamplingSuggestions } from '../../../../shared/modelAdaptation/modelProfiles';
import { parseProtocol, parseMemoryEdit } from '../../../../shared/protocol/tagParser';
// [2026-12-18 v2.4.4] 反八股排版归一化（动作段/台词段交替去空行）
import { normalizeFormulaicLayout } from '../../../../shared/prompt/layoutNormalizer';
import { validateTurn, summarizeIssueCodes } from '../../../../shared/modelAdaptation/validators';
import { shouldRepair, buildRepairRequest, getRepairTimeoutMs } from '../../../../shared/modelAdaptation/repairPolicy';
import type {
  AdaptationRuntimeConfig,
  AdaptationTelemetry,
  ModelProfile,
  NormalizedAdaptationSettings,
  TaskKind,
  TurnContext,
  ValidationContext,
  ValidationReport,
} from '../../../../shared/modelAdaptation/types';
// 表情显示系统状态（Spec: add-character-expression-system / Task 9）
// 使用 useExpressionStore.getState() 在非 React 上下文（requestAIResponse 回调内）命令式读取可用情绪键
import { useExpressionStore } from '../../../stores/expressionStore';
import { ChatMessage, CharacterInfo, UserPersona, deriveThinkTagMode, ImageAttachment } from './CharacterDialogueChat.types';
// 注意：chatReducer 纯函数已收敛进 useChatGenerationStore 作为状态迁移函数，
// hook 不再通过 useReducer 持有消息状态（Phase 1 / H3）。
import { ChatEngineFactory } from '../../Common/ChatEngine/ChatEngine.factory';
import { ChatEngine } from '../../Common/ChatEngine/ChatEngine';
import { AIEngineConfig, AIResponse, IChatEngine, getDefaultEngineCapabilities } from '../../Common/ChatEngine/ChatEngine.types';
import { buildChatEngineConfig } from './hooks/chatEngineConfig';
import { buildStopSequences, buildRoleAnchorMessage, buildContinueNudgePrompt, buildStateBehaviorPrompt, buildStateUpdateInstruction, DEFAULT_USER_NAME } from './PromptBuilder';
// [2026-12-08] 角色自驱（时间轴推进）纯函数
import {
  buildSelfDrivePrompt,
  normalizeSelfDriveHours,
  normalizeSegmentCount,
  splitSegments,
} from './selfDrivePrompts';

// Spec: optimize-dialogue-state-system-and-coordination / Task 9（数值状态系统注入层）
// Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 6（标签效果统一抽象：选项/表情/状态收敛为 TagEffect + runTagEffects）
import { runTagEffects, optionsEffect, expressionEffect, stateEffect, TagEffect } from './tagEffects';
import { AFFINITY_STATE_DEF } from '../../../../shared/characterState/presets';
import { isFirstRound, validateMatchedInitialValues, defaultValuesFrom, buildPersonaMatchPrompt, parsePersonaMatchResult } from '../../../../shared/characterState/initialValueMatcher';import type { PersonaMatchKind } from '../../../../shared/characterState/initialValueMatcher';
// [2026-10-24] 首轮前若角色卡初始值仍为出厂默认 → 先执行一次「AI 定义角色初始值」（与状态配置面板同一实现）
import { hasUnsetInitialValues } from '../../../../shared/characterState/aiInitialValues';
import { aiDefineInitialValues } from '../characterInitialValuesAI';
// [2026-10-25] 角色卡初始消息为空时，依据「角色卡 + 所选人设」自动生成开场白
import { aiGenerateFirstMessage } from '../characterFirstMessageAI';
import { shouldGenerateFirstMessage } from './firstMessagePrompts';
import type { CharacterStateDef, RuntimeState } from '../../../../shared/characterState/types';
// Spec: optimize-dialogue-state-system-and-coordination / Task 12（跨阶段世界书触发 + 可选衰减）
import { TokenCounter, ContextTruncator } from './TokenManagement';
import { summarizeRagHits } from './utils/ragProvenance';
// Spec: enforce-forbidden-words-and-dialogue-naturalness（禁词线上接线 + 输出合规硬执行；提示词注入收敛到统一编译器）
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
// ==================== 子模块再导出（实现迁至 ./hooks/） ====================

import {
  DEFAULT_MAX_DEDUP_RETRIES,
  VOICE_MAX_RETRIES,
  applySamplingPreset,
  RETRY_SIMILARITY_THRESHOLD,
  CONTINUE_OVERLAP_THRESHOLD,
  shouldStrengthenLength,
  type DedupConfig,
} from './hooks/chatHookUtils';
import {
  dispatchStateUpdated,
  saveStoredConfig,
  useCharacterConfig,
} from './hooks/useCharacterConfig';
import { usePersonas } from './hooks/usePersonas';
import { useReplyAssist } from './hooks/useReplyAssist';
// [2026-12-18] B-01：会话标识统一由角色卡 ID 派生（与聊天文件 / 叙事记忆 / 角色状态 / 向量同源）
// [2026-12-27] 多会话：在基础 chatId 上追加当前活动会话后缀（默认会话保持旧 chatId，存量数据零迁移）
import { deriveSessionChatId, getActiveDialogueSessionId } from '../../../../shared/utils/chatIdentity';
import { useDialogueSessionStore } from '../../../stores/dialogueSessionStore';

export { CHARACTER_STATE_UPDATED_EVENT } from './hooks/useCharacterConfig';
export { shouldStrengthenLength } from './hooks/chatHookUtils';
export { useCharacterConfig } from './hooks/useCharacterConfig';
export { usePersonas } from './hooks/usePersonas';

// ==================== 主对话 Hook ====================

/** 当前对话的会话标识（基础 chatId + 当前活动会话后缀；同名 / 长名近似角色不共享记忆、状态与向量） */
function resolveDialogueChatId(info: Pick<CharacterInfo, 'characterCardId' | 'characterCardName'>): string {
  return deriveSessionChatId(
    info.characterCardId,
    info.characterCardName,
    getActiveDialogueSessionId(info.characterCardId)
  );
}

export function useCharacterDialogueChat(characterInfo: CharacterInfo) {
  const setting = useSettingStore(state => state.setting);
  const saveTestChat = useCharacterChatStore(s => s.saveTestChat);
  // 【Bug 修复】loadChatHistory 在「有历史但无需迁移」或「无历史且无 first_mes」场景下
  // 不会调用 saveChatToStore，导致 currentTestChat 永远为 null，sessionTraits 相关 action
  // （setSessionTraits / updateSessionTrait / addSessionTrait）因 `if (!current) return` 静默 no-op。
  // 引入 setCurrentTestChat 用于在这些场景下显式初始化 currentTestChat。
  const setCurrentTestChat = useCharacterChatStore(s => s.setCurrentTestChat);
  const addLog = useLogStore(state => state.addLog);

  // [2026-12-27] 对话多会话：会话列表 / 当前活动会话（未加载完成前不加载聊天历史，避免先读默认会话再切）
  const dialogueSessionCard = useDialogueSessionStore(s => s.byCard[characterInfo.characterCardId]);
  const loadDialogueSessions = useDialogueSessionStore(s => s.load);
  const createDialogueSession = useDialogueSessionStore(s => s.create);
  const activateDialogueSession = useDialogueSessionStore(s => s.activate);
  const renameDialogueSession = useDialogueSessionStore(s => s.rename);
  const removeDialogueSession = useDialogueSessionStore(s => s.remove);
  const activeSessionId = dialogueSessionCard?.activeSessionId;

  useEffect(() => {
    void loadDialogueSessions(characterInfo.creativeId, characterInfo.characterCardId);
  }, [characterInfo.creativeId, characterInfo.characterCardId, loadDialogueSessions]);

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
  // [2026-12-17] 性能治理：流式批量 dispatch 定时器提升为 ref，卸载时可统一清理
  const streamFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // [2026-12-17] 性能治理：当前请求使用的引擎实例引用（卸载时中止在途请求，释放其事件监听）
  const activeEngineRef = useRef<IChatEngine | null>(null);
  // 组件挂载标记：卸载后不再派发流式刷新
  const mountedRef = useRef(true);

  // 【Phase 1 / H2+H3】对话框打开时重置全局 store（store 为全局单例，须清除上一会话残留）。
  // 声明在 loadChatHistory effect 之前，确保先 reset 再加载历史消息。
  useEffect(() => {
    mountedRef.current = true;
    useChatGenerationStore.getState().reset();
    useChatUIStore.getState().resetUI();
    useChatSessionStore.getState().initSession(characterInfo.characterCardId);
    return () => {
      // [2026-12-17] 性能治理：卸载/关闭时清理流式定时器、作废请求代次、中止在途请求并释放全局消息 store
      mountedRef.current = false;
      requestEpochRef.current += 1;
      if (streamTimeoutHandleRef.current) {
        clearTimeout(streamTimeoutHandleRef.current);
        streamTimeoutHandleRef.current = null;
      }
      if (streamFlushTimerRef.current) {
        clearTimeout(streamFlushTimerRef.current);
        streamFlushTimerRef.current = null;
      }
      if (stateRef.current.isStreaming) {
        try {
          activeEngineRef.current?.cancelRequest();
        } catch {
          // 取消失败不阻断卸载
        }
      }
      useChatGenerationStore.getState().reset();
      useChatUIStore.getState().resetUI();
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
  const streamContentRef = useRef('');
  // 思考增量累积缓冲（Spec: reasoning-content-display-for-llamacpp / Task 2）
  // 与 streamContentRef 同构：engine.onReasoning 累积 delta.reasoning_content 全文，
  // 完成后随消息持久化到 message.reasoning（think_tag_mode='strip' 时不存储）
  const streamReasoningRef = useRef('');
  const targetMessageIdRef = useRef('');
  const isSavingRef = useRef(false);
  // 叙事记忆自动记录开关
  // [2026-12-18] O-11：内部命名改为 memoryAutoRecord（持久化字段键仍为 memoryTableAutoOrganize）
  const memoryAutoRecordRef = useRef(false);
  // 记忆模式与写入档位（记忆表格已下线，仅 narrative / off）
  const memoryModeRef = useRef<'narrative' | 'off'>('off');
  const memoryWriteLevelRef = useRef<'lite' | 'structured'>('lite');
  const memoryCompactEveryTurnsRef = useRef<number>(10);
  // 【Phase 1 / H2】UI 瞬态迁入 useChatUIStore（对齐 V2 useV2UIStore 范式），
  // hook 不再持有本地 UI useState。selector 订阅保证 UI 正常重渲染。
  // [2026-12-18] D-09：已移除记忆表格下线后的遗留 isOrganizing 死状态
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

  // ==================== 对话多会话（v2.10.0） ====================
  /** 切换会话：先落盘当前消息，再切活动会话（聊天历史 effect 会按新 chatId 重新加载） */
  const switchDialogueSession = useCallback(async (sessionId: string) => {
    if (stateRef.current.isStreaming) {
      message.warning('正在生成回复，请先停止再切换会话');
      return;
    }
    if (sessionId === activeSessionId) return;
    await saveChatToStore(messagesRef.current);
    await activateDialogueSession(characterInfo.creativeId, characterInfo.characterCardId, sessionId);
    // 状态面板按新 chatId 重新读取（数值 / 阶段随会话隔离）
    dispatchStateUpdated(resolveDialogueChatId(characterInfo));
    addLog(`[CharacterDialogueChat] 切换对话会话：${sessionId}`, 'info');
  }, [activeSessionId, saveChatToStore, activateDialogueSession, characterInfo, addLog]);

  /** 新建会话并切换（新会话为空 → 触发首轮人设/状态初始化流程） */
  const createNewDialogueSession = useCallback(async () => {
    if (stateRef.current.isStreaming) {
      message.warning('正在生成回复，请先停止再新建会话');
      return;
    }
    await saveChatToStore(messagesRef.current);
    const created = await createDialogueSession(characterInfo.creativeId, characterInfo.characterCardId);
    if (!created) {
      message.error('新建会话失败');
      return;
    }
    dispatchStateUpdated(resolveDialogueChatId(characterInfo));
    addLog(`[CharacterDialogueChat] 新建对话会话：${created}`, 'info');
    message.success('已新建对话会话');
  }, [saveChatToStore, createDialogueSession, characterInfo, addLog]);

  const renameDialogueSessionById = useCallback(async (sessionId: string, title: string) => {
    await renameDialogueSession(characterInfo.creativeId, characterInfo.characterCardId, sessionId, title);
  }, [renameDialogueSession, characterInfo]);

  /** 删除会话（主进程级联清理该会话的聊天记录 / 角色状态 / 状态版本 / 叙事记忆） */
  const deleteDialogueSessionById = useCallback(async (sessionId: string) => {
    if (stateRef.current.isStreaming) {
      message.warning('正在生成回复，请先停止再删除会话');
      return;
    }
    await removeDialogueSession(
      characterInfo.creativeId,
      characterInfo.characterCardId,
      characterInfo.characterCardName,
      sessionId
    );
    dispatchStateUpdated(resolveDialogueChatId(characterInfo));
    addLog(`[CharacterDialogueChat] 删除对话会话：${sessionId}`, 'info');
    message.success('会话已删除');
  }, [removeDialogueSession, characterInfo, addLog]);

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
    const loadChatHistory = async () => {
      // [2026-12-27] 多会话：切会话时先清空当前消息，避免旧会话内容残留在新会话界面
      dispatch({ type: 'CLEAR_MESSAGES' });
      messagesRef.current = [];
      // 等会话索引就绪后再读，避免先读默认会话再切换导致闪烁/串档
      if (!activeSessionId) return;
      try {
        const savedChat = await characterChatService.getTestChat(characterInfo.creativeId, characterInfo.characterCardId);
        if (cancelled) return;
        if (savedChat && savedChat.messages && savedChat.messages.length > 0) {
          const loadedMessages = savedChat.messages as ChatMessage[];
          dispatch({ type: 'UPDATE_MESSAGES', messages: loadedMessages });
          messagesRef.current = loadedMessages;
          addLog(`[CharacterDialogueChat] Loaded ${loadedMessages.length} messages from history`, 'info');
          // 显式设置 currentTestChat，确保 sessionTraits 相关 action 可用；
          // 并做与 store.loadTestChat 一致的 sessionTraits 安全映射（浅拷贝避免共享引用）。
          const loadedSessionTraits = (savedChat as any).sessionTraits;
          if (Array.isArray(loadedSessionTraits)) {
            (savedChat as any).sessionTraits = loadedSessionTraits.map((t: any) => ({ ...t }));
          } else {
            (savedChat as any).sessionTraits = undefined;
          }
          setCurrentTestChat(savedChat);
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
  }, [characterInfo.creativeId, characterInfo.characterCardId, activeSessionId, dispatch]);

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
    memoryAutoRecordRef.current = characterConfig?.memoryTableAutoOrganize ?? false;
    // 记忆表格已下线：只有显式选择 narrative 才启用记忆，其余（含旧 table 值）一律关闭
    memoryModeRef.current = characterConfig?.memoryMode === 'narrative' ? 'narrative' : 'off';
    memoryWriteLevelRef.current = characterConfig?.memoryWriteLevel ?? 'lite';
    memoryCompactEveryTurnsRef.current = characterConfig?.memoryCompactEveryTurns ?? 10;
  }, [
    characterConfig?.memoryTableAutoOrganize,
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
    const chatId = resolveDialogueChatId(characterInfo);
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
        const mode = characterConfig?.memoryMode === 'narrative' ? 'narrative' : 'off';
        if (mode !== 'narrative' || !characterConfig?.memoryTableAutoOrganize) return;
        const text = (content || '').replace(/\s+/g, ' ').trim();
        if (!text) return;
        const chatId = resolveDialogueChatId(characterInfo);
        const summary = `开场：${text.slice(0, 120)}`;
        try {
          const res = await memoryService.narrative.ingest(
            chatId,
            0,
            JSON.stringify({ events: [{ summary, importance: 1 }] }),
            'lite',
            { compactEveryTurns: characterConfig?.memoryCompactEveryTurns ?? 10, maxContextTokens: characterConfig?.maxContextTokens ?? 256000 }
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

  const requestAIResponse = useCallback(async (
    contextMessages: ChatMessage[],
    targetMessageId: string,
    initialContent: string = '',
    promptType: 'dialogue' | 'continuation' = 'dialogue',
    dedupConfig?: DedupConfig,
    /** [2026-12-08] 角色自驱指令（Spec: add-character-self-drive）：追加在 system prompt 最末尾 */
    selfDriveInstruction?: string,
  ) => {
    try {
    // Spec: fix-ai-response-length-degradation / Task 1.1
    // 记录请求起始时间戳，供 engine.onComplete 计算生成耗时（durationSec）
    requestStartTimeRef.current = Date.now();
    const activeEngine = getActiveEngineConfig();
    if (!activeEngine) {
      message.warning('请先在设置中配置AI引擎');
      const noEngineState = stateRef.current;
      const noEngineMsg = noEngineState.messages.find(m => m.id === targetMessageId);
      dispatch({ type: 'STREAM_ERROR', targetMessageId, content: noEngineMsg?.content || '请先配置AI引擎', error: null });
      return;
    }

    const effectiveParams = getEffectiveParams();

    // [2026-12-18] 单模型自适应适配：设置归一化与画像匹配（每轮只调用当前 activeEngine）
    const adaptationSettingsForRound: NormalizedAdaptationSettings = normalizeAdaptationSettings(
      useSettingStore.getState().setting?.modelAdaptation
    );
    const modelNameForRound = String(activeEngine.model_name || (activeEngine as any).id || '');
    const modelProfileForRound: ModelProfile = matchModelProfile(modelNameForRound, adaptationSettingsForRound);

    // [2026-12-18] 采样建议接入：作为默认建议，用户显式参数（角色会话或引擎配置）始终优先；
    // rep_pen / DRY 仅当引擎能力声明支持时才建议（EngineCapabilities 守卫）。
    if (adaptationSettingsForRound.enabled) {
      try {
        const suggestions = getSamplingSuggestions(modelProfileForRound, {
          supportsRepPen: activeEngine.capabilities?.supportsRepPen === true,
          supportsDrySampler: activeEngine.capabilities?.supportsDrySampler === true,
        });
        const cp = characterConfig?.customParameters as Record<string, any> | undefined;
        let appliedAny = false;
        for (const [k, v] of Object.entries(suggestions)) {
          if (v === undefined) continue;
          const explicitByUser = cp?.[k] !== undefined && cp?.[k] !== null;
          const explicitByEngine = (activeEngine as any)?.[k] !== undefined && (activeEngine as any)?.[k] !== null;
          if (!explicitByUser && !explicitByEngine) {
            (effectiveParams as any)[k] = v;
            appliedAny = true;
          }
        }
        if (appliedAny) {
          addLog(`[ModelAdaptation] 采样建议已应用至默认参数（profile=${modelProfileForRound.id}，用户显式参数优先）`, 'info');
        }
      } catch (samplingErr) {
        addLog(`[ModelAdaptation] 采样建议应用失败（忽略）: ${samplingErr instanceof Error ? samplingErr.message : String(samplingErr)}`, 'warn');
      }
    }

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
    const scheduleStreamFlush = () => {
      if (streamFlushTimerRef.current) return;
      streamFlushTimerRef.current = setTimeout(() => {
        streamFlushTimerRef.current = null;
        if (!mountedRef.current) return;
        dispatch({ type: 'STREAM_CHUNK', targetMessageId, content: streamContentRef.current });
      }, STREAM_FLUSH_INTERVAL_MS);
    };
    const flushStreamNow = () => {
      if (!streamFlushTimerRef.current) return;
      clearTimeout(streamFlushTimerRef.current);
      streamFlushTimerRef.current = null;
      if (!mountedRef.current) return;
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
    
    // 辅助模式开启时，为选项块预留额外 token 空间，防止 AI 回复正文占满 max_tokens 后选项被截断
    // 选项块约需 200-300 token（3 个选项 + 标记），预留 512 token 作为安全余量
    // 注意：max_tokens=0 表示不限制，此时不需要 +512（0 会被 ChatEngine 解析为不发送 max_tokens 字段）
    const assistModeNeedsExtraTokens = characterConfig?.customParameters?.assist_mode === true;
    const adjustedMaxTokens = assistModeNeedsExtraTokens && effectiveParams.max_tokens && effectiveParams.max_tokens > 0
      ? effectiveParams.max_tokens + 512
      : effectiveParams.max_tokens;

    // [2026-12-18] 思考内容处理=折叠展示时，为混合思考模型（DeepSeek 等）在「自动/跟随系列」下自动开启请求级思考
    const preferThinkingForRound = deriveThinkTagMode(characterConfig?.customParameters) === 'fold';
    const engineConfigWithParams: AIEngineConfig = buildChatEngineConfig(activeEngine, effectiveParams, {
      maxTokens: adjustedMaxTokens,
      preferThinking: preferThinkingForRound,
      // Stop sequences 防抢话：用户名来自 selectedPersona.name（缺省 'User'），与 PromptBuilder 保持一致；
      // customStopSequences 来自角色会话配置（ParameterPanel 自定义停止序列区）。
      stopSequences: buildStopSequences(
        selectedPersona?.name || 'User',
        characterConfig?.customStopSequencesEnabled
          ? characterConfig.customStopSequences
          : undefined
      ),
      // 【重点标记 - FL-3 死代码修复（H-7）】注入 Agent 模式状态，接通 ChatEngine 智能体路径。
      // ChatEngine 内部再按 capabilities.supportsToolCalling 做双条件守卫（降级保护）。
      agentModeActive,
    });

    initialContentRef.current = initialContent;
    streamContentRef.current = initialContent;
    // 重置思考累积缓冲（Spec: reasoning-content-display-for-llamacpp / Task 2）
    streamReasoningRef.current = '';
    targetMessageIdRef.current = targetMessageId;
    // [2026-12-07] 新一轮生成先清空上一轮的知识库命中提示（重试会复用同一条消息）
    dispatch({ type: 'SET_KNOWLEDGE_HITS', targetMessageId, count: null });

    // ===== [2026-12-18] 单模型自适应：运行时配置汇总 + 并行预取（风格/状态/世界书/随机数/模板）=====
    // 原热路径串行 IPC（styleLearn → getCharacterState → state.load → worldBook.read → roll）
    // 改为与向量检索并行的单一批次，消除首字前的串行等待。
    const settingSnapshotForRound = useSettingStore.getState().setting;
    const debugPromptEnabled = characterConfig?.customParameters?.debug_prompt === true;
    const taskKindForRound: TaskKind = (selfDriveInstruction && selfDriveInstruction.trim())
      ? 'self_drive'
      : (promptType === 'continuation' ? 'continue' : 'dialogue_reply');
    const charNameForRound = characterInfo.characterCardName || 'Character';
    const userNameForRound = selectedPersona?.name || DEFAULT_USER_NAME;
    const stateChatIdForRound = resolveDialogueChatId(characterInfo);
    const stateMaxDeltaForRound = settingSnapshotForRound?.dialogueNaturalness?.stateMaxDelta ?? 10;
    const stateDecayCfg = settingSnapshotForRound?.dialogueNaturalness?.stateDecay;
    const stateDecayForRound: { enabled: boolean; step: number } | null = stateDecayCfg
      ? { enabled: !!stateDecayCfg.enabled, step: typeof stateDecayCfg.step === 'number' && stateDecayCfg.step > 0 ? stateDecayCfg.step : 2 }
      : null;
    let stateDefsForRound: CharacterStateDef[] = [];
    let stateRuntimeForRound: RuntimeState | null = null;
    const minResponseChars = characterConfig?.customParameters?.min_response_chars ?? 300;
    const strengthenLength = shouldStrengthenLength(responseLengthHistoryRef.current, minResponseChars);
    const assistModeForRound = characterConfig?.customParameters?.assist_mode === true;
    const languageForRound = (characterConfig?.customParameters?.language ?? 'zh') as 'zh' | 'en' | 'ja';
    const deAiEnabledForRound = settingSnapshotForRound?.dialogueNaturalness?.deAiEnabled !== false;
    const randomCheckEnabledForRound =
      characterConfig?.customParameters?.random_check_enabled === true ||
      (characterConfig?.customParameters as any)?.randomCheckEnabled === true;

    let forbiddenWordsConfig: ForbiddenWordsConfig | undefined;
    {
      const fwConfig = settingSnapshotForRound?.forbiddenWords;
      if (fwConfig?.enabled && Array.isArray(fwConfig.categories) && fwConfig.categories.length > 0) {
        forbiddenWordsConfig = fwConfig;
      }
    }

    let expressionKeysForRound: string[] = [];
    try {
      const exprStore = useExpressionStore.getState();
      const uploaded = typeof exprStore.getUploadedEmotionKeys === 'function'
        ? exprStore.getUploadedEmotionKeys()
        : [];
      expressionKeysForRound = (uploaded && uploaded.length > 0)
        ? uploaded
        : exprStore.getAvailableEmotionKeys();
    } catch {
      expressionKeysForRound = [];
    }
    const expressionEnabledForRound =
      expressionKeysForRound.length > 0 &&
      characterConfig?.customParameters?.expression_display !== false;

    const memoryModeNow = memoryModeRef.current;
    const memoryAutoRecordNow = memoryAutoRecordRef.current;
    const memoryWriteLevelNow = memoryWriteLevelRef.current;
    const runtimeForRound: AdaptationRuntimeConfig = {
      deAiEnabled: deAiEnabledForRound,
      forbiddenWords: forbiddenWordsConfig,
      assistMode: assistModeForRound,
      expressionEnabled: expressionEnabledForRound,
      expressionKeys: expressionKeysForRound,
      language: languageForRound,
      minResponseChars,
      strengthenLength,
      randomCheckEnabled: randomCheckEnabledForRound,
      memoryNarrativeEnabled: memoryModeNow === 'narrative',
      memoryAutoRecord: memoryAutoRecordNow,
      memoryWriteLevel: memoryWriteLevelNow,
      stateDrivenEnabled: promptType === 'dialogue',
    };

    const adaptationPreloadPromise = (async () => {
      const promptInfo = {
        characterCardName: characterInfo.characterCardName,
        personality: characterInfo.personality,
        characterCardContent: characterInfo.characterCardContent,
        scenario: characterInfo.scenario,
        mes_example: characterInfo.mes_example,
        first_mes: characterInfo.first_mes,
        system_prompt: characterInfo.system_prompt,
        creator_notes: characterInfo.creator_notes,
      };
      const { characterContext, personaSection, charName } = buildPromptCore(
        promptInfo,
        selectedPersona || undefined
      );

      const templatePromise = (async (): Promise<string | undefined> => {
        try {
          const templateId = promptType === 'continuation' ? 'creative-chat.continuation' : 'creative-chat.dialogue';
          const promptResult = await window.electronAPI.prompt.build(templateId, {
            char_name: charName,
            user_name: userNameForRound,
            table_edit_instruction: '',
            character_context: characterContext,
            persona_section: personaSection,
          });
          if (promptResult?.success && promptResult.data?.systemPrompt) {
            return promptResult.data.systemPrompt as string;
          }
        } catch (tplErr) {
          addLog(`[PromptCompile] 获取提示词模板失败，使用内置 canonical 模板: ${tplErr instanceof Error ? tplErr.message : String(tplErr)}`, 'warn');
        }
        return undefined;
      })();

      const stylePromise = (async () => {
        if (promptType !== 'dialogue') return null;
        try {
          const styleResource = await styleLearn.get(characterInfo.characterCardId);
          return styleResource?.profile ?? null;
        } catch (styleErr) {
          addLog(`[CharacterDialogueChat] 读取角色风格档案失败（跳过注入）: ${styleErr instanceof Error ? styleErr.message : String(styleErr)}`, 'warn');
          return null;
        }
      })();

      const statePromise = (async () => {
        if (promptType !== 'dialogue') return null;
        try {
          const cardDefs = await characterService.getCharacterState(characterInfo.characterCardId);
          const defs: CharacterStateDef[] = Array.isArray(cardDefs) && cardDefs.length > 0
            ? cardDefs
            : [AFFINITY_STATE_DEF];
          const runtime = await characterStateService.load(stateChatIdForRound, defs);
          return {
            defs,
            runtime,
            behaviorPrompt: buildStateBehaviorPrompt(runtime, defs),
            updateInstruction: buildStateUpdateInstruction(stateMaxDeltaForRound, defs),
          };
        } catch (stateErr) {
          addLog(`[CharacterDialogueChat] 状态系统加载失败，本轮跳过状态注入: ${stateErr instanceof Error ? stateErr.message : String(stateErr)}`, 'warn');
          return null;
        }
      })();

      const rollPromise = (async (): Promise<number | null> => {
        if (promptType !== 'dialogue') return null;
        const manualRoll = pendingManualRollRef.current;
        if (manualRoll !== null) {
          pendingManualRollRef.current = null;
          addLog(`[RandomCheck] 使用手动点数=${manualRoll}`, 'info');
          return manualRoll;
        }
        if (!randomCheckEnabledForRound) return null;
        try {
          const res = await checkService.roll();
          if (res.success && typeof res.value === 'number') {
            addLog(`[RandomCheck] 本回合判定点数=${res.value}`, 'info');
            return res.value;
          }
          addLog(`[RandomCheck] 生成随机数失败，本轮不做概率判定: ${res.error ?? '点数缺失'}`, 'warn');
          return null;
        } catch (error) {
          addLog(`[RandomCheck] 生成随机数异常，本轮不做概率判定: ${error instanceof Error ? error.message : String(error)}`, 'warn');
          return null;
        }
      })();

      const [templatePrompt, styleProfile, stateData, rollValue] = await Promise.all([
        templatePromise,
        stylePromise,
        statePromise,
        rollPromise,
      ]);

      return {
        characterContext,
        personaSection,
        charName,
        templatePrompt,
        styleProfile,
        stateData,
        rollValue,
      };
    })();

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
          // [2026-12-18] B-04：keywordItems 为可选字段，先归一为非空数组再计数与遍历（消除 possibly undefined）
          const keywordItems = contextResult.keywordItems || [];
          const keywordCount = keywordItems.length;
          addLog(`[CharacterDialogueChat] Retrieved ${vectorContextItems.length} context items (vector: ${vectorCount}, keyword: ${keywordCount})`, 'info');
          if (keywordCount > 0) {
            // [2026-12-18 日志降噪] 默认只记录命中条数，避免热路径打印完整 keyword JSON；调试开关下保留明细
            if (debugPromptEnabled) {
              addLog(`[CharacterDialogueChat] Keyword matches: ${JSON.stringify(keywordItems.map((item: any) => ({ name: item.metadata?.entryName, keys: item.metadata?.matchedKeys })))}`, 'info');
            } else {
              addLog(`[CharacterDialogueChat] Keyword matches: ${keywordCount} 条`, 'info');
            }
          }
        } else {
          addLog(`[CharacterDialogueChat] retrieveWithKeywords returned no items`, 'info');
        }
      }
    } catch (error) {
      addLog(`[CharacterDialogueChat] Context retrieval failed: ${error instanceof Error ? error.message : 'Unknown error'}`, 'warn');
      console.error('[CharacterDialogueChat] Context retrieval error:', error);
    }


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
          const ragChatId = resolveDialogueChatId(characterInfo);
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


    // ========== 叙事记忆数据获取 ==========
    let memoryContextText = '';
    const memoryMode = memoryModeRef.current;
    if (memoryMode === 'narrative') {
      try {
        const chatId = resolveDialogueChatId(characterInfo);
        addLog(`[NarrativeMemory] narrative 模式，请求注入上下文: chatId=${chatId}`, 'info');
        const narrative = await memoryService.narrative.getContext(chatId, {
          maxContextTokens: characterConfig?.maxContextTokens ?? 256000,
        });
        if (narrative.success && narrative.text && narrative.text.trim()) {
          memoryContextText = narrative.text;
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
    } else {
      addLog('[NarrativeMemory] 记忆未启用（叙事记忆关闭），跳过上下文获取', 'info');
    }

    // 准备发送给 AI 的上下文消息（不修改 messages state，仅修改发送给 AI 的内容）
    let messagesToSend = [...contextMessages];

    // ===== [2026-12-18] 单模型自适应：统一编译器（替代 hooks 内联字符串拼接） =====
    const preloadedForRound = await adaptationPreloadPromise;
    if (preloadedForRound.stateData) {
      stateDefsForRound = preloadedForRound.stateData.defs;
      stateRuntimeForRound = preloadedForRound.stateData.runtime;
    }
    // 风格指纹规避 / 创意轮换：由同一纯函数工具产出，作为动态上下文交给编译器
    let styleAvoidancePromptForRound = '';
    let creativeRotationPromptForRound = '';
    if (promptType === 'dialogue') {
      const recentAssistantReplies = messagesToSend
        .filter(m => m.role === 'assistant' && m.content)
        .slice(-STYLE_FINGERPRINT_WINDOW)
        .map(m => m.content);
      if (recentAssistantReplies.length >= 3) {
        const fingerprint = extractStyleFingerprint(recentAssistantReplies);
        styleAvoidancePromptForRound = buildStyleAvoidancePrompt(fingerprint) || '';
      }
      const lastUserMessageForRotation = [...messagesToSend].reverse().find(m => m.role === 'user')?.content || '';
      const rotationSeed = hashString(lastUserMessageForRotation) + (dedupConfig?.retryCount ?? 0) * 97;
      creativeRotationPromptForRound = buildCreativeRotationPrompt(rotationSeed) || '';
    }

    const turnContextForRound: TurnContext = {
      taskKind: taskKindForRound,
      modelName: modelNameForRound,
      charName: charNameForRound,
      userName: userNameForRound,
      templatePrompt: preloadedForRound.templatePrompt,
      characterContext: preloadedForRound.characterContext,
      personaSection: preloadedForRound.personaSection,
      globalSystemPrompt: activeEngine.system_prompt?.trim() || undefined,
      runtime: runtimeForRound,
      context: {
        stateBehavior: preloadedForRound.stateData?.behaviorPrompt || undefined,
        stateUpdateInstruction: preloadedForRound.stateData?.updateInstruction || undefined,
        knowledgeItems: vectorContextItems,
        chatHistoryItems,
        memoryContextText: memoryContextText || undefined,
        styleAvoidancePrompt: styleAvoidancePromptForRound || undefined,
        creativeRotationPrompt: creativeRotationPromptForRound || undefined,
        styleProfile: preloadedForRound.styleProfile,
        pendingRandomRoll: preloadedForRound.rollValue,
        selfDriveInstruction,
      },
      stateDefs: stateDefsForRound,
    };
    const compiledForRound = compilePrompt(turnContextForRound, modelProfileForRound, adaptationSettingsForRound);
    let effectiveSystemPrompt = compiledForRound.systemPrompt;
    const adaptationValidationContext: ValidationContext = {
      taskKind: taskKindForRound,
      stateRequired: promptType === 'dialogue' && stateDefsForRound.length > 0,
      stateDefs: stateDefsForRound,
      memoryRequired: memoryModeNow === 'narrative' && memoryAutoRecordNow,
      expressionEnabled: expressionEnabledForRound,
      assistMode: assistModeForRound,
      forbiddenWords: forbiddenWordsConfig,
      minResponseChars,
      userName: userNameForRound,
    };
    const adaptationRoundMeta = {
      settings: adaptationSettingsForRound,
      profile: modelProfileForRound,
      taskKind: taskKindForRound,
      validationContext: adaptationValidationContext,
      compiled: compiledForRound,
    };
    const promptSectionSummary = compiledForRound.sections.map(s => `${s.id}:${s.chars}`).join(', ');
    addLog(
      `[PromptCompile] profile=${compiledForRound.profileId} family=${compiledForRound.family} dialect=${compiledForRound.dialectLevel} ` +
      `chars=${effectiveSystemPrompt.length} tokens≈${compiledForRound.estimatedTokens} buildMs=${compiledForRound.buildMs} sections=[${promptSectionSummary}]`,
      'info'
    );
    if (debugPromptEnabled) {
      addLog(`[PromptCompile:debug] ${effectiveSystemPrompt}`, 'info');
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

    // [2026-12-18] 原 hooks 内联 `<instructions>` 指令栈拼接已整体迁移到统一编译器 compilePrompt：
    // 静态前缀（角色/规则/风格护栏/方言/输出契约）+ 动态上下文区 + 任务末尾段（台词收尾约束 / 自驱指令互斥），
    // 记忆写入协议仅注入一次（移除末尾重复提醒），旧模板运行时正则补丁不再执行。
    addLog('[CharacterDialogueChat] 提示词构建完成，开始 Token 管理', 'info');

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


    const engine = ChatEngineFactory.getInstance().getOrCreateDefaultEngine(engineConfigWithParams);
    // [2026-12-17] 记录当前引擎引用，供组件卸载时中止在途请求
    activeEngineRef.current = engine;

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
      // [2026-12-18 v2.4.4] 排版归一化后文本会变短（去掉段间空行），需计入内容保护豁免
      let layoutNormalized = false;
      if (deriveThinkTagMode(characterConfig?.customParameters) === 'strip') {
        const beforeStripLen = finalContent.length;
        finalContent = stripThinkingTags(finalContent);
        if (finalContent.length !== beforeStripLen) {
          thinkTagsStripped = true;
          addLog(`[CharacterDialogueChat] think 标签已剥离，原始长度: ${beforeStripLen}, 剥离后: ${finalContent.length}`, 'info');
        }
      }

      // ===== [2026-12-18 v2.4.4] 排版归一化：消除「一段动作 / 空行 / 一句台词」的八股交替 =====
      // 提示词层已加入反八股规则；此处在交付前做确定性兜底：相邻的纯动作段与纯台词段之间的空行
      // 合并成单换行（不删改任何文字，协议标签区不动），避免成品一眼就是 AI 模板。
      {
        const beforeLayout = finalContent;
        const normalized = normalizeFormulaicLayout(finalContent);
        if (normalized !== beforeLayout) {
          finalContent = normalized;
          layoutNormalized = true;
          addLog(`[CharacterDialogueChat] 已归一化八股排版（${beforeLayout.length} → ${normalized.length} chars）`, 'info');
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
        const missingExpression = expressionEnabledForRound && !contentUpper.includes('EXPRESSION');
        const missingOptions = assistModeNow && !contentUpper.includes('OPTIONS');
        if (missingExpression || missingOptions || missingStateUpdate) {
          if (finishReason === 'length') {
            addLog('[CharacterDialogueChat] 标签缺失定性：输出预算截断（finish_reason=length）导致标签丢失，不发起补发。建议提升 max_tokens 或请求级关闭思考', 'warn');
          } else {
            addLog(`[CharacterDialogueChat] 标签缺失定性：模型未生成（缺表情=${missingExpression}, 缺选项=${missingOptions}, 缺状态=${missingStateUpdate}），发起一次标签补发`, 'warn');
            try {
              const availableEmotionKeys = useExpressionStore.getState().getAvailableEmotionKeys();
              // [2026-12-18] 日志降噪：不再输出 400 字回复尾部，仅保留长度（调试开关下才输出正文）
              const contentTail = debugPromptEnabled
                ? finalContent.substring(Math.max(0, finalContent.length - 400))
                : `[已省略 ${Math.min(400, finalContent.length)} 字尾部内容，长度=${finalContent.length}]`;
              const repairUserParts: string[] = [
                '以下是一段 AI 回复的结尾，它缺少系统要求的标签。请只输出标签行，不要输出任何正文、解释或其他文字：',
                '',
              ];
              // 按 STATE_UPDATE → 选项 → 表情 的末尾顺序编号，与【系统提醒】声明的标签集合对齐
              let repairStep = 1;
              if (missingStateUpdate) {
                const stateLabels = stateDefsForRound.map(d => `${d.label}(${d.key})`).join('、');
                repairUserParts.push(
                  `${repairStep++}. 必须输出状态更新标签：<<<STATE_UPDATE>>>键名:增减值(变更理由);键名:增减值(变更理由)<<<END_STATE_UPDATE>>>`,
                  `   可调整的键：${stateLabels}；每个键后面必须用括号写一句剧情依据作为变更理由（本轮剧情无实质影响的键值输出 none）`,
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

      // ===== [2026-12-18] 单模型自适应：确定性后置校验 + 同模型至多 1 次定向修复 =====
      // 校验发生在标签补发之后、tagEffects 落库之前：修复输出若被采纳，状态/记忆/表情只回写一次；
      // 修复超时/失败/未改善 → fail-open 保留原回复，绝不阻塞交付。
      let adaptationValidationReport: ValidationReport | null = null;
      let adaptationRepaired = false;
      let adaptationRepairMs: number | undefined;
      try {
        const parsedBefore = parseProtocol(finalContent);
        const reportBefore: ValidationReport = adaptationRoundMeta.settings.enabled
          ? validateTurn(finalContent, parsedBefore, adaptationRoundMeta.profile, adaptationRoundMeta.validationContext)
          : { ok: true, severity: 'ok', issues: [] };
        adaptationValidationReport = reportBefore;
        let adoptedContent = finalContent;
        if (adaptationRoundMeta.settings.enabled && shouldRepair(reportBefore, adaptationRoundMeta.settings, adaptationRoundMeta.taskKind)) {
          const repairStart = Date.now();
          const repairReq = buildRepairRequest(finalContent, reportBefore, adaptationRoundMeta.profile, {
            charName: charNameForRound,
            userName: userNameForRound,
            taskKind: taskKindForRound,
          });
          const repairTimeoutMs = getRepairTimeoutMs(adaptationRoundMeta.settings);
          const repairConfig: AIEngineConfig = { ...engineConfigWithParams, thinking_mode: 'off' };
          const repairEngine = new ChatEngine();
          const repairText = await new Promise<string | null>((resolve) => {
            let settled = false;
            const done = (v: string | null) => {
              if (!settled) { settled = true; resolve(v); }
            };
            const timer = setTimeout(() => done(null), repairTimeoutMs);
            repairEngine.onError(() => { clearTimeout(timer); done(null); });
            repairEngine.onComplete((resp: AIResponse) => { clearTimeout(timer); done(resp?.content || ''); });
            repairEngine.sendMessage(
              repairReq.messages.map((m, idx) => ({
                id: `adapt-repair-${Date.now()}-${idx}`,
                role: m.role as any,
                content: m.content,
                timestamp: Date.now(),
              })),
              repairReq.systemPrompt,
              repairConfig
            ).catch(() => { clearTimeout(timer); done(null); });
          });
          adaptationRepairMs = Date.now() - repairStart;
          if (repairText && repairText.trim()) {
            const cleanedRepairText = stripThinkingTags(repairText).trim();
            if (cleanedRepairText) {
              const parsedAfter = parseProtocol(cleanedRepairText);
              const reportAfter = validateTurn(cleanedRepairText, parsedAfter, adaptationRoundMeta.profile, adaptationRoundMeta.validationContext);
              const beforeViolations = reportBefore.issues.filter(i => i.severity === 'violation').length;
              const afterViolations = reportAfter.issues.filter(i => i.severity === 'violation').length;
              if (reportAfter.severity !== 'violation' || afterViolations < beforeViolations) {
                adoptedContent = cleanedRepairText;
                adaptationValidationReport = reportAfter;
                adaptationRepaired = true;
                addLog(
                  `[ModelAdaptation] 同模型定向修复成功：violations ${beforeViolations} → ${afterViolations}（${adaptationRepairMs}ms，profile=${adaptationRoundMeta.profile.id}）`,
                  'info'
                );
              } else {
                addLog(
                  `[ModelAdaptation] 定向修复未改善违规（violations ${beforeViolations} → ${afterViolations}），保留原回复`,
                  'warn'
                );
              }
            }
          } else {
            addLog(`[ModelAdaptation] 定向修复超时/失败（${adaptationRepairMs}ms），fail-open 保留原回复`, 'warn');
          }
        }
        finalContent = adoptedContent;
        // [2026-12-18] 思考内容兜底回填：若流式 onReasoning 未累积（非流式回退/分片异常），
        // 用 onComplete 汇总的 response.reasoningContent 补回，避免折叠块丢失。
        const serverReasoning = response?.reasoningContent || '';
        if (reasoningThinkMode !== 'strip' && serverReasoning && !streamReasoningRef.current) {
          streamReasoningRef.current = serverReasoning;
          dispatch({ type: 'STREAM_REASONING', targetMessageId, reasoning: serverReasoning });
        }
        const issueCodes = summarizeIssueCodes(adaptationValidationReport);
        const telemetry: AdaptationTelemetry = {
          profileId: adaptationRoundMeta.compiled.profileId,
          family: adaptationRoundMeta.compiled.family,
          dialectLevel: adaptationRoundMeta.compiled.dialectLevel,
          promptBuildMs: adaptationRoundMeta.compiled.buildMs,
          estimatedTokens: adaptationRoundMeta.compiled.estimatedTokens,
          repairMs: adaptationRepairMs,
          issueCodes,
          severity: adaptationValidationReport.severity,
          repaired: adaptationRepaired,
          timestamp: Date.now(),
        };
        addLog(
          `[ModelAdaptation] profile=${telemetry.profileId} family=${telemetry.family} dialect=${telemetry.dialectLevel} ` +
          `severity=${telemetry.severity} repaired=${telemetry.repaired} issues=[${issueCodes.join(',') || '-'}] ` +
          `tokens≈${telemetry.estimatedTokens} buildMs=${telemetry.promptBuildMs}`,
          telemetry.severity === 'ok' ? 'info' : 'warn'
        );
        try {
          localStorage.setItem('cc:model-adaptation:last', JSON.stringify({
            profileId: telemetry.profileId,
            family: telemetry.family,
            dialectLevel: telemetry.dialectLevel,
            promptBuildMs: telemetry.promptBuildMs,
            estimatedTokens: telemetry.estimatedTokens,
            issueCodes,
            severity: telemetry.severity,
            repaired: telemetry.repaired,
            timestamp: telemetry.timestamp,
          }));
        } catch {
          // localStorage 不可用时忽略（仅诊断展示用途）
        }
      } catch (adaptErr) {
        addLog(
          `[ModelAdaptation] 校验/修复异常（fail-open 继续原流程）: ${adaptErr instanceof Error ? adaptErr.message : String(adaptErr)}`,
          'warn'
        );
      }

      // ===== [2026-12-18 v2.4.5] 正文为空兜底：模型只输出协议标签（无正文）时不落库 =====
      // 背景（取自真实日志 req-mxt5egw6-gavhtp）：角色自驱没有 user 消息，messages 末尾是上一条
      // assistant 回复，模型会把它当成续写前缀，只补齐「上一条缺失的末尾标签」而不产出正文；
      // 标签剥离后 displayContent 为空，原逻辑仍以 sent 保存空白气泡，并重复回写状态/记忆标签。
      // 修复：剥离协议标签后正文为空 → 不走 tagEffects（不回写状态/记忆/表情）；
      // 自驱场景自动重试 1 次，其余场景置错误态提示重试。
      {
        const proseAfterTags = stripThinkingTags(parseProtocol(finalContent).prose || '').trim();
        if (!proseAfterTags) {
          const isSelfDriveRound = taskKindForRound === 'self_drive';
          const selfDriveRetryCount = dedupConfig?.selfDriveRetryCount ?? 0;
          addLog(
            `[CharacterDialogueChat] 剥离协议标签后正文为空（raw=${finalContent.length} chars, selfDrive=${isSelfDriveRound}, selfDriveRetry=${selfDriveRetryCount}），中止落库`,
            'error'
          );
          if (isSelfDriveRound && selfDriveRetryCount < 1) {
            streamContentRef.current = initialContentRef.current;
            const emptyRetryState = stateRef.current;
            const emptyRetryMessages = emptyRetryState.messages.map(msg =>
              msg.id === targetMessageId
                ? { ...msg, content: initialContentRef.current, status: 'sending' as const }
                : msg
            );
            dispatch({ type: 'UPDATE_MESSAGES', messages: emptyRetryMessages });
            dispatch({ type: 'SET_LOADING', isLoading: true, isStreaming: true });
            requestAIResponse(contextMessages, targetMessageId, initialContentRef.current, promptType, {
              ...dedupConfig,
              selfDriveRetryCount: selfDriveRetryCount + 1,
            }, selfDriveInstruction).catch(err => {
              const errMsg = err instanceof Error ? err.message : String(err);
              addLog(`[CharacterDialogueChat] Self-drive empty-prose retry failed: ${errMsg}`, 'error');
              message.error(`自驱重试失败: ${errMsg}`);
            });
            return;
          }
          dispatch({
            type: 'STREAM_ERROR',
            targetMessageId,
            content: isSelfDriveRound ? '自驱生成失败：模型只输出了协议标签，没有生成正文，请重试' : '模型只输出了协议标签，没有生成正文，请重试',
            error: null,
          });
          message.warning('模型只输出了协议标签，没有生成正文，请重试');
          return;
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
      // [2026-12-27] 本轮数值变更记录（变更值 + 理由），由 stateEffect 回传后挂到本条 assistant 消息
      let stateChangesForRound: ChatMessage['stateChanges'];
      const assistModeEnabled = characterConfig?.customParameters?.assist_mode === true;
      const tagEffectsList: TagEffect<any>[] = [];
      if (assistModeEnabled) tagEffectsList.push(optionsEffect);
      tagEffectsList.push(expressionEffect);
      if (promptType === 'dialogue' && stateDefsForRound.length > 0) tagEffectsList.push(stateEffect);
      const { cleanedContent, strippedFlags } = await runTagEffects(finalContent, tagEffectsList, {
        chatId: resolveDialogueChatId(characterInfo),
        addLog,
        stateDefs: stateDefsForRound,
        stateMaxDelta: stateMaxDeltaForRound,
        stateDecay: stateDecayForRound,
        statePrevValues: stateRuntimeForRound?.values,
        characterStateUpdate: (cid, defs, deltas, maxDelta, decay) =>
          characterStateService.update(cid, defs, deltas, maxDelta, decay),
        onStateChanges: (changes) => {
          stateChangesForRound = changes.length > 0 ? changes : undefined;
        },
        onStateApplied: () => {
          // [2026-10-20] 每轮 AI 状态更新落库后通知 StatePanel 实时刷新
          dispatchStateUpdated(resolveDialogueChatId(characterInfo));
        },
        applyExpression: (emotion) => { parsedEmotion = emotion; },
        applyOptions: (options) => { suggestedOptions = options; },
      });
      finalContent = cleanedContent;
      optionsStripped = strippedFlags.includes('options');
      emotionStripped = strippedFlags.includes('emotion');
      stateTagStripped = strippedFlags.includes('stateTag');
      // 【2026-12-18 日志降噪】未匹配到情绪标记时只记录关键字与长度，不再打印 300 字正文尾部；
      // 需要排查时由 debug_prompt 开关输出完整 system prompt。
      if (parsedEmotion === null && expressionEnabledForRound) {
        const hasExpressionKeyword = finalContent.includes('EXPRESSION') || finalContent.includes('expression');
        addLog(
          `[CharacterDialogueChat] 未匹配到情绪标记，回退默认表情。含 EXPRESSION 关键字: ${hasExpressionKeyword}，正文长度: ${finalContent.length}`,
          'warn'
        );
      }

      // ===== 异步整理模式：检测并执行tableEdit命令（保留原始内容，HTML注释对用户不可见） =====
      let displayContent = finalContent;
      let hasAsyncCommands = false;


      const memoryTurn = contextMessages.filter(m => m.role === 'user').length;
      // Spec: refactor-memory-table-to-narrative-timeline —— narrative 模式 sync/async 均随回复内联写入
      const narrativeAsync = memoryModeRef.current === 'narrative' && memoryAutoRecordRef.current;

      if (narrativeAsync) {
        // Spec: refactor-memory-table-to-narrative-timeline / Task 4 —— 叙事记忆异步写入
        // [2026-12-18] 统一标签解析器：桌面端与 LAN 共用 shared/protocol/tagParser.parseMemoryEdit
        const memParsed = parseMemoryEdit(finalContent);
        const memMatch = memParsed.matched;
        const memoryChatId = resolveDialogueChatId(characterInfo);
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
                  { compactEveryTurns: memoryCompactEveryTurnsRef.current, maxContextTokens: characterConfig?.maxContextTokens ?? 256000 }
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
          displayContent = memParsed.cleanedContent;

          const payloadText = memParsed.payload || '';
          addLog(
            `[NarrativeMemory] 检测到 <memoryEdit>，异步写入: chatId=${memoryChatId}, turn=${memoryTurn}, level=${level}`,
            'info'
          );

          void (async () => {
            try {
              const res = await memoryService.narrative.ingest(memoryChatId, memoryTurn, payloadText, level, {
                compactEveryTurns: memoryCompactEveryTurnsRef.current,
                maxContextTokens: characterConfig?.maxContextTokens ?? 256000,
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
            }, selfDriveInstruction).catch(err => {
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
          }, selfDriveInstruction).catch(err => {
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
        requestAIResponse(contextMessages, targetMessageId, initialContentRef.current, promptType, nextDedupConfig, selfDriveInstruction).catch(err => {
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
      const isAsyncMode = hasAsyncCommands && memoryModeRef.current === 'narrative';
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
      if (!isAsyncMode && !thinkTagsStripped && !optionsStripped && !emotionStripped && !stateTagStripped && !stopTruncated && !layoutNormalized && existingContent.length > 0 && displayContent.length < existingContent.length) {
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
          // [2026-12-27] 本轮数值变更（变更值 + 理由），气泡展示并随消息持久化
          stateChanges: stateChangesForRound,
          // [2026-12-18] 思考内容兜底：显式携带 reasoning，避免 stateRef 快照滞后或
          // onReasoning 未累积时折叠块丢失；strip 模式按语义不保留。
          reasoning:
            reasoningThinkMode === 'strip'
              ? undefined
              : (msg.reasoning || streamReasoningRef.current || response?.reasoningContent || undefined),
        };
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
        // [2026-12-27] 本轮数值变更透传，刷新后气泡仍展示变更值与理由
        stateChanges: msg.stateChanges,
      }));

      // 使用 setTimeout 延迟保存，避免在状态更新过程中执行异步操作
      setTimeout(() => {
        saveChatToStore(messagesToSave).catch(err => {
          addLog(`[CharacterDialogueChat] Failed to save chat: ${err instanceof Error ? err.message : 'Unknown error'}`, 'error');
        });
      }, 0);

      dispatch({ type: 'STREAM_COMPLETE', messages: finalMessages });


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
          const incrementalChatId = resolveDialogueChatId(characterInfo);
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


    // 续写去重重试：注入 continue_nudge_prompt system 消息到对话末尾
    // Spec: optimize-chat-ai-intelligence / Task 5.3 + Task 8.2 + Scenario: 续写去重
    // Task 8.2 实现：buildContinuationPrompt 末尾已含 nudge 段落（Task 8.1），
    //   重试时通过 injectContinueNudge=true 在消息数组末尾追加 system 消息，
    //   形成"system prompt 段落 + 消息数组末尾 system 消息"双重提示，强化 AI 不重复已有内容。
    // 注：buildContinuationPrompt 在 Step B 已构建 effectiveSystemPrompt 时调用，
    //   重试时 requestAIResponse 重新进入会再次构建（始终含 nudge 段落）。
    let messagesToSendFinal = messagesToUse;

    // [2026-12-18 v2.4.4] 历史同样做去八股归一：避免旧消息的「动作段/空行/台词段」作为 few-shot 继续诱导模型
    // 仅改发出去的副本，不动已存储消息。
    if (messagesToSendFinal.length > 0) {
      messagesToSendFinal = messagesToSendFinal.map(m => {
        if (m.role !== 'assistant' || typeof m.content !== 'string') return m;
        const normalized = normalizeFormulaicLayout(m.content);
        return normalized === m.content ? m : { ...m, content: normalized };
      });
    }

    // [2026-12-18 v2.4.5] 角色自驱：末尾追加一条「仅请求级」的 user 推进指令（不进入聊天记录 / UI）。
    // 自驱不插入真实 user 消息，messages 末尾是上一条 assistant 回复；模型会把它当成待续写前缀
    // （prefill）：上一条回复保存时标签已剥离，而倒数第二条 user 末尾带【系统提醒】要求补标签，
    // 于是模型只补输出协议标签、不产出正文 → 剥离标签后正文为空，落库成空白气泡并重复回写状态/记忆。
    // 补一条 user 角色的推进触发，让模型正常开启新一轮 assistant 回复。
    if (taskKindForRound === 'self_drive') {
      const lastMsg = messagesToSendFinal[messagesToSendFinal.length - 1];
      if (!lastMsg || lastMsg.role !== 'user') {
        messagesToSendFinal = [
          ...messagesToSendFinal,
          {
            id: `self-drive-nudge-${Date.now()}`,
            role: 'user' as const,
            content: '（系统推进时间：请按系统指令直接开始本轮自驱叙述，不要等待回复。）',
            timestamp: Date.now(),
          },
        ];
      }
    }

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
        tagOrder.push('状态更新标签 <<<STATE_UPDATE>>>键名:增减值(变更理由);…<<<END_STATE_UPDATE>>>（每个键必须用括号写剧情依据作为理由；无实质影响时键值输出 none）');
      }
      if (assistModeEnabled) {
        tagOrder.push('选项块 <<<SUGGESTED_OPTIONS>>>…<<<END_OPTIONS>>>（3个选项，必须以用户第一人称写，不能是角色的台词或行动，含结束标记）');
      }
      if (expressionEnabledForRound) {
        tagOrder.push('表情标签 <<<EXPRESSION>>>情绪键名<<<END_EXPRESSION>>>');
      }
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
      await engine.sendMessage(messagesToSendFinal, effectiveSystemPrompt, engineConfigWithParams);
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
  }, [getActiveEngineConfig, getEffectiveParams, saveChatToStore, addLog, characterConfig, selectedPersona, agentModeActive]);

  const { generateUserReply, polishInput } = useReplyAssist({
    characterInfo,
    characterConfig,
    state,
    selectedPersona,
    isGeneratingUserReply,
    getActiveEngineConfig,
    getEffectiveParams,
    addLog,
    messagesRef,
    generatedReplyAccumulatedRef,
    isGeneratingUserReplyRef,
    isGeneratingUserReplyAbortRef,
    polishedAccumulatedRef,
    isPolishingInputRef,
    isPolishingInputAbortRef,
    setIsGeneratingUserReply,
    setIsPolishingInput,
  });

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
      // [2026-12-18 v2.4.5] 重试自驱消息时保留自驱标记，避免重生成退化成普通对话回复
      ...(existingMessage.selfDrive ? { selfDrive: existingMessage.selfDrive } : {}),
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
      const chatId = resolveDialogueChatId(characterInfo);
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
      const chatId = resolveDialogueChatId(characterInfo);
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

    // [2026-12-18 v2.4.5] 重试自驱消息时重建自驱指令，保持「时间轴推进」任务而不是普通对话回复
    let retrySelfDriveInstruction: string | undefined;
    if (existingMessage.selfDrive) {
      const sdCharName = characterInfo.characterCardName || 'Character';
      const sdUserName = selectedPersona?.name || DEFAULT_USER_NAME;
      retrySelfDriveInstruction = buildSelfDrivePrompt(
        sdCharName,
        sdUserName,
        { hours: existingMessage.selfDrive.hours, fromStoryTime: existingMessage.selfDrive.fromStoryTime },
        existingMessage.selfDrive.segmentTotal && existingMessage.selfDrive.segmentTotal > 1
          ? {
              index: existingMessage.selfDrive.segmentIndex || 1,
              total: existingMessage.selfDrive.segmentTotal,
              hours: existingMessage.selfDrive.hours,
            }
          : undefined
      );
    }

    await requestAIResponse(messagesBeforeRetry, messageId, '', 'dialogue', dedupConfig, retrySelfDriveInstruction);
  }, [state.isStreaming, requestAIResponse, characterInfo, selectedPersona, addLog]);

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
      if (streamFlushTimerRef.current) {
        clearTimeout(streamFlushTimerRef.current);
        streamFlushTimerRef.current = null;
      }
    }

    dispatch({ type: 'CLEAR_MESSAGES' });
    messagesRef.current = [];
    await saveChatToStore([]);
    addLog('[CharacterDialogueChat] Chat cleared', 'info');

    // 清空对话同步清空对话范围叙事记忆
    const stateChatId = resolveDialogueChatId(characterInfo);
    try {
      const cleared = await memoryService.clearConversation(stateChatId);
      addLog(
        `[CharacterDialogueChat] 对话范围记忆已清空（叙事=${cleared.narrativeCleared}）${cleared.errors.length ? `，错误：${cleared.errors.join('; ')}` : ''}`,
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

  // 清空对话是不可逆操作（消息 + 叙事记忆 + 角色状态一并重置），UI 入口统一走二次确认
  const confirmClearChat = useCallback(() => {
    Modal.confirm({
      title: '确认清空当前对话？',
      content: '将清空所有消息、该对话的叙事记忆并重置角色状态，此操作不可撤销。',
      okText: '清空',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: () => clearChat(),
    });
  }, [clearChat]);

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
    if (streamFlushTimerRef.current) {
      clearTimeout(streamFlushTimerRef.current);
      streamFlushTimerRef.current = null;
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

  const memoryAutoRecord = characterConfig?.memoryTableAutoOrganize ?? false;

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

    const chatId = resolveDialogueChatId(characterInfo);

    // ===== 数值状态跟随回退（Spec: add-state-version-rollback / Task 4）=====
    // 按目标消息时间戳取该点之前最近的数值版本快照并写回。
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
  }, [state.isStreaming, cancelRequest, saveChatToStore, addLog, characterInfo]);

  // 记忆模式（仅 narrative / off）
  const memoryMode: 'narrative' | 'off' = characterConfig?.memoryMode === 'narrative' ? 'narrative' : 'off';
  const memoryWriteLevel = (characterConfig?.memoryWriteLevel ?? 'lite') as 'lite' | 'structured';
  const memoryCompactEveryTurns = characterConfig?.memoryCompactEveryTurns ?? 10;

  const handleMemoryModeChange = useCallback((mode: 'narrative' | 'off') => {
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
          consistencyStatus: getConsistencyStatus(v.versionLinkId),
          allVersions: versions.map(vv => ({
            fileName: vv.fileName,
            filePath: vv.filePath,
            sequenceNumber: vv.sequenceNumber,
            timestamp: vv.timestamp,
            messageCount: vv.messageCount,
            versionLinkId: vv.versionLinkId,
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
        consistencyStatus: getConsistencyStatus(latestVersion?.versionLinkId),
        allVersions: versions.map(vv => ({
          fileName: vv.fileName,
          filePath: vv.filePath,
          sequenceNumber: vv.sequenceNumber,
          timestamp: vv.timestamp,
          messageCount: vv.messageCount,
          versionLinkId: vv.versionLinkId,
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

      const chatId = resolveDialogueChatId(characterInfo);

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
  }, [state.isStreaming, requestAIResponse, addLog, characterInfo]);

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
    confirmClearChat,
    // [2026-12-27] 对话多会话
    dialogueSessions: dialogueSessionCard?.sessions ?? [],
    activeDialogueSessionId: activeSessionId ?? '',
    switchDialogueSession,
    createNewDialogueSession,
    renameDialogueSessionById,
    deleteDialogueSessionById,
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
    memoryAutoRecord,
    memoryMode,
    memoryWriteLevel,
    memoryCompactEveryTurns,
    handleMemoryModeChange,
    handleMemoryWriteLevelChange,
    handleMemoryCompactEveryTurnsChange,
    // 用户回复生成（Spec: add-ai-user-reply-button / Task 2.5）
    generateUserReply,
    isGeneratingUserReply,
    // 用户输入润色（Spec: refine-user-input-text / Task 2）
    polishInput,
    isPolishingInput,
    tokenManagementConfig,
    handleTokenManagementConfigChange,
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
