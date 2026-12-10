import React, { useMemo, useState } from 'react';
import { Button, Switch, Tag } from 'antd';

/**
 * 时间线（TimelineView）：回合分隔条 + 消息气泡 + 可见性徽标。
 * Spec: redesign-trpg-optimal-architecture / Task 3.3，徽标规则依据 spec 9.2。
 *
 * 约束：仅接收 props，不依赖 zustand store / electronAPI / domain 模块；
 * 全部样式走 inline style，不新建 CSS 文件。
 */

export type TimelineKind =
  | 'speak'
  | 'declare'
  | 'whisper'
  | 'narration'
  | 'ruling'
  | 'directed'
  | 'hidden'
  | 'brief'
  // [2026-11-09] 每轮结算表（Markdown 表格），时间线单独样式呈现
  | 'settlement';

export type TimelineVisibility = 'public' | 'directed' | 'private' | 'judge';

export interface TimelineMessageItem {
  id: string;
  roundIndex: number;
  phase: 'declaration' | 'adjudication' | 'publication' | 'free';
  authorId: string;
  authorName: string;
  kind: TimelineKind;
  visibility: TimelineVisibility;
  visibleTo?: string[];
  content: string;
  imageUrl?: string;
  createdAt: number;
  audit?: { leakSuspected?: boolean; degraded?: boolean };
}

export interface TimelineViewProps {
  messages: TimelineMessageItem[];
  godMode: boolean;
  onToggleGodMode?: (next: boolean) => void;
  /** 默认 true */
  showRoundDividers?: boolean;
}

/** 法官席位金色，与状态栏 / 裁决徽标同色系。 */
const JUDGE_GOLD = '#c9a227';
/** 仅法官可见的琥珀色（气泡左边框 + 徽标）。 */
const JUDGE_AMBER = '#d97706';

/** 单页渲染条数：超过阈值时先只渲染最后 200 条。 */
const PAGE_SIZE = 200;
/** 触发窗口化的消息总数阈值。 */
const WINDOW_THRESHOLD = 500;

/**
 * 阶段中文名。
 * 同时覆盖 `RoundPhase`（10 个运行时阶段）与消息 `phase`（4 个落库阶段），
 * 未知值统一回落为中文，绝不把英文原样抛给用户。
 */
const PHASE_LABELS: Record<string, string | undefined> = {
  // RoundPhase
  IDLE: '空闲',
  SETUP: '准备',
  ROUND_OPEN: '回合开始',
  DECLARING: '申报',
  ADJUDICATING: '裁决',
  PUBLISHING: '发布',
  ROUND_CLOSE: '回合结束',
  ENDED: '已结束',
  INTERRUPTED: '已中断',
  FAILED: '失败',
  // MessagePhase
  declaration: '申报阶段',
  adjudication: '裁决阶段',
  publication: '发布阶段',
  free: '自由',
};

/** 纯函数：阶段 → 中文名。 */
export function getPhaseLabel(phase: string): string {
  return PHASE_LABELS[phase] ?? '未知阶段';
}

/**
 * 纯函数：可见性 / 类型 → 徽标描述。
 * 返回 null 表示「公开普通发言，不显示徽标」。
 * 优先级：可见性（法官 > 定向 > 私密）高于消息类型，避免藏私的消息被误认为公开。
 */
export function getMessageBadge(
  item: Pick<TimelineMessageItem, 'kind' | 'visibility' | 'visibleTo'>
): { text: string; color: string } | null {
  if (item.visibility === 'judge') return { text: '仅法官', color: JUDGE_AMBER };
  if (item.visibility === 'directed') {
    const targets = (item.visibleTo ?? []).filter(Boolean);
    return {
      text: targets.length > 0 ? `定向 → ${targets.join('、')}` : '定向 → 指定角色',
      color: 'purple',
    };
  }
  if (item.visibility === 'private') return { text: '私密', color: 'default' };
  if (item.kind === 'declare') return { text: '申报', color: 'blue' };
  if (item.kind === 'ruling') return { text: '裁决', color: 'gold' };
  if (item.kind === 'hidden') return { text: '隐藏', color: 'var(--text-secondary, #595959)' };
  if (item.kind === 'brief') return { text: '本轮摘要', color: 'cyan' };
  return null;
}

