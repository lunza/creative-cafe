import React, { useState, useCallback, useRef, useEffect, lazy } from 'react';
import {
  MessageOutlined,
  EditOutlined,
  HeartFilled,
  TeamOutlined
} from '@ant-design/icons';
import { Tooltip } from 'antd';

import FullscreenDialog from './FullscreenDialog';
import { useDataStore } from '../../stores/dataStore';
import { useFavoritesStore } from '../../stores/favoritesStore';
// 【Phase 3 / L3 - conversation-mode-optimization-report】头像加载流程改用共享工具
import { loadCharacterAvatar } from '@shared/utils/avatarLoader';
import './CreationCenter.css';

// Lazy mount WritingV2Entry：写作模式 2.0（Spec: refactor-writing-mode-v2）
// 独立模块 WritingModeV2；仅当用户打开 V2 对话框时才加载
const WritingV2Entry = lazy(
  () => import('../Creative/WritingModeV2').then(m => ({ default: m.WritingV2Entry }))
);

// 【Phase 2 / M7 - conversation-mode-optimization-report】入口懒加载（P1）：
// SingleChatDialog 及其整棵对话模式组件树（含 CharacterDialogueChat）拆为独立 chunk，
// 仅当用户打开对话对话框（showChatDialog=true）时才加载。
// 原实现始终挂载（内部 return null），chunk 在首屏即被解析，故改为条件渲染。
// 角色选择等状态由 CreationCenter 持有（selectedCharacterPath），卸载不丢状态。
const SingleChatDialogLazy = lazy(
  () => import('./SingleChatDialog').then(m => ({ default: m.SingleChatDialog }))
);

// Spec: add-group-chat-mode / Task 7 —— 群聊模式独立模块，仅在打开对话框时加载
const GroupChatEntryLazy = lazy(
  () => import('../Creative/GroupChatMode').then(m => ({ default: m.GroupChatEntry }))
);

type ChatPanelType = 'chat' | 'creative-v2' | 'group-chat';

interface PanelConfig {
  label: string;
  description: string;
  icon: React.ReactNode;
  color: string;
  activeColor: string;
  comingSoon?: boolean;
  devBadge?: boolean;
  versionBadge?: string;
}

const panelConfig: Record<ChatPanelType, PanelConfig> = {
  chat: {
    label: '聊天模式',
    description: '与AI角色进行一对一深度对话，体验沉浸式交互',
    icon: <MessageOutlined />,
    color: '#6366f1',
    activeColor: '#818cf8',
  },
  'creative-v2': {
    label: '写作模式',
    description: 'AI辅助创作，生成故事、小说和各类文本内容',
    icon: <EditOutlined />,
    color: '#06b6d4',
    activeColor: '#22d3ee',
    versionBadge: '2.0',
    devBadge: true,
  },
  'group-chat': {
    label: '群聊模式',
    description: '多角色自主推进对话，可配置规则、状态、记忆与大纲',
    icon: <TeamOutlined />,
    color: '#8b5cf6',
    activeColor: '#a78bfa',
    devBadge: true,
  },
};

const colorMap: Record<ChatPanelType, string> = {
  chat: '#6366f1',
  'creative-v2': '#06b6d4',
  'group-chat': '#8b5cf6',
};

interface Ripple {
  x: number;
  y: number;
  id: number;
}

interface FavoriteCharacterData {
  name: string;
  path: string;
  size: number;
  modified: Date;
  characterName?: string;
  avatarUrl?: string;
}

// [perf] 收藏列表数据量典型 < 50 项（用户手工标记的角色卡子集），未启用虚拟滚动
//        （阈值 50）；已应用 React.memo + useCallback。若数据量增长可改用 useVirtualizer。

interface FavoriteItemProps {
  character: FavoriteCharacterData;
  onClick: (character: FavoriteCharacterData) => void;
  onRemove: (path: string) => void;
}

/**
 * 单个收藏角色卡片（React.memo）。
 *
 * 拆分目的：父级 CreationCenter 因 activePanel / showChatDialog / ripples 等
 * 与收藏列表无关的状态变化时避免整列重渲染。仅在 character / onClick / onRemove
 * 引用变化时重渲染。
 */
const FavoriteItem = React.memo<FavoriteItemProps>(({ character, onClick, onRemove }) => {
  const displayName = character.characterName || character.name;
  const firstChar = displayName.charAt(0).toUpperCase();
  return (
    <Tooltip title={displayName} placement="top">
      <div
        className="chat-panel-favorite-item"
        onClick={(e) => {
          e.stopPropagation();
          onClick(character);
        }}
      >
        <div className="chat-panel-favorite-avatar">
          {character.avatarUrl ? (
            <img src={character.avatarUrl} alt={displayName} />
          ) : (
            <span className="chat-panel-favorite-fallback">{firstChar}</span>
          )}
          <div
            className="chat-panel-favorite-remove"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(character.path);
            }}
            title="取消喜爱"
          >
            <HeartFilled />
          </div>
        </div>
        <div className="chat-panel-favorite-name">{displayName}</div>
      </div>
    </Tooltip>
  );
});

