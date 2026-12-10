/**
 * 隔离检查器（spec 九、9.2「隔离检查器：选角色 → 显示 buildRoleView 结果（与真实提示词同源）+ 统计」）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 3.5
 * 依据：`spec.md` 三、三轮视图（信息隔离）、九、9.2 关键交互。
 *
 * 职责边界：
 * - 只接收 props（视图与审计事件由编排层用 `domain/infoBroker` / `domain/leakAuditor` 生成后注入），
 *   不 import zustand store / electronAPI / 适配器，保证「检查器看到的就是角色看到的」；
 * - `promptText` 由调用方使用与真实提示词同源的文本填充，本组件不做二次拼装。
 */
import React, { useMemo, useState } from 'react';
import { Button, Empty, Select, Tabs, Tag, Typography } from 'antd';

const { Text } = Typography;

/** 可检查角色。 */
export interface InspectableRole {
  roleId: string;
  roleName: string;
}

/** 单角色视图摘要（与 `RoleView` 同源，供 UI 展示与比对）。 */
export interface RoleViewSummary {
  roleId: string;
  /** 该角色可见的消息条数 */
  visibleCount: number;
  /** 被隔离的消息条数 */
  excludedCount: number;
  /** 实际注入的上下文文本（与真实提示词同源，用于比对） */
  promptText?: string;
  /** 可见消息摘要（作者名 + 前 80 字） */
  visibleMessages: Array<{
    id: string;
    authorName: string;
    content: string;
    visibility: 'public' | 'directed' | 'private' | 'judge';
  }>;
  stateValues: Record<string, number>;
}

/** 审计事件（泄漏嫌疑 / 降级 / 法官调用）。 */
export interface AuditEventItem {
  id: string;
  type: 'leak_suspected' | 'degraded' | 'judge_attempt';
  at: number;
  messageId?: string;
  detail?: string;
}

/** 隔离检查器入参。 */
export interface IsolationInspectorProps {
  roles: InspectableRole[];
  views: Record<string, RoleViewSummary>;
  auditEvents: AuditEventItem[];
  defaultRoleId?: string;
  onRefresh?: () => void;
}

/** 可见性中文名。 */
const VISIBILITY_LABELS: Record<RoleViewSummary['visibleMessages'][number]['visibility'], string> = {
  public: '公开',
  directed: '定向',
  private: '私密',
  judge: '仅法官',
};

/** 审计事件中文名与颜色。 */
const AUDIT_META: Record<AuditEventItem['type'], { label: string; color: string }> = {
  leak_suspected: { label: '疑似泄漏', color: 'red' },
  degraded: { label: '降级产出', color: 'orange' },
  judge_attempt: { label: '法官调用', color: 'blue' },
};

/**
 * 纯函数：把可见消息转成「作者：内容」的可比对文本（保持原顺序，空列表返回空串）。
 */
export function buildInspectableText(role: RoleViewSummary): string {
  return role.visibleMessages.map((message) => `${message.authorName}：${message.content}`).join('\n');
}

/**
 * 纯函数：审计事件 → 中文描述。
 *
 * 三种类型的描述互不相同；`messageId` 存在时以「（消息 id）」附在末尾。
 */
export function describeAuditEvent(event: AuditEventItem): string {
  let base: string;
  switch (event.type) {
    case 'leak_suspected':
      base = '疑似泄漏：公开内容命中隐藏信息片段';
      break;
    case 'degraded':
      base = '降级产出：本轮裁决未完全通过校验';
      break;
    case 'judge_attempt':
      base = '法官调用：本轮发起了裁决请求';
      break;
    default:
      base = '未知审计事件';
      break;
  }
  return event.messageId ? `${base}（消息 ${event.messageId}）` : base;
}

