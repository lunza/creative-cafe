/**
 * [2026-10-20] 对话模式配色（Chat Palette）设置
 *
 * 职责：
 *  1. 预置若干低饱和度配色，一键切换对话模式下的全部界面配色；
 *  2. 持久化用户选择（localStorage，刷新/重启后保留）；
 *  3. 向 ChatModal 提供两件产物：
 *     - CSS 类名（作用于 Modal 内 display:contents 容器，驱动 chat-palettes.css 的变量映射）
 *     - antd token 覆盖（经嵌套 ConfigProvider 下发，使对话内所有 antd 控件同步换色）
 *
 * 颜色数值集中在 styles/chat-palettes.css 中维护，本文件只负责「选择」与
 * 「预览色板 / antd token」这类需要在 JS 中使用的元数据，避免两处定义漂移。
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type ChatPaletteId = 'violet' | 'sage' | 'sepia' | 'slate';

export interface ChatPaletteMeta {
  id: ChatPaletteId;
  /** 展示名 */
  name: string;
  /** 一句话说明适用场景 */
  description: string;
  /** 色板预览（亮色模式）：[主色, 对话区底色, 气泡底色, 强调色] */
  previewLight: [string, string, string, string];
  /** 色板预览（暗色模式） */
  previewDark: [string, string, string, string];
  /** antd colorPrimary 覆盖（亮色 / 暗色），与 CSS 中的 --pal-primary 保持一致 */
  antdPrimaryLight: string;
  antdPrimaryDark: string;
}

export const CHAT_PALETTES: ChatPaletteMeta[] = [
  {
    id: 'violet',
    name: '紫罗兰（默认）',
    description: '改造前的原始配色，紫调渐变。',
    previewLight: ['#6366f1', '#f5f7fa', '#ffffff', '#7c3aed'],
    previewDark: ['#6366f1', '#161625', '#1f1f2e', '#a78bfa'],
    antdPrimaryLight: '#6366f1',
    antdPrimaryDark: '#6366f1',
  },
  {
    id: 'sage',
    name: '苔绿暖白',
    description: '低饱和绿 + 灰绿底，长时间阅读最省力。',
    previewLight: ['#5b8266', '#eef1ec', '#fbfcfa', '#3f6b51'],
    previewDark: ['#6f9c80', '#141a17', '#1c241f', '#a5c9b0'],
    antdPrimaryLight: '#5b8266',
    antdPrimaryDark: '#6f9c80',
  },
  {
    id: 'sepia',
    name: '米黄书卷',
    description: '暖米黄纸感，蓝光最少，适合夜间前段阅读。',
    previewLight: ['#b08968', '#f6efe3', '#fffaf0', '#8c6239'],
    previewDark: ['#c9a887', '#1f1a15', '#292219', '#e0bd90'],
    antdPrimaryLight: '#b08968',
    antdPrimaryDark: '#c9a887',
  },
  {
    id: 'slate',
    name: '雾蓝青灰',
    description: '低饱和蓝灰，冷静克制，不抢文字注意力。',
    previewLight: ['#5b7b9e', '#eef1f4', '#fbfcfd', '#46648a'],
    previewDark: ['#7d9ab8', '#131922', '#1b2431', '#a8c2da'],
    antdPrimaryLight: '#5b7b9e',
    antdPrimaryDark: '#7d9ab8',
  },
];

export const DEFAULT_CHAT_PALETTE: ChatPaletteId = 'violet';

interface ChatPaletteState {
  paletteId: ChatPaletteId;
  setPalette: (id: ChatPaletteId) => void;
  reset: () => void;
}

export const useChatPaletteStore = create<ChatPaletteState>()(
  persist(
    (set) => ({
      paletteId: DEFAULT_CHAT_PALETTE,
      setPalette: (paletteId) => set({ paletteId }),
      reset: () => set({ paletteId: DEFAULT_CHAT_PALETTE }),
    }),
    {
      name: 'creative-cafe:chat-palette',
      version: 1,
      // 仅持久化选择本身，函数不落地
      partialize: (state) => ({ paletteId: state.paletteId }),
    }
  )
);

/** 取配色元数据（未知 id 回退默认，避免旧 localStorage 键导致整片无色） */
export function getChatPalette(id: ChatPaletteId): ChatPaletteMeta {
  return CHAT_PALETTES.find((p) => p.id === id)
    || CHAT_PALETTES.find((p) => p.id === DEFAULT_CHAT_PALETTE)!;
}

/**
 * 生成作用于对话容器的类名。
 * 必须同时带 `chat-palette`（映射层）与 `chat-palette--<id>`（配色层），
 * 两者作用于同一元素时核心色 `--pal-*` 才能被映射层消费。
 */
export function getChatPaletteClassName(id: ChatPaletteId): string {
  const safe = getChatPalette(id).id;
  return `chat-palette chat-palette--${safe}`;
}

/**
 * 构造下发到嵌套 ConfigProvider 的 antd token 覆盖。
 * 只覆盖 colorPrimary：antd 会由它自动派生 hover/active 等，覆盖过多反而容易破坏对比度。
 * @param isDark 当前是否暗色主题（由 body class 判定）
 */
export function buildChatPaletteToken(
  id: ChatPaletteId,
  isDark: boolean
): { colorPrimary: string } {
  const meta = getChatPalette(id);
  return { colorPrimary: isDark ? meta.antdPrimaryDark : meta.antdPrimaryLight };
}

/** 判断当前是否暗色主题（与 ThemeProvider 在 body 上写入的 class 保持一致） */
export function isDarkThemeActive(): boolean {
  return typeof document !== 'undefined'
    && document.body.classList.contains('dark');
}
