/**
 * 对话模式阅读排印设置 Store
 *
 * [2026-10-20] 新增：解决「对话模式读起来累」问题。
 * 根因（见 .trae/documents/对话模式阅读体验优化建议.md）：
 *  1. `--font-family-base` 无任何 CJK 字体，中文字形靠浏览器兜底；
 *  2. 正文 14px / 行高 1.6 偏紧，段间距 0.5em 偏小；
 *  3. `.chat-msg-inner` max-width 75%（有立绘时 100%）→ 宽屏单行 60-80 汉字；
 *  4. 消息区叠加点阵网格 + 模糊光斑 + 半透明气泡，压掉正文有效对比度；
 *  5. 旁白 / 对白 / 动作三类文本同字号同色同重，缺视觉锚点。
 *
 * 本 Store 提供用户可调的阅读排印参数，并导出两个 `build*Vars` 辅助函数，
 * 由 ChatMessageArea 以内联 CSS 变量形式下发（不新增 props 传递链）：
 *  - `buildReadingAreaVars`  → 挂在 `.chat-area`（主题底色 / 对白与动作配色 / 降噪）
 *  - `buildReadingTextVars`  → 挂在 `.chat-messages`（字号 / 行距 / 字距 / 行宽 / 段距）
 *  刻意分离：字号只影响消息正文，避免波及顶栏与输入框的既有固定字号。
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { CSSProperties } from 'react';

export type ReadingFontPreset = 'system' | 'cjk-sans' | 'serif' | 'kai' | 'custom';
export type ReadingWidth = 'narrow' | 'standard' | 'wide' | 'full';
export type ReadingParagraphStyle = 'spaced' | 'indent';
/** 阅读主题：follow=跟随全局亮/暗主题；paper=纸感暖白；night=夜间低亮；contrast=高对比 */
export type ReadingSurfaceTheme = 'follow' | 'paper' | 'night' | 'contrast';

export interface ReadingSettings {
  /** 正文字号 px（13–20） */
  fontSize: number;
  /** 行高倍数（1.5–2.2） */
  lineHeight: number;
  /** 字距 em（0–0.05），CJK 微增字距可提升辨识度 */
  letterSpacing: number;
  /** 行宽档位 */
  readingWidth: ReadingWidth;
  /** 字体预设 */
  fontPreset: ReadingFontPreset;
  /** 自定义字体族（fontPreset === 'custom' 时生效） */
  customFontFamily: string;
  /** 段落样式：段间留白 / 首行缩进两字 */
  paragraphStyle: ReadingParagraphStyle;
  /** 对白高亮（「」"" 内容） */
  dialogueHighlight: boolean;
  /** 动作 / 心理描写高亮（（）与 *…* 内容） */
  actionHighlight: boolean;
  /** 阅读主题 */
  surfaceTheme: ReadingSurfaceTheme;
  /** 沉浸阅读模式：隐藏头像、立绘、序号徽章、时间戳与操作栏 */
  immersive: boolean;
  /** 背景降噪：关闭消息区点阵网格与模糊光斑 */
  reduceNoise: boolean;
}

export const DEFAULT_READING_SETTINGS: ReadingSettings = {
  fontSize: 16,
  lineHeight: 1.85,
  letterSpacing: 0.01,
  readingWidth: 'standard',
  fontPreset: 'cjk-sans',
  customFontFamily: '',
  paragraphStyle: 'spaced',
  dialogueHighlight: true,
  actionHighlight: true,
  surfaceTheme: 'follow',
  immersive: false,
  reduceNoise: true,
};

