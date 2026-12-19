import React, { useRef, useEffect, useState, useCallback } from 'react';
import { Input } from 'antd';
import { UserOutlined, HeartFilled, SearchOutlined } from '@ant-design/icons';
// 【Phase 3 / L3 - conversation-mode-optimization-report】头像加载流程改用共享工具
import { loadCharacterAvatar } from '@shared/utils/avatarLoader';
// [2026-12-18] 角色卡允许重名：重名项在列表与搜索中通过文件名 / 父目录区分
import { buildCharacterLabelMap, getCharacterRawName } from '../../../utils/characterSelectOptions';
import './CharacterSelectorPanel.css';

interface Character {
  name: string;
  path: string;
  size: number;
  modified: Date;
  characterName?: string;
  version?: string;
  creator?: string;
  tags?: string[];
  cardVersion?: 'v1' | 'v2' | 'v3';
}

interface CharacterSelectorPanelProps {
  characters: Character[];
  selectedCharacterPath?: string;
  onSelect: (character: Character) => void;
  favoritePaths?: string[];
  onToggleFavorite?: (path: string) => void;
}

const ITEM_HEIGHT = 100;

const CharacterSelectorPanel: React.FC<CharacterSelectorPanelProps> = ({
  characters,
  selectedCharacterPath,
  onSelect,
  favoritePaths = [],
  onToggleFavorite,
}) => {
  const listRef = useRef<HTMLDivElement>(null);
  const [avatarCache, setAvatarCache] = useState<Record<string, string>>({});
  const [avatarLoading, setAvatarLoading] = useState<Record<string, boolean>>({});
  const [avatarError, setAvatarError] = useState<Record<string, boolean>>({});
  const [searchKeyword, setSearchKeyword] = useState('');

  // 重名角色卡显示名映射（唯一名称保持原样；重名追加文件名 / 父目录）
  const characterLabelMap = React.useMemo(() => buildCharacterLabelMap(characters), [characters]);

  const filteredCharacters = React.useMemo(() => {
    const keyword = searchKeyword.trim().toLowerCase();
    if (!keyword) return characters;
    const terms = keyword.split(/\s+/).filter(Boolean);
    return characters.filter((c) => {
      const label = (characterLabelMap.get(String(c.path || '')) || getCharacterRawName(c)).toLowerCase();
      const path = String(c.path || '').toLowerCase();
      const haystack = `${label} ${path}`;
      return terms.every((term) => haystack.includes(term));
    });
  }, [characters, searchKeyword, characterLabelMap]);

  const sortedCharacters = React.useMemo(() => {
    if (favoritePaths.length === 0) {
      return filteredCharacters;
    }
    const favoriteSet = new Set(favoritePaths);
    const favorites = filteredCharacters.filter((c) => favoriteSet.has(c.path));
    const nonFavorites = filteredCharacters.filter((c) => !favoriteSet.has(c.path));
    return [...favorites, ...nonFavorites];
  }, [filteredCharacters, favoritePaths]);

  const loadAvatar = useCallback(async (character: Character) => {
    if (avatarCache[character.path] || avatarError[character.path] || avatarLoading[character.path]) {
      return;
    }

    setAvatarLoading(prev => ({ ...prev, [character.path]: true }));

    try {
      // 【Phase 3 / L3 - conversation-mode-optimization-report】头像加载流程改用 shared/utils/avatarLoader
      const avatarUrl = await loadCharacterAvatar(character.path);
      if (avatarUrl) {
        setAvatarCache(prev => ({ ...prev, [character.path]: avatarUrl }));
      } else {
        setAvatarError(prev => ({ ...prev, [character.path]: true }));
      }
    } catch {
      setAvatarError(prev => ({ ...prev, [character.path]: true }));
    } finally {
      setAvatarLoading(prev => ({ ...prev, [character.path]: false }));
    }
  }, [avatarCache, avatarError, avatarLoading]);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const container = listRef.current;
    if (!container) return;

    const scrollAmount = e.deltaY > 0 ? ITEM_HEIGHT : -ITEM_HEIGHT;
    container.scrollBy({ top: scrollAmount, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (selectedCharacterPath && listRef.current) {
      const selectedIndex = sortedCharacters.findIndex(c => c.path === selectedCharacterPath);
      if (selectedIndex >= 0) {
        const container = listRef.current;
        const targetScroll = selectedIndex * ITEM_HEIGHT;
        container.scrollTo({ top: targetScroll, behavior: 'smooth' });
      }
    }
  }, [selectedCharacterPath, sortedCharacters]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            const index = Number((entry.target as HTMLElement).dataset.index);
            if (!isNaN(index) && sortedCharacters[index]) {
              loadAvatar(sortedCharacters[index]);
            }
          }
        });
      },
      { root: listRef.current, rootMargin: '50px' }
    );

    const items = listRef.current?.querySelectorAll('.character-selector-item');
    items?.forEach(item => observer.observe(item));

    return () => observer.disconnect();
  }, [sortedCharacters, loadAvatar]);

  if (characters.length === 0) {
    return (
      <div className="character-selector-panel">
        <div className="character-selector-title">角色卡</div>
        <div className="character-selector-empty">
          <div className="character-selector-empty-icon">
            <UserOutlined />
          </div>
          <div>暂无角色卡</div>
        </div>
      </div>
    );
  }

  return (
    <div className="character-selector-panel">
      <div className="character-selector-title">角色卡</div>
      <div className="character-selector-search">
        <Input
          prefix={<SearchOutlined style={{ color: 'var(--char-selector-name-color, #8c8c8c)', fontSize: '12px' }} />}
          placeholder="搜索角色..."
          value={searchKeyword}
          onChange={(e) => setSearchKeyword(e.target.value)}
          allowClear
          size="small"
        />
      </div>
      <div
        ref={listRef}
        className="character-selector-list"
        onWheel={handleWheel}
      >
        {sortedCharacters.length === 0 && searchKeyword.trim() && (
          <div className="character-selector-empty">
            <div className="character-selector-empty-icon">
              <SearchOutlined />
            </div>
            <div>未找到匹配角色</div>
          </div>
        )}
        {sortedCharacters.map((character, index) => {
          const isSelected = character.path === selectedCharacterPath;
          const displayName = characterLabelMap.get(String(character.path || '')) || getCharacterRawName(character);
          const firstChar = displayName.charAt(0).toUpperCase();
          const isFavorite = favoritePaths.includes(character.path);

          return (
            <div
              key={character.path}
              data-index={index}
              className={`character-selector-item ${isSelected ? 'selected' : ''}`}
              onClick={() => onSelect(character)}
              style={{ animationDelay: `${index * 0.05}s` }}
            >
              <div className="character-selector-avatar">
                {isFavorite && (
                  <div className="favorite-heart-badge" onClick={(e) => {
                    e.stopPropagation();
                    onToggleFavorite?.(character.path);
                  }}>
                    <HeartFilled />
                  </div>
                )}
                {avatarLoading[character.path] && (
                  <div className="avatar-loading" />
                )}
                {avatarCache[character.path] ? (
                  <img src={avatarCache[character.path]} alt={displayName} />
                ) : (
                  <span className="avatar-fallback">{firstChar}</span>
                )}
              </div>
              <div className="character-selector-name" title={displayName}>
                {displayName}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default React.memo(CharacterSelectorPanel);
