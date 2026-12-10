import { create } from 'zustand';
import type {
  GroupChatSession,
  GroupChatSessionConfig,
  GroupChatSessionSummary,
} from '../../../../../shared/types/groupChat.types';
import { findJudgeRole } from '../../../../../shared/types/groupChat.types';
import type { ChatMode, ChatSessionV3 } from '../../../../../shared/types/chatMode.types';

/**
 * 群聊会话 store：会话实体是唯一真相源，这里只是内存投影 + 防抖落盘。
 *
 * Spec: add-group-chat-mode / Task 4.5（与写作模式 2.0 useV2ProjectStore 同一范式）
 */

const SAVE_DEBOUNCE_MS = 600;

/** 载入耗时告警阈值（毫秒）：超过即 `console.warn`，便于定位长会话卡顿。 */
const SLOW_LOAD_THRESHOLD_MS = 300;

/** 非法 / 空会话载入时统一的降级文案（由列表页的 error 区域展示）。 */
export const SESSION_DEGRADED_MESSAGE = '会话数据损坏，已降级为空会话';

let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** 最小时长的会话结构校验：缺 id / cast / messages 即视为损坏，交由 UI 降级。 */
function isUsableSession(raw: unknown): raw is GroupChatSession {
  if (!raw || typeof raw !== 'object') return false;
  const session = raw as { id?: unknown; cast?: unknown; messages?: unknown };
  return typeof session.id === 'string' && Array.isArray(session.cast) && Array.isArray(session.messages);
}

/**
 * 模式切换的纯函数：只改 `mode` 并重置运行时，席位 / 消息 / 分模式配置原样保留。
 *
 * 供 `ChatModeWorkspaceHost`（顶栏切换）与 `GroupChatModeSwitch` 复用；
 * 抽成纯函数便于单测直接断言（不依赖 React / 运行时）。
 */
export function buildModeSwitchedSession(session: ChatSessionV3, next: ChatMode): ChatSessionV3 {
  return {
    ...session,
    mode: next,
    runtime: {
      ...session.runtime,
      phase: 'IDLE',
      roundIndex: 0,
      status: 'idle',
      judgeAttempts: [],
      disabledRoleIds: [],
    },
    updatedAt: Date.now(),
  };
}

function summarize(session: GroupChatSession): GroupChatSessionSummary {
  // v3 消息信封用 authorId，v2 用 speakerName：列表摘要需同时兼容，否则回写 v3 后预览变成「undefined: …」
  const last = session.messages[session.messages.length - 1] as unknown as
    | { speakerName?: string; authorId?: string; content: string }
    | undefined;
  const judge = findJudgeRole(session);
  const trpgEnabled = !!session.config.trpg?.enabled;
  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    castNames: session.cast
      .filter((role) => role.kind !== 'judge')
      .map((role) => role.displayName || role.characterCardName),
    messageCount: session.messages.length,
    avatarDataUrls: session.cast
      .filter((role) => role.kind !== 'judge')
      .map((role) => role.avatarDataUrl || '')
      .filter(Boolean),
    lastMessagePreview: last
      ? `${last.speakerName ?? last.authorId ?? ''}: ${last.content.slice(0, 40)}`
      : undefined,
    mode: trpgEnabled ? 'trpg' : 'free',
    judgeName: trpgEnabled ? judge?.displayName || session.config.trpg?.judgeName : undefined,
  };
}

interface GroupChatSessionStore {
  sessions: GroupChatSessionSummary[];
  current: GroupChatSession | null;
  loading: boolean;
  error: string | null;

  loadList: () => Promise<void>;
  /** 载入会话：非法 / 空数据只降级为空会话并写 `error`，绝不抛异常。 */
  loadSession: (id: string) => Promise<void>;
  openSession: (id: string) => Promise<void>;
  closeSession: () => void;
  addSession: (session: GroupChatSession) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;
  patchSession: (updater: (session: GroupChatSession) => GroupChatSession, options?: { persist?: boolean }) => void;
  patchConfig: (patch: Partial<GroupChatSessionConfig>) => void;
  updateMessageContent: (messageId: string, content: string, reasoning?: string) => void;
  saveNow: () => Promise<void>;
}

