import type {
  GroupChatOutline,
  GroupOutlineNode,
} from '../../../../../shared/types/groupChat.types';

/**
 * 大纲推进器。
 *
 * Spec: add-group-chat-mode / Task 2.3
 *
 * - 启用：返回当前焦点节点；解析 AI 进度标签并推进节点。
 * - 禁用：所有函数返回空 / 原样，保证「完全自由演进」。
 */

/** 取当前焦点节点：优先 currentNodeId，其次第一个 active，再次第一个 pending */
export function getActiveOutlineNode(
  outline: GroupChatOutline | undefined | null
): GroupOutlineNode | null {
  if (!outline || !outline.enabled) return null;
  if (outline.nodes.length === 0) return null;
  const current = outline.currentNodeId
    ? outline.nodes.find((node) => node.id === outline.currentNodeId)
    : undefined;
  if (current && current.status !== 'done' && current.status !== 'skipped') {
    return current;
  }
  const active = outline.nodes.find((node) => node.status === 'active');
  if (active) return active;
  return outline.nodes.find((node) => node.status === 'pending') || null;
}

/**
 * 根据 AI 上报的完成节点 id 推进大纲（纯函数，返回新对象，便于 React 状态更新与单测）。
 *
 * @returns 新大纲 + 是否所有节点已结束（需要自动暂停）
 */
export function advanceOutline(
  outline: GroupChatOutline,
  doneNodeIds: string[],
  now = Date.now()
): { outline: GroupChatOutline; exhausted: boolean } {
  if (!outline.enabled || doneNodeIds.length === 0) {
    return { outline, exhausted: false };
  }

  const doneSet = new Set(doneNodeIds);
  const nodes = outline.nodes.map((node) =>
    doneSet.has(node.id) && node.status !== 'done'
      ? { ...node, status: 'done' as const }
      : node
  );

  const currentIndex = nodes.findIndex((node) => node.id === outline.currentNodeId);
  const afterCurrent = currentIndex >= 0 ? nodes.slice(currentIndex + 1) : nodes;
  const nextNode = afterCurrent.find((node) => node.status === 'pending' || node.status === 'active');

  const nextNodes = nodes.map((node) => {
    if (node.id === nextNode?.id && node.status === 'pending') {
      return { ...node, status: 'active' as const };
    }
    return node;
  });

  const hasRemaining = nextNodes.some(
    (node) => node.status === 'pending' || node.status === 'active'
  );

  return {
    outline: {
      ...outline,
      nodes: nextNodes,
      currentNodeId: hasRemaining && nextNode ? nextNode.id : undefined,
      updatedAt: now,
    },
    exhausted: !hasRemaining,
  };
}

/** 供 UI / 引擎读取的大纲进度摘要 */
export function summarizeOutline(outline: GroupChatOutline): {
  enabled: boolean;
  total: number;
  done: number;
  activeTitle?: string;
} {
  const done = outline.nodes.filter((node) => node.status === 'done').length;
  const active = getActiveOutlineNode(outline);
  return {
    enabled: outline.enabled,
    total: outline.nodes.length,
    done,
    activeTitle: active?.title,
  };
}
