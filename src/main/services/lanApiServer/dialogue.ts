/**
 * 服务端 headless 对话管线（Spec: add-android-chat-client / Task 3）
 *
 * 在 Electron 主进程中提供与桌面端核心路径一致的角色对话处理：
 *   加载角色卡 → 组装系统提示词（角色上下文 + 对话任务模板 + 表情约束）
 *   → 加载/拼接历史消息（含 first_mes 问候，复用 chatStorageService 同一存储）
 *   → 使用服务端当前启用的 AI 引擎配置流式调用 OpenAI 兼容接口
 *   → 增量剥离 <think> 标签与 <<<EXPRESSION>>> 情绪标记
 *   → 完成后解析情绪并持久化 user+assistant 两条消息
 *
 * 复用说明：
 * - 提示词纯逻辑直接 import 渲染进程 PromptBuilder（纯 TS 模块，仅类型依赖，可安全打包进主进程）
 * - AI 请求体构造逻辑对齐渲染进程 ChatEngine.sendMessage（URL 拼接 / 温度 / 停止序列 / 密钥注入）
 * - 超时策略对齐主进程 aiHandlers（连接超时 120s / 请求超时 300s，均读引擎级配置）
 */

import path from 'path';
import { characterService } from '../characterService';
import { autoCreateChatVersion } from './versionAutoSave';
// [2026-12-27] 多会话：聊天记录读写统一落在角色卡「当前活动会话」上
import { getActiveTestChat, saveActiveTestChat } from './activeSessionChat';
import { expressionService } from '../expressionService';
import { getStorageService } from '../storageService';
// Spec: settings-feature-optimization-report / M-18, N7（统一参数解析三级合并，FL-4 收口）
import { resolveEngineParams } from '../../../shared/parameterResolver';
// [2026-11-29] 端点 URL 单一真源（地址已含 /v1 时不重复拼接）
import { buildChatCompletionsUrl } from '../../../shared/utils/apiUrl';
import {
  buildPromptCore,
  buildStateBehaviorPrompt,
  buildStateUpdateInstruction,
  buildStopSequences,
  type CharacterInfoForPrompt,
} from '../../../renderer/components/Character/CharacterDialogueChat/PromptBuilder';
import {
  extractStyleFingerprint,
  buildStyleAvoidancePrompt,
  buildCreativeRotationPrompt,
  hashString,
  STYLE_FINGERPRINT_WINDOW,
} from '../../../renderer/components/Character/CharacterDialogueChat/utils/styleFingerprint';
import { sessionConfigStore } from './sessionConfigStore';
import { findPersonaById } from './personas';
import { contextManager } from '../ContextManager';
import { chatVectorizationService } from '../ChatVectorizationService';
// Spec: improve-mobile-chat-memory-parity —— 移动端叙事记忆复用桌面端构建器
import { buildMemoryContext } from '../memory/memoryContextBuilder';
import { ingestNarrativeMemory } from '../memory/narrativeIngest';
import { narrativeMemoryStore } from '../memory/NarrativeMemoryStore';
import { resolveMemoryMode } from './characterMemorySettings';
// 【Phase 4 / L9 - conversation-mode-optimization-report】Token 管理：主进程精确计数服务（cl100k_base，失败自动降级字节估算）
import { getTokenCountService } from '../TokenCountService';
import { applyContextWindowManagement } from './contextWindowManager';
// [2026-12-18] D-08：角色风格档案（统一由编译器 styleArbiter 软化合并注入）
import { characterStyleLearningService } from '../character/CharacterStyleLearningService';
// [2026-12-18] 单模型自适应适配：双端共用统一编译器 / 协议解析 / 校验 / 同模型修复
import { compilePrompt } from '../../../shared/prompt/compilePrompt';
import { normalizeFormulaicLayout } from '../../../shared/prompt/layoutNormalizer';
import { normalizeAdaptationSettings, matchModelProfile } from '../../../shared/modelAdaptation/matchProfile';
import { getSamplingSuggestions } from '../../../shared/modelAdaptation/modelProfiles';
import { parseProtocol } from '../../../shared/protocol/tagParser';
import { validateTurn, summarizeIssueCodes } from '../../../shared/modelAdaptation/validators';
import { shouldRepair, buildRepairRequest, getRepairTimeoutMs } from '../../../shared/modelAdaptation/repairPolicy';
import type {
  AdaptationRuntimeConfig,
  NormalizedAdaptationSettings,
  TurnContext,
  ValidationContext,
  ValidationReport,
} from '../../../shared/modelAdaptation/types';
import { getPromptTemplateService } from '../promptTemplateService';
import { isHybridThinkingModelName, resolveReasoningEffort } from '../../../shared/modelParameterPresets';
import { getCharacterStateService } from '../characterStateService';
import { getStateVersionService } from '../StateVersionService';
import { AFFINITY_STATE_DEF } from '../../../shared/characterState/presets';
import type { CharacterStateDef, RuntimeState, StateChangeRecord } from '../../../shared/characterState/types';
import { getDialogueSessionService } from '../dialogueSessionService';

// ==================== 类型定义 ====================

export interface DialogueStreamHandlers {
  /** 推送一段可显示的增量文本（已剥离 think/表情标记，尽力而为；done.content 为权威内容） */
  onChunk: (delta: string) => void;
  /** 推送一段思考增量（仅 think_tag_mode=fold 流式期间；Spec: fix-android-chat-parity-v3） */
  onReasoning?: (delta: string) => void;
  /** 解析出情绪键（完成阶段，至多一次；可能不触发） */
  onEmotion: (emotion: string) => void;
  /** 辅助模式推荐选项解析结果（Spec: fix-android-chat-parity-v3；至多一次，可能不触发） */
  onOptions?: (options: string[]) => void;
  /** 本轮对话成功完成（content 为剥离标记后的权威全文；userMessageId 供客户端同步服务端消息 id；reasoning 为思考全文，仅 fold/strip_render 模式非空） */
  onDone: (result: { messageId: string; userMessageId?: string; emotion: string | null; content: string; timestamp: number; reasoning?: string }) => void;
  /** 失败（此时不写入任何消息） */
  onError: (err: { code: string; message: string }) => void;
}

interface LanChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  emotion?: string;
  [key: string]: unknown;
}

// [2026-12-18] Task 4.2：LAN 独立提示词拼接 `buildDialogueTaskPrompt` 已删除，
// 改为与桌面端共用 shared/prompt/compilePrompt（模板仍从 promptTemplateService 同源读取）。

// ==================== 流式内容清洗器 ====================
// 增量剥离 <think>...</think> 与 <<<EXPRESSION>>>...<<<END_EXPRESSION>>> 标记
// 策略：对可能是标记起始的 '<' 片段暂扣（holdback），确认后再放行或丢弃

const THINK_OPEN = '<think>';
const THINK_CLOSE = '</think>';
const HOLD_MAX = 64; // 超过此长度仍未匹配任何标记起始 → 视为普通文本放行
const MARKER_STARTS = ['<<<EXPRESSION>>>', '<expression>'];

class StreamSanitizer {
  private buffer = '';
  private inThink = false;
  private fullAfterThink = ''; // think 剥离后全文（含表情标记，供最终解析）
  private rawFull = '';        // 原始全文（含 <think>，strip_render/fold 模式存储保留）

  constructor(
    /** 思考内容处理三态（Spec: fix-android-chat-parity-v3，对齐桌面端 ThinkTagMode） */
    private thinkMode: 'strip' | 'strip_render' | 'fold' = 'strip',
    /** fold 模式：思考增量推送回调（流式实时显示思考过程） */
    private onReasoning?: (delta: string) => void,
  ) {}

