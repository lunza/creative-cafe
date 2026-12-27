/**
 * 对话模式（CharacterDialogueChat）渲染层服务封装
 *
 * Spec: conversation-mode-optimization-report / Phase 1 / H1
 *
 * 架构规则（对齐 writingV2Service.ts 范式）：
 * 对话模式组件禁止直接裸调 window.electronAPI，必须通过本封装访问，
 * 保证 IPC 契约类型集中、可测（mock 本对象即可），消除 any 穿透。
 *
 * 覆盖命名空间：characterChat / characterConfig / ai / sd / asset / avatar /
 *               setting / file / memory / chatHistory / chatVersion / context / character
 * 【Phase 4】新增：qualityCheck（对话质量检查）/ styleLearn（角色风格学习）
 */

// CharacterTestChat 复用 characterChatStore 的导出定义（单一真相源，避免 IPC 边界类型漂移）
import type { CharacterTestChat } from '../stores/characterChatStore';
// 【Phase 4 / L4 + L5】对话质量检查与角色风格学习的 IPC 边界类型（shared 单一来源）
import type {
  DialogueQualityCheckRequest,
  DialogueQualityReport,
  DialogueQualityFixRequest,
  DialogueQualityFixResult,
  DialogueQualityHistoryEntry,
} from '../../shared/types/dialogueQuality.types';
import type {
  CharacterStyleLearningRequest,
  CharacterStyleResource,
} from '../../shared/types/characterStyle.types';
// Spec: optimize-dialogue-state-system-and-coordination / Task 9（数值状态系统 IPC 边界类型）
import type {
  CharacterStateDef,
  RuntimeState,
  StateUpdate,
} from '../../shared/characterState/types';

// ==================== IPC 结果类型（对话模式边界契约） ====================

export interface IpcSuccessResult {
  success: boolean;
  error?: string;
}

export interface TraitTag {
  text: string;
  weight?: number;
  categoryId?: string;
}

export interface TraitPromptResult {
  success: boolean;
  traits?: TraitTag[];
  error?: string;
}

export interface TraitOptimizationSuggestion {
  text: string;
  reason?: string;
  weight?: number;
  categoryId?: string;
}

export interface TraitOptimizationResult {
  success: boolean;
  tagsToRemove?: TraitOptimizationSuggestion[];
  tagsToAdd?: TraitOptimizationSuggestion[];
  error?: string;
}

/**
 * 图片生成阶段。
 * [2026-10-23] 新增 'scene-rewriting'：Qwen-Image 2.1 自然语言路径专用
 * （把对话上下文改写成画面描述，替代标签路径的 tag-generating / tag-auditing）。
 * Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75（Task 9）
 */
export type TraitPromptPhase = 'tag-generating' | 'tag-auditing' | 'image-generating' | 'scene-rewriting';

export interface SdCheckStatusResult {
  available: boolean;
  [key: string]: unknown;
}

export interface SdGenerateResult {
  success: boolean;
  imageBase64?: string;
  finalPrompt?: string;
  error?: string;
}

export interface SdWebuiConfig {
  endpoint?: string;
  negativePrompt?: string;
  [key: string]: unknown;
}

export interface SettingLoadResult {
  success: boolean;
  setting?: {
    sdWebui?: SdWebuiConfig;
    [key: string]: unknown;
  };
  error?: string;
}

export interface AssetSavePayload {
  characterCardId: string;
  assetType: string;
  assetId: string;
  imageBase64: string;
}

export interface AvatarEntry {
  name: string;
  path: string;
  size?: number;
  modified?: Date;
}

export type { CharacterTestChat };

/**
 * 记忆表格数据。
 * 注：data 各行以数字字符串索引（"0","1",...）为键存储单元格值，行结构异构，
 * 故保持 any（与迁移前 electronAPI any 穿透行为一致，不引入新类型错误）。
 */
export interface MemoryTableResult {
  success: boolean;
  sheets?: string[];
  headers?: Record<string, string[]>;
  data?: any;
  sheetDescriptions?: Record<string, string>;
  error?: string;
}

export interface MemoryParseResult {
  success: boolean;
  commands: unknown[];
  errors: string[];
  error?: string;
}

export interface MemoryExecuteResult {
  success: boolean;
  executed?: number;
  errors?: string[];
  error?: string;
}