/** 纯函数：是否需要在 index 处插入回合分隔条（首条或轮次变化）。 */
export function shouldShowRoundDivider(
  messages: Pick<TimelineMessageItem, 'roundIndex'>[],
  index: number
): boolean {
  if (messages.length === 0) return false;
  if (index < 0 || index >= messages.length) return false;
  if (index === 0) return true;
  return messages[index].roundIndex !== messages[index - 1].roundIndex;
}

/** 单条消息（memo 化，避免长列表每次状态变更全量重渲）。 */
const TimelineMessageRow = React.memo(function TimelineMessageRow({
  item,
}: {
  item: TimelineMessageItem;
}): React.ReactElement {
  const isUser = item.authorId === 'user';
  const isJudge = item.authorId === 'judge';
  const badge = getMessageBadge(item);
  const judgeOnly = item.visibility === 'judge';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: isUser ? 'flex-end' : 'flex-start',
        marginBottom: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: isJudge ? JUDGE_GOLD : 'var(--text-secondary, #595959)' }}>
          {item.authorName}
        </span>
        {badge && (
          <Tag color={badge.color} style={{ marginInlineEnd: 0 }}>
            {badge.text}
          </Tag>
        )}
        {item.audit?.leakSuspected === true && (
          <Tag color="red" style={{ marginInlineEnd: 0 }}>
            疑似泄漏
          </Tag>
        )}
        {item.audit?.degraded === true && (
          <Tag color="orange" style={{ marginInlineEnd: 0 }}>
            已降级
          </Tag>
        )}
      </div>

      <div
        style={{
          maxWidth: item.kind === 'settlement' ? '100%' : '78%',
          padding: '8px 12px',
          borderRadius: 8,
          background: isUser ? 'var(--bg-selected, #e6f4ff)' : 'var(--bg-elevated, #f5f5f5)',
          border: `1px solid ${isJudge ? JUDGE_GOLD : 'var(--border-base, rgba(0, 0, 0, 0.06))'}`,
          borderLeft: judgeOnly ? `3px solid ${JUDGE_AMBER}` : undefined,
        }}
      >
        {/* [2026-11-09] 结算表单独渲染成真表格：时间线其余消息是 pre-wrap 纯文本，
            Markdown 表格的竖线只会原样显示，用户看不到「表格化结算」。 */}
        {item.kind === 'settlement' ? (
          <SettlementTable content={item.content} />
        ) : (
          <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 13, lineHeight: 1.6 }}>
            {item.content}
          </div>
        )}
        {item.imageUrl && (
          <img
            src={item.imageUrl}
            alt="消息配图"
            style={{ maxWidth: 240, borderRadius: 6, display: 'block', marginTop: 6 }}
          />
        )}
      </div>
    </div>
  );
});

/** 纯函数：把结算表的 Markdown 文本解析成表头 + 数据行（解析失败返回 null）。 */
export function parseSettlementMarkdown(
  content: string,
): { title: string; header: string[]; rows: string[][] } | null {
  if (typeof content !== 'string' || !content.trim()) return null;
  const lines = content.split(/\r?\n/).map((line) => line.trim());
  const tableLines = lines.filter((line) => line.startsWith('|') && line.endsWith('|'));
  if (tableLines.length < 2) return null;

  const cells = (line: string): string[] =>
    line.slice(1, -1).split('|').map((cell) => cell.trim());

  const header = cells(tableLines[0]);
  // 第二行是 Markdown 分隔行（| --- | --- |），跳过
  const isSeparator = (line: string): boolean =>
    line.replace(/\|/g, '').replace(/[\s:-]/g, '') === '';
  const bodyStart = isSeparator(tableLines[1]) ? 2 : 1;
  const rows = tableLines.slice(bodyStart).map(cells);
  const title = lines.find((line) => line !== '' && !line.startsWith('|'))?.replace(/^\*+|\*+$/g, '') ?? '';

  return { title, header, rows };
}

