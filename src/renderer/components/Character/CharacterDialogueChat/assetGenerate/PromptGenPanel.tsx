import React from 'react';
import { Button, Input, Tag, Tooltip } from 'antd';
import { ThunderboltOutlined, CheckOutlined, CloseOutlined } from '@ant-design/icons';
import type { CategorizedTrait, TraitCategory } from '@shared/types';
import RagQualityReport from '../RagQualityReport';
import type { RagDebugData } from '../RagQualityReport';

/**
 * 提示词生成面板（资产生成弹窗与特征管理 Tab 共用）。
 *
 * Spec: replace-dynamic-scene-with-prompt-gen / Task 9、add-prompt-generation-in-asset-modal。
 * 自然语言 / tag 提示词 → 主进程 L0-L5 审计 + RAG 标签库 → 分类展示 → 应用到特征列表。
 * 分类字典由调用方传入（ALL = 系统分类 + 自定义分类 + 未分类，按 order 排序）。
 */
export interface PromptGenPanelProps {
  allCategories: TraitCategory[];
  input: string;
  onInputChange: (value: string) => void;
  loading: boolean;
  onGenerate: () => void;
  result: CategorizedTrait[] | null;
  onApply: () => void;
  onDiscard: () => void;
  ragDebug: RagDebugData | null;
  ragVisible: boolean;
  onToggleRag: () => void;
}

