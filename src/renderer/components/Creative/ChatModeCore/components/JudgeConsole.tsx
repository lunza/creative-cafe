/**
 * 法官控制台（spec 九、9.2「法官控制台：申报卡片 → 裁决预览（逐条可编辑/禁用）→ 发布」）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 3.4
 * 依据：`spec.md` 四、法官协议（4.1 输出契约 / 4.2 有界校验 / 4.3 三级降级）、
 * 九、9.2 关键交互。
 *
 * 职责边界：
 * - 本组件只接收 props，不 import zustand store / electronAPI / 适配器；
 * - 裁决预览的编辑、禁用、发布均通过回调上抛，组件本身不改会话；
 * - 校验结果来自 `domain/effectValidator` 的 `RejectedItem` 形状（此处仅做类型复用，不 import 实现）。
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Collapse, Empty, Input, Select, Switch, Tag, Typography } from 'antd';
import type { RoundPhase } from '../../../../../shared/types/chatMode.types';

const { Text } = Typography;

/** 申报卡片：一个角色在本轮的申报状态。 */
export interface DeclarationCard {
  roleId: string;
  roleName: string;
  /** 申报内容；null 表示本轮缺席 */
  content: string | null;
  tokens?: number;
  absent?: boolean;
}

/** 待发布的裁决预览消息。 */
export interface PublishPreviewMessage {
  id: string;
  authorId: string;
  kind: 'narration' | 'ruling' | 'directed' | 'hidden' | 'brief';
  visibility: 'public' | 'directed' | 'private' | 'judge';
  visibleTo?: string[];
  content: string;
  /** UI 上被用户手动禁用（不随发布写入） */
  disabled?: boolean;
}

/** 法官控制台入参（全部由编排层注入）。 */
export interface JudgeConsoleProps {
  roundIndex: number;
  phase: RoundPhase;
  declarations: DeclarationCard[];
  /** 待发布预览；null 表示尚未裁决 */
  preview: PublishPreviewMessage[] | null;
  validation: { accepted: boolean; rejected: Array<{ path: string; reason: string }> } | null;
  degradedLevel?: 'none' | 'partial' | 'full';
  onUpdateMessage?: (
    id: string,
    patch: {
      content?: string;
      visibility?: PublishPreviewMessage['visibility'];
      visibleTo?: string[];
      disabled?: boolean;
    },
  ) => void;
  onPublish?: () => void;
  onRegenerate?: () => void;
  busy?: boolean;
}

/** 阶段中文名（顶栏展示用）。 */
const PHASE_LABELS: Record<RoundPhase, string> = {
  IDLE: '待开始',
  SETUP: '准备中',
  ROUND_OPEN: '轮次开始',
  DECLARING: '申报中',
  ADJUDICATING: '裁决中',
  PUBLISHING: '发布中',
  ROUND_CLOSE: '轮次收尾',
  ENDED: '已结束',
  INTERRUPTED: '已中断',
  FAILED: '失败',
};

/** 可见性选项。 */
const VISIBILITY_OPTIONS: Array<{ label: string; value: PublishPreviewMessage['visibility'] }> = [
  { label: '公开', value: 'public' },
  { label: '定向', value: 'directed' },
  { label: '私密', value: 'private' },
  { label: '仅法官', value: 'judge' },
];

/** 可见性中文名。 */
const VISIBILITY_LABELS: Record<PublishPreviewMessage['visibility'], string> = {
  public: '公开',
  directed: '定向',
  private: '私密',
  judge: '仅法官',
};

/** 消息种类中文名。 */
const KIND_LABELS: Record<PublishPreviewMessage['kind'], string> = {
  narration: '旁白',
  ruling: '裁决',
  directed: '定向',
  hidden: '幕后',
  brief: '摘要',
};

/** 缺省灰色（未申报文案）。 */
const MUTED_COLOR = 'var(--text-secondary, #9ca3af)';

/**
 * 纯函数：申报卡片 → 展示状态。
 *
 * 三态：缺席（`content === null` 或 `absent`）/ 空申报（空串）/ 已申报。
 */
export function getDeclarationStatus(card: DeclarationCard): { text: string; color: string } {
  if (card.absent === true || card.content === null) {
    return { text: '本轮未申报', color: 'default' };
  }
  if (card.content.trim().length === 0) {
    return { text: '空申报', color: 'orange' };
  }
  return { text: '已申报', color: 'green' };
}

/**
 * 纯函数：发布预览统计。
 *
 * `hiddenCount` 统计「非公开」条数（directed / private / judge），
 * 与「公开条数」互斥，二者相加等于 `total`。
 */
export function summarizePreview(preview: PublishPreviewMessage[] | null): {
  total: number;
  publicCount: number;
  hiddenCount: number;
  disabledCount: number;
} {
  const list = preview ?? [];
  return {
    total: list.length,
    publicCount: list.filter((item) => item.visibility === 'public').length,
    hiddenCount: list.filter((item) => item.visibility !== 'public').length,
    disabledCount: list.filter((item) => item.disabled === true).length,
  };
}

/** 单条预览的编辑区 props。 */
interface PreviewEditorProps {
  message: PublishPreviewMessage;
  roleOptions: Array<{ label: string; value: string }>;
  onUpdate?: JudgeConsoleProps['onUpdateMessage'];
}

/**
 * 单条预览编辑项：内容（失焦 / 回车提交）+ 可见性 + 定向目标 + 禁用开关。
 *
 * 内容使用本地草稿，`message.content` 变化（重新裁决）时同步，避免受控输入被外部重置打断输入。
 */