  /** 喂入一段原始增量，返回可放行显示的文本 */
  push(delta: string): string {
    this.buffer += delta;
    this.rawFull += delta;
    let out = '';

    while (this.buffer.length > 0) {
      if (this.inThink) {
        const closeIdx = this.buffer.indexOf(THINK_CLOSE);
        if (closeIdx >= 0) {
          // 思考结束：closeIdx 之前的内容均为思考增量（fold 模式推送）
          if (this.thinkMode === 'fold' && closeIdx > 0) this.onReasoning?.(this.buffer.slice(0, closeIdx));
          this.buffer = this.buffer.slice(closeIdx + THINK_CLOSE.length);
          this.inThink = false;
          continue;
        }
        // 仍在思考中：保留可能是关闭标记尾巴的部分，其余丢弃/推送
        const keep = Math.min(this.buffer.length, THINK_CLOSE.length - 1);
        const emitLen = this.buffer.length - keep;
        if (this.thinkMode === 'fold' && emitLen > 0) this.onReasoning?.(this.buffer.slice(0, emitLen));
        this.buffer = keep > 0 ? this.buffer.slice(-keep) : '';
        return out;
      }

      const lt = this.buffer.indexOf('<');
      if (lt < 0) {
        out += this.buffer;
        this.fullAfterThink += this.buffer;
        this.buffer = '';
        break;
      }

      // 放行 '<' 之前的文本
      if (lt > 0) {
        out += this.buffer.slice(0, lt);
        this.fullAfterThink += this.buffer.slice(0, lt);
        this.buffer = this.buffer.slice(lt);
      }

      // 此时 buffer 以 '<' 开头，判断标记类型
      if (this.buffer.startsWith(THINK_OPEN)) {
        this.buffer = this.buffer.slice(THINK_OPEN.length);
        this.inThink = true;
        continue;
      }

      const marker = MARKER_STARTS.find(m => this.buffer.startsWith(m));
      if (marker) {
        // 表情标记：吞掉直到 '>>>' / '</expression>' 结束（含换行残余）
        const endIdx = this.buffer.indexOf(marker === '<expression>' ? '</expression>' : '>>>');
        if (endIdx >= 0) {
          this.buffer = this.buffer.slice(endIdx + (marker === '<expression>' ? '</expression>'.length : 3));
        } else {
          this.buffer = ''; // 未闭合：标记会由最终 parse 兜底（流内丢弃）
        }
        continue;
      }

      // 可能是残缺标记起始：暂扣，等下一段数据
      if (this.buffer.length < HOLD_MAX && MARKER_STARTS.some(m => m.startsWith(this.buffer) || this.buffer.startsWith(m.slice(0, Math.min(m.length, this.buffer.length))))) {
        break; // 留在 buffer
      }
      if (THINK_OPEN.startsWith(this.buffer) || this.buffer.length < THINK_OPEN.length) {
        break; // 可能是 <think 的前缀
      }

      // 超长仍不匹配 → 普通文本，放行（保留尾部可能的 '<' 前缀）
      let emitLen = this.buffer.length;
      const tailLt = this.buffer.lastIndexOf('<');
      if (tailLt > 0 && this.buffer.length - tailLt < HOLD_MAX) {
        emitLen = tailLt;
      }
      out += this.buffer.slice(0, emitLen);
      this.fullAfterThink += this.buffer.slice(0, emitLen);
      this.buffer = this.buffer.slice(emitLen);
    }

    return out;
  }

  /** 流结束：返回剩余可放行文本（标记残余全部丢弃，权威内容以 fullAfterThink 解析为准） */
  flush(): string {
    if (!this.inThink) {
      // 尾部残余若不含完整标记则放行
      const remaining = this.buffer;
      this.buffer = '';
      this.fullAfterThink += remaining;
      return remaining;
    }
    this.buffer = '';
    return '';
  }

  /** think 剥离后的全文（含表情标记），供最终 parseExpressionFromContent */
  getFullText(): string {
    return this.fullAfterThink;
  }

  /** 原始全文（含 <think>），strip_render / fold 模式的存储内容来源 */
  getRawFull(): string {
    return this.rawFull;
  }
}

// [2026-12-18] 辅助模式选项 / 表情 / 状态 / 记忆统一由 shared/protocol/tagParser.parseProtocol 解析剥离，
// LAN 独立 OPTION_PATTERNS 与 extractSuggestedOptions 已删除（双端共用同一实现）。

// ==================== 工具函数 ====================

