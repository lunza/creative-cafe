/**
 * 阅读设置与阅读进度本地持久化（Spec: refactor-mobile-bedside-chat-ux / Task 1、Task 7）
 * [2026-10-22] 新增。
 *
 * 边界：
 * - 只存"纯外观偏好"与"本地阅读位置"，不属于功能配置，不违反客户端"功能由服务端决定"的约束；
 * - 阅读位置按角色卡文件 id 分桶，最多保留 50 个角色，超出按 updatedAt 淘汰最旧；
 * - 所有读写失败静默回退，不影响对话主流程。
 */

import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DEFAULT_READING_SETTINGS,
  normalizeReadingSettings,
  type ReadingSettings,
} from './readingSettings';

export const READING_STORAGE_KEY = '@creative_cafe/reading_settings_v1';
export const READING_PROGRESS_KEY = '@creative_cafe/reading_progress_v1';
const PROGRESS_LIMIT = 50;

interface ReadingState {
  settings: ReadingSettings;
  hydrated: boolean;
  /** 应用启动时恢复上次设置 */
  init: () => Promise<void>;
  /** 局部更新并持久化（值会被归一化收紧） */
  update: (patch: Partial<ReadingSettings>) => void;
  /** 恢复默认 */
  reset: () => void;
}

async function persistSettings(settings: ReadingSettings): Promise<void> {
  try {
    await AsyncStorage.setItem(READING_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* 持久化失败不影响本次会话 */
  }
}

export const useReadingStore = create<ReadingState>((set, get) => ({
  settings: DEFAULT_READING_SETTINGS,
  hydrated: false,

  init: async () => {
    try {
      const raw = await AsyncStorage.getItem(READING_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      set({ settings: normalizeReadingSettings(parsed), hydrated: true });
    } catch {
      set({ settings: DEFAULT_READING_SETTINGS, hydrated: true });
    }
  },

  update: patch => {
    const next = normalizeReadingSettings({ ...get().settings, ...patch });
    set({ settings: next });
    persistSettings(next);
  },

  reset: () => {
    set({ settings: DEFAULT_READING_SETTINGS });
    persistSettings(DEFAULT_READING_SETTINGS);
  },
}));

// ==================== 阅读进度（按角色） ====================

export interface ReadingProgress {
  /** 最后可见消息 id */
  messageId: string;
  /** 该消息在列表中的索引（恢复时优先用 id 重新定位） */
  index: number;
  /** 当时的滚动偏移 */
  offset: number;
  /**
   * [2026-10-22] 退出时是否停在底部附近。
   * 恢复时以该标记为准（true 直接回底），不再用「index < 消息数-2」推断，
   * 避免流式临时气泡/历史被卷回导致的索引漂移误判。
   */
  atBottom?: boolean;
  updatedAt: number;
}

type ProgressMap = Record<string, ReadingProgress>;

async function readProgressMap(): Promise<ProgressMap> {
  try {
    const raw = await AsyncStorage.getItem(READING_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as ProgressMap) : {};
  } catch {
    return {};
  }
}

/** 读取某角色的阅读位置（无记录返回 null） */
export async function loadReadingProgress(characterId: string): Promise<ReadingProgress | null> {
  const map = await readProgressMap();
  const hit = map[characterId];
  return hit && typeof hit.messageId === 'string' ? hit : null;
}

/** 保存阅读位置（超出上限按时间淘汰最旧的角色） */
export async function saveReadingProgress(
  characterId: string,
  progress: ReadingProgress,
): Promise<void> {
  try {
    const map = await readProgressMap();
    map[characterId] = progress;
    const entries = Object.entries(map);
    if (entries.length > PROGRESS_LIMIT) {
      entries
        .sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0))
        .slice(PROGRESS_LIMIT)
        .forEach(([key]) => delete map[key]);
    }
    await AsyncStorage.setItem(READING_PROGRESS_KEY, JSON.stringify(map));
  } catch {
    /* 忽略持久化失败 */
  }
}

/** 删除某角色的阅读位置（角色被删除时调用） */
export async function clearReadingProgress(characterId: string): Promise<void> {
  try {
    const map = await readProgressMap();
    if (!(characterId in map)) return;
    delete map[characterId];
    await AsyncStorage.setItem(READING_PROGRESS_KEY, JSON.stringify(map));
  } catch {
    /* 忽略 */
  }
}