export const READING_FONT_PRESETS: { value: ReadingFontPreset; label: string; family: string }[] = [
  {
    value: 'cjk-sans',
    label: '黑体（思源 / 苹方 / 雅黑）',
    family:
      "'PingFang SC', 'HarmonyOS Sans SC', 'Microsoft YaHei UI', 'Source Han Sans SC', 'Noto Sans SC', 'Microsoft YaHei', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  },
  {
    value: 'system',
    label: '系统默认',
    family:
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', 'Oxygen', 'Ubuntu', 'Cantarell', 'Fira Sans', 'Droid Sans', 'Helvetica Neue', sans-serif",
  },
  {
    value: 'serif',
    label: '宋体（纸质感）',
    family: "'Source Han Serif SC', 'Noto Serif SC', 'Songti SC', 'SimSun', 'STSong', serif",
  },
  {
    value: 'kai',
    label: '楷体',
    family: "'Kaiti SC', 'KaiTi', 'STKaiti', 'Kaiti TC', serif",
  },
  { value: 'custom', label: '自定义字体族', family: '' },
];

export const READING_WIDTH_MAP: Record<ReadingWidth, string> = {
  narrow: '34em',
  standard: '40em',
  wide: '52em',
  full: '100%',
};

export const READING_WIDTH_LABELS: Record<ReadingWidth, string> = {
  narrow: '窄（约 32 字）',
  standard: '标准（约 38 字）',
  wide: '宽（约 50 字）',
  full: '全宽',
};

export function resolveReadingFontFamily(settings: ReadingSettings): string {
  if (settings.fontPreset === 'custom') {
    const custom = settings.customFontFamily.trim();
    // 自定义留空时回退到中文字体预设，避免落回无 CJK 的通用 sans-serif
    if (custom) return custom;
    return READING_FONT_PRESETS[0].family;
  }
  const preset = READING_FONT_PRESETS.find((p) => p.value === settings.fontPreset);
  return preset?.family || READING_FONT_PRESETS[0].family;
}

/** 阅读主题 → 覆盖全局主题的 CSS 变量（follow 下不覆盖，沿用 ui-variables.css 的亮/暗主题） */
const SURFACE_THEME_VARS: Record<Exclude<ReadingSurfaceTheme, 'follow'>, Record<string, string>> = {
  paper: {
    '--chat-bubble-assistant-bg': '#faf7f0',
    '--chat-bubble-assistant-color': '#332e26',
    '--chat-bubble-assistant-border': 'rgba(120, 100, 70, 0.18)',
    '--chat-bubble-assistant-border-hover': 'rgba(120, 100, 70, 0.3)',
    '--chat-area-bg-gradient': 'linear-gradient(180deg, #f4f0e8 0%, #efe9df 100%)',
    '--chat-area-radial-1': 'transparent',
    '--chat-text-strong': '#332e26',
    '--chat-dialogue-color': '#9a5b00',
    '--chat-dialogue-bg': 'rgba(217, 119, 6, 0.12)',
    '--chat-action-color': '#5b21b6',
    '--chat-action-bg': 'rgba(91, 33, 182, 0.07)',
    '--chat-reading-bubble-bg': '#faf7f0',
  },
  night: {
    '--chat-bubble-assistant-bg': '#15181d',
    '--chat-bubble-assistant-color': '#c9d1db',
    '--chat-bubble-assistant-border': 'rgba(255, 255, 255, 0.07)',
    '--chat-bubble-assistant-border-hover': 'rgba(255, 255, 255, 0.14)',
    '--chat-area-bg-gradient': 'linear-gradient(180deg, #0d1013 0%, #121519 100%)',
    '--chat-text-strong': '#d7dee7',
    '--chat-dialogue-color': '#d1a15c',
    '--chat-dialogue-bg': 'rgba(209, 161, 92, 0.1)',
    '--chat-action-color': '#a5b4fc',
    '--chat-action-bg': 'rgba(165, 180, 252, 0.08)',
    '--chat-reading-bubble-bg': '#15181d',
  },
  contrast: {
    '--chat-bubble-assistant-bg': '#ffffff',
    '--chat-bubble-assistant-color': '#000000',
    '--chat-bubble-assistant-border': 'rgba(0, 0, 0, 0.3)',
    '--chat-bubble-assistant-border-hover': 'rgba(0, 0, 0, 0.5)',
    '--chat-area-bg-gradient': '#ffffff',
    '--chat-text-strong': '#000000',
    '--chat-dialogue-color': '#8a3b00',
    '--chat-dialogue-bg': 'rgba(138, 59, 0, 0.1)',
    '--chat-action-color': '#4c1d95',
    '--chat-action-bg': 'rgba(76, 29, 149, 0.08)',
    '--chat-reading-bubble-bg': '#ffffff',
  },
};

/** 挂在 `.chat-area`：主题底色、对白/动作配色、沉浸与降噪的 data 属性 */
export function buildReadingAreaVars(settings: ReadingSettings): CSSProperties {
  const vars: Record<string, string> = {};

  if (settings.surfaceTheme !== 'follow') {
    Object.assign(vars, SURFACE_THEME_VARS[settings.surfaceTheme]);
  }

  // 对白 / 动作高亮开关：关闭时把色、底、侧边条、内边距一并归零，退化为普通文本
  vars['--chat-reading-dialogue-color'] = settings.dialogueHighlight ? 'var(--chat-dialogue-color)' : 'inherit';
  vars['--chat-reading-dialogue-bg'] = settings.dialogueHighlight ? 'var(--chat-dialogue-bg)' : 'transparent';
  vars['--chat-reading-dialogue-stripe'] = settings.dialogueHighlight ? 'var(--chat-dialogue-color)' : 'transparent';
  vars['--chat-reading-dialogue-pad'] = settings.dialogueHighlight ? '4px' : '0';

  vars['--chat-reading-action-color'] = settings.actionHighlight ? 'var(--chat-action-color)' : 'inherit';
  vars['--chat-reading-action-bg'] = settings.actionHighlight ? 'var(--chat-action-bg)' : 'transparent';
  vars['--chat-reading-action-pad'] = settings.actionHighlight ? '4px' : '0';

  return vars as CSSProperties;
}

/** 挂在 `.chat-messages`：正文字号、行距、字距、行宽、段距与首行缩进 */
export function buildReadingTextVars(settings: ReadingSettings): CSSProperties {
  return {
    '--chat-reading-font-family': resolveReadingFontFamily(settings),
    '--chat-reading-font-size': `${settings.fontSize}px`,
    '--chat-reading-line-height': String(settings.lineHeight),
    '--chat-reading-letter-spacing': `${settings.letterSpacing}em`,
    '--chat-reading-width': READING_WIDTH_MAP[settings.readingWidth] || READING_WIDTH_MAP.standard,
    '--chat-reading-para-gap': settings.paragraphStyle === 'spaced' ? '0.85em' : '0.3em',
    '--chat-reading-para-indent': settings.paragraphStyle === 'indent' ? '2em' : '0',
  } as CSSProperties;
}

interface ReadingSettingsStore extends ReadingSettings {
  set: <K extends keyof ReadingSettings>(key: K, value: ReadingSettings[K]) => void;
  reset: () => void;
}

export const useReadingSettingsStore = create<ReadingSettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULT_READING_SETTINGS,
      set: (key, value) => set({ [key]: value } as Pick<ReadingSettings, typeof key>),
      reset: () => set({ ...DEFAULT_READING_SETTINGS }),
    }),
    {
      name: 'creative-cafe:reading-settings',
      version: 1,
      // 只持久化设置项本身，不写入 set / reset 方法
      partialize: (state) => {
        const persisted: Record<string, unknown> = {};
        (Object.keys(DEFAULT_READING_SETTINGS) as (keyof ReadingSettings)[]).forEach((key) => {
          persisted[key] = state[key];
        });
        return persisted as unknown as ReadingSettings;
      },
    }
  )
);
