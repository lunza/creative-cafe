/**
 * [2026-10-20] 对话模式配色切换器
 *
 * 两种形态：
 *  - variant='popover'（默认）：顶栏一个图标按钮 + 弹出面板，一键切换（主入口）；
 *  - variant='inline'：直接平铺色板行，供配置面板「阅读外观」页签内嵌展示。
 *
 * 说明：色板预览色取自 chatPaletteStore 的元数据（与 chat-palettes.css 的
 * 核心色一一对应），并随亮/暗主题切换使用对应的一套预览色。
 */
import React from 'react';
import { Popover, Tooltip } from 'antd';
import { BgColorsOutlined, CheckOutlined } from '@ant-design/icons';
import {
  CHAT_PALETTES,
  getChatPalette,
  useChatPaletteStore,
  type ChatPaletteId,
  type ChatPaletteMeta,
} from '../../../stores/chatPaletteStore';
import { useUIStore } from '../../../stores/uiStore';

interface PaletteChipProps {
  meta: ChatPaletteMeta;
  isDark: boolean;
  active: boolean;
  onSelect: (id: ChatPaletteId) => void;
}

const PaletteChip: React.FC<PaletteChipProps> = ({ meta, isDark, active, onSelect }) => {
  const colors = isDark ? meta.previewDark : meta.previewLight;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(meta.id)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onSelect(meta.id); }}
      title={meta.description}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 10px',
        borderRadius: 8,
        cursor: 'pointer',
        border: `1px solid ${active
          ? 'var(--chat-header-persona-border, rgba(99,102,241,0.3))'
          : 'var(--chat-header-border, rgba(0,0,0,0.08))'}`,
        background: active
          ? 'var(--chat-header-persona-bg, rgba(99,102,241,0.08))'
          : 'transparent',
        transition: 'background 0.2s ease, border-color 0.2s ease',
      }}
    >
      {/* 色板：主色 / 对话区底 / 气泡底 / 强调色 */}
      <span style={{ display: 'flex', borderRadius: 4, overflow: 'hidden', flexShrink: 0 }}>
        {colors.map((c, i) => (
          <span
            key={i}
            style={{
              width: 12,
              height: 22,
              background: c,
              border: '1px solid rgba(0,0,0,0.06)',
              borderLeft: i === 0 ? '1px solid rgba(0,0,0,0.06)' : 'none',
            }}
          />
        ))}
      </span>
      <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.3, minWidth: 0 }}>
        <span style={{ fontSize: 13, color: 'var(--chat-header-text-primary, #1a1a2e)' }}>
          {meta.name}
        </span>
        <span style={{ fontSize: 11, color: 'var(--chat-header-text-secondary, #8c8c8c)' }}>
          {meta.description}
        </span>
      </span>
      {active && (
        <CheckOutlined style={{ fontSize: 12, color: 'var(--color-primary, #1890ff)', marginLeft: 'auto' }} />
      )}
    </div>
  );
};

interface ChatPaletteSwitcherProps {
  variant?: 'popover' | 'inline';
  /**
   * 暗色标记，仅用于挑选预览色。
   * 不传时自动按 uiStore 主题（auto 跟随系统偏好）判定，调用方通常无需关心。
   */
  isDark?: boolean;
}

const ChatPaletteSwitcher: React.FC<ChatPaletteSwitcherProps> = ({
  variant = 'popover',
  isDark,
}) => {
  const paletteId = useChatPaletteStore((s) => s.paletteId);
  const setPalette = useChatPaletteStore((s) => s.setPalette);
  const themeMode = useUIStore((s) => s.theme);
  const current = getChatPalette(paletteId);

  const dark = isDark ?? (themeMode === 'dark'
    || (themeMode === 'auto'
      && typeof window !== 'undefined'
      && window.matchMedia('(prefers-color-scheme: dark)').matches));

  const chips = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 260 }}>
      {CHAT_PALETTES.map((meta) => (
        <PaletteChip
          key={meta.id}
          meta={meta}
          isDark={dark}
          active={meta.id === current.id}
          onSelect={setPalette}
        />
      ))}
    </div>
  );

  if (variant === 'inline') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {CHAT_PALETTES.map((meta) => (
          <PaletteChip
            key={meta.id}
            meta={meta}
            isDark={dark}
            active={meta.id === current.id}
            onSelect={setPalette}
          />
        ))}
      </div>
    );
  }

  const colors = dark ? current.previewDark : current.previewLight;

  return (
    <Popover
      content={chips}
      trigger="click"
      placement="bottomRight"
      title={<span style={{ fontSize: 13 }}>对话配色</span>}
    >
      <Tooltip title={`对话配色：${current.name}`}>
        <div
          role="button"
          tabIndex={0}
          aria-label="切换对话配色"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 8px',
            borderRadius: 14,
            cursor: 'pointer',
            background: 'var(--chat-action-bg, rgba(0,0,0,0.04))',
            border: '1px solid var(--chat-action-border, rgba(0,0,0,0.08))',
            transition: 'background 0.2s ease',
          }}
        >
          <BgColorsOutlined style={{ fontSize: 14, color: 'var(--chat-header-btn-color, #8c8c8c)' }} />
          <span style={{ display: 'flex', borderRadius: 3, overflow: 'hidden', flexShrink: 0 }}>
            {colors.slice(1).map((c, i) => (
              <span key={i} style={{ width: 9, height: 14, background: c, border: '1px solid rgba(0,0,0,0.06)', borderLeft: i === 0 ? '1px solid rgba(0,0,0,0.06)' : 'none' }} />
            ))}
          </span>
        </div>
      </Tooltip>
    </Popover>
  );
};

export default ChatPaletteSwitcher;
