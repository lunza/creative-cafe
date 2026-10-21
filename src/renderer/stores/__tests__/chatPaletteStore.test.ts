/**
 * [2026-10-20] 对话配色 store 单元测试
 * 覆盖：预设完整性、未知 id 回退、类名生成、antd token 亮暗分派、选择与重置。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  CHAT_PALETTES,
  DEFAULT_CHAT_PALETTE,
  getChatPalette,
  getChatPaletteClassName,
  buildChatPaletteToken,
  useChatPaletteStore,
} from '../chatPaletteStore';

describe('CHAT_PALETTES 预设', () => {
  it('至少提供默认紫之外的低饱和配色', () => {
    expect(CHAT_PALETTES.length).toBeGreaterThanOrEqual(3);
  });

  it('id 唯一，且包含默认项', () => {
    const ids = CHAT_PALETTES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(DEFAULT_CHAT_PALETTE);
  });

  it('每套配色都带齐亮/暗预览色与 antd 主色', () => {
    for (const p of CHAT_PALETTES) {
      expect(p.previewLight).toHaveLength(4);
      expect(p.previewDark).toHaveLength(4);
      expect(p.antdPrimaryLight).toMatch(/^#[0-9a-f]{6}$/i);
      expect(p.antdPrimaryDark).toMatch(/^#[0-9a-f]{6}$/i);
      expect(p.name).toBeTruthy();
      expect(p.description).toBeTruthy();
    }
  });

  it('暗色预览底色应当比亮色深（护眼配色不应在暗色下变亮）', () => {
    const luminance = (hex: string) => {
      const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
      return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114;
    };
    for (const p of CHAT_PALETTES) {
      // 预览色第 2 位是「对话区底色」
      expect(luminance(p.previewDark[1])).toBeLessThan(luminance(p.previewLight[1]));
    }
  });
});

describe('getChatPalette', () => {
  it('未知 id 回退到默认配色（避免旧 localStorage 键导致整片无色）', () => {
    const meta = getChatPalette('does-not-exist' as never);
    expect(meta.id).toBe(DEFAULT_CHAT_PALETTE);
  });

  it('命中的 id 原样返回', () => {
    expect(getChatPalette('sage').name).toContain('苔绿');
  });
});

describe('getChatPaletteClassName', () => {
  it('同时带映射层与配色层类名', () => {
    expect(getChatPaletteClassName('sepia')).toBe('chat-palette chat-palette--sepia');
  });

  it('未知 id 回退为默认配色类名', () => {
    expect(getChatPaletteClassName('nope' as never)).toBe(`chat-palette chat-palette--${DEFAULT_CHAT_PALETTE}`);
  });
});

describe('buildChatPaletteToken', () => {
  it('亮色取 antdPrimaryLight，暗色取 antdPrimaryDark', () => {
    expect(buildChatPaletteToken('sage', false)).toEqual({ colorPrimary: '#5b8266' });
    expect(buildChatPaletteToken('sage', true)).toEqual({ colorPrimary: '#6f9c80' });
  });

  it('只覆盖 colorPrimary（覆盖过多会破坏 antd 自动派生的 hover/active 对比度）', () => {
    expect(Object.keys(buildChatPaletteToken('slate', false))).toEqual(['colorPrimary']);
  });
});

describe('useChatPaletteStore', () => {
  beforeEach(() => {
    useChatPaletteStore.getState().reset();
  });

  it('默认值为默认配色', () => {
    expect(useChatPaletteStore.getState().paletteId).toBe(DEFAULT_CHAT_PALETTE);
  });

  it('setPalette 可切换，reset 可恢复默认', () => {
    useChatPaletteStore.getState().setPalette('slate');
    expect(useChatPaletteStore.getState().paletteId).toBe('slate');
    useChatPaletteStore.getState().reset();
    expect(useChatPaletteStore.getState().paletteId).toBe(DEFAULT_CHAT_PALETTE);
  });
});