export const CreationCenter: React.FC = () => {
  const [activePanel, setActivePanel] = useState<ChatPanelType>('chat');
  const [showChatDialog, setShowChatDialog] = useState(false);
  const [showWritingV2Dialog, setShowWritingV2Dialog] = useState(false);
  const [showGroupChatDialog, setShowGroupChatDialog] = useState(false);
  const [selectedCharacterPath, setSelectedCharacterPath] = useState<string | undefined>(undefined);
  const [flashingPanel, setFlashingPanel] = useState<ChatPanelType | null>(null);
  const [ripples, setRipples] = useState<Record<ChatPanelType, Ripple[]>>({
    chat: [],
    'creative-v2': [],
    'group-chat': [],
  });
  const rippleCounter = useRef(0);
  const characters = useDataStore(s => s.characters);
  const fetchCharacters = useDataStore(s => s.fetchCharacters);
  const charactersLoading = useDataStore(s => s.loading);
  const getFavoritePaths = useFavoritesStore(s => s.getFavoritePaths);
  const toggleFavorite = useFavoritesStore(s => s.toggleFavorite);
  const [favoriteData, setFavoriteData] = useState<FavoriteCharacterData[]>([]);
  const hasFetchedRef = useRef(false);

  useEffect(() => {
    if (!hasFetchedRef.current && !charactersLoading && characters.length === 0) {
      hasFetchedRef.current = true;
      fetchCharacters();
    }
  }, [characters.length, charactersLoading, fetchCharacters]);

  const favoritePaths = getFavoritePaths();

  useEffect(() => {
    if (characters.length === 0) {
      setFavoriteData([]);
      return;
    }
    const favSet = new Set(favoritePaths);
    const favCharacters = characters
      .filter((c) => favSet.has(c.path))
      .map((c) => ({
        name: c.name,
        path: c.path,
        size: c.size,
        modified: c.modified,
        characterName: c.characterName,
      }));
    
    setFavoriteData((prev) => {
      if (prev.length === favCharacters.length && 
          prev.every((p, i) => p.path === favCharacters[i].path && p.avatarUrl !== undefined)) {
        return prev;
      }
      return favCharacters.map((fc) => {
        const existing = prev.find((p) => p.path === fc.path);
        return existing ? { ...fc, avatarUrl: existing.avatarUrl } : fc;
      });
    });
  }, [characters, favoritePaths]);

  const loadedAvatarPathsRef = useRef<Set<string>>(new Set());
  const loadingAvatarPathsRef = useRef<Set<string>>(new Set());

  const loadAvatar = useCallback(async (path: string) => {
    try {
      // 【Phase 3 / L3 - conversation-mode-optimization-report】头像加载流程改用 shared/utils/avatarLoader
      const avatarUrl = await loadCharacterAvatar(path);
      if (avatarUrl) {
        loadedAvatarPathsRef.current.add(path);
        loadingAvatarPathsRef.current.delete(path);
        setFavoriteData((prev) =>
          prev.map((item) =>
            item.path === path ? { ...item, avatarUrl } : item
          )
        );
      }
    } catch (err) {
      console.error('[CreationCenter] Avatar load failed for:', path, err);
      loadedAvatarPathsRef.current.add(path);
      loadingAvatarPathsRef.current.delete(path);
    }
  }, []);

  useEffect(() => {
    favoriteData.forEach((item) => {
      if (!item.avatarUrl && 
          !loadedAvatarPathsRef.current.has(item.path) && 
          !loadingAvatarPathsRef.current.has(item.path)) {
        loadingAvatarPathsRef.current.add(item.path);
        loadAvatar(item.path);
      }
    });
  }, [favoriteData, loadAvatar]);

  const hasFavorites = favoriteData.length > 0;

  const handleCharacterClick = useCallback(
    (character: FavoriteCharacterData) => {
      const charData = characters.find((c) => c.path === character.path);
      if (charData) {
        setSelectedCharacterPath(character.path);
        setShowChatDialog(true);
      }
    },
    [characters]
  );

  const handlePanelClick = useCallback(async (panel: ChatPanelType, e: React.MouseEvent<HTMLDivElement>) => {
    const config = panelConfig[panel];
    if (config.comingSoon) {
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rippleId = ++rippleCounter.current;

    setRipples((prev) => ({
      ...prev,
      [panel]: [...(prev[panel] || []), { x, y, id: rippleId }],
    }));

    setTimeout(() => {
      setRipples((prev) => ({
        ...prev,
        [panel]: prev[panel].filter((r) => r.id !== rippleId),
      }));
    }, 600);

    setActivePanel(panel);
    setFlashingPanel(panel);
    setTimeout(() => setFlashingPanel(null), 300);

    if (panel === 'chat') {
      setSelectedCharacterPath(undefined);
      setShowChatDialog(true);
    } else if (panel === 'creative-v2') {
      setShowWritingV2Dialog(true);
    } else if (panel === 'group-chat') {
      setShowGroupChatDialog(true);
    }
  }, []);

  const handleCloseChat = useCallback(() => {
    setShowChatDialog(false);
    setSelectedCharacterPath(undefined);
  }, []);

  const handleCloseWritingV2 = useCallback(() => {
    setShowWritingV2Dialog(false);
  }, []);

  const handleCloseGroupChat = useCallback(() => {
    setShowGroupChatDialog(false);
  }, []);

  return (
    <div className="chat-module">
      <div className="chat-panels-container">
        {(Object.keys(panelConfig) as ChatPanelType[]).map((panel) => {
          const config = panelConfig[panel];
          const isActive = activePanel === panel;
          const isFlashing = flashingPanel === panel;
          const isDisabled = !!config.comingSoon;

          return (
            <div
              key={panel}
              data-panel={panel}
              className={`chat-panel ${isActive ? 'active' : ''} ${isFlashing ? 'flashing' : ''} ${isDisabled ? 'disabled' : ''}`}
              onClick={(e) => handlePanelClick(panel, e)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  handlePanelClick(panel, e as unknown as React.MouseEvent<HTMLDivElement>);
                }
              }}
            >
              <div className="hover-overlay" />
              {(ripples[panel] || []).map((ripple) => (
                <span
                  key={ripple.id}
                  className="ripple"
                  style={{
                    left: ripple.x - 25,
                    top: ripple.y - 25,
                    width: 50,
                    height: 50,
                    backgroundColor: colorMap[panel],
                    opacity: 0.3,
                  }}
                />
              ))}
              <div className="chat-panel-content">
                <div className="chat-panel-icon" style={{ color: isActive ? config.activeColor : config.color }}>
                  {config.icon}
                </div>
                <div className="chat-panel-label" style={{ color: isActive ? config.activeColor : config.color }}>
                  {config.label}
                </div>
                <div className="chat-panel-description">{config.description}</div>
                {config.comingSoon && (
                  <div className="chat-panel-badge">
                    <span className="badge-text">敬请期待</span>
                  </div>
                )}
                {config.devBadge && (
                  <div className="chat-panel-badge chat-panel-badge-dev">
                    <span className="badge-text">DEV</span>
                  </div>
                )}
                {config.versionBadge && (
                  <div
                    className="chat-panel-badge"
                    style={{ background: '#06b6d4' }}
                  >
                    <span className="badge-text">{config.versionBadge}</span>
                  </div>
                )}

                {panel === 'chat' && !isDisabled && hasFavorites && (
                  <div className="chat-panel-favorites-section">
                    <div className="chat-panel-favorites-divider">
                      <HeartFilled className="favorites-divider-icon" />
                      <span className="favorites-divider-text">喜爱 ({favoriteData.length})</span>
                    </div>
                    <div className="chat-panel-favorites-grid">
                      {favoriteData.map((character) => (
                        <FavoriteItem
                          key={character.path}
                          character={character}
                          onClick={handleCharacterClick}
                          onRemove={toggleFavorite}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {isActive && !isDisabled && <div className="chat-panel-border" style={{ borderColor: config.activeColor }} />}
            </div>
          );
        })}
      </div>

      {showChatDialog && (
        <React.Suspense fallback={null}>
          <SingleChatDialogLazy
            isDialogMode
            onCloseDialog={handleCloseChat}
            initialCharacterPath={selectedCharacterPath}
          />
        </React.Suspense>
      )}

      <FullscreenDialog
        visible={showWritingV2Dialog}
        title="写作模式 2.0"
        onClose={handleCloseWritingV2}
      >
        <React.Suspense fallback={<div style={{ padding: 24 }}>加载中...</div>}>
          <WritingV2Entry />
        </React.Suspense>
      </FullscreenDialog>

      {/* Spec: add-group-chat-mode / Task 7 —— 群聊模式第三面板 */}
      <FullscreenDialog
        visible={showGroupChatDialog}
        title="群聊模式"
        onClose={handleCloseGroupChat}
      >
        <React.Suspense fallback={<div style={{ padding: 24 }}>加载中...</div>}>
          <GroupChatEntryLazy />
        </React.Suspense>
      </FullscreenDialog>

    </div>
  );
};

export default CreationCenter;
