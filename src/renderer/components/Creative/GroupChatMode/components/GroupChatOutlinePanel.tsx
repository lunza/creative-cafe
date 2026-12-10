import React, { useState } from 'react';
import { Button, Input, InputNumber, Select, Switch, Tag, message } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined, ThunderboltOutlined } from '@ant-design/icons';
import type { GroupChatSession, GroupOutlineNode } from '../../../../../shared/types/groupChat.types';
import { useGroupChatSessionStore } from '../stores/useGroupChatSessionStore';

/**
 * 群聊大纲面板：启用开关、节点 CRUD / 排序、AI 生成、手动编辑。
 *
 * Spec: add-group-chat-mode / Task 6.2
 *
 * 启用时引擎把当前节点注入提示词并解析 <<<OUTLINE_DONE:id>>> 推进；
 * 禁用时完全不注入大纲段落，剧情由角色自由发散。
 */

const { TextArea } = Input;

export interface GroupChatOutlinePanelProps {
  session: GroupChatSession;
}

let nodeCounter = 0;
function createNode(): GroupOutlineNode {
  nodeCounter += 1;
  return {
    id: `node-${Date.now()}-${nodeCounter}`,
    title: '新剧情节点',
    goal: '',
    keyEvents: [],
    branchOptions: [],
    preferredSpeakerIds: [],
    status: 'pending',
  };
}

