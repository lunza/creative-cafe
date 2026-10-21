/**
 * [2026-10-20] 阅读排印设置 Store 运行时验证
 *
 * 目的：证明 buildReadingTextVars / buildReadingAreaVars 在真实调用下产出的
 * CSS 变量与「阅读外观」面板的预期一致（这些变量最终由 ChatMessageArea
 * 以内联样式下发到 .chat-area / .chat-messages，是排印生效的唯一链路）。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  useReadingSettingsStore,
  DEFAULT_READING_SETTINGS,
  READING_WIDTH_MAP,
  resolveReadingFontFamily,
  buildReadingTextVars,
  buildReadingAreaVars,
  type ReadingSettings,
} from '../readingSettingsStore';

const pick = (overrides: Partial<ReadingSettings> = {}): ReadingSettings => ({
  ...DEFAULT_READING_SETTINGS,
  ...overrides,
});

describe('buildReadingTextVars', () => {
  it('默认值应输出 16px / 行高 1.85 / 标准行宽，替代原有 14px / 1.6 的紧排印', () => {
    const vars = buildReadingTextVars(pick()) as Record<string, string>;
    expect(vars['--chat-reading-font-size']).toBe('16px');
    expect(vars['--chat-reading-line-height']).toBe('1.85');
    expect(vars['--chat-reading-width']).toBe(READING_WIDTH_MAP.standard);
    expect(vars['--chat-reading-width']).toBe('40em');
    expect(vars['--chat-reading-para-gap']).toBe('0.85em');
    expect(vars['--chat-reading-para-indent']).toBe('0');
    expect(vars['--chat-reading-letter-spacing']).toBe('0.01em');
  });

  it('段落样式切到首行缩进时收敛段距并给出 2em 缩进', () => {
    const vars = buildReadingTextVars(pick({ paragraphStyle: 'indent' })) as Record<string, string>;
    expect(vars['--chat-reading-para-gap']).toBe('0.3em');
    expect(vars['--chat-reading-para-indent']).toBe('2em');
  });

  it('行宽档位映射到对应 em 值', () => {
    (['narrow', 'wide', 'full'] as const).forEach((w) => {
      const vars = buildReadingTextVars(pick({ readingWidth: w })) as Record<string, string>;
      expect(vars['--chat-reading-width']).toBe(READING_WIDTH_MAP[w]);
    });
  });

  it('字体预设必须落到真实中文字体族，避免浏览器兜底', () => {
    const family = resolveReadingFontFamily(pick());
    expect(family).toContain('Microsoft YaHei');
    expect(family).toContain('PingFang SC');
  });

  it('自定义字体族仅在 custom 预设下生效', () => {
    expect(resolveReadingFontFamily(pick({ fontPreset: 'custom', customFontFamily: "'LXGW WenKai', serif" })))
      .toBe("'LXGW WenKai', serif");
    expect(resolveReadingFontFamily(pick({ fontPreset: 'custom', customFontFamily: '  ' })))
      .toContain('PingFang SC');
  });
});

describe('buildReadingAreaVars', () => {
  it('高亮开启时对白 / 动作色板指向语义变量', () => {
    const vars = buildReadingAreaVars(pick()) as Record<string, string>;
    expect(vars['--chat-reading-dialogue-color']).toBe('var(--chat-dialogue-color)');
    expect(vars['--chat-reading-dialogue-bg']).toBe('var(--chat-dialogue-bg)');
    expect(vars['--chat-reading-dialogue-stripe']).toBe('var(--chat-dialogue-color)');
    expect(vars['--chat-reading-dialogue-pad']).toBe('4px');
    expect(vars['--chat-reading-action-color']).toBe('var(--chat-action-color)');
    expect(vars['--chat-reading-action-pad']).toBe('4px');
  });

  it('关闭高亮时完全退化为普通文本（色、底、侧边条、内边距全部归零）', () => {
    const vars = buildReadingAreaVars(pick({ dialogueHighlight: false, actionHighlight: false })) as Record<string, string>;
    expect(vars['--chat-reading-dialogue-color']).toBe('inherit');
    expect(vars['--chat-reading-dialogue-bg']).toBe('transparent');
    expect(vars['--chat-reading-dialogue-stripe']).toBe('transparent');
    expect(vars['--chat-reading-dialogue-pad']).toBe('0');
    expect(vars['--chat-reading-action-color']).toBe('inherit');
    expect(vars['--chat-reading-action-bg']).toBe('transparent');
    expect(vars['--chat-reading-action-pad']).toBe('0');
  });

  it('follow 主题不覆盖全局亮/暗主题变量', () => {
    const vars = buildReadingAreaVars(pick({ surfaceTheme: 'follow' })) as Record<string, string>;
    expect(vars['--chat-bubble-assistant-bg']).toBeUndefined();
  });

  it('night 主题给出实色气泡底与更亮的旁白色', () => {
    const vars = buildReadingAreaVars(pick({ surfaceTheme: 'night' })) as Record<string, string>;
    expect(vars['--chat-bubble-assistant-bg']).toBe('#15181d');
    expect(vars['--chat-text-strong']).toBe('#d7dee7');
    expect(vars['--chat-reading-bubble-bg']).toBe('#15181d');
  });
});

describe('useReadingSettingsStore', () => {
  beforeEach(() => {
    useReadingSettingsStore.getState().reset();
  });

  it('默认值与 DEFAULT_READING_SETTINGS 一致（降噪默认开启）', () => {
    const s = useReadingSettingsStore.getState();
    expect(s.fontSize).toBe(16);
    expect(s.reduceNoise).toBe(true);
    expect(s.immersive).toBe(false);
    expect(s.surfaceTheme).toBe('follow');
  });

  it('set 可更新单项设置，reset 可恢复默认', () => {
    useReadingSettingsStore.getState().set('fontSize', 19);
    useReadingSettingsStore.getState().set('readingWidth', 'wide');
    expect(useReadingSettingsStore.getState().fontSize).toBe(19);
    expect(useReadingSettingsStore.getState().readingWidth).toBe('wide');

    useReadingSettingsStore.getState().reset();
    expect(useReadingSettingsStore.getState().fontSize).toBe(DEFAULT_READING_SETTINGS.fontSize);
    expect(useReadingSettingsStore.getState().readingWidth).toBe(DEFAULT_READING_SETTINGS.readingWidth);
  });
});
