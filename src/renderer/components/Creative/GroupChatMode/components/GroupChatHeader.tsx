import React from 'react';
import { Button, Tag, Tooltip } from 'antd';
import { ArrowLeftOutlined, SettingOutlined, UnorderedListOutlined } from '@ant-design/icons';
import type { GroupChatSession } from '../../../../../shared/types/groupChat.types';
import { findJudgeRole } from '../../../../../shared/types/groupChat.types';

/**
 * 会话顶栏：标题 / 角色头像条 / 状态 / 轮次 / 大纲进度。
 * Spec: add-group-chat-mode / Task 4.3
 */

const STATUS_LABEL: Record<GroupChatSession['runtime']['status'], { text: string; color: string }> = {
  idle: { text: '待机', color: 'default' },
  running: { text: '自动推进中', color: 'processing' },
  paused: { text: '已暂停', color: 'warning' },
  waiting_user: { text: '等待用户', color: 'cyan' },
  error: { text: '异常', color: 'error' },
};

const TRPG_PHASE_LABEL: Record<NonNullable<GroupChatSession['runtime']['trpgPhase']>, string> = {
  declaration: '申报',
  adjudication: '裁决',
  publication: '发布',
};

export interface GroupChatHeaderProps {
  session: GroupChatSession;
  onBack: () => void;
  onOpenConfig: () => void;
  onOpenOutline: () => void;
}

export const GroupChatHeader: React.FC<GroupChatHeaderProps> = ({
  session,
  onBack,
  onOpenConfig,
  onOpenOutline,
}) => {
  const status = STATUS_LABEL[session.runtime.status] || STATUS_LABEL.idle;
  const outline = session.outline;
  const activeNode = outline.nodes.find((node) => node.status === 'active' || node.status === 'pending');
  const doneCount = outline.nodes.filter((node) => node.status === 'done').length;
  const trpgEnabled = !!session.config.trpg?.enabled;
  const judge = trpgEnabled ? findJudgeRole(session) : undefined;
  const players = session.cast.filter((role) => role.kind !== 'judge');
  const enabledPlayers = players.filter((role) => role.enabled);
  const round = session.runtime.roundIndex ?? 1;
  const phaseLabel = TRPG_PHASE_LABEL[session.runtime.trpgPhase || 'declaration'];

  return (
    <div className="gc-header">
      <Button type="text" icon={<ArrowLeftOutlined />} onClick={onBack} className="gc-header-back">
        返回
      </Button>

      <div className="gc-header-title">
        <h2>{session.title}</h2>
        <div className="gc-header-sub">
          <Tag color={status.color}>{status.text}</Tag>
          {trpgEnabled ? (
            <>
              <Tag color="gold">{`${judge?.displayName || session.config.trpg.judgeName} · 法官`}</Tag>
              <span>{`第 ${round} 轮 · ${phaseLabel}`}</span>
              <span>{`玩家 ${enabledPlayers.length} 人`}</span>
            </>
          ) : (
            <span>累计 {session.runtime.turnCount} 轮</span>
          )}
          <span>
            {outline.enabled
              ? `大纲：${doneCount}/${outline.nodes.length}${activeNode ? ` · 当前「${activeNode.title}」` : ''}`
              : '大纲：未启用（自由演进）'}
          </span>
        </div>
      </div>

      <div className="gc-header-cast">
        {judge && (
          <Tooltip title={`法官 · ${judge.displayName}`}>
            <div
              className="gc-header-avatar gc-header-avatar-judge"
              style={{ borderColor: judge.color }}
            >
              {judge.avatarDataUrl ? (
                <img src={judge.avatarDataUrl} alt={judge.displayName} />
              ) : (
                <span style={{ color: judge.color }}>{judge.displayName.slice(0, 1)}</span>
              )}
            </div>
          </Tooltip>
        )}
        {enabledPlayers
          .map((role) => (
            <Tooltip key={role.id} title={`${role.displayName}${role.id === session.runtime.lastSpeakerId ? '（上一位发言）' : ''}`}>
              <div className="gc-header-avatar" style={{ borderColor: role.color }}>
                {role.avatarDataUrl ? (
                  <img src={role.avatarDataUrl} alt={role.displayName} />
                ) : (
                  <span style={{ color: role.color }}>{role.displayName.slice(0, 1)}</span>
                )}
              </div>
            </Tooltip>
          ))}
      </div>

      <div className="gc-header-actions">
        <Button icon={<UnorderedListOutlined />} onClick={onOpenOutline}>
          大纲
        </Button>
        <Button icon={<SettingOutlined />} onClick={onOpenConfig}>
          配置
        </Button>
      </div>
    </div>
  );
};
