/**
 * 角色卡选择器（带头像，[2026-12-18] v2.3.2）。
 *
 * 统一替换记忆中心 / 质检中心 / 风格中心等处的角色卡 Select：
 *  - 选项标签复用 characterSelectOptions：重名角色自动追加文件名 / 父目录区分，搜索同时匹配名称与路径；
 *  - 下拉选项与已选值均显示角色头像（复用 ThumbnailImage 的 256px 缩略图缓存与 LRU 上限，避免读原图占内存）；
 *  - 头像加载失败 / 加载中沿用 ThumbnailImage 的占位图标，不阻塞选择。
 */
import React, { useMemo } from 'react';
import { Select } from 'antd';
import ThumbnailImage from './utils/characterThumbnailCache';
import {
  buildCharacterSelectOptions,
  matchCharacterOption,
  type CharacterLike,
} from '../../utils/characterSelectOptions';

export interface CharacterAvatarBubbleProps {
  /** 角色卡路径（缩略图缓存键） */
  path: string;
  /** 角色显示名（用于头像 alt 与无障碍） */
  name: string;
  /** 头像直径（px） */
  size?: number;
}

/** 圆形角色头像（内部复用带 LRU 缓存与失效订阅的 ThumbnailImage） */
export const CharacterAvatarBubble: React.FC<CharacterAvatarBubbleProps> = React.memo(({ path, name, size = 22 }) => {
  if (!path) return null;
  return (
    <span
      style={{
        width: size,
        height: size,
        flex: `0 0 ${size}px`,
        borderRadius: '50%',
        overflow: 'hidden',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'var(--bg-container, rgba(255,255,255,0.08))',
      }}
    >
      <ThumbnailImage filePath={path} name={name} size={size} />
    </span>
  );
});
CharacterAvatarBubble.displayName = 'CharacterAvatarBubble';

export interface CharacterSelectProps {
  characters: CharacterLike[] | null | undefined;
  value?: string;
  onChange?: (value?: string) => void;
  placeholder?: string;
  style?: React.CSSProperties;
  loading?: boolean;
  allowClear?: boolean;
  disabled?: boolean;
}

const CharacterSelect: React.FC<CharacterSelectProps> = ({
  characters,
  value,
  onChange,
  placeholder,
  style,
  loading,
  allowClear = true,
  disabled,
}) => {
  const options = useMemo(() => buildCharacterSelectOptions(characters), [characters]);

  return (
    <Select
      showSearch
      filterOption={matchCharacterOption}
      options={options}
      value={value || undefined}
      onChange={(val) => onChange?.(val || undefined)}
      placeholder={placeholder}
      loading={loading}
      allowClear={allowClear}
      disabled={disabled}
      style={{ width: 320, ...style }}
      optionRender={(option) => {
        const path = String(option.data?.value || '');
        const label = String(option.data?.label || '');
        return (
          <div
            title={path}
            style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}
          >
            <CharacterAvatarBubble path={path} name={label} size={24} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {label}
            </span>
          </div>
        );
      }}
      labelRender={(props) => {
        const path = String(props.value || '');
        const label = String(props.label || '');
        return (
          <span
            title={path}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%' }}
          >
            <CharacterAvatarBubble path={path} name={label} size={22} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {label}
            </span>
          </span>
        );
      }}
    />
  );
};

export default CharacterSelect;
