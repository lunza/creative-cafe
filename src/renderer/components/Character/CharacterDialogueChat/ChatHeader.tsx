import React, { useMemo } from 'react';
import { Button, Space, Tooltip, Dropdown, message } from 'antd';
import type { MenuProps } from 'antd';
import { ClearOutlined, ExportOutlined, CloseOutlined, RobotOutlined, FullscreenOutlined, FullscreenExitOutlined, UserOutlined, HeartOutlined, HeartFilled, QuestionCircleOutlined, DownOutlined, SmileOutlined, HistoryOutlined, AppstoreOutlined } from '@ant-design/icons';
// [2026-10-20] 对话配色一键切换（顶栏入口）
import ChatPaletteSwitcher from './ChatPaletteSwitcher';
// [2026-12-18] 重名角色卡在快速切换菜单中通过文件名 / 父目录区分；v2.3.2 菜单项带头像
import { buildCharacterLabelMap } from '../../../utils/characterSelectOptions';
import { CharacterAvatarBubble } from '../CharacterSelect';

interface ChatHeaderProps {
  characterName: string;
  characterCardContent?: string;
  messageCount: number;
  onClear: () => void;
  onClose: () => void;
  exportMenu?: MenuProps['items'];
  onExportMenuClick?: (key: string) => void;
  // 【Phase 2 / M6】版本历史入口（N1：消息版本历史与全局快照）
  onOpenVersionHistory?: () => void;
  characters?: Array<{ name: string; path: string; characterName?: string }>;
  onQuickSwitchCharacter?: (path: string) => void;
  avatarPath?: string;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  selectedPersona?: { name: string; avatarPath?: string } | null;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  /** 打开表情管理弹窗（Spec: add-character-expression-system / Task 8.1） */
  onOpenExpressionManager?: () => void;
  /** [2026-12-27] 对话多会话：打开会话管理（不传则不显示入口） */
  onOpenSessions?: () => void;
  /** 当前会话标题（显示在入口按钮上） */
  sessionTitle?: string;
}

