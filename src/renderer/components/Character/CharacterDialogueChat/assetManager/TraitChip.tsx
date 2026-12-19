import React from 'react';
import { Tooltip, Popover, Dropdown } from 'antd';
import { SplitCellsOutlined, SwapOutlined, CloseOutlined } from '@ant-design/icons';
import type { CharacterTraitItem } from '@shared/types';
import WeightEditorContent from '../assetGenerate/WeightEditorContent';

/**
 * 单个角色特征 chip（从 CharacterTraitTabContent.renderTraitChip 抽出）。
 * 交互：启用切换圆点 / 点击文字编辑 / 权重 Popover 编辑 / 移动分类下拉 / 删除。
 */
export interface TraitChipProps {
  trait: CharacterTraitItem;
  isEditing: boolean;
  editingValue: string;
  editingInputRef: React.MutableRefObject<HTMLInputElement | null>;
  onEditingValueChange: (value: string) => void;
  onCommitEdit: (traitId: string) => void;
  onCancelEdit: () => void;
  onStartEdit: (traitId: string) => void;
  onToggleEnabled: (traitId: string) => void;
  onUpdateWeight: (traitId: string, weight: number | undefined) => void;
  onMoveTrait: (traitId: string, categoryId: string) => void;
  onRemoveTrait: (traitId: string) => void;
  moveMenuItems: Array<{ key: string; label: string }>;
  /** 是否由「提示词生成」应用而来（显示 ✨ 徽标） */
  isNewFromPrompt: boolean;
}