const PromptGenPanel: React.FC<PromptGenPanelProps> = ({
  allCategories,
  input,
  onInputChange,
  loading,
  onGenerate,
  result,
  onApply,
  onDiscard,
  ragDebug,
  ragVisible,
  onToggleRag,
}) => {
  const traitsByCategoryMap = new Map<string, CategorizedTrait[]>();
  if (result) {
    for (const trait of result) {
      const list = traitsByCategoryMap.get(trait.categoryId);
      if (list) {
        list.push(trait);
      } else {
        traitsByCategoryMap.set(trait.categoryId, [trait]);
      }
    }
  }
  const groupedCategories = allCategories.filter((c) => traitsByCategoryMap.has(c.id));

  return (
    <div
      style={{
        marginBottom: 12,
        padding: 10,
        background: 'rgba(139, 92, 246, 0.05)',
        borderRadius: 8,
        border: '1px solid rgba(139, 92, 246, 0.2)',
        fontSize: 12,
      }}
    >
      {/* 标题行 */}
      <div
        style={{
          color: 'var(--text-primary, #e2e8f0)',
          marginBottom: 8,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          flexWrap: 'wrap',
          fontWeight: 600,
        }}
      >
        <ThunderboltOutlined style={{ color: '#a78bfa' }} />
        <span>提示词生成</span>
        <span
          style={{
            color: 'var(--text-tertiary, #6b7280)',
            fontSize: 11,
            fontWeight: 400,
          }}
        >
          （AI 解析自然语言为分类特征 tag，应用后追加到下方「携带角色特征」列表）
        </span>
      </div>

      {/* 输入区：TextArea + 生成按钮 */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <Input.TextArea
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          placeholder="输入提示词，如：red hair, blue dress, forest background；或自然语言：穿着哥特风服装站在森林里"
          autoSize={{ minRows: 2, maxRows: 4 }}
          disabled={loading}
          style={{
            flex: 1,
            background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.5))',
            color: 'var(--text-primary, #e2e8f0)',
            borderColor: 'rgba(139, 92, 246, 0.2)',
          }}
        />
        <Button
          type="primary"
          icon={<ThunderboltOutlined />}
          loading={loading}
          onClick={onGenerate}
          disabled={loading || !input.trim()}
          style={{
            background: 'linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%)',
            borderColor: 'transparent',
          }}
        >
          生成提示词
        </Button>
      </div>

      {/* 结果展示区：仅当 result 非空时渲染 */}
      {result && (
        <div style={{ marginTop: 10 }}>
          {result.length === 0 ? (
            <div
              style={{
                color: 'var(--text-tertiary, #6b7280)',
                fontSize: 12,
                padding: '8px 0',
              }}
            >
              AI 未从提示词中提取到任何特征，请尝试更具体的描述
            </div>
          ) : (
            <>
              <div
                style={{
                  color: 'var(--text-secondary, #94a3b8)',
                  fontSize: 12,
                  marginBottom: 6,
                }}
              >
                AI 生成结果（共 {result.length} 条，按分类展示，确认后点击「应用」追加到下方特征列表）：
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {groupedCategories.map((category) => {
                  const catTraits = traitsByCategoryMap.get(category.id) || [];
                  return (
                    <div key={`prompt-gen-cat-${category.id}`}>
                      <div
                        style={{
                          color: 'var(--text-secondary, #94a3b8)',
                          fontSize: 11,
                          marginBottom: 4,
                        }}
                      >
                        {category.name}（{catTraits.length}）
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: 4,
                          alignItems: 'center',
                          minHeight: 28,
                          padding: '4px 8px',
                          background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.5))',
                          border: '1px solid rgba(139, 92, 246, 0.15)',
                          borderRadius: 4,
                        }}
                      >
                        {catTraits.map((trait, index) => {
                          const hasWeight =
                            trait.weight !== undefined && trait.weight !== 1.0;
                          return (
                            <Tooltip
                              key={`prompt-gen-tag-${category.id}-${index}`}
                              title={
                                trait.translation
                                  ? `翻译：${trait.translation}${trait.originalText ? `（来源：${trait.originalText}）` : ''}${hasWeight ? `（权重 ×${trait.weight!.toFixed(1)}）` : ''}`
                                  : trait.originalText
                                    ? `来源：${trait.originalText}${hasWeight ? `（权重 ×${trait.weight!.toFixed(1)}）` : ''}`
                                    : hasWeight
                                      ? `权重 ×${trait.weight!.toFixed(1)}`
                                      : ''
                              }
                            >
                              <Tag
                                color="purple"
                                style={{
                                  margin: 0,
                                  fontSize: 11,
                                  cursor: 'help',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                }}
                              >
                                {trait.text}
                                {hasWeight && (
                                  <span
                                    style={{
                                      fontSize: 10,
                                      padding: '0 4px',
                                      borderRadius: 4,
                                      marginLeft: 4,
                                      cursor: 'default',
                                      lineHeight: '16px',
                                      color: trait.weight! > 1.0 ? '#fa8c16' : '#1677ff',
                                      background:
                                        trait.weight! > 1.0
                                          ? 'rgba(250, 140, 22, 0.15)'
                                          : 'rgba(22, 119, 255, 0.15)',
                                      border: `1px solid ${
                                        trait.weight! > 1.0
                                          ? 'rgba(250, 140, 22, 0.4)'
                                          : 'rgba(22, 119, 255, 0.4)'
                                      }`,
                                      flexShrink: 0,
                                      userSelect: 'none',
                                    }}
                                  >
                                    ×{trait.weight!.toFixed(1)}
                                  </span>
                                )}
                              </Tag>
                            </Tooltip>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* 应用 / 放弃按钮 */}
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  alignItems: 'center',
                  marginTop: 8,
                }}
              >
                <Button
                  size="small"
                  type="primary"
                  icon={<CheckOutlined />}
                  onClick={onApply}
                  style={{
                    background: 'linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%)',
                    borderColor: 'transparent',
                    fontSize: 11,
                  }}
                >
                  应用到特征列表
                </Button>
                <Button
                  size="small"
                  icon={<CloseOutlined />}
                  onClick={onDiscard}
                  style={{ fontSize: 11 }}
                >
                  放弃
                </Button>
                <span
                  style={{
                    color: 'var(--text-tertiary, #6b7280)',
                    fontSize: 11,
                  }}
                >
                  应用后将追加到下方「携带角色特征」列表末尾，并标记为「✨ 新增」
                </span>
              </div>

              {/* RAG 质检报告（只读模式，不传 onRevert/onManualReplace 回调） */}
              {ragDebug && (
                <div style={{ marginTop: 10 }}>
                  <RagQualityReport
                    ragDebug={ragDebug}
                    visible={ragVisible}
                    onToggle={onToggleRag}
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default PromptGenPanel;