const ChatHeader: React.FC<ChatHeaderProps> = ({
  characterName,
  characterCardContent,
  messageCount,
  onClear,
  onClose,
  exportMenu,
  onExportMenuClick,
  onOpenVersionHistory,
  characters,
  onQuickSwitchCharacter,
  avatarPath,
  isFullscreen = false,
  onToggleFullscreen,
  selectedPersona,
  isFavorite = false,
  onToggleFavorite,
  onOpenExpressionManager,
  onOpenSessions,
  sessionTitle,
}) => {
  const hasCharacterList = !!characters && characters.length > 0;

  const characterMenuItems = useMemo<MenuProps['items']>(() => {
    if (!hasCharacterList) return [];
    // [2026-12-18] 重名角色卡在快速切换菜单中追加文件名 / 父目录区分，避免同名项无法分辨
    const labelMap = buildCharacterLabelMap(characters);
    const items: { key: string; label: React.ReactNode; disabled?: boolean }[] = characters!.slice(0, 50).map((c) => {
      const label = labelMap.get(String(c.path || '')) || c.characterName || c.name;
      return {
        key: c.path,
        label: (
          <span
            title={String(c.path || '')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}
          >
            <CharacterAvatarBubble path={String(c.path || '')} name={String(label || '')} size={24} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {label}
            </span>
          </span>
        ),
      };
    });
    if (characters!.length > 50) {
      items.push({ key: '__more__', label: '更多角色请在侧栏切换', disabled: true });
    }
    return items;
  }, [characters, hasCharacterList]);

  const handleCharacterMenuClick = ({ key }: { key: string }) => {
    if (key !== '__more__') {
      onQuickSwitchCharacter?.(key);
    }
  };

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: isFullscreen ? '20px 32px' : '16px 20px',
      background: 'var(--chat-header-bg, rgba(30, 30, 46, 0.8))',
      backdropFilter: 'blur(10px)',
      borderBottom: '1px solid var(--chat-header-border, rgba(255, 255, 255, 0.1))',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{
            width: isFullscreen ? '48px' : '40px',
            height: isFullscreen ? '48px' : '40px',
            borderRadius: '50%',
            overflow: 'hidden',
            boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
            border: '2px solid var(--accent-purple, #8b5cf6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'linear-gradient(135deg, #8b5cf6 0%, #a855f7 100%)',
          }}>
            {avatarPath ? (
              <img src={avatarPath} alt={characterName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <RobotOutlined style={{ fontSize: isFullscreen ? '24px' : '20px', color: '#fff' }} />
            )}
          </div>
          {onToggleFavorite && (
            <Tooltip title={isFavorite ? '取消喜爱' : '喜爱'}>
              <Button
                type="text"
                icon={isFavorite ? <HeartFilled /> : <HeartOutlined />}
                onClick={onToggleFavorite}
                size="small"
                style={{
                  color: isFavorite ? '#ec4899' : 'var(--text-secondary, #9ca3af)',
                  fontSize: isFullscreen ? '18px' : '16px',
                  padding: '4px',
                  transition: 'all 0.2s ease',
                  transform: isFavorite ? 'scale(1.1)' : 'scale(1)',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.transform = 'scale(1.2)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = isFavorite ? 'scale(1.1)' : 'scale(1)';
                }}
              />
            </Tooltip>
          )}
          <Dropdown
            menu={{ items: characterMenuItems, onClick: handleCharacterMenuClick }}
            trigger={['click']}
            disabled={!hasCharacterList}
          >
            <div style={{ cursor: hasCharacterList ? 'pointer' : 'default' }}>
              <h3 style={{
                margin: 0,
                fontSize: isFullscreen ? '18px' : '16px',
                fontWeight: 600,
                color: 'var(--chat-header-text-primary, #e2e8f0)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}>
                {characterName || 'Test Character'}
                {hasCharacterList && (
                  <DownOutlined style={{ fontSize: '12px', color: 'var(--chat-header-text-secondary, #8c8c8c)' }} />
                )}
              </h3>
              <p style={{
                margin: 0,
                fontSize: '12px',
                color: 'var(--chat-header-text-secondary, #8c8c8c)',
              }}>
                {messageCount} 条消息{characterCardContent ? ' • 角色扮演模式' : ''}
              </p>
            </div>
          </Dropdown>
      </div>

      <Space size="small">
        {onOpenSessions && (
          <Tooltip title="对话会话：保存 / 切换多个对话">
            <Button
              type="text"
              icon={<AppstoreOutlined />}
              size="small"
              onClick={onOpenSessions}
              style={{ color: 'var(--chat-header-btn-color, #8c8c8c)', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            >
              {sessionTitle || '会话'}
            </Button>
          </Tooltip>
        )}
        {/* [2026-10-20] 对话配色一键切换 */}
        <ChatPaletteSwitcher />
        {selectedPersona && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '4px 12px',
            background: 'var(--chat-header-persona-bg, rgba(99, 102, 241, 0.1))',
            borderRadius: '16px',
            border: '1px solid var(--chat-header-persona-border, rgba(99, 102, 241, 0.3))',
          }}>
            <div style={{
              width: '24px',
              height: '24px',
              borderRadius: '50%',
              overflow: 'hidden',
              background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
              {selectedPersona.avatarPath ? (
                <img src={selectedPersona.avatarPath} alt={selectedPersona.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                <UserOutlined style={{ fontSize: '12px', color: '#fff' }} />
              )}
            </div>
            <span style={{ fontSize: '13px', color: 'var(--chat-header-persona-text, #e2e8f0)' }}>
              {selectedPersona.name}
            </span>
          </div>
        )}
        {exportMenu && (
          <Dropdown menu={{ items: exportMenu, onClick: (e) => onExportMenuClick?.(e.key) }} trigger={['click']}>
            <Tooltip title="导出对话">
              <Button
                type="text"
                icon={<ExportOutlined />}
                size="small"
                style={{ color: 'var(--chat-header-btn-color, #8c8c8c)' }}
              />
            </Tooltip>
          </Dropdown>
        )}
        {/* 【Phase 2 / M6】版本历史入口（N1） */}
        {onOpenVersionHistory && (
          <Tooltip title="版本历史">
            <Button
              type="text"
              icon={<HistoryOutlined />}
              size="small"
              onClick={onOpenVersionHistory}
              style={{ color: 'var(--chat-header-btn-color, #8c8c8c)' }}
            />
          </Tooltip>
        )}
        <Tooltip title="快捷键与斜杠命令">
          <Button
            type="text"
            icon={<QuestionCircleOutlined />}
            size="small"
            onClick={() => message.info('Enter 发送 · Shift+Enter 换行 · Esc 取消生成 · Ctrl+K 命令面板 · 输入 / 查看斜杠命令（/clear 清空 · /retry 重新生成 · /continue 继续生成 · /ai-reply 代写 · /roll 掷点 · /help 帮助）', 8)}
            style={{ color: 'var(--chat-header-btn-color, #8c8c8c)' }}
          />
        </Tooltip>
        {messageCount > 0 && (
          <Tooltip title="清空对话">
            <Button
              type="text"
              danger
              icon={<ClearOutlined />}
              onClick={onClear}
              size="small"
            />
          </Tooltip>
        )}
        {onOpenExpressionManager && (
          <Tooltip title="素材管理">
            <Button
              type="text"
              icon={<SmileOutlined />}
              onClick={() => onOpenExpressionManager?.()}
              size="small"
              style={{ color: 'var(--chat-header-btn-color, #8c8c8c)' }}
            />
          </Tooltip>
        )}
        {/* 全屏态下右侧关闭按钮即「退出全屏」，此处不再重复渲染切换按钮 */}
        {onToggleFullscreen && !isFullscreen && (
          <Tooltip title="全屏">
            <Button
              type="text"
              icon={<FullscreenOutlined />}
              onClick={onToggleFullscreen}
              size="small"
              style={{ color: 'var(--text-secondary, #8c8c8c)' }}
            />
          </Tooltip>
        )}
        <Tooltip title={isFullscreen ? '退出全屏' : '关闭'}>
          <Button
            type="text"
            icon={isFullscreen ? <FullscreenExitOutlined /> : <CloseOutlined />}
            onClick={onClose}
            size="small"
            style={{ color: 'var(--text-secondary, #8c8c8c)' }}
          />
        </Tooltip>
      </Space>
    </div>
  );
};

export default ChatHeader;