/** 结算表渲染：真表格 + 标题。 */
const SettlementTable: React.FC<{ content: string }> = ({ content }) => {
  const parsed = parseSettlementMarkdown(content);
  if (!parsed) {
    return <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.6 }}>{content}</div>;
  }

  return (
    <div style={{ fontSize: 13 }}>
      {parsed.title ? (
        <div style={{ fontWeight: 600, marginBottom: 6, color: 'var(--text-heading, #262626)' }}>
          {parsed.title}
        </div>
      ) : null}
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            {parsed.header.map((cell, index) => (
              <th
                key={`h-${index}`}
                style={{
                  textAlign: 'left',
                  padding: '4px 8px',
                  borderBottom: '1px solid var(--border-base, rgba(0,0,0,0.12))',
                  color: 'var(--text-secondary, #8c8c8c)',
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                }}
              >
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {parsed.rows.map((row, rowIndex) => (
            <tr key={`r-${rowIndex}`}>
              {row.map((cell, cellIndex) => (
                <td
                  key={`c-${cellIndex}`}
                  style={{
                    padding: '4px 8px',
                    borderBottom: '1px solid var(--border-divider, rgba(0,0,0,0.06))',
                    color: 'var(--text-primary, #262626)',
                  }}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

/** 时间线主视图。 */
export function TimelineView({
  messages,
  godMode,
  onToggleGodMode,
  showRoundDividers = true,
}: TimelineViewProps): React.ReactElement {
  // 窗口化：点击「查看更早」每次多渲染 200 条
  const [extraCount, setExtraCount] = useState(0);
  const visibleCount =
    messages.length > WINDOW_THRESHOLD
      ? Math.min(messages.length, PAGE_SIZE + extraCount)
      : messages.length;
  const visibleStart = Math.max(0, messages.length - visibleCount);

  const visibleMessages = useMemo(
    () => messages.slice(visibleStart).map((item, offset) => ({ item, index: visibleStart + offset })),
    [messages, visibleStart]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 12, color: 'var(--text-secondary, #8c8c8c)' }}>上帝视角</span>
        <Switch size="small" checked={godMode} onChange={(next) => onToggleGodMode?.(next)} />
      </div>

      {visibleStart > 0 && (
        <div style={{ display: 'flex', justifyContent: 'center', margin: '8px 0' }}>
          <Button size="small" onClick={() => setExtraCount((count) => count + PAGE_SIZE)}>
            {`查看更早的 ${visibleStart} 条`}
          </Button>
        </div>
      )}

      {messages.length === 0 ? (
        <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-tertiary, #bfbfbf)', fontSize: 13 }}>暂无消息</div>
      ) : (
        <div style={{ flex: 1, minHeight: 0 }}>
          {visibleMessages.map(({ item, index }) => (
            <React.Fragment key={item.id}>
              {showRoundDividers && shouldShowRoundDivider(messages, index) && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '12px 0 8px' }}>
                  <div style={{ flex: 1, height: 1, background: 'var(--border-divider, rgba(0, 0, 0, 0.08))' }} />
                  <span style={{ fontSize: 12, color: 'var(--text-secondary, #8c8c8c)', whiteSpace: 'nowrap' }}>
                    {`第 ${item.roundIndex} 轮 · ${getPhaseLabel(item.phase)}`}
                  </span>
                  <div style={{ flex: 1, height: 1, background: 'var(--border-divider, rgba(0, 0, 0, 0.08))' }} />
                </div>
              )}
              <TimelineMessageRow item={item} />
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

export default TimelineView;