function genMessageId(role: string): string {
  return `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 从 SSE data: 行中增量提取 delta.content（与主进程 aiHandlers 的解析策略一致，含容错） */
function extractDeltaFromSSELine(line: string): string {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data: ')) return '';
  const jsonStr = trimmed.substring(6).trim();
  if (!jsonStr || jsonStr === '[DONE]') return '';
  try {
    const parsed = JSON.parse(jsonStr);
    const delta = parsed?.choices?.[0]?.delta?.content;
    if (typeof delta === 'string' && delta.length > 0) return delta;
    const message = parsed?.choices?.[0]?.message?.content;
    if (typeof message === 'string' && message.length > 0) return message;
  } catch {
    // 单行 JSON 解析失败：忽略（与桌面端容错策略一致）
  }
  return '';
}

/**
 * 提取 SSE 行的思考增量（Spec: reasoning-content-display-for-llamacpp / Task 4）。
 * 与桌面端 ChatEngine.parseSSELineReasoning 对齐：llama-server 等推理后端在思考期
 * 推送 delta.reasoning_content（与 delta.content 严格分离），非思考期返回 ''。
 */
function extractReasoningFromSSELine(line: string): string {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data: ')) return '';
  const jsonStr = trimmed.substring(6).trim();
  if (!jsonStr || jsonStr === '[DONE]') return '';
  try {
    const parsed = JSON.parse(jsonStr);
    const reasoning = parsed?.choices?.[0]?.delta?.reasoning_content
      ?? parsed?.choices?.[0]?.delta?.reasoning;
    if (typeof reasoning === 'string' && reasoning.length > 0) return reasoning;
  } catch {
    // 单行 JSON 解析失败：忽略
  }
  return '';
}

// ==================== 主流程 ====================

/**
 * 执行一轮对话：发送用户消息 → 流式生成 AI 回复 → 持久化。
 * 任何失败路径都不会写入消息存储（spec：AI 失败不写入 assistant 消息）。
 *
 * [2026-10-22] 新增可选 externalSignal（Spec: refactor-mobile-bedside-chat-ux / Task 6）：
 * 客户端断开 SSE（点"停止"）时由 server 传入中止信号，本轮上游请求被中止且**不落盘**，
 * 也不回调 onError/onDone。不传 signal 时行为与旧版完全一致。
 */
/** [2026-12-19 v2.7.0] 对话任务模式扩展（对齐桌面端 continuation / selfDrive） */
export interface DialogueTurnOptions {
  taskKind?: 'dialogue_reply' | 'continue' | 'self_drive';
  /** 角色自驱指令（追加到 system，由 buildSelfDrivePrompt 生成） */
  selfDriveInstruction?: string;
  /** 续写目标 assistant 消息 id（缺省取最后一条 assistant） */
  targetMessageId?: string;
  /** 续写已有内容（拼接基准） */
  existingContent?: string;
  /** 自驱分段元数据（持久化到 assistant 消息 selfDrive 字段） */
  selfDriveMeta?: { hours: number; fromStoryTime?: string; segmentIndex?: number; segmentTotal?: number };
  /** [2026-12-19 v2.7.1] 自驱空正文自动重试标记（仅内部递归使用，防止无限重试） */
  selfDriveRetry?: boolean;
  /** [2026-12-20 v2.8.3] 自驱消息原地重新生成：替换该 id 的既有 assistant 消息（仅限自驱），不卷回前置消息 */
  replaceMessageId?: string;
}

export async function runDialogueTurn(
  characterFilePath: string,
  userContent: string,
  handlers: DialogueStreamHandlers,
  externalSignal?: AbortSignal,
  options: DialogueTurnOptions = {}
): Promise<void> {
  const turnKind = options.taskKind || 'dialogue_reply';
  let bufferTail = ''; // AI 原始 SSE 缓冲（跨 chunk 行）
  let streamTimeoutId: NodeJS.Timeout | undefined;
  let connectionTimeoutId: NodeJS.Timeout | undefined;
  let controller: AbortController | undefined;
  let externalAborted = false;

  const onExternalAbort = () => {
    externalAborted = true;
    try {
      controller?.abort();
    } catch {
      /* 已中止 */
    }
  };
  if (externalSignal) {
    if (externalSignal.aborted) onExternalAbort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const cleanupTimers = () => {
    if (streamTimeoutId) clearTimeout(streamTimeoutId);
    if (connectionTimeoutId) clearTimeout(connectionTimeoutId);
  };

  try {
    // ---- 1. 读取服务端当前启用的 AI 引擎 ----
    const settings = getStorageService().getSettings();
    const engines = Array.isArray(settings?.aiEngines) ? settings.aiEngines : [];
    const engine = (settings?.activeEngineId
      ? engines.find((e: any) => e.id === settings.activeEngineId)
      : undefined) || engines[0];
    if (!engine || !engine.api_url || !engine.model_name) {
      handlers.onError({ code: 'AI_NOT_CONFIGURED', message: '服务端尚未配置 AI 引擎（API 地址或模型名缺失），请先在桌面端设置中配置' });
      return;
    }

    // ---- 2. 加载角色卡 ----
    const card = await characterService.readCharacter(characterFilePath);
    if (!card || !card.data) {
      handlers.onError({ code: 'CHARACTER_NOT_FOUND', message: '角色卡读取失败' });
      return;
    }
    const d = card.data;
    const charName = d.name || path.basename(characterFilePath, path.extname(characterFilePath));
    // [2026-12-19 v2.4.10] 统一会话键：叙事记忆读写 / 向量化 / 状态全部使用 deriveChatId 派生键（与桌面端、
    // LAN 记忆预览 / 清空 / 卷回一致）。此前叙事记忆与向量化误用角色显示名，清空后仅清掉了 cc_ 键而 LAN
    // 继续写到角色名旧键，表现为「清空后记录/配置类功能全部失效」。
    // [2026-12-27] 多会话：跟随角色卡当前活动会话（与桌面端同一份会话索引）
    const dialogueChatId = await getDialogueSessionService().getActiveChatId(characterFilePath, charName);
    // 旧名称键数据幂等迁移到统一键（目标键已有数据时不覆盖）
    if (charName && charName !== dialogueChatId) {
      try {
        narrativeMemoryStore.renameChat(charName, dialogueChatId);
      } catch {
        /* 迁移失败不影响对话 */
      }
    }

    // ---- 3. 组装系统提示词（与桌面端核心路径一致） ----
    const characterInfo: CharacterInfoForPrompt = {
      characterCardName: charName,
      personality: d.personality || '',
      characterCardContent: d.description || '',
      scenario: d.scenario || '',
      mes_example: d.mes_example || '',
      system_prompt: d.system_prompt || '',
      creator_notes: d.creator_notes || '',
    };
    const manifest = await expressionService.listExpressions(characterFilePath);
    const uploadedEmotionKeys = Object.keys(manifest.expressions || {});

    // ---- 3.5 加载 LAN 会话配置 + 解析选中人设（Spec: fix-android-chat-feature-parity / Task 2） ----
    const sessionConfig = await sessionConfigStore.load(characterFilePath);
    // [Spec: improve-mobile-chat-memory-parity] 记忆设置以 PC 角色配置为真源（load 内已合并）
    const memoryMode = resolveMemoryMode(sessionConfig);
    const memoryAutoRecord = sessionConfig.memoryTableAutoOrganize === true;
    const memoryWriteLevel = sessionConfig.memoryWriteLevel ?? 'lite';
    const memoryCompactEveryTurns = sessionConfig.memoryCompactEveryTurns ?? 10;
    const cp = sessionConfig.customParameters || {};
    const personaRecord = sessionConfig.selectedPersonaId
      ? await findPersonaById(sessionConfig.selectedPersonaId)
      : null;
    if (sessionConfig.selectedPersonaId && !personaRecord) {
      console.warn(`[LanDialogue] 人设 ${sessionConfig.selectedPersonaId} 不存在，回退默认 User`);
    }
    const personaName = personaRecord?.name?.trim() || 'User';
    // 表情开关：LAN 缺省开启（保持安卓 V1 表情立绘行为；显式 false 关闭）
    const expressionEnabled = cp.expression_display !== false;

    // ---- 4. 加载历史 + 拼接本轮消息（同一存储，保证与桌面端历史一致） ----
    const savedChat = await getActiveTestChat(characterFilePath);
    const history: LanChatMessage[] = Array.isArray(savedChat?.messages)
      ? (savedChat!.messages as LanChatMessage[])
      : [];

    // [2026-12-20 v2.8.3] 自驱消息原地重新生成：定位被替换消息下标。
    // 上下文只取该消息之前（不把旧内容/后续消息喂给模型），落库保留原 id 与原位置。
    let replaceIndex = -1;
    if (turnKind === 'self_drive' && options.replaceMessageId) {
      replaceIndex = history.findIndex(m => m?.id === options.replaceMessageId);
      if (replaceIndex < 0) {
        console.log(`[LanDialogue] 自驱重生成目标未落库（可能上次失败），按新增消息处理: ${options.replaceMessageId}`);
      } else if (history[replaceIndex].role !== 'assistant' || !history[replaceIndex].selfDrive) {
        handlers.onError({ code: 'NOT_SELF_DRIVE_MESSAGE', message: '仅支持原地重新生成自驱消息' });
        return;
      }
    }
    const historyForContext = replaceIndex >= 0 ? history.slice(0, replaceIndex) : history;

    const contextMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    for (const msg of historyForContext) {
      if (msg.role !== 'user' && msg.role !== 'assistant') continue;
      if (!msg.content || String(msg.content).trim().length === 0) continue;
      contextMessages.push({ role: msg.role, content: String(msg.content) });
    }

    // [2026-12-19 v2.7.0] 按任务模式组装上下文：
    // - continue：历史即上下文（含最后一条 assistant），不新增用户消息
    // - self_drive：纯 AI 自驱，不插入用户消息
    // - dialogue_reply：历史 + 本轮用户消息（无历史时注入 first_mes）
    if (turnKind === 'continue') {
      if (!contextMessages.some(m => m.role === 'assistant')) {
        handlers.onError({ code: 'NO_ASSISTANT_MESSAGE', message: '没有可续写的角色回复' });
        return;
      }
    } else if (turnKind === 'self_drive') {
      if (contextMessages.length === 0 && d.first_mes && String(d.first_mes).trim()) {
        contextMessages.push({ role: 'assistant', content: String(d.first_mes) });
      }
    } else {
      if (contextMessages.length === 0 && d.first_mes && String(d.first_mes).trim()) {
        contextMessages.push({ role: 'assistant', content: String(d.first_mes) });
      }
      contextMessages.push({ role: 'user', content: userContent });
    }

    // 【Phase 4 / L9 - conversation-mode-optimization-report】上下文窗口管理（对齐桌面端 ConfigPanel Token 管理核心功能）
    // 纯函数实现见 contextWindowManager.ts（消息条数上限 → Token 预算截断 → 最少保留保底 → 成对保护；
    // 关闭时保留 60 条安全网）。countTokens 注入主进程 TokenCountService（cl100k_base 精确计数）。
    const lanTokenService = getTokenCountService();
    // let：下游辅助模式会在最后一条 user 消息上注入 tagReminder（重新赋值）
    let messagesToSend = applyContextWindowManagement(
      contextMessages,
      {
        enabled: sessionConfig.tokenManagementEnabled === true,
        maxContextTokens: sessionConfig.maxContextTokens,
        reservedForResponse: sessionConfig.reservedForResponse,
        minMessagesToKeep: sessionConfig.minMessagesToKeep,
        maxMessagesToKeep: sessionConfig.maxMessagesToKeep,
      },
      (text: string) => lanTokenService.countTokens(text)
    );
    if (sessionConfig.tokenManagementEnabled === true) {
      console.log(`[LanDialogue] Token 管理已启用：${contextMessages.length} 条消息截断为 ${messagesToSend.length} 条`);
    }

    // ---- 4.5 RAG 检索（Spec: fix-android-chat-feature-parity / Task 3，失败不阻塞） ----
    // [2026-12-18] 统一交由 compilePrompt 的 context.knowledge / context.chat_history 渲染（XML reference_materials）
    let knowledgeItemsForRound: Array<{ source: string; score: number; content: string; metadata?: Record<string, any> }> = [];
    let chatHistoryItemsForRound: Array<{ content: string; score: number; timestamp: number }> = [];
    const lastUserMessage = [...contextMessages].reverse().find(m => m.role === 'user');
    if (lastUserMessage && lastUserMessage.content) {
      // 区域 1：知识库绑定检索（boundKnowledgeBaseIds 非空时）
      if (sessionConfig.boundKnowledgeBaseIds.length > 0) {
        try {
          const kbResult = await contextManager.retrieveContextWithKeywords(
            [...contextMessages.slice(-20), { role: 'user', content: lastUserMessage.content }],
            {
              topK: 5,
              minScore: 0.3,
              sources: ['worldbook', 'knowledge', 'memory'],
              scopeIds: sessionConfig.boundKnowledgeBaseIds,
            },
            true, // 启用关键词匹配
            4,    // 扫描深度：最近 4 条消息
            undefined
          );
          const items = kbResult.allItems || [];
          if (items.length > 0) {
            knowledgeItemsForRound = items.map((item: any) => ({
              source: item.source,
              score: item.score,
              content: item.content,
              metadata: item.metadata,
            }));
            console.log(`[LanDialogue] 知识库检索命中 ${items.length} 条`);
          }
        } catch (error) {
          console.warn('[LanDialogue] 知识库检索失败（跳过注入，不阻塞对话）:', error);
        }
      }
      // 区域 2：对话历史 RAG（历史条数 > 40 即 20 轮时触发，对齐桌面端阈值/topK/minScore）
      if (contextMessages.length > 40) {
        try {
          const historyItems = await chatVectorizationService.retrieveChatHistory(
            dialogueChatId,
            lastUserMessage.content,
            3,    // topK
            0.6   // minScore
          );
          if (historyItems.length > 0) {
            chatHistoryItemsForRound = historyItems.map((item: any) => ({
              content: item.content,
              score: item.score,
              timestamp: Number(item.timestamp) || Date.now(),
            }));
            console.log(`[LanDialogue] 历史片段检索命中 ${historyItems.length} 条`);
          }
        } catch (error) {
          console.warn('[LanDialogue] 历史片段检索失败（跳过注入，不阻塞对话）:', error);
        }
      }
    }

    // ---- 4.6 统一提示词编译器（与桌面端共用 compilePrompt，替代 LAN 独立字符串拼接） ----
    const assistModeEnabled = cp.assist_mode === true;
    const promptCore = buildPromptCore(characterInfo, personaRecord?.persona);
    const adaptationSettings: NormalizedAdaptationSettings = normalizeAdaptationSettings((settings as any)?.modelAdaptation);
    const profile = matchModelProfile(String(engine.model_name || ''), adaptationSettings);
    const stateChatId = dialogueChatId;
    const stateMaxDeltaForLan = (settings as any)?.dialogueNaturalness?.stateMaxDelta ?? 10;
    const stateDecayCfgLan = (settings as any)?.dialogueNaturalness?.stateDecay;
    const stateDecayForLan = stateDecayCfgLan
      ? { enabled: !!stateDecayCfgLan.enabled, step: typeof stateDecayCfgLan.step === 'number' && stateDecayCfgLan.step > 0 ? stateDecayCfgLan.step : 2 }
      : null;

    // 模板读取（与桌面端同一 promptTemplateService 真源；缺失时编译器走内置 canonical 回退）
    let templatePrompt: string | undefined;
    try {
      const templateModuleId = turnKind === 'continue' ? 'creative-chat.continuation' : 'creative-chat.dialogue';
      const built = getPromptTemplateService().buildPrompt(templateModuleId, {
        char_name: promptCore.charName,
        user_name: personaName,
        table_edit_instruction: '',
        character_context: promptCore.characterContext,
        persona_section: promptCore.personaSection,
      });
      if (built?.systemPrompt) templatePrompt = built.systemPrompt;
    } catch (tplErr) {
      console.warn('[LanDialogue] 获取提示词模板失败，使用内置 canonical 模板:', tplErr);
    }

    // 风格档案（统一由 styleArbiter 软化合并，与桌面端同样消除与去 AI 味/规避规则的冲突）
    let styleProfileForLan: any = null;
    try {
      styleProfileForLan = characterStyleLearningService.get(characterFilePath)?.profile ?? null;
    } catch {
      /* 读取失败跳过注入 */
    }

    // 叙事记忆上下文（协议写入由 compilePrompt 统一注入一次）
    let memoryContextTextForLan = '';
    if (memoryMode === 'narrative') {
      try {
        const narrative = buildMemoryContext(dialogueChatId, {
          maxContextTokens: sessionConfig.maxContextTokens,
        });
        if (narrative.text && narrative.text.trim()) {
          memoryContextTextForLan = narrative.text;
          console.log(`[LanDialogue] 叙事记忆注入: tokens=${narrative.tokens}/${narrative.budget}, events=${narrative.includedEvents}, arcs=${narrative.includedArcs}, facts=${narrative.includedFacts}`);
        }
      } catch (error) {
        console.warn('[LanDialogue] 叙事记忆注入失败（跳过，不阻塞对话）:', error);
      }
    }

    // [2026-12-20 v2.8.3] 自驱消息原地重新生成前：把数值状态回退到该消息之前（对齐 PC retryMessage 的
    // restoreStateSnapshot），避免旧结果已写入的状态增量在重生成时被重复累加。
    if (turnKind === 'self_drive' && replaceIndex > 0) {
      const prevTs = history[replaceIndex - 1]?.timestamp;
      if (typeof prevTs === 'number' && Number.isFinite(prevTs)) {
        try {
          const versionService = getStateVersionService();
          const values = await versionService.restoreAt(stateChatId, prevTs);
          if (values) {
            const stateService = getCharacterStateService();
            const cardDefs = await characterService.getCharacterState(characterFilePath);
            const defs = Array.isArray(cardDefs) && cardDefs.length > 0 ? cardDefs : [AFFINITY_STATE_DEF];
            const current = await stateService.load(stateChatId, defs);
            await stateService.save({ ...current, values }, 'rollback');
            console.log(`[LanDialogue] 自驱重生成：状态已回退到消息之前（targetTimestamp=${prevTs}）`);
          }
        } catch (restoreErr) {
          console.warn('[LanDialogue] 自驱重生成状态回退失败（忽略，不阻塞）:', restoreErr);
        }
      }
    }

    // 状态驱动加载（对齐桌面端：与桌面共用 chatId 标识与状态服务）
    const stateDataForLan = await (async () => {
      try {
        const cardDefs = await characterService.getCharacterState(characterFilePath);
        const defs: CharacterStateDef[] = Array.isArray(cardDefs) && cardDefs.length > 0 ? cardDefs : [AFFINITY_STATE_DEF];
        const runtimeState: RuntimeState = await getCharacterStateService().load(stateChatId, defs);
        return {
          defs,
          runtime: runtimeState,
          behavior: buildStateBehaviorPrompt(runtimeState, defs),
          instruction: buildStateUpdateInstruction(stateMaxDeltaForLan, defs),
        };
      } catch (stateErr) {
        console.warn('[LanDialogue] 状态系统加载失败，本轮跳过状态注入:', stateErr);
        return null;
      }
    })();

    // 风格指纹规避 / 创意轮换（与桌面端同一纯函数实现）
    let styleAvoidancePromptForLan: string | undefined;
    let creativeRotationPromptForLan: string | undefined;
    {
      const recentAssistantReplies = contextMessages
        .filter(m => m.role === 'assistant' && m.content)
        .slice(-STYLE_FINGERPRINT_WINDOW)
        .map(m => m.content);
      if (recentAssistantReplies.length >= 3) {
        const fingerprint = extractStyleFingerprint(recentAssistantReplies);
        const avoidance = buildStyleAvoidancePrompt(fingerprint);
        if (avoidance) styleAvoidancePromptForLan = avoidance;
      }
      const lastUserContent = [...contextMessages].reverse().find(m => m.role === 'user')?.content || '';
      const rotation = buildCreativeRotationPrompt(hashString(lastUserContent));
      if (rotation) creativeRotationPromptForLan = rotation;
    }

    const minResponseCharsForLan = cp.min_response_chars ?? 300;
    const forbiddenWordsSettings: any = (settings as any)?.forbiddenWords;
    const runtimeForLan: AdaptationRuntimeConfig = {
      deAiEnabled: (settings as any)?.dialogueNaturalness?.deAiEnabled !== false,
      forbiddenWords: forbiddenWordsSettings?.enabled && Array.isArray(forbiddenWordsSettings.categories) && forbiddenWordsSettings.categories.length > 0
        ? forbiddenWordsSettings
        : undefined,
      assistMode: assistModeEnabled,
      expressionEnabled,
      expressionKeys: uploadedEmotionKeys,
      language: (cp.language ?? 'zh') as 'zh' | 'en' | 'ja',
      minResponseChars: minResponseCharsForLan,
      strengthenLength: false,
      randomCheckEnabled: false,
      memoryNarrativeEnabled: memoryMode === 'narrative',
      memoryAutoRecord: memoryMode === 'narrative' && memoryAutoRecord,
      memoryWriteLevel: memoryWriteLevel === 'structured' ? 'structured' : 'lite',
      stateDrivenEnabled: !!stateDataForLan,
    };

    const turnContextForLan: TurnContext = {
      taskKind: turnKind,
      modelName: String(engine.model_name || ''),
      charName: promptCore.charName,
      userName: personaName,
      templatePrompt,
      characterContext: promptCore.characterContext,
      personaSection: promptCore.personaSection,
      globalSystemPrompt: (engine as any).system_prompt?.trim() || undefined,
      runtime: runtimeForLan,
      context: {
        stateBehavior: stateDataForLan?.behavior || undefined,
        stateUpdateInstruction: stateDataForLan?.instruction || undefined,
        knowledgeItems: knowledgeItemsForRound,
        chatHistoryItems: chatHistoryItemsForRound,
        memoryContextText: memoryContextTextForLan || undefined,
        styleAvoidancePrompt: styleAvoidancePromptForLan,
        creativeRotationPrompt: creativeRotationPromptForLan,
        styleProfile: styleProfileForLan,
        selfDriveInstruction: options.selfDriveInstruction,
      },
      stateDefs: stateDataForLan?.defs || [],
    };
    const compiledForLan = compilePrompt(turnContextForLan, profile, adaptationSettings);
    const systemPrompt = compiledForLan.systemPrompt;
    const validationContextForLan: ValidationContext = {
      taskKind: turnKind === 'continue' ? 'continue' : 'dialogue_reply',
      stateRequired: !!stateDataForLan && (stateDataForLan.defs?.length || 0) > 0,
      stateDefs: stateDataForLan?.defs,
      memoryRequired: memoryMode === 'narrative' && memoryAutoRecord,
      expressionEnabled,
      assistMode: assistModeEnabled,
      forbiddenWords: runtimeForLan.forbiddenWords,
      minResponseChars: minResponseCharsForLan,
      userName: personaName,
    };
    console.log(
      `[LanDialogue][PromptCompile] profile=${compiledForLan.profileId} family=${compiledForLan.family} dialect=${compiledForLan.dialectLevel} ` +
      `chars=${systemPrompt.length} tokens≈${compiledForLan.estimatedTokens} buildMs=${compiledForLan.buildMs} ` +
      `sections=[${compiledForLan.sections.map(s => `${s.id}:${s.chars}`).join(', ')}]`
    );

    // [2026-12-19 v2.7.1] 角色自驱：末尾追加一条「仅请求级」的 user 推进指令（不进入 contextMessages/聊天记录/UI）。
    // 与桌面端 v2.4.5 同因同修：自驱无真实 user 消息时，末尾 assistant 会被模型当 prefill 续写，
    // 只补输出协议标签（memoryEdit/STATE_UPDATE 等）而不产出正文。
    if (turnKind === 'self_drive') {
      const lastMsg = messagesToSend[messagesToSend.length - 1];
      if (!lastMsg || lastMsg.role !== 'user') {
        messagesToSend = [
          ...messagesToSend,
          { role: 'user', content: '（系统推进时间：请按系统指令直接开始本轮自驱叙述，不要等待回复。）' },
        ];
      }
    }

    // 标签输出提醒（对齐桌面端 hooks：注入到最后一条 user 消息末尾，仅列实际启用的标签）
    if (messagesToSend.length > 0) {
      const tagOrder: string[] = [];
      if (stateDataForLan) {
        tagOrder.push('状态更新标签 <<<STATE_UPDATE>>>键名:增减值(变更理由);…<<<END_STATE_UPDATE>>>（每个键必须用括号写剧情依据作为理由；无实质影响时键值输出 none）');
      }
      if (assistModeEnabled) {
        tagOrder.push('选项块 <<<SUGGESTED_OPTIONS>>>…<<<END_OPTIONS>>>（3个选项，必须以用户第一人称写，不能替角色说话，含结束标记）');
      }
      if (expressionEnabled) {
        tagOrder.push('表情标签 <<<EXPRESSION>>>情绪键名<<<END_EXPRESSION>>>');
      }
      if (tagOrder.length > 0) {
        const tagReminder = '\n\n【系统提醒】请在回复正文末尾严格按以下顺序、严格格式逐行输出启用的标签（每个标签单独成行，不要额外解释）：\n'
          + tagOrder.map((t, i) => `${i + 1}. ${t}`).join('\n');
        let lastUserIdx = -1;
        for (let i = messagesToSend.length - 1; i >= 0; i--) {
          if (messagesToSend[i].role === 'user') {
            lastUserIdx = i;
            break;
          }
        }
        if (lastUserIdx >= 0) {
          messagesToSend = [...messagesToSend];
          messagesToSend[lastUserIdx] = {
            ...messagesToSend[lastUserIdx],
            content: messagesToSend[lastUserIdx].content + tagReminder,
          };
        }
      }
    }

    // ---- 5. 构造 AI 请求（对齐渲染进程 ChatEngine.sendMessage） ----
    const baseUrl = String(engine.api_url).trim().replace(/\/+$/, '');
    if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
      handlers.onError({ code: 'AI_NOT_CONFIGURED', message: `无效的 API URL: ${engine.api_url}` });
      return;
    }
    // [2026-11-29] 原实现只识别已含端点的地址，`.../proxy/v1` 会拼成 `/v1/v1/chat/completions`（404）
    const apiUrl = buildChatCompletionsUrl(baseUrl);

    // 【重点标记 - FL-4 引擎级采样字段不消费修复 + M-18/N7 统一参数解析】
    // 此前仅消费会话级 customParameters（cp.*），引擎配置的 frequency_penalty /
    // presence_penalty / dry_* / top_k / min_p 等采样字段全部不进请求体。
    // 现统一走 resolveEngineParams 三级合并（会话级 cp > 引擎级 > 默认值）：
    // - temperature：cp > engine > 0.8
    // - max_tokens：cp > engine > DEFAULT_ENGINE_PARAMS.maxTokens（原「0 = 不限制」
    //   语义废弃，统一为「0/缺失回退 10240」，与桌面端 ChatEngine / 世界书链路一致）
    // - 采样参数：cp > engine，两侧均缺失则不注入（后端自行默认）
    const resolved = resolveEngineParams(engine, cp);
    // [2026-12-18] 采样建议接入：画像预设仅补齐 cp 与引擎都未显式设置的字段；rep/dry 仅能力支持时生效
    if (adaptationSettings.enabled) {
      try {
        const suggestions = getSamplingSuggestions(profile, {
          supportsRepPen: (engine as any).capabilities?.supportsRepPen === true,
          supportsDrySampler: (engine as any).capabilities?.supportsDrySampler === true,
        });
        const resolvedAny = resolved as any;
        for (const [k, v] of Object.entries(suggestions)) {
          if (v === undefined) continue;
          const explicitByUser = (cp as any)?.[k] !== undefined && (cp as any)?.[k] !== null;
          const explicitByEngine = (engine as any)?.[k] !== undefined && (engine as any)?.[k] !== null;
          if (!explicitByUser && !explicitByEngine) resolvedAny[k] = v;
        }
      } catch (samplingErr) {
        console.warn('[LanDialogue][ModelAdaptation] 采样建议应用失败（忽略）:', samplingErr);
      }
    }
    const requestBody: Record<string, unknown> = {
      model: engine.model_name,
      temperature: resolved.temperature,
      stream: true,
      messages: [
        { role: 'system', content: systemPrompt },
        // [2026-12-18 v2.4.4] 与桌面端一致：历史 assistant 消息去八股排版归一，避免旧消息作为 few-shot 误导
        ...messagesToSend.map(m => ({
          role: m.role,
          content: m.role === 'assistant' && typeof m.content === 'string'
            ? normalizeFormulaicLayout(m.content)
            : m.content,
        })),
      ],
    };
    if (resolved.top_p !== undefined) {
      requestBody.top_p = resolved.top_p;
    }
    requestBody.max_tokens = resolved.max_tokens;
    if (resolved.top_k !== undefined) {
      requestBody.top_k = resolved.top_k;
    }
    if (resolved.min_p !== undefined) {
      requestBody.min_p = resolved.min_p;
    }

    // 思考模式注入（2026-09-08 对齐桌面端 ChatEngine：llama-server 仅识别嵌套
    // chat_template_kwargs.enable_thinking，顶层字段被静默忽略）。
    // thinking_mode='on'/'off' 显式注入；缺省走 enable_chain_of_thought +
    // supportsThinking 双条件（与 ChatEngine.ts 优先级一致）
    const thinkingMode = (engine as any).thinking_mode;
    // [2026-12-18] 与桌面端对齐：折叠展示 + 自动模式 + 混合思考模型（DeepSeek 等）→ 自动开启思考
    const lanPreferThinking = cp.think_tag_mode === 'fold' && isHybridThinkingModelName(engine.model_name, (engine as any).model_series);
    const wantsThinking: boolean | undefined =
      thinkingMode === 'off' ? false
      : thinkingMode === 'on' ? true
      : ((engine as any).enable_chain_of_thought === true &&
         (engine as any).capabilities?.supportsThinking === true ? true
         : (lanPreferThinking ? true : undefined));
    if (wantsThinking !== undefined) {
      requestBody.chat_template_kwargs = {
        ...(requestBody.chat_template_kwargs as Record<string, unknown> | undefined),
        enable_thinking: wantsThinking,
      };
    }
    // [2026-12-18] 思考强度：DeepSeek V4 模板仅在 reasoning_effort=high/max 时注入长思考指令
    if (wantsThinking === true) {
      const reasoningEffort = resolveReasoningEffort(
        engine.model_name,
        engine.api_url,
        (engine as any).reasoning_effort,
        (engine as any).model_series
      );
      if (reasoningEffort) {
        requestBody.reasoning_effort = reasoningEffort;
        console.log(`[LanDialogue] 思考强度注入：reasoning_effort=${reasoningEffort}（model=${engine.model_name}）`);
      }
    }

    // 停止序列防抢话：用户名变体 + 自定义序列合并（对齐桌面端 buildStopSequences(userName, custom)）
    const customStops = sessionConfig.customStopSequencesEnabled === true
      ? sessionConfig.customStopSequences
      : undefined;
    const stopSequences = buildStopSequences(personaName, customStops);
    const supportsStopArray = engine.capabilities?.supportsStopArray !== false;
    if (stopSequences.length > 0) {
      // [2026-12-19 v2.4.7] OpenAI 兼容网关对 stop 数组上限为 4 条；buildStopSequences 默认生成 6 条
      // 用户名变体，超限会被上游 400 拒收，而代理只回 keep-alive 不吐正文 → 移动端一直转圈。
      const STOP_ARRAY_MAX = 4;
      requestBody.stop = supportsStopArray ? stopSequences.slice(0, STOP_ARRAY_MAX) : stopSequences[0];
    }

    // 防重复采样参数（Spec: fix-android-chat-parity-v3；M-18/N7 三级合并：
    // 会话配置值优先，引擎级配置回退——FL-4 修复前引擎级字段完全不消费）
    if (resolved.frequency_penalty !== undefined) {
      requestBody.frequency_penalty = resolved.frequency_penalty;
    }
    if (resolved.presence_penalty !== undefined) {
      requestBody.presence_penalty = resolved.presence_penalty;
    }
    if (resolved.repetition_penalty !== undefined) {
      requestBody.repetition_penalty = resolved.repetition_penalty;
    }
    if (resolved.no_repeat_ngram_size !== undefined) {
      requestBody.no_repeat_ngram_size = resolved.no_repeat_ngram_size;
    }
    // DRY 采样仅对声明支持的后端注入（对齐桌面端 ParameterPanel 的 supportsDrySampler 门控）
    if ((engine as any).capabilities?.supportsDrySampler === true) {
      if (resolved.dry_multiplier !== undefined && resolved.dry_multiplier > 0) {
        requestBody.dry_multiplier = resolved.dry_multiplier;
      }
      if (resolved.dry_base !== undefined) {
        requestBody.dry_base = resolved.dry_base;
      }
      if (resolved.dry_allowed_length !== undefined) {
        requestBody.dry_allowed_length = resolved.dry_allowed_length;
      }
    }

    const requestHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (engine.api_key) {
      const trimmedKey = String(engine.api_key).trim();
      if (engine.api_key_transmission === 'body') {
        requestBody.api_key = trimmedKey;
      } else {
        requestHeaders['Authorization'] = trimmedKey.startsWith('Bearer ') ? trimmedKey : `Bearer ${trimmedKey}`;
      }
    }

    // ---- 6. 流式调用（超时策略对齐主进程 aiHandlers） ----
    controller = new AbortController();
    // 外部已请求停止（或客户端已断开）：不再发起上游请求
    if (externalAborted) controller.abort();
    const connectionTimeout = typeof engine.connection_timeout === 'number' ? engine.connection_timeout : 120000;
    const requestTimeout = typeof engine.request_timeout === 'number' ? engine.request_timeout : 300000;
    if (connectionTimeout > 0) {
      connectionTimeoutId = setTimeout(() => controller?.abort(), connectionTimeout);
    }
    if (requestTimeout > 0) {
      streamTimeoutId = setTimeout(() => controller?.abort(), requestTimeout);
    }

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: requestHeaders,
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    if (connectionTimeoutId) { clearTimeout(connectionTimeoutId); connectionTimeoutId = undefined; }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      handlers.onError({
        code: 'AI_REQUEST_FAILED',
        message: `AI 请求失败: HTTP ${response.status} ${response.statusText}${errText ? ` - ${errText.slice(0, 300)}` : ''}`,
      });
      return;
    }

    const reader = response.body?.getReader();
    if (!reader) {
      handlers.onError({ code: 'AI_REQUEST_FAILED', message: 'AI 响应无内容（No response body）' });
      return;
    }

    // ---- 7. 增量解析 SSE 并推送清洗后的 chunk ----
    // 思考内容处理三态（Spec: fix-android-chat-parity-v3）：
    //   strip        流式剥离思考、存储剥离（原行为）
    //   strip_render 流式剥离思考、存储保留 <think>（客户端渲染时剥离）
    //   fold         流式经 onReasoning 推送思考增量、存储保留 <think>（客户端折叠展示）
    const thinkMode = cp.think_tag_mode === 'strip_render' || cp.think_tag_mode === 'fold' ? cp.think_tag_mode : 'strip';
    const sanitizer = new StreamSanitizer(thinkMode, delta => {
      if (delta) handlers.onReasoning?.(delta);
    });
    const decoder = new TextDecoder();

    // 独立思考通道累积（Spec: reasoning-content-display-for-llamacpp / Task 4）。
    // delta.reasoning_content 与 content 内 <think> 标签是两条互斥路径：
    // 服务端剥离模式下思考走 reasoning_content；strip 模式对齐桌面端不推送不存储。
    let reasoningFull = '';
    const handleReasoningDelta = (delta: string) => {
      if (!delta || thinkMode === 'strip') return;
      reasoningFull += delta;
      handlers.onReasoning?.(delta);
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bufferTail += decoder.decode(value, { stream: true });

      // 只处理到最后一个完整行为止（防跨 chunk 行截断）
      const lastNewline = bufferTail.lastIndexOf('\n');
      if (lastNewline < 0) continue;
      const complete = bufferTail.slice(0, lastNewline + 1);
      bufferTail = bufferTail.slice(lastNewline + 1);

      for (const line of complete.split('\n')) {
        const reasoningDelta = extractReasoningFromSSELine(line);
        if (reasoningDelta) handleReasoningDelta(reasoningDelta);
        const delta = extractDeltaFromSSELine(line);
        if (delta) {
          const visible = sanitizer.push(delta);
          if (visible) handlers.onChunk(visible);
        }
      }
    }

    // 处理尾部残行
    if (bufferTail.trim()) {
      const reasoningDelta = extractReasoningFromSSELine(bufferTail);
      if (reasoningDelta) handleReasoningDelta(reasoningDelta);
      const delta = extractDeltaFromSSELine(bufferTail);
      if (delta) {
        const visible = sanitizer.push(delta);
        if (visible) handlers.onChunk(visible);
      }
    }
    const tailVisible = sanitizer.flush();
    if (tailVisible) handlers.onChunk(tailVisible);

    if (streamTimeoutId) { clearTimeout(streamTimeoutId); streamTimeoutId = undefined; }

    // ---- 8. 统一协议解析 + 确定性后置校验 + 同模型至多 1 次定向修复 ----
    // 与桌面端共用 shared/protocol/tagParser 与 shared/modelAdaptation/{validators,repairPolicy}
    const strippedFull = sanitizer.getFullText();
    const rawFull = sanitizer.getRawFull();
    let sourceForProtocol = strippedFull;
    let parsedProtocol = parseProtocol(sourceForProtocol);
    let validationReport: ValidationReport | null = null;
    let adaptationRepaired = false;
    let adaptationRepairMs: number | undefined;

    if (adaptationSettings.enabled) {
      validationReport = validateTurn(sourceForProtocol, parsedProtocol, profile, validationContextForLan);
      if (shouldRepair(validationReport, adaptationSettings, 'dialogue_reply')) {
        const repairStart = Date.now();
        try {
          const repairReq = buildRepairRequest(sourceForProtocol, validationReport, profile, {
            charName,
            userName: personaName,
            taskKind: turnKind === 'continue' ? 'continue' : 'dialogue_reply',
          });
          const repairTimeoutMs = getRepairTimeoutMs(adaptationSettings);
          const repairMessages = [
            { role: 'system', content: repairReq.systemPrompt },
            ...repairReq.messages.map(m => ({ role: m.role, content: m.content })),
          ];
          const repairBody: Record<string, unknown> = {
            ...requestBody,
            stream: false,
            messages: repairMessages,
          };
          if ((requestBody as any).chat_template_kwargs) {
            repairBody.chat_template_kwargs = { ...(requestBody as any).chat_template_kwargs, enable_thinking: false };
          }
          const repairController = new AbortController();
          const repairTimer = setTimeout(() => repairController.abort(), repairTimeoutMs);
          try {
            const repairResp = await fetch(apiUrl, {
              method: 'POST',
              headers: requestHeaders,
              body: JSON.stringify(repairBody),
              signal: repairController.signal,
            }).catch(() => null);
            if (repairResp && repairResp.ok) {
              const repairJson: any = await repairResp.json().catch(() => null);
              const repairedRaw = repairJson?.choices?.[0]?.message?.content;
              if (typeof repairedRaw === 'string' && repairedRaw.trim()) {
                const repairedText = repairedRaw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
                if (repairedText) {
                  const parsedAfter = parseProtocol(repairedText);
                  const reportAfter = validateTurn(repairedText, parsedAfter, profile, validationContextForLan);
                  const beforeV = validationReport.issues.filter(i => i.severity === 'violation').length;
                  const afterV = reportAfter.issues.filter(i => i.severity === 'violation').length;
                  if (reportAfter.severity !== 'violation' || afterV < beforeV) {
                    sourceForProtocol = repairedText;
                    parsedProtocol = parsedAfter;
                    validationReport = reportAfter;
                    adaptationRepaired = true;
                    console.log(`[LanDialogue][ModelAdaptation] 同模型定向修复成功: violations ${beforeV} -> ${afterV} (${Date.now() - repairStart}ms, profile=${profile.id})`);
                  } else {
                    console.warn(`[LanDialogue][ModelAdaptation] 定向修复未改善违规 (${beforeV} -> ${afterV})，保留原回复`);
                  }
                }
              }
            }
          } finally {
            clearTimeout(repairTimer);
          }
        } catch (repairErr) {
          console.warn('[LanDialogue][ModelAdaptation] 定向修复失败/超时，fail-open 保留原回复:', repairErr instanceof Error ? repairErr.message : repairErr);
        }
        adaptationRepairMs = Date.now() - repairStart;
      }
      const issueCodes = summarizeIssueCodes(validationReport);
      console.log(
        `[LanDialogue][ModelAdaptation] profile=${compiledForLan.profileId} family=${compiledForLan.family} dialect=${compiledForLan.dialectLevel} ` +
        `severity=${validationReport.severity} repaired=${adaptationRepaired} issues=[${issueCodes.join(',') || '-'}] ` +
        `tokens≈${compiledForLan.estimatedTokens} buildMs=${compiledForLan.buildMs} repairMs=${adaptationRepairMs ?? '-'}`
      );
    }

    // 情绪 / 选项 / 状态 / 记忆统一从 parseProtocol 结果读取
    const emotion = expressionEnabled ? parsedProtocol.expression.emotion : null;
    const suggestedOptions: string[] | null =
      assistModeEnabled && parsedProtocol.options.matched ? parsedProtocol.options.options : null;

    // 权威正文：协议标签（memoryEdit/STATE_UPDATE/SUGGESTED_OPTIONS/EXPRESSION/think）一律剥离。
    // [2026-12-19 v2.7.1] 不再回退 rawFull/sourceForProtocol —— 否则模型只输出协议标签时会把标签原文当正文透传/落库。
    const proseFromFinal = (thinkMode === 'strip' || adaptationRepaired)
      ? parsedProtocol.prose.trim()
      : parseProtocol(rawFull).prose.trim();
    if (!proseFromFinal) {
      // 与桌面端 v2.4.5 对齐：剥离协议标签后正文为空 → 不回写状态/记忆、不落库。
      // 自驱自动重试 1 次；其余场景（或重试仍为空）返回明确错误。
      if (turnKind === 'self_drive' && !options.selfDriveRetry && !externalAborted) {
        console.warn(`[LanDialogue] 自驱首轮剥离协议标签后正文为空（raw=${rawFull.length} chars），自动重试 1 次`);
        await runDialogueTurn(characterFilePath, '', handlers, externalSignal, { ...options, selfDriveRetry: true });
        return;
      }
      handlers.onError({
        code: 'EMPTY_PROSE',
        message: turnKind === 'self_drive'
          ? '自驱生成失败：模型只输出了协议标签，没有生成正文，请重试'
          : '模型只输出了协议标签，没有生成正文，请重试',
      });
      return;
    }
    // [2026-12-18 v2.4.4] 与桌面端一致：交付前归一化八股排版（动作段/台词段交替去空行）
    const finalContent = normalizeFormulaicLayout(proseFromFinal);

    // 状态更新落库（与桌面端同一 chatId 标识 / 同一主进程状态服务）
    // [2026-12-27] 同时收集本轮变更记录（变更值 + 理由），随 assistant 消息落库并由 done 事件下发
    let stateChangesForLan: StateChangeRecord[] = [];
    if (stateDataForLan && parsedProtocol.state.matched && parsedProtocol.state.deltas.length > 0) {
      try {
        const updateRes = await getCharacterStateService().update(
          stateChatId,
          stateDataForLan.defs,
          parsedProtocol.state.deltas,
          stateMaxDeltaForLan,
          stateDecayForLan
        );
        updateRes.logs.forEach((l: string) => console.log(`[LanDialogue][State] ${l}`));
        stateChangesForLan = updateRes.changes ?? [];
        if (stateChangesForLan.length > 0) {
          console.log(
            `[LanDialogue][State] 本轮变更 ${stateChangesForLan.length} 项: ` +
            stateChangesForLan.map(c => `${c.key}${c.delta > 0 ? '+' : ''}${c.delta}`).join(', ')
          );
        }
      } catch (stateErr) {
        console.warn('[LanDialogue] 状态更新失败（忽略，不阻塞对话）:', stateErr);
      }
    } else if (stateDataForLan && parsedProtocol.state.matched && parsedProtocol.state.deltas.length === 0) {
      // [2026-12-27] 标签存在却解析不出增量时留下诊断（多为格式错误或键值 none）
      console.warn('[LanDialogue][State] STATE_UPDATE 已匹配但未解析出有效增量（格式应为 键名:增减值(理由)）');
    }

    // 叙事记忆写入（统一解析器已剥离 <memoryEdit>；未按协议输出时保留原有兜底事件）
    // 续写轮次不新增用户轮次，跳过叙事记忆写入避免重复记录
    if (memoryMode === 'narrative' && memoryAutoRecord && turnKind !== 'continue') {
      const memoryTurn = contextMessages.filter(m => m.role === 'user').length;
      try {
        if (parsedProtocol.memoryEdit.matched && parsedProtocol.memoryEdit.payload) {
          const result = ingestNarrativeMemory(
            dialogueChatId,
            memoryTurn,
            parsedProtocol.memoryEdit.payload,
            memoryWriteLevel,
            memoryCompactEveryTurns,
            undefined,
            { maxContextTokens: sessionConfig.maxContextTokens }
          );
          console.log(
            `[LanDialogue] 叙事记忆写入: success=${result.success}, events+${result.insertedEvents}, facts+${result.upsertedFacts}, skipped=${result.skipped}, autoCompacted=${result.autoCompacted ?? 0}`
          );
        } else {
          const fallbackText = finalContent
            .replace(/\s+/g, ' ')
            .replace(/^[*"'“「]+|[*"'”」]+$/g, '')
            .trim();
          if (fallbackText.length >= 10) {
            const summary = `本轮：${fallbackText.slice(0, 80)}`;
            const result = ingestNarrativeMemory(
              dialogueChatId,
              memoryTurn,
              JSON.stringify({ events: [{ summary, importance: 0 }] }),
              'lite',
              memoryCompactEveryTurns,
              undefined,
              { maxContextTokens: sessionConfig.maxContextTokens }
            );
            console.log(
              `[LanDialogue] 叙事记忆兜底写入: success=${result.success}, events+${result.insertedEvents}`
            );
          }
        }
      } catch (error) {
        console.warn('[LanDialogue] 叙事记忆写入失败（忽略，不阻塞对话）:', error);
      }
    }

    if (!finalContent) {
      handlers.onError({ code: 'AI_EMPTY_RESPONSE', message: 'AI 返回内容为空' });
      return;
    }

    // ---- 9. 持久化（user + assistant 一并写入，与桌面端同一存储） ----
    const now = Date.now();

    // [2026-12-19 v2.7.0] 续写：把新内容追加到目标 assistant 消息并覆盖保存（不新增用户消息）
    if (turnKind === 'continue') {
      const targetId = options.targetMessageId || [...history].reverse().find(m => m.role === 'assistant')?.id;
      const targetIdx = history.findIndex(m => m.id === targetId);
      if (targetIdx === -1) {
        handlers.onError({ code: 'MESSAGE_NOT_FOUND', message: '要续写的消息不存在' });
        return;
      }
      const existing = String(options.existingContent ?? history[targetIdx].content ?? '');
      const merged = existing ? `${existing.replace(/\s+$/, '')}\n${finalContent}` : finalContent;
      const updatedMessages = history.map((m, i) => i === targetIdx ? {
        ...m,
        content: merged,
        timestamp: now,
        ...(emotion ? { emotion } : {}),
        ...(suggestedOptions && suggestedOptions.length > 0 ? { options: suggestedOptions } : {}),
        ...(reasoningFull ? { reasoning: reasoningFull } : {}),
        // [2026-12-27] 续写轮的数值变更也挂到该条消息（没有变化时不写）
        ...(stateChangesForLan.length > 0 ? { stateChanges: stateChangesForLan } : {}),
      } : m);
      await saveActiveTestChat({
        id: savedChat?.id || `test-chat-${now}`,
        creativeId: characterFilePath,
        characterCardId: characterFilePath,
        characterCardName: charName,
        messages: updatedMessages as any,
        createdAt: savedChat?.createdAt || now,
        updatedAt: now,
      });
      await autoCreateChatVersion(characterFilePath, charName, updatedMessages);
      if (emotion) handlers.onEmotion(emotion);
      if (suggestedOptions) handlers.onOptions?.(suggestedOptions);
      handlers.onDone({
        messageId: String(targetId),
        emotion,
        content: merged,
        timestamp: now,
        ...(reasoningFull ? { reasoning: reasoningFull } : {}),
        ...(stateChangesForLan.length > 0 ? { stateChanges: stateChangesForLan } : {}),
      });
      return;
    }

    // [2026-12-19 v2.7.0] 角色自驱：不插入用户消息，直接新增 assistant 消息（带 selfDrive 元数据）
    if (turnKind === 'self_drive') {
      const assistantMessage: LanChatMessage = {
        // [2026-12-20 v2.8.3] 原地重新生成：复用原消息 id，保持气泡位置；目标未落库时生成新 id
        id: replaceIndex >= 0 ? String(options.replaceMessageId) : genMessageId('assistant'),
        role: 'assistant',
        content: finalContent,
        timestamp: now,
        ...(options.selfDriveMeta ? { selfDrive: options.selfDriveMeta } : {}),
        ...(emotion ? { emotion } : {}),
        ...(suggestedOptions && suggestedOptions.length > 0 ? { options: suggestedOptions } : {}),
        ...(reasoningFull ? { reasoning: reasoningFull } : {}),
        ...(stateChangesForLan.length > 0 ? { stateChanges: stateChangesForLan } : {}),
      };
      const greeting = contextMessages.length === 0 && history.length === 0 && d.first_mes
        ? [{ id: genMessageId('first'), role: 'assistant' as const, content: String(d.first_mes), timestamp: now }]
        : [];
      // [2026-12-20 v2.8.3] 原地替换：只替换目标自驱消息，前置与后续消息一律保留（绝不卷回前一条消息）
      const messagesToSave: LanChatMessage[] = replaceIndex >= 0
        ? [
            ...history.slice(0, replaceIndex),
            assistantMessage,
            ...history.slice(replaceIndex + 1),
          ]
        : [...history, ...greeting, assistantMessage];
      await saveActiveTestChat({
        id: savedChat?.id || `test-chat-${now}`,
        creativeId: characterFilePath,
        characterCardId: characterFilePath,
        characterCardName: charName,
        messages: messagesToSave as any,
        createdAt: savedChat?.createdAt || now,
        updatedAt: now,
      });
      await autoCreateChatVersion(characterFilePath, charName, messagesToSave);
      if (emotion) handlers.onEmotion(emotion);
      if (suggestedOptions) handlers.onOptions?.(suggestedOptions);
      handlers.onDone({
        messageId: assistantMessage.id,
        emotion,
        content: finalContent,
        timestamp: now,
        ...(reasoningFull ? { reasoning: reasoningFull } : {}),
        ...(stateChangesForLan.length > 0 ? { stateChanges: stateChangesForLan } : {}),
      });
      return;
    }

    const userMessage: LanChatMessage = { id: genMessageId('user'), role: 'user', content: userContent, timestamp: now };
    const assistantMessage: LanChatMessage = {
      id: genMessageId('assistant'),
      role: 'assistant',
      content: finalContent,
      timestamp: now,
      ...(emotion ? { emotion } : {}),
      // 辅助模式推荐选项持久化（与 SSE options 事件同源；重新进入对话页加载历史时可见）
      ...(suggestedOptions && suggestedOptions.length > 0 ? { options: suggestedOptions } : {}),
      // 思考过程全文持久化（Spec: reasoning-content-display-for-llamacpp / Task 4；
      // reasoning_content 独立通道，strip 模式下 reasoningFull 为空串不落盘）
      ...(reasoningFull ? { reasoning: reasoningFull } : {}),
      // [2026-12-27] 本轮数值变更（变更值 + 理由），随消息落库并由 done 事件下发给移动端
      ...(stateChangesForLan.length > 0 ? { stateChanges: stateChangesForLan } : {}),
    };

    const greeting = contextMessages[0]?.role === 'assistant' && history.length === 0 && d.first_mes
      ? [{ id: genMessageId('first'), role: 'assistant' as const, content: String(d.first_mes), timestamp: now }]
      : [];
    const messagesToSave = [...history, ...greeting, userMessage, assistantMessage];

    await saveActiveTestChat({
      id: savedChat?.id || `test-chat-${now}`,
      creativeId: characterFilePath,
      characterCardId: characterFilePath,
      characterCardName: charName,
      messages: messagesToSave as any,
      createdAt: savedChat?.createdAt || now,
      updatedAt: now,
    });
    await autoCreateChatVersion(characterFilePath, charName, messagesToSave);

    // ---- 9.5 增量向量化（fire-and-forget，对齐桌面端每 10 条消息触发一次；失败仅日志不阻塞） ----
    if ((contextMessages.length + 1) % 10 === 0) {
      const recentForVectorize = messagesToSave.slice(-10).map(m => ({
        id: m.id,
        role: m.role,
        content: String(m.content),
        timestamp: m.timestamp,
      }));
      chatVectorizationService.vectorizeIncremental(dialogueChatId, recentForVectorize).catch(err => {
        console.warn('[LanDialogue] 增量向量化失败（忽略）:', err);
      });
    }

    if (emotion) handlers.onEmotion(emotion);
    // SSE 事件序列：chunk* / reasoning* → emotion? → options? → done
    if (suggestedOptions) handlers.onOptions?.(suggestedOptions);
    handlers.onDone({
      messageId: assistantMessage.id,
      // 用户消息服务端 id（客户端同步本地消息 id，供卷回/重新生成定位；
      // Spec: fix-android-chat-interaction-parity / Task 7）
      userMessageId: userMessage.id,
      emotion,
      content: finalContent,
      timestamp: assistantMessage.timestamp,
      // 思考过程全文（Spec: reasoning-content-display-for-llamacpp / Task 4；可选字段，
      // 老客户端忽略；strip 模式为 undefined）
      ...(reasoningFull ? { reasoning: reasoningFull } : {}),
      // [2026-12-27] 本轮数值变更（变更值 + 理由）：移动端据此在气泡上即时展示
      ...(stateChangesForLan.length > 0 ? { stateChanges: stateChangesForLan } : {}),
    });
  } catch (error) {
    // 客户端主动停止：本轮不落盘、不回调（Spec Task 6）
    if (externalAborted) {
      console.log('[LanDialogue] 客户端中止生成，本轮不写入历史');
      return;
    }
    const isAbort = error instanceof Error && error.name === 'AbortError';
    const message = isAbort
      ? 'AI 请求超时（连接或响应超时，可在服务端引擎设置中调整）'
      : error instanceof Error ? error.message : String(error);
    handlers.onError({ code: isAbort ? 'AI_TIMEOUT' : 'AI_REQUEST_FAILED', message });
  } finally {
    cleanupTimers();
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
    try { controller?.abort(); } catch { /* 已完成/已中止时忽略 */ }
  }
}