/** 相对时间文案（毫秒时间戳 → 刚刚 / N 分钟前 / N 小时前 / N 天前）。 */
function formatRelativeTime(at: number, now: number = Date.now()): string {
  const diff = now - at;
  if (!Number.isFinite(diff) || diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

/**
 * 隔离检查器：角色选择 → 统计 → 可见消息 / 实际注入上下文 → 审计事件。
 */
export function IsolationInspector(props: IsolationInspectorProps): React.ReactElement {
  const { roles, views, auditEvents, defaultRoleId, onRefresh } = props;
  const [roleId, setRoleId] = useState<string | undefined>(defaultRoleId ?? roles[0]?.roleId);

  // 角色列表变化后（被删 / 改名）回退到第一个可用角色，避免出现空视图。
  const activeRoleId = roleId && roles.some((role) => role.roleId === roleId) ? roleId : roles[0]?.roleId;
  const view = activeRoleId ? views[activeRoleId] : undefined;

  const roleOptions = useMemo(
    () => roles.map((role) => ({ label: role.roleName, value: role.roleId })),
    [roles],
  );

  if (roles.length === 0) {
    return <Empty description="没有可检查的角色" image={Empty.PRESENTED_IMAGE_SIMPLE} />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '4px 2px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Select
          size="small"
          value={activeRoleId}
          style={{ minWidth: 180 }}
          options={roleOptions}
          onChange={setRoleId}
        />
        <Button size="small" onClick={() => onRefresh?.()}>
          刷新
        </Button>
        <Text type="secondary" style={{ fontSize: 12, marginLeft: 'auto' }}>
          视图与真实提示词同源
        </Text>
      </div>

      <div style={{ fontSize: 13 }}>
        <Text strong>可见 {view?.visibleCount ?? 0} 条</Text>
        <Text type="secondary"> / </Text>
        <Text strong style={{ color: '#d97706' }}>
          被隔离 {view?.excludedCount ?? 0} 条
        </Text>
      </div>

      <Tabs
        size="small"
        items={[
          {
            key: 'visible',
            label: `可见消息（${view?.visibleMessages.length ?? 0}）`,
            children:
              !view || view.visibleMessages.length === 0 ? (
                <Empty description="该角色目前没有任何可见消息" image={Empty.PRESENTED_IMAGE_SIMPLE} />
              ) : (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    maxHeight: '46vh',
                    overflowY: 'auto',
                    paddingRight: 4,
                  }}
                >
                  {view.visibleMessages.map((message) => (
                    <div
                      key={message.id}
                      style={{
                        border: '1px solid rgba(148, 163, 184, 0.24)',
                        borderRadius: 8,
                        padding: '8px 10px',
                        background: 'rgba(148, 163, 184, 0.05)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                        <Tag color={message.visibility === 'public' ? 'green' : 'blue'}>
                          {VISIBILITY_LABELS[message.visibility]}
                        </Tag>
                        <Text strong>{message.authorName}</Text>
                      </div>
                      <div style={{ fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                        {message.content}
                      </div>
                    </div>
                  ))}
                </div>
              ),
          },
          {
            key: 'prompt',
            label: '实际注入上下文',
            children: (
              <pre
                style={{
                  margin: 0,
                  maxHeight: '46vh',
                  overflow: 'auto',
                  padding: 10,
                  borderRadius: 8,
                  background: 'rgba(148, 163, 184, 0.08)',
                  fontFamily: 'Consolas, "SFMono-Regular", Menlo, monospace',
                  fontSize: 12,
                  lineHeight: 1.6,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {view?.promptText && view.promptText.trim().length > 0 ? view.promptText : '暂无'}
              </pre>
            ),
          },
        ]}
      />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <Text type="secondary" style={{ fontSize: 12, letterSpacing: '0.04em' }}>
          审计事件
        </Text>
        {auditEvents.length === 0 ? (
          <Text type="secondary" style={{ fontSize: 12 }}>
            暂无审计事件
          </Text>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: '24vh', overflowY: 'auto' }}>
            {auditEvents.map((event) => (
              <div
                key={event.id}
                style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12 }}
              >
                <Tag color={AUDIT_META[event.type].color}>{AUDIT_META[event.type].label}</Tag>
                <span>{describeAuditEvent(event)}</span>
                {event.detail && <Text type="secondary">{event.detail}</Text>}
                <Text type="secondary" style={{ marginLeft: 'auto' }}>
                  {formatRelativeTime(event.at)}
                </Text>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default IsolationInspector;