export const GroupChatOutlinePanel: React.FC<GroupChatOutlinePanelProps> = ({ session }) => {
  const patchSession = useGroupChatSessionStore((state) => state.patchSession);
  const [requirement, setRequirement] = useState('');
  const [nodeCount, setNodeCount] = useState(5);
  const [generating, setGenerating] = useState(false);

  const patchOutline = (updater: (outline: GroupChatSession['outline']) => GroupChatSession['outline']) =>
    patchSession((current) => ({
      ...current,
      outline: { ...updater(current.outline), updatedAt: Date.now() },
      updatedAt: Date.now(),
    }));

  const updateNode = (nodeId: string, patch: Partial<GroupOutlineNode>) =>
    patchOutline((outline) => ({
      ...outline,
      nodes: outline.nodes.map((node) => (node.id === nodeId ? { ...node, ...patch } : node)),
    }));

  const moveNode = (index: number, offset: number) => {
    patchOutline((outline) => {
      const nodes = [...outline.nodes];
      const target = nodes[index];
      const swap = nodes[index + offset];
      if (!target || !swap) return outline;
      nodes[index] = swap;
      nodes[index + offset] = target;
      return { ...outline, nodes };
    });
  };

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const result = await window.electronAPI.groupChat.generateOutline({
        cast: session.cast.map((role) => ({
          name: role.displayName,
          personality: role.personality,
          description: role.characterCardContent,
          scenario: role.scenario,
        })),
        scene: session.config.rules.scene,
        globalGoal: session.config.rules.globalGoal,
        rules: session.config.rules.globalRules,
        boundaries: session.config.rules.boundaries,
        requirement,
        nodeCount,
      });
      if (!result.success || !result.nodes) {
        message.error(result.error || 'AI 生成大纲失败');
        return;
      }
      const nodes = result.nodes.map((node, index) => ({
        ...node,
        id: node.id || `node-${Date.now()}-${index}`,
        status: index === 0 ? ('active' as const) : ('pending' as const),
      }));
      patchOutline((outline) => ({
        ...outline,
        enabled: true,
        nodes,
        currentNodeId: nodes[0]?.id,
      }));
      message.success(`已生成 ${nodes.length} 个剧情节点，大纲已启用`);
    } catch (error) {
      message.error(`AI 生成大纲失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setGenerating(false);
    }
  };

  const enabled = session.outline.enabled;

  return (
    <div className="gc-outline-panel">
      <div className="gc-outline-switch">
        <div>
          <div className="gc-outline-switch-title">启用大纲</div>
          <div className="gc-outline-switch-hint">
            {enabled
              ? '角色会围绕节点目标推进，达成后自动切换到下一节点'
              : '完全关闭：由多角色基于当前上下文自由发散、自主演进'}
          </div>
        </div>
        <Switch checked={enabled} onChange={(checked) => patchOutline((outline) => ({ ...outline, enabled: checked }))} />
      </div>

      <div className="gc-outline-generate">
        <InputNumber min={1} max={12} value={nodeCount} onChange={(value) => setNodeCount(Number(value) || 5)} addonBefore="节点数" />
        <TextArea
          rows={2}
          value={requirement}
          onChange={(event) => setRequirement(event.target.value)}
          placeholder="可选：补充生成要求（例如「三幕式结构，第二幕出现背叛」）"
        />
        <Button type="primary" icon={<ThunderboltOutlined />} loading={generating} onClick={() => void handleGenerate()}>
          AI 生成大纲
        </Button>
      </div>

      <div className="gc-outline-actions">
        <Button icon={<PlusOutlined />} onClick={() => patchOutline((outline) => ({ ...outline, nodes: [...outline.nodes, createNode()] }))}>
          手动新增节点
        </Button>
        <div className="gc-outline-auto">
          <span>AI 上报进度时自动推进</span>
          <Switch
            size="small"
            checked={session.outline.autoAdvance}
            onChange={(checked) => patchOutline((outline) => ({ ...outline, autoAdvance: checked }))}
          />
        </div>
      </div>

      {session.outline.nodes.length === 0 && <p className="gc-config-tip">暂无节点。可 AI 生成或手动新增；大纲关闭时不生效。</p>}

      {session.outline.nodes.map((node, index) => (
        <div key={node.id} className={`gc-outline-node ${node.status === 'done' ? 'is-done' : ''}`}>
          <div className="gc-outline-node-head">
            <Tag color={node.status === 'done' ? 'success' : node.status === 'active' ? 'processing' : 'default'}>
              #{index + 1} {node.status}
            </Tag>
            <Input
              value={node.title}
              onChange={(event) => updateNode(node.id, { title: event.target.value })}
              className="gc-outline-node-title"
            />
            <Button size="small" icon={<ArrowUpOutlined />} disabled={index === 0} onClick={() => moveNode(index, -1)} />
            <Button
              size="small"
              icon={<ArrowDownOutlined />}
              disabled={index === session.outline.nodes.length - 1}
              onClick={() => moveNode(index, 1)}
            />
            <Button
              size="small"
              danger
              icon={<DeleteOutlined />}
              onClick={() => patchOutline((outline) => ({ ...outline, nodes: outline.nodes.filter((item) => item.id !== node.id) }))}
            />
          </div>

          <FieldRow label="节点目标">
            <TextArea rows={2} value={node.goal} onChange={(event) => updateNode(node.id, { goal: event.target.value })} />
          </FieldRow>

          <FieldRow label="关键事件（每行一条）">
            <TextArea
              rows={2}
              value={node.keyEvents.join('\n')}
              onChange={(event) =>
                updateNode(node.id, { keyEvents: event.target.value.split('\n').map((line) => line.trim()).filter(Boolean) })
              }
            />
          </FieldRow>

          <FieldRow label="优先发言角色">
            <Select
              mode="multiple"
              allowClear
              value={node.preferredSpeakerIds}
              options={session.cast.map((role) => ({ value: role.id, label: role.displayName }))}
              onChange={(value) => updateNode(node.id, { preferredSpeakerIds: value })}
            />
          </FieldRow>

          <FieldRow label="节点状态">
            <Select
              value={node.status}
              options={[
                { value: 'pending', label: '待开始' },
                { value: 'active', label: '进行中' },
                { value: 'done', label: '已完成' },
                { value: 'skipped', label: '已跳过' },
              ]}
              onChange={(value) =>
                patchOutline((outline) => ({
                  ...outline,
                  currentNodeId: value === 'active' ? node.id : outline.currentNodeId,
                  nodes: outline.nodes.map((item) =>
                    item.id === node.id ? { ...item, status: value } : item
                  ),
                }))
              }
            />
          </FieldRow>
        </div>
      ))}
    </div>
  );
};

const FieldRow: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="gc-config-field">
    <label>{label}</label>
    <div className="gc-config-field-control">{children}</div>
  </div>
);
