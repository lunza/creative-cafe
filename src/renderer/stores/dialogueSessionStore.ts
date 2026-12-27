/**
 * 对话多会话 store（渲染层）。
 *
 * [2026-12-27] 同一角色卡可保存多个对话会话并切换。
 * - 会话索引由主进程持久化（dialogueSession:list/create/activate/rename/delete）；
 * - 激活会话时同步写入 shared/utils/chatIdentity 的活动会话注册表，
 *   对话链路上所有派生 chatId（状态 / 记忆 / 版本 / 向量）随之切换；
 * - 本 store 不缓存任何消息内容，消息仍由 characterChatStore 按 chatId 读取。
 */
import { create } from 'zustand';
import type { DialogueSessionList, DialogueSessionMetaView } from '@shared/types/dialogueSession.types';
import { setActiveDialogueSessionId, DEFAULT_DIALOGUE_SESSION } from '@shared/utils/chatIdentity';
import { dialogueSession as dialogueSessionApi } from '../services/characterChatService';

export interface DialogueSessionCardState {
  sessions: DialogueSessionMetaView[];
  activeSessionId: string;
  loading: boolean;
}

interface DialogueSessionStore {
  byCard: Record<string, DialogueSessionCardState>;
  /** 加载会话索引（同时把服务端活动会话写入注册表） */
  load: (creativeId: string, characterCardId: string) => Promise<void>;
  /** 新建会话并切换 */
  create: (creativeId: string, characterCardId: string, title?: string) => Promise<string | null>;
  /** 切换活动会话（调用方负责先保存当前会话消息） */
  activate: (creativeId: string, characterCardId: string, sessionId: string) => Promise<void>;
  rename: (creativeId: string, characterCardId: string, sessionId: string, title: string) => Promise<void>;
  /** 删除会话（主进程级联清理聊天 / 状态 / 记忆） */
  remove: (creativeId: string, characterCardId: string, characterCardName: string, sessionId: string) => Promise<void>;
  /** 当前活动会话（未加载时返回默认会话） */
  getActiveSessionId: (characterCardId: string) => string;
}

function applyResult(
  set: (fn: (state: DialogueSessionStore) => Partial<DialogueSessionStore>) => void,
  characterCardId: string,
  result: DialogueSessionList,
): void {
  setActiveDialogueSessionId(characterCardId, result.activeSessionId);
  set(state => ({
    byCard: {
      ...state.byCard,
      [characterCardId]: {
        sessions: result.sessions,
        activeSessionId: result.activeSessionId,
        loading: false,
      },
    },
  }));
}

export const useDialogueSessionStore = create<DialogueSessionStore>((set, get) => ({
  byCard: {},

  load: async (creativeId, characterCardId) => {
    if (!creativeId && !characterCardId) return;
    set(state => ({
      byCard: {
        ...state.byCard,
        [characterCardId]: {
          ...(state.byCard[characterCardId] ?? { sessions: [], activeSessionId: DEFAULT_DIALOGUE_SESSION }),
          loading: true,
        },
      },
    }));
    try {
      const result = await dialogueSessionApi.list(creativeId, characterCardId);
      applyResult(set, characterCardId, result);
    } catch (error) {
      console.warn('[DialogueSession] 加载会话列表失败:', error);
      set(state => ({
        byCard: {
          ...state.byCard,
          [characterCardId]: {
            sessions: state.byCard[characterCardId]?.sessions ?? [],
            activeSessionId: state.byCard[characterCardId]?.activeSessionId ?? DEFAULT_DIALOGUE_SESSION,
            loading: false,
          },
        },
      }));
    }
  },

  create: async (creativeId, characterCardId, title) => {
    try {
      const result = await dialogueSessionApi.create(creativeId, characterCardId, title);
      applyResult(set, characterCardId, result);
      return result.activeSessionId;
    } catch (error) {
      console.warn('[DialogueSession] 新建会话失败:', error);
      return null;
    }
  },

  activate: async (creativeId, characterCardId, sessionId) => {
    try {
      const result = await dialogueSessionApi.activate(creativeId, characterCardId, sessionId);
      applyResult(set, characterCardId, result);
    } catch (error) {
      console.warn('[DialogueSession] 切换会话失败:', error);
    }
  },

  rename: async (creativeId, characterCardId, sessionId, title) => {
    try {
      const result = await dialogueSessionApi.rename(creativeId, characterCardId, sessionId, title);
      applyResult(set, characterCardId, result);
    } catch (error) {
      console.warn('[DialogueSession] 重命名会话失败:', error);
    }
  },

  remove: async (creativeId, characterCardId, characterCardName, sessionId) => {
    try {
      const result = await dialogueSessionApi.delete(creativeId, characterCardId, characterCardName, sessionId);
      applyResult(set, characterCardId, result);
    } catch (error) {
      console.warn('[DialogueSession] 删除会话失败:', error);
    }
  },

  getActiveSessionId: (characterCardId) =>
    get().byCard[characterCardId]?.activeSessionId ?? DEFAULT_DIALOGUE_SESSION,
}));