export const useGroupChatSessionStore = create<GroupChatSessionStore>((set, get) => ({
  sessions: [],
  current: null,
  loading: false,
  error: null,

  loadList: async () => {
    set({ loading: true, error: null });
    try {
      const result = await window.electronAPI.groupChat.listSessions();
      if (!result.success) {
        set({ loading: false, error: result.error || '加载群聊列表失败' });
        return;
      }
      set({ sessions: result.sessions, loading: false });
    } catch (error) {
      set({ loading: false, error: String(error) });
    }
  },

  loadSession: async (id) => {
    set({ loading: true, error: null });
    const startedAt = performance.now();
    try {
      const result = await window.electronAPI.groupChat.loadSession(id);
      // 主进程返回 null / 损坏结构时降级为空会话，避免脏状态进入渲染层
      if (!result.success || !isUsableSession(result.session)) {
        set({ current: null, loading: false, error: SESSION_DEGRADED_MESSAGE });
        return;
      }
      const session = result.session;
      set({ current: session, loading: false });

      const elapsed = Math.round(performance.now() - startedAt);
      const log = `[GroupChat][perf] 载入 ${session.messages.length} 条消息耗时 ${elapsed}ms`;
      if (elapsed > SLOW_LOAD_THRESHOLD_MS) {
        console.warn(log);
      } else {
        console.info(log);
      }
    } catch (error) {
      console.warn('[GroupChat][store] 载入会话异常，已降级为空会话:', error);
      set({ current: null, loading: false, error: SESSION_DEGRADED_MESSAGE });
    }
  },

  openSession: async (id) => {
    await get().loadSession(id);
  },

  closeSession: () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    set({ current: null });
  },

  addSession: async (session) => {
    set((state) => ({
      current: session,
      sessions: [summarize(session), ...state.sessions.filter((item) => item.id !== session.id)],
    }));
    const result = await window.electronAPI.groupChat.saveSession(session);
    if (!result.success) {
      set({ error: result.error || '保存会话失败' });
    }
    await get().loadList();
  },

  deleteSession: async (id) => {
    const result = await window.electronAPI.groupChat.deleteSession(id);
    if (!result.success) {
      set({ error: result.error || '删除会话失败' });
      return;
    }
    const current = get().current;
    set((state) => ({
      sessions: state.sessions.filter((item) => item.id !== id),
      current: current?.id === id ? null : current,
    }));
  },

  patchSession: (updater, options) => {
    const current = get().current;
    if (!current) return;
    const next = updater(current);
    set({ current: next });
    if (options?.persist !== false) {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = null;
        void get().saveNow();
      }, SAVE_DEBOUNCE_MS);
    }
  },

  patchConfig: (patch) => {
    get().patchSession((session) => ({
      ...session,
      config: { ...session.config, ...patch },
      updatedAt: Date.now(),
    }));
  },

  /** 流式增量：高频更新，不触发落盘（终态由引擎统一 patch 并落盘） */
  updateMessageContent: (messageId, content, reasoning) => {
    set((state) => {
      if (!state.current) return state;
      return {
        current: {
          ...state.current,
          messages: state.current.messages.map((message) =>
            message.id === messageId ? { ...message, content, reasoning } : message
          ),
        },
      };
    });
  },

  saveNow: async () => {
    const current = get().current;
    if (!current) return;
    const result = await window.electronAPI.groupChat.saveSession(current);
    if (!result.success) {
      set({ error: result.error || '保存会话失败' });
      return;
    }
    set((state) => ({
      sessions: state.sessions.map((item) =>
        item.id === current.id ? summarize({ ...current, updatedAt: result.updatedAt || Date.now() }) : item
      ),
    }));
  },
}));

/** 为引擎提供稳定的会话读写句柄（避免 React 闭包拿到旧会话） */
export function getGroupChatSessionSnapshot(): GroupChatSession | null {
  return useGroupChatSessionStore.getState().current;
}
