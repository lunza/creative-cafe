/**
 * 剧本面板（ScriptPanel）：当前场景卡片 + 大纲树 + 推进场景。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 4.3（展示部分）
 * 依据：`spec.md` 九、9.2「剧本模式：章节大纲 / 当前场景 / 目标」。
 *
 * 职责边界：
 * - 只接收 props（大纲与当前场景由编排层注入），不 import zustand store / electronAPI / 适配器；
 * - 推进场景通过 `onAdvanceScene` 上抛，未接线时按钮禁用，组件本身不改大纲；
 * - 全部样式走 inline style，不新建 CSS 文件。
 */
import React from 'react';
import { Button, Empty, Tag, Typography } from 'antd';
import type { ScriptOutline } from '../../../../../shared/types/chatMode.types';

const { Text } = Typography;

export interface ScriptPanelProps {
  outline?: ScriptOutline | null;
  /** 当前场景文本 */
  currentScene?: string;
  roundIndex: number;
  onAdvanceScene?(): void;
}

/** 大纲节点状态 → 中文标签 + 颜色。 */
const STATUS_META: Record<
  ScriptOutline['nodes'][number]['status'],
  { label: string; color: string }
> = {
  pending: { label: '待开始', color: 'default' },
  active: { label: '进行中', color: 'blue' },
  done: { label: '已完成', color: 'green' },
  skipped: { label: '已跳过', color: 'orange' },
};

/**
 * 纯函数：大纲节点列表 → 扁平展示项（含层级深度与是否当前节点）。
 *
 * v3 的 `ScriptOutlineNode` 是扁平结构（只有 id / title / goal / status，无 children / parentId 字段），
 * 因此 `depth` 恒为 0；保留该字段是为了将来支持嵌套大纲时无需改动消费方。
 *
 * 当前节点判定优先级：
 * 1. `outline.currentNodeId` 命中；
 * 2. `currentScene` 与节点标题（去空白）精确匹配；
 * 3. 两者都缺失时，取第一个 `active`，否则第一个 `pending`（与 `currentNodeId` 的注释语义一致）。
 */
export function flattenOutline(
  outline: ScriptOutline | null | undefined,
  currentScene?: string,
): Array<{ id: string; title: string; depth: number; isCurrent: boolean }> {
  if (!outline || outline.nodes.length === 0) return [];

  const nodes = outline.nodes;
  const sceneTitle = currentScene?.trim();
  const byScene = sceneTitle ? nodes.find((node) => node.title.trim() === sceneTitle) : undefined;
  const byCurrentId = outline.currentNodeId
    ? nodes.find((node) => node.id === outline.currentNodeId)
    : undefined;
  const fallback = outline.currentNodeId
    ? undefined
    : nodes.find((node) => node.status === 'active') ?? nodes.find((node) => node.status === 'pending');

  const currentId = byCurrentId?.id ?? byScene?.id ?? fallback?.id;

  return nodes.map((node) => ({
    id: node.id,
    title: node.title,
    depth: 0,
    isCurrent: node.id === currentId,
  }));
}

/**
 * 剧本面板：空大纲显示占位；否则展示当前场景（含目标）+ 层级缩进的大纲列表。
 */
export function ScriptPanel(props: ScriptPanelProps): React.ReactElement {
  const { outline, currentScene, roundIndex, onAdvanceScene } = props;

  const nodes = outline?.nodes ?? [];
  if (!outline || nodes.length === 0) {
    return (
      <Empty description="尚未配置剧本大纲" image={Empty.PRESENTED_IMAGE_SIMPLE} />
    );
  }

  const flat = flattenOutline(outline, currentScene);
  const currentItem = flat.find((item) => item.isCurrent);
  const currentNode = currentItem ? nodes.find((node) => node.id === currentItem.id) : undefined;
  const sceneText = currentScene?.trim() || currentNode?.title || '尚未配置当前场景';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '4px 2px' }}>
      <div
        style={{
          border: '1px solid rgba(148, 163, 184, 0.28)',
          borderLeft: '3px solid #6366f1',
          borderRadius: 8,
          padding: '10px 12px',
          background: 'rgba(148, 163, 184, 0.06)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
          <Text type="secondary" style={{ fontSize: 12, letterSpacing: '0.04em' }}>
            当前场景
          </Text>
          {currentNode && (
            <Tag color={STATUS_META[currentNode.status].color} style={{ marginInlineEnd: 0 }}>
              {STATUS_META[currentNode.status].label}
            </Tag>
          )}
        </div>

        <div style={{ fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {sceneText}
        </div>

        {currentNode?.goal && (
          <div style={{ marginTop: 6, fontSize: 12, lineHeight: 1.5, color: 'var(--text-secondary, #8c8c8c)' }}>
            {`目标：${currentNode.goal}`}
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {`第 ${roundIndex} 轮`}
          </Text>
          <Button
            type="primary"
            size="small"
            style={{ marginLeft: 'auto' }}
            disabled={!onAdvanceScene}
            onClick={() => onAdvanceScene?.()}
          >
            推进场景
          </Button>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <Text type="secondary" style={{ fontSize: 12, letterSpacing: '0.04em' }}>
          {`剧本大纲（${nodes.length} 节）`}
        </Text>

        {flat.map((item, index) => {
          const node = nodes.find((candidate) => candidate.id === item.id);
          return (
            <div
              key={item.id}
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                padding: '6px 8px',
                paddingLeft: 8 + item.depth * 16,
                borderRadius: 6,
                background: item.isCurrent ? 'rgba(99, 102, 241, 0.08)' : 'transparent',
                borderLeft: item.isCurrent ? '3px solid #6366f1' : '3px solid transparent',
                opacity: node?.status === 'skipped' ? 0.6 : 1,
              }}
            >
              <span style={{ fontSize: 12, color: 'var(--text-secondary, #8c8c8c)', minWidth: 18 }}>
                {`${index + 1}.`}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: item.isCurrent ? 600 : 400,
                      color: 'var(--text-heading, #262626)',
                      wordBreak: 'break-word',
                    }}
                  >
                    {item.title}
                  </span>
                  {node && (
                    <Tag color={STATUS_META[node.status].color} style={{ marginInlineEnd: 0 }}>
                      {STATUS_META[node.status].label}
                    </Tag>
                  )}
                </div>
                {node?.goal && (
                  <div style={{ marginTop: 2, fontSize: 12, lineHeight: 1.5, color: 'var(--text-secondary, #8c8c8c)' }}>
                    {node.goal}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default ScriptPanel;
