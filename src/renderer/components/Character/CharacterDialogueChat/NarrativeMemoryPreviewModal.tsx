/**
 * 叙事记忆预览弹窗（[2026-12-04] Spec: refactor-memory-table-to-narrative-timeline）
 *
 * 用途：让用户在不开启对话的情况下，直接看到当前会话已经记住了什么：
 *  - 事实档案（实体 → 字段=值）
 *  - 剧情时间线（轮次 / 时间 / 地点 / 事件摘要）
 *  - 分层摘要（远期压缩段）
 *  - 当前注入 token 估算（与真实注入同一构建函数）
 *
 * 只读预览；编辑/删除走后续面板。数据来自 `memory:narrative:list` 与 `memory:narrative:getContext`。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Button, Empty, Spin, Tabs, Tag, Tooltip, Typography } from 'antd';
import { ReloadOutlined, ClockCircleOutlined, EnvironmentOutlined } from '@ant-design/icons';
// [2026-11-21] 统一弹窗基座：只有按钮能关闭（遮罩/Esc 不关闭）
import { AppModal as Modal } from '../../Common/AppModal';
import { memory as memoryService } from '../../../services/characterChatService';
// [2026-12-06] 与注入侧共用同一份时间推断，历史事件没有 storyTime 时也能显示时间点
import { inferStoryTimeFromText } from '../../../../shared/utils/narrativeTime';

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

export interface NarrativeMemoryPreviewModalProps {
  open: boolean;
  onClose: () => void;
  /** 与对话链路一致的 chatId（characterCardName || characterCardId） */
  chatId: string;
  /** 「自动记录记忆（每轮）」是否开启；关闭时给出明确提示，避免误以为功能坏了 */
  autoOrganize?: boolean;
}

const SECTION_TITLE_STYLE: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: 'var(--config-panel-sub-title-color, #cbd5e1)',
  marginBottom: 6,
};

const NarrativeMemoryPreviewModal: React.FC<NarrativeMemoryPreviewModalProps> = ({ open, onClose, chatId, autoOrganize }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [events, setEvents] = useState<NarrativeEventView[]>([]);
  const [facts, setFacts] = useState<NarrativeFactView[]>([]);
  const [arcs, setArcs] = useState<NarrativeArcView[]>([]);
  const [stats, setStats] = useState<NarrativeStatsView | null>(null);
  const [injection, setInjection] = useState<{ tokens: number; budget: number; text: string } | null>(null);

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
    if (open) void load();
  }, [open, load]);

  const factGroups = React.useMemo(() => {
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
  const currentStoryTime = React.useMemo(() => {
    const sorted = [...events].sort((a, b) => b.seq - a.seq);
    const latestSeq = sorted.length > 0 ? sorted[0].seq : 0;
    for (const ev of sorted) {
      const time = ev.storyTime || inferStoryTimeFromText(ev.summary);
      if (time) return latestSeq - ev.seq > 6 ? null : time;
    }
    return null;
  }, [events]);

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
              <div style={{ fontSize: 13, lineHeight: 1.5 }}>{ev.summary}</div>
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
    if (factGroups.length === 0) {
      return (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={<span style={{ fontSize: 12 }}>还没有事实档案。使用「完整」写入档位时，AI 会记录身份、关系、持有物等稳定信息。</span>}
        />
      );
    }
    return (
      <div style={{ maxHeight: 380, overflowY: 'auto', paddingRight: 4 }}>
        {factGroups.map(([entity, list]) => (
          <div key={entity} style={{ marginBottom: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 2 }}>{entity}</div>
            {list.map((f) => (
              <div key={`${entity}-${f.field}`} style={{ fontSize: 12, color: 'var(--config-panel-sub-text-color, #cbd5e1)', paddingLeft: 10 }}>
                <Text type="secondary" style={{ fontSize: 12 }}>{f.field}</Text>
                {f.updatedTurn ? <Text type="secondary" style={{ fontSize: 11, marginLeft: 6 }}>（第{f.updatedTurn}轮）</Text> : null}
                ：{f.value}
              </div>
            ))}
          </div>
        ))}
      </div>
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

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title="叙事记忆预览"
      width={720}
      footer={[
        <Button key="reload" size="small" icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
          刷新
        </Button>,
        <Button key="close" type="primary" size="small" onClick={onClose}>
          关闭
        </Button>,
      ]}
    >
      {loading ? (
        <div style={{ padding: '40px 0', textAlign: 'center' }}>
          <Spin />
        </div>
      ) : error ? (
        <div style={{ padding: '24px 0', textAlign: 'center', color: '#ff7875', fontSize: 13 }}>{error}</div>
      ) : (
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
              自动记录未开启，不会产生新事件。请在配置面板打开「自动记录记忆（每轮）」。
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
      )}
    </Modal>
  );
};

export default NarrativeMemoryPreviewModal;