const PreviewEditor: React.FC<PreviewEditorProps> = ({ message, roleOptions, onUpdate }) => {
  const [draft, setDraft] = useState(message.content);

  useEffect(() => {
    setDraft(message.content);
  }, [message.content]);

  const commit = (): void => {
    if (draft !== message.content) onUpdate?.(message.id, { content: draft });
  };

  return (
    <div
      style={{
        border: '1px solid rgba(148, 163, 184, 0.28)',
        borderLeft: `3px solid ${message.visibility === 'public' ? '#22c55e' : '#f59e0b'}`,
        borderRadius: 8,
        padding: '8px 10px',
        background: 'rgba(148, 163, 184, 0.06)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        opacity: message.disabled === true ? 0.5 : 1,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Tag color="gold">{KIND_LABELS[message.kind]}</Tag>
        <Tag color={message.visibility === 'public' ? 'green' : 'blue'}>
          {VISIBILITY_LABELS[message.visibility]}
        </Tag>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {message.authorId}
        </Text>
        <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            禁用
          </Text>
          <Switch
            size="small"
            checked={message.disabled === true}
            onChange={(checked) => onUpdate?.(message.id, { disabled: checked })}
          />
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Select
          size="small"
          value={message.visibility}
          style={{ width: 120 }}
          options={VISIBILITY_OPTIONS}
          onChange={(visibility) => onUpdate?.(message.id, { visibility })}
        />
        {message.visibility === 'directed' && (
          <Select
            size="small"
            mode="multiple"
            value={message.visibleTo ?? []}
            style={{ minWidth: 200, flex: 1 }}
            placeholder="选择可见角色"
            options={roleOptions}
            onChange={(visibleTo) => onUpdate?.(message.id, { visibleTo })}
          />
        )}
      </div>

      <Input.TextArea
        value={draft}
        autoSize={{ minRows: 2, maxRows: 6 }}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            commit();
          }
        }}
      />
    </div>
  );
};

/**
 * 法官控制台：申报一览 → 裁决预览（逐条可编辑/禁用）→ 校验结果 → 发布。
 */
export function JudgeConsole(props: JudgeConsoleProps): React.ReactElement {
  const {
    roundIndex,
    phase,
    declarations,
    preview,
    validation,
    degradedLevel,
    onUpdateMessage,
    onPublish,
    onRegenerate,
    busy,
  } = props;

  const stats = useMemo(() => summarizePreview(preview), [preview]);
  const roleOptions = useMemo(
    () => declarations.map((card) => ({ label: card.roleName, value: card.roleId })),
    [declarations],
  );

  const degradedTag =
    degradedLevel === 'partial' ? (
      <Tag color="orange">部分采纳</Tag>
    ) : degradedLevel === 'full' ? (
      <Tag color="red">全文降级</Tag>
    ) : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '4px 2px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Text strong>
          第 {roundIndex} 轮 · {PHASE_LABELS[phase]}
        </Text>
        {degradedTag}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Text type="secondary" style={{ fontSize: 12, letterSpacing: '0.04em' }}>
          本轮申报
        </Text>
        {declarations.length === 0 ? (
          <Empty description="本轮还没有申报" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          declarations.map((card) => {
            const status = getDeclarationStatus(card);
            const missing = card.absent === true || card.content === null;
            return (
              <Card size="small" key={card.roleId} title={card.roleName} extra={<Tag color={status.color}>{status.text}</Tag>}>
                <div
                  style={{
                    fontSize: 13,
                    lineHeight: 1.6,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    color: missing ? MUTED_COLOR : undefined,
                  }}
                >
                  {missing ? '本轮未申报' : card.content === '' ? '（空申报）' : card.content}
                </div>
                {typeof card.tokens === 'number' && (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {card.tokens} tokens
                  </Text>
                )}
              </Card>
            );
          })
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text type="secondary" style={{ fontSize: 12, letterSpacing: '0.04em' }}>
            裁决预览
          </Text>
          <Text type="secondary" style={{ fontSize: 12 }}>
            共 {stats.total} 条 · 公开 {stats.publicCount} · 隐藏 {stats.hiddenCount} · 禁用{' '}
            {stats.disabledCount}
          </Text>
        </div>

        {preview === null ? (
          <Empty description="尚未生成裁决" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : preview.length === 0 ? (
          <Empty description="裁决没有可发布内容" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          preview.map((message) => (
            <PreviewEditor
              key={message.id}
              message={message}
              roleOptions={roleOptions}
              onUpdate={onUpdateMessage}
            />
          ))
        )}
      </div>

      {validation !== null && !validation.accepted && (
        <Alert type="error" showIcon message="裁决不可用，需重新生成" />
      )}

      {validation !== null && validation.rejected.length > 0 && (
        <Collapse
          size="small"
          items={[
            {
              key: 'rejected',
              label: `校验被拒条目 ${validation.rejected.length} 条`,
              children: (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, lineHeight: 1.7 }}>
                  {validation.rejected.map((item) => (
                    <li key={`${item.path}-${item.reason}`}>
                      <Text code>{item.path}</Text>
                      <span style={{ marginLeft: 6 }}>{item.reason}</span>
                    </li>
                  ))}
                </ul>
              ),
            },
          ]}
        />
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Button onClick={() => onRegenerate?.()} disabled={busy === true}>
          重新裁决
        </Button>
        <Button type="primary" onClick={() => onPublish?.()} disabled={preview === null || busy === true} loading={busy === true}>
          发布
        </Button>
      </div>
    </div>
  );
}

export default JudgeConsole;