const TraitChip: React.FC<TraitChipProps> = ({
  trait,
  isEditing,
  editingValue,
  editingInputRef,
  onEditingValueChange,
  onCommitEdit,
  onCancelEdit,
  onStartEdit,
  onToggleEnabled,
  onUpdateWeight,
  onMoveTrait,
  onRemoveTrait,
  moveMenuItems,
  isNewFromPrompt,
}) => {
  // 权重徽标显示逻辑：始终显示（含默认 1.0），便于用户直观看到并点击修改。
  const weightValue = trait.weight ?? 1.0;
  const isDefaultWeight = trait.weight === undefined || trait.weight === 1.0;

  if (isEditing) {
    return (
      <input
        key={`edit-${trait.id}`}
        ref={editingInputRef}
        value={editingValue}
        onChange={(e) => onEditingValueChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onCommitEdit(trait.id);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancelEdit();
          }
        }}
        onBlur={() => onCommitEdit(trait.id)}
        style={{
          background: '#0f0f1a',
          border: '1px solid var(--color-primary, #6366f1)',
          borderRadius: 4,
          color: 'var(--text-primary, #e2e8f0)',
          padding: '2px 8px',
          fontSize: 13,
          width: Math.max(80, editingValue.length * 8 + 24),
          outline: 'none',
        }}
      />
    );
  }

  return (
    <span
      key={`chip-${trait.id}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '2px 6px 2px 8px',
        borderRadius: 4,
        fontSize: 13,
        userSelect: 'none',
        background: trait.enabled
          ? 'rgba(99, 102, 241, 0.18)'
          : 'rgba(30, 30, 46, 0.5)',
        border: trait.enabled
          ? '1px solid var(--color-primary, #6366f1)'
          : '1px solid rgba(255, 255, 255, 0.12)',
        color: trait.enabled
          ? 'var(--text-primary, #e2e8f0)'
          : 'var(--text-tertiary, #6b7280)',
        opacity: trait.enabled ? 1 : 0.7,
      }}
    >
      {isNewFromPrompt && (
        <span
          title="提示词生成新增"
          style={{
            fontSize: 11,
            color: '#a78bfa',
            flexShrink: 0,
            lineHeight: 1,
          }}
        >
          ✨
        </span>
      )}
      {/* 启用状态圆点（点击切换 enabled） */}
      <span
        onClick={() => onToggleEnabled(trait.id)}
        title={trait.enabled ? '已启用，点击禁用' : '已禁用，点击启用'}
        style={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: trait.enabled ? '#52c41a' : '#6b7280',
          cursor: 'pointer',
          flexShrink: 0,
          boxShadow: trait.enabled ? '0 0 4px rgba(82, 196, 26, 0.6)' : 'none',
        }}
      />
      {/* 文字（点击进入编辑态）；Tooltip 在 originalText / translation / 非默认权重时展示详情 */}
      <Tooltip
        title={
          trait.originalText || trait.translation || !isDefaultWeight
            ? (
              <div style={{ lineHeight: 1.6 }}>
                {trait.originalText && <div>原标签：{trait.originalText}</div>}
                {trait.originalText && <div>拆分为：{trait.text}</div>}
                {trait.translation && <div>翻译：{trait.translation}</div>}
                <div
                  style={{
                    color: isDefaultWeight
                      ? 'var(--text-secondary, #94a3b8)'
                      : weightValue > 1.0
                        ? '#fa8c16'
                        : '#1677ff',
                  }}
                >
                  权重：{weightValue.toFixed(1)}
                </div>
              </div>
            )
            : trait.translation || ''
        }
      >
        <span
          onClick={() => onStartEdit(trait.id)}
          style={{
            cursor: 'text',
            lineHeight: '20px',
            display: 'inline-flex',
            alignItems: 'center',
          }}
        >
          {trait.originalText && (
            <SplitCellsOutlined style={{ fontSize: 10, marginRight: 2, opacity: 0.7 }} />
          )}
          {trait.text}
        </span>
      </Tooltip>
      {/* 权重徽标 + 编辑器 Popover */}
      <Popover
        trigger="click"
        placement="top"
        title={`权重编辑（${trait.text}）`}
        content={
          <WeightEditorContent
            weight={trait.weight}
            onChange={(val) => onUpdateWeight(trait.id, val)}
            onReset={() => onUpdateWeight(trait.id, undefined)}
          />
        }
      >
        <span
          title={`权重 ×${weightValue.toFixed(1)}，点击修改`}
          onClick={(e) => e.stopPropagation()}
          style={{
            fontSize: 10,
            padding: '0 4px',
            borderRadius: 4,
            marginLeft: 4,
            cursor: 'pointer',
            lineHeight: '16px',
            color: isDefaultWeight
              ? 'var(--text-tertiary, #8c8c8c)'
              : weightValue > 1.0
                ? '#fa8c16'
                : '#1677ff',
            background: isDefaultWeight
              ? 'transparent'
              : weightValue > 1.0
                ? 'rgba(250, 140, 22, 0.15)'
                : 'rgba(22, 119, 255, 0.15)',
            border: isDefaultWeight
              ? '1px dashed rgba(255, 255, 255, 0.2)'
              : `1px solid ${
                  weightValue > 1.0
                    ? 'rgba(250, 140, 22, 0.4)'
                    : 'rgba(22, 119, 255, 0.4)'
                }`,
            opacity: isDefaultWeight ? 0.7 : 1,
            flexShrink: 0,
            userSelect: 'none',
          }}
        >
          ×{weightValue.toFixed(1)}
        </span>
      </Popover>
      {/* 移动到分类下拉 */}
      <Dropdown
        menu={{ items: moveMenuItems, onClick: ({ key }) => onMoveTrait(trait.id, key) }}
        trigger={['click']}
      >
        <span
          title="移动到分类"
          onClick={(e) => e.stopPropagation()}
          style={{
            cursor: 'pointer',
            opacity: 0.6,
            display: 'inline-flex',
            alignItems: 'center',
            padding: '0 2px',
          }}
        >
          <SwapOutlined style={{ fontSize: 11 }} />
        </span>
      </Dropdown>
      {/* 删除按钮 */}
      <span
        title="删除特征"
        onClick={(e) => {
          e.stopPropagation();
          onRemoveTrait(trait.id);
        }}
        style={{
          cursor: 'pointer',
          opacity: 0.6,
          display: 'inline-flex',
          alignItems: 'center',
        }}
      >
        <CloseOutlined style={{ fontSize: 11 }} />
      </span>
    </span>
  );
};

export default TraitChip;
