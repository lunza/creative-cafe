import type {
  GroupChatImageAttachment,
  GroupChatMessage,
  GroupChatRole,
  GroupChatSession,
} from '../../../../../shared/types/groupChat.types';
import type { StateUpdate } from '../../../../../shared/characterState/types';
import type { GroupPromptMemoryInput } from './groupPromptBuilder';

/**
 * 群聊引擎依赖契约（全部由调用方注入，保证引擎可脱离 React / Electron 单测）。
 *
 * Spec: add-group-chat-mode / Task 3.1
 */
export interface GroupChatPreparedTurn {
  /** 可选覆盖；不提供时由引擎用 groupPromptBuilder 自动组装 */
  systemPrompt?: string;
  /** ChatEngine 请求参数（已合并分角色 AI 参数与 stop sequences） */
  engineConfig: import('../../../Common/ChatEngine/ChatEngine.types').AIEngineConfig;
  memory?: GroupPromptMemoryInput;
  stateBehavior?: string;
}

export interface GroupChatEngineDeps {
  /** 读取最新会话快照（配置热更新的唯一来源） */
  getSession: () => GroupChatSession;
  /** 以不可变方式更新会话（由 store 负责克隆 + 落盘） */
  updateSession: (updater: (session: GroupChatSession) => GroupChatSession) => void;
  /** 准备本轮上下文：记忆 / 知识 / 状态 / 请求参数 */
  prepareTurn: (
    role: GroupChatRole,
    session: GroupChatSession,
    activeNodeId?: string
  ) => Promise<GroupChatPreparedTurn>;
  /**
   * 状态更新：引擎已剥离 STATE_UPDATE 标签并解析出增量，此处只负责落库。
   * 失败不应阻断对话。
   */
  applyStateUpdates?: (
    role: GroupChatRole,
    session: GroupChatSession,
    deltas: StateUpdate[]
  ) => Promise<void> | void;
  /** AI 导演选人（speakerStrategy='ai-director' 时使用）；返回 null 表示降级启发式 */
  requestDirectSpeaker?: (
    session: GroupChatSession,
    lastSpeakerId?: string
  ) => Promise<string | null>;
  /** 图片生成（异步、失败不阻塞）；返回 null 表示失败 */
  generateImage?: (
    role: GroupChatRole,
    session: GroupChatSession,
    message: GroupChatMessage
  ) => Promise<GroupChatImageAttachment | null>;
  /** 写入一轮群聊叙事记忆（解析 <memoryEdit> 载荷后落库） */
  ingestMemory?: (
    chatId: string,
    turn: number,
    text: string,
    level?: 'lite' | 'structured'
  ) => Promise<void> | void;
  /** 会话落盘（防抖由调用方实现） */
  persist?: () => void;
  now?: () => number;
  createId?: () => string;
}

export interface GroupChatEngineCallbacks {
  onStream?: (messageId: string, content: string, reasoning?: string) => void;
  onMessage?: (message: GroupChatMessage) => void;
  onMessageUpdated?: (message: GroupChatMessage) => void;
  onStatus?: (status: GroupChatSession['runtime']['status'], activeSpeakerId?: string) => void;
  onError?: (message: string) => void;
  /** 大纲节点完成 / 全部完成 */
  onOutlineProgress?: (doneNodeIds: string[], exhausted: boolean) => void;
  /** 跑团阶段变化（自由模式不触发） */
  onPhaseChange?: (phase: import('../../../../../shared/types/groupChat.types').GroupChatTrpgPhase, roundIndex: number) => void;
}

export type GroupChatEnginePhase = 'idle' | 'running' | 'paused' | 'waiting_user' | 'error';

export interface GroupChatEngineState {
  phase: GroupChatEnginePhase;
  activeSpeakerId?: string;
  burstTurnCount: number;
  turnCount: number;
  consecutiveFailures: number;
}

/**
 * 引擎公共接口：自由群聊与跑团引擎都实现该契约，
 * 工作区按 `session.config.trpg.enabled` 创建对应实现。
 */
export interface GroupChatEngineApi {
  startAuto(): Promise<void>;
  step(): Promise<boolean>;
  pause(): void;
  resume(): Promise<void>;
  stop(): void;
  userInterject(content: string): Promise<GroupChatMessage | null>;
  generateImageForMessage(messageId: string, roleId: string): Promise<void>;
  flushPendingImages(): Promise<void>;
  dispose(): void;
  getState(): GroupChatEngineState;
}
