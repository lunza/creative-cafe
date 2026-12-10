/**
 * 全局状态（zustand）：连接信息 + 简单三屏导航
 * 客户端仅在本地持久化"最近一次成功连接的服务器地址"（R3），无任何功能配置。
 */

import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CharacterSummary } from './types';
import type { ThemeMode } from './theme';

const ADDRESS_KEY = '@creative_cafe/server_address';
const THEME_KEY = '@creative_cafe/theme_mode';

export type Screen = 'connect' | 'list' | 'chat';

/**
 * 连接生命周期（Spec: redesign-mobile-minimal-chat-client / 自动发现优先）
 * idle：尚未开始；discovering：自动发现中；connected：已连接；
 * disconnected：用户主动断开；failed：发现或连接失败。
 */
export type ConnectionState = 'idle' | 'discovering' | 'connected' | 'disconnected' | 'failed';

interface AppState {
  /** 形如 192.168.1.100:8787（不含协议） */
  baseUrl: string | null;
  screen: Screen;
  activeCharacter: CharacterSummary | null;
  /** 启动自动重连中 */
  autoConnecting: boolean;
  /** 连接状态（列表页顶部轻量提示条与连接页共用） */
  connectionState: ConnectionState;
  /** 自动发现的扫描进度；null 表示当前没有可展示的进度 */
  discoveryProgress: { done: number; total: number } | null;
  /** 界面主题模式（纯外观偏好，本地持久化；默认亮色） */
  themeMode: ThemeMode;

  setConnected: (baseUrl: string) => Promise<void>;
  disconnect: () => void;
  openChat: (c: CharacterSummary) => void;
  backToList: () => void;
  setAutoConnecting: (v: boolean) => void;
  setConnectionState: (s: ConnectionState) => void;
  setDiscoveryProgress: (p: { done: number; total: number } | null) => void;
  loadSavedAddress: () => Promise<string | null>;
  /** 启动时恢复上次主题 */
  initTheme: () => Promise<void>;
  /** 亮暗切换（立即生效并持久化） */
  toggleTheme: () => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  baseUrl: null,
  screen: 'connect',
  activeCharacter: null,
  autoConnecting: false,
  connectionState: 'idle',
  discoveryProgress: null,
  themeMode: 'light',

  // 连接成功即清空发现进度，避免下次回到连接页时残留上次的扫描数字
  setConnected: async (baseUrl: string) => {
    await AsyncStorage.setItem(ADDRESS_KEY, baseUrl);
    set({
      baseUrl,
      screen: 'list',
      activeCharacter: null,
      connectionState: 'connected',
      discoveryProgress: null,
    });
  },

  // 断开后回到连接页（会自动重新发现），同时标记为已断开供界面提示
  disconnect: () =>
    set({
      baseUrl: null,
      screen: 'connect',
      activeCharacter: null,
      connectionState: 'disconnected',
      discoveryProgress: null,
    }),

  openChat: (c: CharacterSummary) => set({ activeCharacter: c, screen: 'chat' }),

  backToList: () => set({ activeCharacter: null, screen: 'list' }),

  setAutoConnecting: (v: boolean) => set({ autoConnecting: v }),

  setConnectionState: (s: ConnectionState) => set({ connectionState: s }),

  setDiscoveryProgress: (p: { done: number; total: number } | null) =>
    set({ discoveryProgress: p }),

  loadSavedAddress: async () => {
    try {
      return await AsyncStorage.getItem(ADDRESS_KEY);
    } catch {
      return null;
    }
  },

  initTheme: async () => {
    try {
      const saved = await AsyncStorage.getItem(THEME_KEY);
      if (saved === 'dark' || saved === 'light') set({ themeMode: saved });
    } catch {
      /* 忽略：保持默认亮色 */
    }
  },

  toggleTheme: () => {
    const next: ThemeMode = get().themeMode === 'dark' ? 'light' : 'dark';
    set({ themeMode: next });
    AsyncStorage.setItem(THEME_KEY, next).catch(() => { /* 持久化失败不影响本次会话 */ });
  },
}));
