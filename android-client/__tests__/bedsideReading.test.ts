/**
 * 躺读重构单元测试（Spec: refactor-mobile-bedside-chat-ux / Task 1.3、Task 2.3）
 * [2026-10-22] 覆盖：阅读设置默认值与归一化、持久化恢复、对比度、语义解析与性能基线。
 */

jest.mock('@react-native-async-storage/async-storage', () => {
  const store: Record<string, string> = {};
  return {
    __esModule: true,
    default: {
      getItem: (key: string) => Promise.resolve(store[key] ?? null),
      setItem: (key: string, value: string) => {
        store[key] = value;
        return Promise.resolve();
      },
      removeItem: (key: string) => {
        delete store[key];
        return Promise.resolve();
      },
    },
  };
});

import {
  DEFAULT_READING_SETTINGS,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  lineHeightOf,
  normalizeReadingSettings,
  paragraphGapOf,
} from '../src/readingSettings';
import { contrastRatio, readingPaletteOf } from '../src/readingTheme';
import { darkPalette, lightPalette } from '../src/theme';
import { useReadingStore } from '../src/readingStore';
import {
  parseInline,
  parseMessageMarkup,
  markupToPlainText,
} from '../src/utils/messageMarkup';

describe('阅读设置', () => {
  test('默认值：16sp / 1.75 行距 / 舒适行宽', () => {
    expect(DEFAULT_READING_SETTINGS.fontSize).toBe(16);
    expect(DEFAULT_READING_SETTINGS.lineHeight).toBe(1.75);
    expect(DEFAULT_READING_SETTINGS.width).toBe('comfortable');
    expect(lineHeightOf(DEFAULT_READING_SETTINGS)).toBe(28);
    expect(paragraphGapOf(DEFAULT_READING_SETTINGS)).toBe(14);
  });

  test('归一化：数值收紧到合法区间、非法枚举回退默认', () => {
    const s = normalizeReadingSettings({
      fontSize: 99,
      lineHeight: 3,
      dim: 200,
      theme: 'unknown',
      width: 'huge',
      font: 'comic',
      paragraphSpacing: 'wide',
      highlightDialogue: false,
    });
    expect(s.fontSize).toBe(FONT_SIZE_MAX);
    expect(s.lineHeight).toBe(2.2);
    expect(s.dim).toBe(60);
    expect(s.theme).toBe('follow');
    expect(s.width).toBe('comfortable');
    expect(s.font).toBe('sans');
    expect(s.paragraphSpacing).toBe('normal');
    expect(s.highlightDialogue).toBe(false);
    expect(s.highlightAction).toBe(true);

    expect(normalizeReadingSettings({ fontSize: 1 }).fontSize).toBe(FONT_SIZE_MIN);
    expect(normalizeReadingSettings(null)).toEqual(DEFAULT_READING_SETTINGS);
  });

  test('持久化：更新后重启（重新 init）仍保留', async () => {
    useReadingStore.getState().update({ fontSize: 20, theme: 'night' });
    // 模拟杀进程重启：内存状态清空、hydrated 复位，仅剩 AsyncStorage
    useReadingStore.setState({ settings: DEFAULT_READING_SETTINGS, hydrated: false });
    await useReadingStore.getState().init();
    expect(useReadingStore.getState().settings.fontSize).toBe(20);
    expect(useReadingStore.getState().settings.theme).toBe('night');
    expect(useReadingStore.getState().hydrated).toBe(true);
  });

  test('恢复默认', () => {
    useReadingStore.getState().reset();
    expect(useReadingStore.getState().settings).toEqual(DEFAULT_READING_SETTINGS);
  });
});

describe('阅读主题对比度（WCAG）', () => {
  const night = readingPaletteOf('night', lightPalette);
  const paper = readingPaletteOf('paper', lightPalette);
  const followLight = readingPaletteOf('follow', lightPalette);
  const followDark = readingPaletteOf('follow', darkPalette);

  test('夜间纯黑正文 ≥ 7:1', () => {
    expect(contrastRatio(night.text, night.background)).toBeGreaterThanOrEqual(7);
    expect(night.background).toBe('#000000');
  });

  test('暖纸与跟随全局正文 ≥ 4.5:1', () => {
    expect(contrastRatio(paper.text, paper.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(followLight.text, followLight.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(followDark.text, followDark.background)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('语义解析', () => {
  test('动作：（）与 *…*，不残留星号', () => {
    const segs = parseInline('*她抬眼看向你*（窗外雨声更密了）');
    expect(segs.map(s => s.kind)).toEqual(['action', 'action']);
    expect(segs[0].text).toBe('她抬眼看向你');
    expect(segs[1].text).toBe('（窗外雨声更密了）');
    expect(segs.some(s => s.text.includes('*'))).toBe(false);
  });

  test('对白：「」与“”，英文引号不误判', () => {
    expect(parseInline('「你回来了。」')[0]).toMatchObject({ kind: 'dialogue' });
    expect(parseInline('“别走”')[0]).toMatchObject({ kind: 'dialogue' });
    expect(parseInline('"你好"')[0]).toMatchObject({ kind: 'dialogue' });
    expect(parseInline('"hello world"')[0]).toMatchObject({ kind: 'text' });
  });

  test('加粗与行内代码', () => {
    const segs = parseInline('**重点** 与 `code *x*`');
    expect(segs[0]).toMatchObject({ kind: 'bold', text: '重点' });
    const code = segs.find(s => s.kind === 'code');
    expect(code?.text).toBe('code *x*');
  });

  test('流式未闭合星号按动作渲染（无闪烁）', () => {
    const segs = parseInline('*她抬眼看');
    expect(segs[0]).toMatchObject({ kind: 'action', text: '她抬眼看' });
  });

  test('块级：列表 / 代码块 / 引用 / 分隔线 / 标题', () => {
    const blocks = parseMessageMarkup(
      [
        '# 标题',
        '',
        '- 第一项',
        '- 第二项',
        '',
        '1. 有序',
        '',
        '> 引用一行',
        '',
        '---',
        '',
        '```ts',
        'const a = "**not bold**";',
        '```',
      ].join('\n'),
    );
    expect(blocks.map(b => b.type)).toEqual([
      'heading',
      'list',
      'list',
      'quote',
      'divider',
      'code',
    ]);
    const code = blocks.find(b => b.type === 'code');
    expect(code && code.type === 'code' ? code.text : '').toContain('**not bold**');
  });

  test('代码块内的标记不被二次解析', () => {
    const blocks = parseMessageMarkup('```\n「对白」*动作*\n```');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ type: 'code', text: '「对白」*动作*' });
  });

  test('markupToPlainText 保留正文并剥离标记', () => {
    const plain = markupToPlainText('**粗** *动作*「对白」');
    expect(plain).toContain('粗');
    expect(plain).toContain('（动作）');
    expect(plain).toContain('「对白」');
    expect(plain).not.toContain('**');
  });

  test('5000 字解析性能基线（< 500ms）', () => {
    const para = '*她轻轻抬眼*「你回来了。」（烛火晃了一下）\n\n';
    const content = para.repeat(Math.ceil(5000 / para.length)).slice(0, 5000);
    const started = Date.now();
    const blocks = parseMessageMarkup(content);
    const elapsed = Date.now() - started;
    expect(blocks.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(500);
  });
});
