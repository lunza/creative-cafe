import React from 'react';
import { Segmented, Tooltip, message } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../../../Common/AppModal';
import type {
  GroupChatSession,
  GroupChatTrpgPhase,
} from '../../../../../shared/types/groupChat.types';
import type { ChatMode, ChatSessionV3 } from '../../../../../shared/types/chatMode.types';
import { migrateV2ToV3 } from '../../ChatModeCore/adapters/migrateV2ToV3';
import { buildModeSwitchedSession, useGroupChatSessionStore } from '../stores/useGroupChatSessionStore';

/**
 * 群聊模式开关：自由群聊 / 剧本 / 跑团三态切换，并展示当前轮次与阶段。
 * Spec: refactor-group-chat-to-trpg-mode / Task 4.1、redesign-trpg-optimal-architecture / Task 6.3.2
 */

const PHASE_LABEL: Record<GroupChatTrpgPhase, string> = {
  declaration: '申报',
  adjudication: '裁决',
  publication: '发布',
};

/** 三模式选项（与 `WorkspaceShell` 顶栏口径一致）。 */
const MODE_OPTIONS: Array<{ label: string; value: ChatMode }> = [
  { label: '自由群聊', value: 'free' },
  { label: '剧本', value: 'script' },
  { label: '跑团', value: 'trpg' },
];

const MODE_LABELS: Record<ChatMode, string> = {
  free: '自由群聊',
  script: '剧本模式',
  trpg: '跑团模式',
};

/** 会话是否已是 v3 结构（v2 需先迁移，`mode` 才有意义）。 */
function isV3Session(session: GroupChatSession): boolean {
  return (session as unknown as { schemaVersion?: number }).schemaVersion === 3;
}

/** 读取当前模式：v3 直接取 `mode`；v2 按 `config.trpg.enabled` 推导。 */
function resolveMode(session: GroupChatSession): ChatMode {
  if (isV3Session(session)) return (session as unknown as ChatSessionV3).mode;
  return session.config.trpg?.enabled ? 'trpg' : 'free';
}

/** v3 轮次阶段 → 中文（v2 用 `runtime.trpgPhase`，v3 用 `runtime.phase`）。 */
const V3_PHASE_LABEL: Partial<Record<ChatSessionV3['runtime']['phase'], string>> = {
  SETUP: '准备',
  ROUND_OPEN: '开轮',
  DECLARING: '申报',
  ADJUDICATING: '裁决',
  PUBLISHING: '发布',
  ROUND_CLOSE: '收尾',
  IDLE: '空闲',
};

function resolvePhaseLabel(session: GroupChatSession): string {
  const phase = (session as unknown as ChatSessionV3).runtime?.phase;
  return V3_PHASE_LABEL[phase] ?? PHASE_LABEL[session.runtime.trpgPhase || 'declaration'];
}

export interface GroupChatModeSwitchProps {
  session: GroupChatSession;
}

export const GroupChatModeSwitch: React.FC<GroupChatModeSwitchProps> = ({ session }) => {
  const patchSession = useGroupChatSessionStore((state) => state.patchSession);
  const mode = resolveMode(session);
  const round = session.runtime.roundIndex ?? 1;
  const phaseLabel = resolvePhaseLabel(session);
  const statusText = mode === 'trpg' ? `第 ${round} 轮 · ${phaseLabel}` : MODE_LABELS[mode];

  const applyMode = (next: ChatMode): void => {
    patchSession((current) => {
      // v2 会话先迁移为 v3，保证 mode / 消息信封 / 分模式配置可持续持久化
      const base = isV3Session(current)
        ? (current as unknown as ChatSessionV3)
        : migrateV2ToV3(current).session;
      if (!base) return current;
      return buildModeSwitchedSession(base, next) as unknown as GroupChatSession;
    });
    message.success(`已切换到${MODE_LABELS[next]}`);
  };

  const handleChange = (next: ChatMode): void => {
    if (next === mode) return;
    if (session.runtime.status !== 'running') {
      applyMode(next);
      return;
    }
    Modal.confirm({
      title: `切换到${MODE_LABELS[next]}？`,
      content: '当前正在进行的生成会被中止（在途请求将被作废），之后可按新模式重新开始。',
      okText: '仍要切换',
      cancelText: '取消',
      onOk: () => applyMode(next),
    });
  };

  return (
    <div className="gc-mode-switch">
      <span className="gc-mode-switch-label">会话模式</span>
      <Tooltip title="自由群聊无轮次；剧本按大纲推进；跑团由法官主持 申报 → 裁决 → 发布">
        <Segmented
          size="small"
          value={mode}
          options={MODE_OPTIONS}
          onChange={(value) => handleChange(value as ChatMode)}
        />
      </Tooltip>
      <span className={`gc-mode-switch-status${mode !== 'free' ? ' is-trpg' : ''}`}>{statusText}</span>
    </div>
  );
};