export interface ProgressiveOrganizeResult {
  success: boolean;
  processedCount?: number;
  errorCount?: number;
  errors?: string[];
  error?: string;
}

export interface VersionContentData {
  messages: unknown[];
  versionLinkId?: string;
  [key: string]: unknown;
}

export interface ContextRetrievalItem {
  source?: string;
  score?: number;
  content?: string;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ContextRetrievalResult {
  success: boolean;
  items?: ContextRetrievalItem[];
  vectorItems?: ContextRetrievalItem[];
  keywordItems?: ContextRetrievalItem[];
  error?: string;
}

export interface ChatHistoryItem {
  content: string;
  score: number;
  timestamp: number;
}

export interface PersonaFileData {
  id?: string;
  name?: string;
  description?: string;
  avatarPath?: string;
  isGeneric?: boolean;
  isSystem?: boolean;
  [key: string]: unknown;
}

export interface ChatVersionEntry {
  fileName: string;
  filePath: string;
  sequenceNumber: number;
  timestamp: number;
  messageCount: number;
  versionLinkId?: string;
}

// ==================== 服务实现 ====================

function api(): any {
  return (window as Window & { electronAPI?: any }).electronAPI;
}

/** characterChat 命名空间：测试对话 CRUD */
export const characterChat = {
  /** 读取角色测试对话（不存在时返回 null）；sessionId 缺省 = 默认会话 */
  getTestChat: (creativeId: string, characterCardId: string, sessionId?: string): Promise<CharacterTestChat | null> =>
    api().characterChat.getTestChat(creativeId, characterCardId, sessionId),
};

/** [2026-12-27] dialogueSession 命名空间：对话多会话管理（列表 / 新建 / 切换 / 重命名 / 删除） */
export const dialogueSession = {
  list: (creativeId: string, characterCardId: string) =>
    api().dialogueSession.list(creativeId, characterCardId),
  create: (creativeId: string, characterCardId: string, title?: string) =>
    api().dialogueSession.create(creativeId, characterCardId, title),
  activate: (creativeId: string, characterCardId: string, sessionId: string) =>
    api().dialogueSession.activate(creativeId, characterCardId, sessionId),
  rename: (creativeId: string, characterCardId: string, sessionId: string, title: string) =>
    api().dialogueSession.rename(creativeId, characterCardId, sessionId, title),
  delete: (creativeId: string, characterCardId: string, characterCardName: string, sessionId: string) =>
    api().dialogueSession.delete(creativeId, characterCardId, characterCardName, sessionId),
};

/** characterConfig 命名空间：对话配置持久化 */
export const characterConfig = {
  save: (characterCardId: string, config: Record<string, unknown>): Promise<IpcSuccessResult> =>
    api().characterConfig.save(characterCardId, config),
  load: (characterCardId: string): Promise<{ success: boolean; config?: Record<string, unknown>; error?: string }> =>
    api().characterConfig.load(characterCardId),
};

/** ai 命名空间：AI 请求与进度事件 */
export const ai = {
  /** 生成上下文互动标签（含 L0-L5 审计），期间推送 traitPromptProgress 事件 */
  generateTraitPrompts: (args: { prompt: string; baseTraits: string }): Promise<TraitPromptResult> =>
    api().ai.generateTraitPrompts(args),
  /** AI 标签优化（删除 + 补充），失败时调用方需降级为不优化 */
  optimizeTraitsForContext: (args: {
    traits: TraitTag[];
    conversationContext: string;
  }): Promise<TraitOptimizationResult> => api().ai.optimizeTraitsForContext(args),
  /**
   * [2026-10-23] 对话上下文 → Qwen-Image 2.1 自然语言画面描述。
   * Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75（Task 8）
   * 与 generateTraitPrompts 互斥：引擎为 qwen-image-2.1 时使用本方法。
   */
  rewriteSceneAsNaturalLanguage: (args: {
    conversationContext: string;
    characterName?: string;
    emotionLabel?: string;
  }): Promise<{ success: boolean; scene?: string; error?: string }> =>
    api().ai.rewriteSceneAsNaturalLanguage(args),
  /**
   * 订阅图片生成阶段进度事件（Spec: enhance-conversation-image-bubble / Task 9.7）。
   * 【Phase 1 / H4】preload 已改为返回 unsubscribe 函数，调用方在 cleanup 中直接调用，
   * 取代原先 offTraitPromptProgress() 一次性 removeAllListeners 的非标准模式。
   */
  subscribeTraitPromptProgress: (
    callback: (data: { phase: TraitPromptPhase }) => void
  ): (() => void) => api().ai.onTraitPromptProgress(callback),
  /** 兼容旧接口：一次性移除全部 traitPromptProgress 监听器 */
  offTraitPromptProgress: (): void => api().ai.offTraitPromptProgress(),
  /** 订阅故障转移事件，返回 unsubscribe */
  onFailover: (
    callback: (data: {
      type: 'retry' | 'switch';
      toProvider?: string;
      toModel?: string;
      reason: string;
      attempt?: number;
    }) => void
  ): (() => void) => api().ai.failover.onFailover(callback),
};

/** sd 命名空间：SD WebUI 图片生成 */
export const sd = {
  // [2026-11-13] MiniMax-H3 / Anima 接入（Spec: integrate-minimax-h3-and-anima-image-models Task 4.3/4.4）：
  // 入参扩为「字符串 endpoint（旧引擎路径，行为不变）| 引擎感知对象」。对象形时主进程按 modelType
  // 探测对应后端（minimax-h3 → ComfyUI /system_stats；anima → Forge 模型列表校验 checkpoint）。
  checkStatus: (
    endpoint:
      | string
      | {
          endpoint?: string;
          modelType?: 'sdxl' | 'qwen-image-2.1' | 'anima' | 'minimax-h3';
          animaCheckpoint?: string;
          minimaxComfyUrl?: string;
        },
  ): Promise<SdCheckStatusResult> =>
    api().sd.checkStatus(endpoint),
  generateTxt2Img: (args: {
    endpoint: string;
    prompt: string;
    negativePrompt: string;
    /** SDGenerationOptions 为 interface（无隐式索引签名），不能赋给 Record<string, unknown>，故放宽为 object */
    options: object;
  }): Promise<SdGenerateResult> => api().sd.generateTxt2Img(args),
  /**
   * [2026-11-14] 参考图通道（对话模式接入参考图）：
   * 仅自然语言可编辑引擎（qwen-image-2.1 / minimax-h3）有效；主进程按 modelType 分流
   * ——qwen 走 ImageStitch，minimax 走 ComfyUI 编辑工作流（Edit <Picture N>）。
   * SDXL / Anima 不支持，调用方须先用 isNaturalLanguageEngine 判定。
   */
  generateQwenWithReferences: (args: {
    endpoint: string;
    prompt: string;
    negativePrompt?: string;
    references: Array<{ base64: string; role?: 'avatar' | 'asset' | 'manual'; label?: string }>;
    referenceEnabled?: boolean;
    options?: object;
  }): Promise<SdGenerateResult> => api().sd.generateQwenWithReferences(args),
};

/** asset 命名空间：素材保存/删除 */
export const asset = {
  save: (payload: AssetSavePayload): Promise<IpcSuccessResult> =>
    api().asset.save(payload),
  delete: (payload: Record<string, unknown>): Promise<IpcSuccessResult> =>
    api().asset.delete(payload),
};

/** avatar 命名空间：人设（头像目录）读取 */
export const avatar = {
  list: (): Promise<AvatarEntry[]> => api().avatar.list(),
  read: (path: string): Promise<PersonaFileData | null> =>
    api().avatar.read(path),
};

/** setting 命名空间：系统设置读取 */
export const setting = {
  load: (): Promise<SettingLoadResult> => api().setting.load(),
};

/** file 命名空间：文件读写与目录选择 */
export const file = {
  selectDirectory: (): Promise<string | null> => api().file.selectDirectory(),
  write: (path: string, content: string): Promise<IpcSuccessResult> =>
    api().file.write(path, content),
  /** [2026-12-18] O-10：组件读取图片 / 角色卡 base64 统一走服务封装 */
  readAsBase64: (path: string): Promise<{ success: boolean; data?: string; error?: string }> =>
    api().file.readAsBase64(path),
};

/** memory 命名空间：叙事记忆与对话范围清空 */
export const memory = {
  /** 清空对话：清空该对话的叙事记忆 */
  clearConversation: (chatId: string): Promise<{ narrativeCleared: boolean; errors: string[] }> =>
    api().memory.clearConversation(chatId),
  narrative: {
    getContext: (chatId: string, opts?: { maxContextTokens?: number; budgetTokens?: number }) =>
      api().memory.narrative.getContext(chatId, opts),
    ingest: (chatId: string, turn: number, text: string, level?: 'lite' | 'structured', options?: { compactEveryTurns?: number; maxContextTokens?: number }) =>
      api().memory.narrative.ingest(chatId, turn, text, level, options),
    rollback: (chatId: string, cutoffTurn: number) =>
      api().memory.narrative.rollback(chatId, cutoffTurn),
    list: (chatId: string) => api().memory.narrative.list(chatId),
    updateEvent: (chatId: string, seq: number, summary: string) =>
      api().memory.narrative.updateEvent(chatId, seq, summary),
    deleteEvent: (chatId: string, seq: number) => api().memory.narrative.deleteEvent(chatId, seq),
    saveFact: (chatId: string, fact: { entity: string; field: string; value: string }) =>
      api().memory.narrative.saveFact(chatId, fact),
    deleteFact: (chatId: string, entity: string, field: string) =>
      api().memory.narrative.deleteFact(chatId, entity, field),
    compact: (chatId: string, opts?: { batch?: number; mode?: 'oldest' | 'if-needed'; everyTurns?: number }) =>
      api().memory.narrative.compact(chatId, opts),
    clear: (chatId: string) => api().memory.narrative.clear(chatId),
  },
};

/** chatHistory 命名空间：对话历史 RAG 检索与向量化 */
export const chatHistory = {
  retrieve: (...args: unknown[]): Promise<ChatHistoryItem[]> => api().chatHistory.retrieve(...args),
  /** 增量向量化（fire-and-forget，失败仅记录日志） */
  vectorizeIncremental: (chatId: string, recentMessages: unknown[]): Promise<unknown> =>
    api().chatHistory.vectorizeIncremental(chatId, recentMessages),
};

/** chatVersion 命名空间：消息版本管理 */
export const chatVersion = {
  getVersions: (characterCardName: string): Promise<ChatVersionEntry[]> =>
    api().chatVersion.getVersions(characterCardName),
  getVersionIndex: (characterCardName: string): Promise<unknown> =>
    api().chatVersion.getVersionIndex(characterCardName),
  getVersionContent: (versionFilePath: string): Promise<VersionContentData> =>
    api().chatVersion.getVersionContent(versionFilePath),
  /** 手动全局快照：创建聊天版本（versionLinkId 关联） */
  createLinkedVersion: (
    characterCardName: string,
    options: {
      messages?: unknown[];
      description?: string;
      triggerType?: 'auto' | 'manual' | 'aiOrganize';
      source?: 'user' | 'ai' | 'system';
    }
  ): Promise<{ success: boolean; versionLinkId?: string; error?: string; [key: string]: unknown }> =>
    api().chatVersion.createLinkedVersion(characterCardName, options),
  deleteVersion: (filePath: string): Promise<boolean> =>
    api().chatVersion.deleteVersion(filePath),
};

/** character 命名空间：角色卡读取 */
export const character = {
  getWorldBookRelations: (characterCardId: string): Promise<Array<Record<string, any>> | null> =>
    api().character.getWorldBookRelations(characterCardId),
  /** 读取角色卡内容（data / avatar）；[2026-12-18] O-10 收敛组件裸调后统一入口 */
  read: (filePath: string): Promise<any> =>
    api().character.read(filePath),
  /** 读取角色卡 character_state 字段（raw 通道，绕过 toSpecV3 白名单），无字段时返回空数组 */
  getCharacterState: (filePath: string): Promise<CharacterStateDef[]> =>
    api().character.getCharacterState(filePath),
};

/**
 * characterState 命名空间：数值状态系统 per-chatId 运行时状态
 * （Spec: optimize-dialogue-state-system-and-coordination / Task 9）
 */
export const characterState = {
  load: (chatId: string, defs: CharacterStateDef[]): Promise<RuntimeState> =>
    api().characterState.load(chatId, defs),
  /** 持久化完整运行时状态（手动编辑 / 首轮初始化） */
  save: (state: RuntimeState): Promise<RuntimeState> =>
    api().characterState.save(state),
  /** 清空运行时状态回退角色卡默认值（新对话 / 清空历史） */
  reset: (chatId: string, defs: CharacterStateDef[]): Promise<RuntimeState> =>
    api().characterState.reset(chatId, defs),
  update: (
    chatId: string,
    defs: CharacterStateDef[],
    deltas: StateUpdate[],
    maxDelta?: number,
    decay?: { enabled: boolean; step: number } | null
  ): Promise<{ state: RuntimeState; logs: string[] }> =>
    api().characterState.update(chatId, defs, deltas, maxDelta, decay),
  /** 数值版本回退（add-state-version-rollback / Task 3）：按 versionLinkId 精确或 targetTimestamp 取最近更早版本并写回当前状态 */
  restoreFromVersion: (
    chatId: string,
    opts: { versionLinkId?: string; targetTimestamp?: number }
  ): Promise<{ success: boolean; values?: Record<string, number>; error?: string }> =>
    api().characterState.restoreFromVersion(chatId, opts),
};

/** vector 命名空间：知识库检索范围列表（[2026-12-18] O-10 收敛组件裸调） */
export const vector = {
  getAvailableScopes: (): Promise<any> =>
    api().vector.getAvailableScopes(),
};

/** check 命名空间：随机点数鉴定（主进程产出 1-100 点数） */
export const check = {
  roll: (): Promise<{ success: boolean; value?: number; error?: string }> => api().check.roll(),
};

/** context 命名空间：知识库检索 */
export const context = {
  retrieveWithKeywords: (...args: unknown[]): Promise<ContextRetrievalResult> =>
    api().context.retrieveWithKeywords(...args),
};

/**
 * worldBook 命名空间：世界书条目读取
 * （Spec: optimize-dialogue-state-system-and-coordination / Task 12.2 跨阶段世界书强制注入）
 * ⚠️ 渲染层禁止直接 import 主进程 worldBookService（其模块顶层依赖 electron app，
 * 会破坏渲染层单测环境），统一走本封装 → IPC worldBook:read（主进程 handler 内部调 readWorldBook，返回同构）。
 */
export const worldBook = {
  read: (filePath: string): Promise<Record<string, any> | null> =>
    api().worldBook.read(filePath),
};

/**
 * 【Phase 4 / L4 - conversation-mode-optimization-report】qualityCheck 命名空间：
 * 对话质量检查与人设一致性检查（参考写作模式 V2PlotCheckPanel / PlotCheckerService）。
 */
export const qualityCheck = {
  /** 执行对话质量检查（人设一致性 / 对话连贯性 / 情感表达合理性三维度） */
  check: (
    request: DialogueQualityCheckRequest
  ): Promise<{ success: boolean; report: DialogueQualityReport | null; error: string | null }> =>
    api().characterQuality.check(request),
  /** 对单个问题执行 AI 自动修正（重写目标消息，保持角色语言风格） */
  fixIssue: (request: DialogueQualityFixRequest): Promise<DialogueQualityFixResult> =>
    api().characterQuality.fixIssue(request),
  /** 获取检查历史（评分趋势，按时间升序） */
  getHistory: (characterCardId: string): Promise<DialogueQualityHistoryEntry[]> =>
    api().characterQuality.getHistory(characterCardId).then((r: { history: DialogueQualityHistoryEntry[] }) => r.history),
  /** 清空指定角色的检查历史 */
  clearHistory: (characterCardId: string): Promise<IpcSuccessResult> =>
    api().characterQuality.clearHistory(characterCardId),
};

/**
 * 【Phase 4 / L5 - conversation-mode-optimization-report】styleLearn 命名空间：
 * 角色风格学习（学习素材为对话历史中的 AI 回复，产物按角色卡一份持久化）。
 */
export const styleLearn = {
  /** 基于对话历史学习角色语言风格 */
  learn: (
    request: CharacterStyleLearningRequest
  ): Promise<{ success: boolean; resource: CharacterStyleResource | null; error: string | null }> =>
    api().characterStyle.learn(request),
  /** 列出全部角色的风格档案 */
  list: (): Promise<CharacterStyleResource[]> =>
    api().characterStyle.list().then((r: { styles: CharacterStyleResource[] }) => r.styles),
  /** 获取指定角色的风格档案 */
  get: (characterCardId: string): Promise<CharacterStyleResource | null> =>
    api().characterStyle.get(characterCardId).then((r: { style: CharacterStyleResource | null }) => r.style),
  /** 删除指定角色的风格档案 */
  delete: (characterCardId: string): Promise<IpcSuccessResult> =>
    api().characterStyle.delete(characterCardId),
};
