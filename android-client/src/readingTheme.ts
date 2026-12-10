/**
 * 阅读主题调色板（Spec: refactor-mobile-bedside-chat-ux / Task 1）
 * [2026-10-22] 新增：跟随全局 / 暖纸 / 夜间纯黑三套正文配色 + 对比度计算工具。
 *
 * 为什么要单独一套：
 * - 全局主题只控制 App 外壳（连接页/列表页）；躺读时用户可能希望"全局亮色但阅读区纯黑"，
 *   因此阅读区颜色必须独立于 `theme.ts` 的 Palette；
 * - 夜间纯黑需要 OLED 友好的纯黑底 + 高对比正文（≥7:1），不能复用半透明玻璃气泡；
 * - 所有颜色集中在此文件，避免散落硬编码，便于用 `contrastRatio()` 做自动化验收。
 */

import { darkPalette, lightPalette, type Palette, type ThemeMode } from './theme';
import type { ReadingThemeMode } from './readingSettings';

export interface ReadingPalette {
  /** 是否暗底（用于 StatusBar 图标明暗） */
  isDark: boolean;
  /** 页面背景 */
  background: string;
  /** 次级表面（输入框/代码块底） */
  surface: string;
  /** 正文主色 */
  text: string;
  /** 次级文字 */
  textSecondary: string;
  /** 对白强调色 */
  dialogue: string;
  /** 对白底色 */
  dialogueBg: string;
  /** 动作/心理色 */
  action: string;
  /** 动作底色 */
  actionBg: string;
  /** AI 气泡底 */
  bubbleAI: string;
  /** AI 气泡描边 */
  bubbleAIBorder: string;
  /** 用户气泡底 */
  bubbleUser: string;
  /** 用户气泡文字 */
  bubbleUserText: string;
  /** 顶栏底 */
  appbar: string;
  /** 顶栏文字 */
  onAppbar: string;
  /** 分隔线 / 弱描边 */
  divider: string;
}

/** 暖纸主题的固定色（与桌面端"纸感暖白"对齐） */
const PAPER = {
  background: '#FAF3E7',
  surface: '#FFFDF8',
  text: '#2B2620',
  textSecondary: '#6E6357',
  dialogue: '#A8571F',
  dialogueBg: 'rgba(196,120,60,0.12)',
  action: '#6F6285',
  actionBg: 'rgba(120,100,160,0.10)',
  bubbleAI: '#FFFDF8',
  bubbleAIBorder: 'rgba(0,0,0,0.07)',
  appbar: '#F3EADF',
  onAppbar: '#2B2620',
  divider: 'rgba(0,0,0,0.10)',
};

/** 夜间纯黑（OLED 友好；正文 #D8D2CB 对 #000 对比度约 13:1） */
const NIGHT = {
  background: '#000000',
  surface: '#0C0C0E',
  text: '#D8D2CB',
  textSecondary: '#8E877F',
  dialogue: '#F2C08A',
  dialogueBg: 'rgba(242,192,138,0.14)',
  action: '#B7A8D6',
  actionBg: 'rgba(183,168,214,0.12)',
  bubbleAI: '#0E0E10',
  bubbleAIBorder: 'rgba(255,255,255,0.08)',
  appbar: '#050506',
  onAppbar: '#D8D2CB',
  divider: 'rgba(255,255,255,0.10)',
};

/**
 * 取阅读调色板。
 * follow 模式下从全局 Palette 派生：亮色加深对白色底、暗色沿用桌面端对话气泡配色。
 */
export function readingPaletteOf(mode: ReadingThemeMode, global: Palette): ReadingPalette {
  if (mode === 'paper') {
    return { isDark: false, ...PAPER, bubbleUser: global.userBubble, bubbleUserText: global.userBubbleText };
  }
  if (mode === 'night') {
    return { isDark: true, ...NIGHT, bubbleUser: global.userBubble, bubbleUserText: global.userBubbleText };
  }
  if (global.background === '#141110') {
    // 全局暗色：沿用桌面端对话模式配色
    return {
      isDark: true,
      background: global.background,
      surface: global.surface,
      text: '#E2E8F0',
      textSecondary: '#B0A89E',
      dialogue: '#F0B67F',
      dialogueBg: 'rgba(240,182,127,0.14)',
      action: '#B7A8D6',
      actionBg: 'rgba(183,168,214,0.12)',
      bubbleAI: global.aiBubble,
      bubbleAIBorder: global.aiBubbleBorder,
      bubbleUser: global.userBubble,
      bubbleUserText: global.userBubbleText,
      appbar: global.appbar,
      onAppbar: global.onAppbar,
      divider: 'rgba(255,255,255,0.10)',
    };
  }
  // 全局亮色
  return {
    isDark: false,
    background: global.background,
    surface: global.surface,
    text: '#2C221C',
    textSecondary: '#6B6058',
    dialogue: '#A8571F',
    dialogueBg: 'rgba(196,120,60,0.12)',
    action: '#6F6285',
    actionBg: 'rgba(120,100,160,0.10)',
    bubbleAI: global.aiBubble,
    bubbleAIBorder: global.aiBubbleBorder,
    bubbleUser: global.userBubble,
    bubbleUserText: global.userBubbleText,
    appbar: global.appbar,
    onAppbar: global.onAppbar,
    divider: 'rgba(0,0,0,0.08)',
  };
}

/** 便捷入口：从全局主题模式与阅读主题取调色板 */
export function readingPaletteFor(themeMode: ThemeMode, mode: ReadingThemeMode): ReadingPalette {
  return readingPaletteOf(mode, themeMode === 'dark' ? darkPalette : lightPalette);
}

function parseHex(input: string): [number, number, number] | null {
  const hex = String(input || '').trim().replace(/^#/, '');
  if (hex.length === 3) {
    const r = parseInt(hex[0] + hex[0], 16);
    const g = parseInt(hex[1] + hex[1], 16);
    const b = parseInt(hex[2] + hex[2], 16);
    return [r, g, b];
  }
  if (hex.length === 6) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
    ];
  }
  return null;
}

function channelLuminance(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex: string): number {
  const rgb = parseHex(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb;
  return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
}

/**
 * WCAG 对比度（仅支持不透明 #rgb/#rrggbb；半透明颜色请先自行合成）。
 * 返回值范围 1..21。
 */
export function contrastRatio(foreground: string, background: string): number {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}
