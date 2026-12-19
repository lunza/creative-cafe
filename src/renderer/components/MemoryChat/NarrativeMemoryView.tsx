/**
 * 叙事记忆视图（[2026-12-16] 记忆双轨收口）
 *
 * 从 NarrativeMemoryPreviewModal 抽出，供「对话内只读预览弹窗」与「记忆中心 · 叙事记忆页签」共用：
 *  - 统计标签（事件 / 事实 / 摘要 / 注入 token / 当前剧情时间）
 *  - 四页签：时间线 / 档案 / 摘要 / 注入预览
 *  - editable=true 时提供管理操作：事件编辑 / 删除、清空记忆
 *
 * 数据来自 `memory:narrative:list` 与 `memory:narrative:getContext`（与真实注入同一构建函数）。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Empty, Input, message, Popconfirm, Space, Spin, Tabs, Tag, Tooltip, Typography } from 'antd';
import {
  ClockCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  EnvironmentOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { memory as memoryService } from '../../services/characterChatService';
// [2026-12-06] 与注入侧共用同一份时间推断，历史事件没有 storyTime 时也能显示时间点
import { inferStoryTimeFromText } from '../../../shared/utils/narrativeTime';

const { Text } = Typography;

interface NarrativeEventView {
  seq: number;
  turn: number;
  summary: string;
  participants?: string[];
  location?: string;
  storyTime?: string;
  importance?: number;
}

interface NarrativeFactView {
  entity: string;
  field: string;
  value: string;
  updatedTurn?: number;
}

interface NarrativeArcView {
  level: number;
  fromSeq: number;
  toSeq: number;
  summary: string;
}

interface NarrativeStatsView {
  events: number;
  facts: number;
  arcs: number;
  maxSeq: number;
  lastArcSeq: number;
}

export interface NarrativeMemoryViewProps {
  /** 与对话链路一致的 chatId（deriveChatId(characterCardId)） */
  chatId: string;
  /** 「自动记录记忆（每轮）」是否开启；关闭时给出明确提示，避免误以为功能坏了 */
  autoOrganize?: boolean;
  /** 管理操作：事件编辑 / 删除、清空记忆（记忆中心页开启） */
  editable?: boolean;
  /** 递增触发重新加载（供弹窗底部刷新按钮复用） */
  refreshToken?: number;
}

const SECTION_TITLE_STYLE: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: 'var(--config-panel-sub-title-color, #cbd5e1)',
  marginBottom: 6,
};

