/**
 * 阅读外观设置（Spec: refactor-mobile-bedside-chat-ux / Task 1）
 * [2026-10-22] 新增：躺读场景的字号 / 行距 / 段距 / 行宽 / 字体 / 主题 / 调暗 / 语义高亮。
 *
 * 设计约束：
 * - 纯类型与纯函数，不依赖 RN / AsyncStorage，便于 jest 直接测试；
 * - 所有值经 normalizeReadingSettings 收紧到合法区间，避免历史脏数据把界面撑破；
 * - 与桌面端 `stores/readingSettingsStore.ts` 的语义对齐，但移动端只保留单手可调的维度。
 */

/** 段落间距三档 */
export type ParagraphSpacing = 'compact' | 'normal' | 'relaxed';
/** 行宽两档：舒适（气泡留白）/ 全宽 */
export type ReadingWidth = 'comfortable' | 'full';
/** 字体预设：系统无衬线 / 衬线 */
export type ReadingFont = 'sans' | 'serif';
/** 阅读主题：跟随全局 / 暖纸 / 夜间纯黑 */
export type ReadingThemeMode = 'follow' | 'paper' | 'night';

export interface ReadingSettings {
  /** 正文字号（sp） */
  fontSize: number;
  /** 行高倍数 */
  lineHeight: number;
  /** 段落间距档位 */
  paragraphSpacing: ParagraphSpacing;
  /** 行宽档位 */
  width: ReadingWidth;
  /** 字体预设 */
  font: ReadingFont;
  /** 阅读主题 */
  theme: ReadingThemeMode;
  /** 亮度调暗百分比（0-60，纯覆盖层） */
  dim: number;
  /** 对白高亮 */
  highlightDialogue: boolean;
  /** 动作/心理高亮 */
  highlightAction: boolean;
}

export const FONT_SIZE_MIN = 14;
export const FONT_SIZE_MAX = 22;
export const LINE_HEIGHT_MIN = 1.4;
export const LINE_HEIGHT_MAX = 2.2;
export const DIM_MAX = 60;

export const DEFAULT_READING_SETTINGS: ReadingSettings = {
  fontSize: 16,
  lineHeight: 1.75,
  paragraphSpacing: 'normal',
  width: 'comfortable',
  font: 'sans',
  theme: 'follow',
  dim: 0,
  highlightDialogue: true,
  highlightAction: true,
};

/** 段落间距系数（相对字号） */
export const PARAGRAPH_GAP_RATIO: Record<ParagraphSpacing, number> = {
  compact: 0.55,
  normal: 0.85,
  relaxed: 1.2,
};

/** RN 字体族：sans 走系统默认，serif 在 Android 映射到 Noto Serif / 思源宋体回退 */
export const READING_FONT_FAMILY: Record<ReadingFont, string | undefined> = {
  sans: undefined,
  serif: 'serif',
};

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/**
 * 把任意来源（AsyncStorage 旧数据 / 手工传入）归一化为合法设置。
 * 缺字段一律回退默认值；数值做区间收紧；行高保留两位小数。
 */
export function normalizeReadingSettings(raw: unknown): ReadingSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const lineHeight = clampNumber(
    src.lineHeight,
    LINE_HEIGHT_MIN,
    LINE_HEIGHT_MAX,
    DEFAULT_READING_SETTINGS.lineHeight,
  );
  return {
    fontSize: Math.round(
      clampNumber(src.fontSize, FONT_SIZE_MIN, FONT_SIZE_MAX, DEFAULT_READING_SETTINGS.fontSize),
    ),
    lineHeight: Math.round(lineHeight * 100) / 100,
    paragraphSpacing: pickEnum(
      src.paragraphSpacing,
      ['compact', 'normal', 'relaxed'] as const,
      DEFAULT_READING_SETTINGS.paragraphSpacing,
    ),
    width: pickEnum(
      src.width,
      ['comfortable', 'full'] as const,
      DEFAULT_READING_SETTINGS.width,
    ),
    font: pickEnum(src.font, ['sans', 'serif'] as const, DEFAULT_READING_SETTINGS.font),
    theme: pickEnum(
      src.theme,
      ['follow', 'paper', 'night'] as const,
      DEFAULT_READING_SETTINGS.theme,
    ),
    dim: Math.round(clampNumber(src.dim, 0, DIM_MAX, DEFAULT_READING_SETTINGS.dim)),
    highlightDialogue:
      typeof src.highlightDialogue === 'boolean'
        ? src.highlightDialogue
        : DEFAULT_READING_SETTINGS.highlightDialogue,
    highlightAction:
      typeof src.highlightAction === 'boolean'
        ? src.highlightAction
        : DEFAULT_READING_SETTINGS.highlightAction,
  };
}

/** 段落间距（dp） */
export function paragraphGapOf(settings: ReadingSettings): number {
  return Math.round(settings.fontSize * PARAGRAPH_GAP_RATIO[settings.paragraphSpacing]);
}

/** 行高（dp）：字号 × 倍数 */
export function lineHeightOf(settings: ReadingSettings): number {
  return Math.round(settings.fontSize * settings.lineHeight);
}