const NarrativeMemoryView: React.FC<NarrativeMemoryViewProps> = ({
  chatId,
  autoOrganize,
  editable = false,
  refreshToken = 0,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [events, setEvents] = useState<NarrativeEventView[]>([]);
  const [facts, setFacts] = useState<NarrativeFactView[]>([]);
  const [arcs, setArcs] = useState<NarrativeArcView[]>([]);
  const [stats, setStats] = useState<NarrativeStatsView | null>(null);
  const [injection, setInjection] = useState<{ tokens: number; budget: number; text: string } | null>(null);

  // 事件行内编辑
  const [editingSeq, setEditingSeq] = useState<number | null>(null);
  const [editingText, setEditingText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [compacting, setCompacting] = useState(false);

  // 事实档案手动维护（新增 / 编辑值 / 删除）
  const [addingFact, setAddingFact] = useState(false);
  const [factDraft, setFactDraft] = useState({ entity: '', field: '', value: '' });
  const [savingFact, setSavingFact] = useState(false);
  const [editingFactKey, setEditingFactKey] = useState<string | null>(null);
  const [editingFactValue, setEditingFactValue] = useState('');

  const factKeyOf = (f: NarrativeFactView) => `${f.entity}\u0000${f.field}`;

  const handleSaveNewFact = async () => {
    const entity = factDraft.entity.trim();
    const field = factDraft.field.trim();
    const value = factDraft.value.trim();
    if (!entity || !field || !value) {
      message.warning('实体、字段与值均不能为空');
      return;
    }
    setSavingFact(true);
    try {
      const res = await memoryService.narrative.saveFact(chatId, { entity, field, value });
      if (res?.success) {
        message.success('事实已保存');
        setAddingFact(false);
        setFactDraft({ entity: '', field: '', value: '' });
        await load();
      } else {
        message.error(res?.error || '保存事实失败');
      }
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingFact(false);
    }
  };

  const handleSaveFactValue = async (f: NarrativeFactView) => {
    const value = editingFactValue.trim();
    if (!value) {
      message.warning('事实内容不能为空');
      return;
    }
    setSavingFact(true);
    try {
      const res = await memoryService.narrative.saveFact(chatId, {
        entity: f.entity,
        field: f.field,
        value,
      });
      if (res?.success) {
        message.success('事实已更新');
        setEditingFactKey(null);
        await load();
      } else {
        message.error(res?.error || '更新事实失败');
      }
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingFact(false);
    }
  };

  const handleDeleteFact = async (f: NarrativeFactView) => {
    try {
      const res = await memoryService.narrative.deleteFact(chatId, f.entity, f.field);
      if (res?.success) {
        message.success('事实已删除');
        await load();
      } else {
        message.error(res?.error || '删除事实失败');
      }
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    }
  };

  const handleCompact = async () => {
    setCompacting(true);
    try {
      const res = await memoryService.narrative.compact(chatId, { mode: 'oldest', batch: 20 });
      if (!res?.success) {
        message.error(res?.error || '压缩旧事件失败');
      } else if (res.compacted) {
        message.success(`已把旧事件压缩为摘要（第 ${res.arc?.fromSeq}~${res.arc?.toSeq} 条）`);
      } else {
        message.info('没有未摘要的旧事件需要压缩');
      }
      await load();
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setCompacting(false);
    }
  };

  const load = useCallback(async () => {
    if (!chatId) return;
    setLoading(true);
    setError(null);
    try {
      // 列表用于展示明细；getContext 用于展示「真实注入」的 token 与文本
      const [list, ctx] = await Promise.all([
        memoryService.narrative.list(chatId),
        memoryService.narrative.getContext(chatId),
      ]);
      if (!list.success) {
        setError(list.error ?? '读取叙事记忆失败');
        setEvents([]);
        setFacts([]);
        setArcs([]);
        setStats(null);
      } else {
        setEvents((list.events ?? []) as NarrativeEventView[]);
        setFacts((list.facts ?? []) as NarrativeFactView[]);
        setArcs((list.arcs ?? []) as NarrativeArcView[]);
        setStats(list.stats ?? null);
      }
      if (ctx.success) {
        setInjection({ tokens: ctx.tokens, budget: ctx.budget, text: ctx.text });
      } else {
        setInjection(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [chatId]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  const factGroups = useMemo(() => {
    const map = new Map<string, NarrativeFactView[]>();
    for (const f of facts) {
      const key = f.entity || '未命名';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(f);
    }
    return Array.from(map.entries());
  }, [facts]);

  // [2026-12-06] 与注入侧一致：按 seq 取最近一条带时间点的事件作为「当前剧情时间」；
  // 与最新事件相隔超过 6 条时视为过期，不再当作当前时间（避免沿用很久以前的时点）。
  const currentStoryTime = useMemo(() => {
    const sorted = [...events].sort((a, b) => b.seq - a.seq);
    const latestSeq = sorted.length > 0 ? sorted[0].seq : 0;
    for (const ev of sorted) {
      const time = ev.storyTime || inferStoryTimeFromText(ev.summary);
      if (time) return latestSeq - ev.seq > 6 ? null : time;
    }
    return null;
  }, [events]);

  const handleSaveEdit = async (seq: number) => {
    const text = editingText.trim();
    if (!text) {
      message.warning('事件内容不能为空');
      return;
    }
    setSavingEdit(true);
    try {
      const res = await memoryService.narrative.updateEvent(chatId, seq, text);
      if (res?.success) {
        message.success('事件已更新');
        setEditingSeq(null);
        await load();
      } else {
        message.error(res?.error || '更新事件失败');
      }
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteEvent = async (seq: number) => {
    try {
      const res = await memoryService.narrative.deleteEvent(chatId, seq);
      if (res?.success) {
        message.success('事件已删除');
        if (editingSeq === seq) setEditingSeq(null);
        await load();
      } else {
        message.error(res?.error || '删除事件失败');
      }
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    }
  };

  const handleClear = async () => {
    setClearing(true);
    try {
      const res = await memoryService.narrative.clear(chatId);
      if (res?.success) {
        message.success('已清空该角色的叙事记忆');
        setEditingSeq(null);
        await load();
      } else {
        message.error(res?.error || '清空失败');
      }
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setClearing(false);
    }
  };

  const renderTimeline = () => {
    if (events.length === 0) {
      return (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <span style={{ fontSize: 12 }}>
              还没有记录任何事件。打开「自动记录记忆（每轮）」后，AI 会在每轮回复末尾写入 &lt;memoryEdit&gt; 事件；
              开场白会在会话开始时写入一条初始事件。
            </span>
          }
        />
      );
    }
    return (
      <div style={{ maxHeight: 380, overflowY: 'auto', paddingRight: 4 }}>
        {[...events].sort((a, b) => a.seq - b.seq).map((ev) => {
          const storyTime = ev.storyTime || inferStoryTimeFromText(ev.summary);
          const isEditing = editingSeq === ev.seq;
          return (
            <div
              key={ev.seq}
              style={{
                padding: '6px 8px',
                borderLeft: '2px solid var(--pal-primary, #6366f1)',
                marginBottom: 6,
                background: 'rgba(148, 163, 184, 0.06)',
                borderRadius: 4,
              }}
            >
              <div style={{ fontSize: 11, color: 'var(--config-panel-sub-text-color, #94a3b8)', marginBottom: 2 }}>
                <Tag color={ev.importance && ev.importance >= 2 ? 'red' : ev.importance === 1 ? 'gold' : 'default'} style={{ marginRight: 6 }}>
                  #{ev.seq}
                </Tag>
                第 {ev.turn} 轮
                {storyTime && (
                  <span style={{ marginLeft: 8 }}>
                    <ClockCircleOutlined /> {storyTime}
                  </span>
                )}
                {ev.location && (
                  <span style={{ marginLeft: 8 }}>
                    <EnvironmentOutlined /> {ev.location}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ fontSize: 13, lineHeight: 1.5, flex: 1, minWidth: 0 }}>
                  {isEditing ? (
                    <Input.TextArea
                      autoSize={{ minRows: 1, maxRows: 4 }}
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                    />
                  ) : (
                    ev.summary
                  )}
                </div>
                {editable && !isEditing && (
                  <Space size={2} style={{ flexShrink: 0 }}>
                    <Button
                      size="small"
                      type="text"
                      icon={<EditOutlined />}
                      onClick={() => {
                        setEditingSeq(ev.seq);
                        setEditingText(ev.summary);
                      }}
                    />
                    <Popconfirm
                      title="删除这条事件？"
                      description="该事件会从叙事记忆中移除，且无法恢复"
                      onConfirm={() => void handleDeleteEvent(ev.seq)}
                    >
                      <Button size="small" type="text" danger icon={<DeleteOutlined />} />
                    </Popconfirm>
                  </Space>
                )}
              </div>
              {editable && isEditing && (
                <Space size={6} style={{ marginTop: 6 }}>
                  <Button size="small" type="primary" loading={savingEdit} onClick={() => void handleSaveEdit(ev.seq)}>
                    保存
                  </Button>
                  <Button size="small" disabled={savingEdit} onClick={() => setEditingSeq(null)}>
                    取消
                  </Button>
                </Space>
              )}
              {ev.participants && ev.participants.length > 0 && (
                <div style={{ fontSize: 11, color: 'var(--config-panel-sub-text-color, #94a3b8)', marginTop: 2 }}>
                  参与：{ev.participants.join('、')}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderFacts = () => {
    const addForm = editable && (
      <div style={{ marginBottom: 10 }}>
        {!addingFact ? (
          <Button size="small" icon={<PlusOutlined />} onClick={() => setAddingFact(true)}>
            新增事实
          </Button>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <Input
              size="small"
              style={{ width: 120 }}
              placeholder="实体（如：角色名）"
              value={factDraft.entity}
              onChange={(e) => setFactDraft((d) => ({ ...d, entity: e.target.value }))}
            />
            <Input
              size="small"
              style={{ width: 110 }}
              placeholder="字段（如：身份）"
              value={factDraft.field}
              onChange={(e) => setFactDraft((d) => ({ ...d, field: e.target.value }))}
            />
            <Input
              size="small"
              style={{ flex: 1, minWidth: 140 }}
              placeholder="内容"
              value={factDraft.value}
              onChange={(e) => setFactDraft((d) => ({ ...d, value: e.target.value }))}
            />
            <Button size="small" type="primary" loading={savingFact} onClick={() => void handleSaveNewFact()}>
              保存
            </Button>
            <Button
              size="small"
              disabled={savingFact}
              onClick={() => {
                setAddingFact(false);
                setFactDraft({ entity: '', field: '', value: '' });
              }}
            >
              取消
            </Button>
          </div>
        )}
      </div>
    );

    if (factGroups.length === 0) {
      return (
        <>
          {addForm}
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={<span style={{ fontSize: 12 }}>还没有事实档案。使用「完整」写入档位时 AI 会记录身份、关系、持有物等稳定信息，也可以手动新增。</span>}
          />
        </>
      );
    }
    return (
      <>
        {addForm}
        <div style={{ maxHeight: 380, overflowY: 'auto', paddingRight: 4 }}>
          {factGroups.map(([entity, list]) => (
            <div key={entity} style={{ marginBottom: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 2 }}>{entity}</div>
              {list.map((f) => {
                const key = factKeyOf(f);
                const isEditing = editingFactKey === key;
                return (
                  <div
                    key={`${entity}-${f.field}`}
                    style={{
                      fontSize: 12,
                      color: 'var(--config-panel-sub-text-color, #cbd5e1)',
                      paddingLeft: 10,
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 6,
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <Text type="secondary" style={{ fontSize: 12 }}>{f.field}</Text>
                      {f.updatedTurn ? <Text type="secondary" style={{ fontSize: 11, marginLeft: 6 }}>（第{f.updatedTurn}轮）</Text> : null}
                      ：{isEditing ? (
                        <Input
                          size="small"
                          style={{ marginTop: 4 }}
                          value={editingFactValue}
                          onChange={(e) => setEditingFactValue(e.target.value)}
                        />
                      ) : (
                        f.value
                      )}
                    </div>
                    {editable && !isEditing && (
                      <Space size={2} style={{ flexShrink: 0 }}>
                        <Button
                          size="small"
                          type="text"
                          icon={<EditOutlined />}
                          onClick={() => {
                            setEditingFactKey(key);
                            setEditingFactValue(f.value);
                          }}
                        />
                        <Popconfirm
                          title="删除这条事实？"
                          description="该事实及其历史会从叙事记忆中移除，且无法恢复"
                          onConfirm={() => void handleDeleteFact(f)}
                        >
                          <Button size="small" type="text" danger icon={<DeleteOutlined />} />
                        </Popconfirm>
                      </Space>
                    )}
                    {editable && isEditing && (
                      <Space size={4} style={{ flexShrink: 0 }}>
                        <Button size="small" type="primary" loading={savingFact} onClick={() => void handleSaveFactValue(f)}>
                          保存
                        </Button>
                        <Button size="small" disabled={savingFact} onClick={() => setEditingFactKey(null)}>
                          取消
                        </Button>
                      </Space>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </>
    );
  };

  const renderArcs = () => {
    if (arcs.length === 0) {
      return (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={<span style={{ fontSize: 12 }}>事件积累到一定数量后会自动压缩成摘要，用于控制注入长度。</span>}
        />
      );
    }
    return (
      <div style={{ maxHeight: 380, overflowY: 'auto', paddingRight: 4 }}>
        {arcs.map((arc) => (
          <div key={`${arc.level}-${arc.fromSeq}`} style={{ marginBottom: 10 }}>
            <Tag>第 {arc.fromSeq}~{arc.toSeq} 条</Tag>
            <div style={{ fontSize: 12, lineHeight: 1.6, marginTop: 4 }}>{arc.summary}</div>
          </div>
        ))}
      </div>
    );
  };

  if (loading) {
    return (
      <div style={{ padding: '40px 0', textAlign: 'center' }}>
        <Spin />
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ padding: '24px 0', textAlign: 'center', color: '#ff7875', fontSize: 13 }}>
        {error}
        {editable && (
          <div style={{ marginTop: 8 }}>
            <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()}>
              重试
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      {autoOrganize === false && (
        <div
          style={{
            marginBottom: 10,
            padding: '6px 10px',
            borderRadius: 6,
            fontSize: 12,
            color: '#faad14',
            background: 'rgba(250, 173, 20, 0.12)',
            border: '1px solid rgba(250, 173, 20, 0.35)',
          }}
        >
          自动记录未开启，不会产生新事件。请在对话配置面板打开「自动记录记忆（每轮）」。
        </div>
      )}
      {editable && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()}>
            刷新
          </Button>
          <Popconfirm
            title="把最旧的未摘要事件压缩成摘要？"
            description="原始事件仍会保留可检索；已摘要的事件不会重复压缩"
            onConfirm={() => void handleCompact()}
          >
            <Button size="small" loading={compacting}>
              压缩旧事件
            </Button>
          </Popconfirm>
          <Popconfirm
            title="确认清空该角色的全部叙事记忆？"
            description="事件、事实档案、摘要都会删除，且无法恢复"
            onConfirm={() => void handleClear()}
          >
            <Button size="small" danger icon={<DeleteOutlined />} loading={clearing}>
              清空记忆
            </Button>
          </Popconfirm>
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 10 }}>
        <Tag color="blue">事件 {stats?.events ?? 0}</Tag>
        <Tag color="green">事实 {stats?.facts ?? 0}</Tag>
        <Tag color="purple">摘要 {stats?.arcs ?? 0}</Tag>
        {injection && (
          <Tooltip title={`预算 ${injection.budget} tokens；实际注入文本见下方「注入预览」`}>
            <Tag color={injection.tokens > injection.budget ? 'red' : 'default'}>
              注入约 {injection.tokens} / {injection.budget} tokens
            </Tag>
          </Tooltip>
        )}
        <Tag color={currentStoryTime ? 'cyan' : 'default'} icon={<ClockCircleOutlined />}>
          当前剧情时间 {currentStoryTime ?? '未记录'}
        </Tag>
      </div>

      <Tabs
        size="small"
        items={[
          { key: 'timeline', label: `时间线 (${events.length})`, children: renderTimeline() },
          { key: 'facts', label: `档案 (${facts.length})`, children: renderFacts() },
          { key: 'arcs', label: `摘要 (${arcs.length})`, children: renderArcs() },
          {
            key: 'inject',
            label: '注入预览',
            children: injection?.text ? (
              <>
                <div style={SECTION_TITLE_STYLE}>下面就是本轮真正拼进 system prompt 的内容</div>
                <pre
                  style={{
                    maxHeight: 340,
                    overflow: 'auto',
                    fontSize: 12,
                    lineHeight: 1.6,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    background: 'rgba(148, 163, 184, 0.08)',
                    padding: 10,
                    borderRadius: 6,
                    margin: 0,
                  }}
                >
                  {injection.text}
                </pre>
              </>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span style={{ fontSize: 12 }}>当前没有可注入的记忆内容。</span>} />
            ),
          },
        ]}
      />
    </>
  );
};

export default NarrativeMemoryView;
