import React, { useMemo, useState } from 'react';
import { Button, Empty, Popconfirm, Spin, Tooltip } from 'antd';
import { DeleteOutlined, PlusOutlined, TeamOutlined } from '@ant-design/icons';
import type { GroupChatSessionSummary } from '../../../../../shared/types/groupChat.types';
import { useGroupChatSessionStore } from '../stores/useGroupChatSessionStore';
import { GroupChatNewSessionWizard } from './GroupChatNewSessionWizard';

/**
 * 群聊会话列表（入口首页）。
 * Spec: add-group-chat-mode / Task 4.2
 */

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const AvatarStack: React.FC<{ summary: GroupChatSessionSummary }> = ({ summary }) => {
  const avatars = summary.avatarDataUrls.slice(0, 4);
  if (avatars.length === 0) {
    return (
      <div className="gc-session-avatar-fallback">
        <TeamOutlined />
      </div>
    );
  }
  return (
    <div className="gc-avatar-stack">
      {avatars.map((url, index) => (
        <img key={`${summary.id}-${index}`} src={url} alt="" className="gc-avatar-stack-item" />
      ))}
    </div>
  );
};

export const GroupChatSessionList: React.FC = () => {
  const sessions = useGroupChatSessionStore((state) => state.sessions);
  const loading = useGroupChatSessionStore((state) => state.loading);
  const error = useGroupChatSessionStore((state) => state.error);
  const openSession = useGroupChatSessionStore((state) => state.openSession);
  const deleteSession = useGroupChatSessionStore((state) => state.deleteSession);
  const [wizardOpen, setWizardOpen] = useState(false);

  const sorted = useMemo(() => [...sessions].sort((a, b) => b.updatedAt - a.updatedAt), [sessions]);

  return (
    <div className="gc-session-list">
      <div className="gc-session-list-head">
        <div>
          <h3>群聊会话</h3>
          <p>多个角色按逻辑时序自主推进对话，也支持你随时介入。</p>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setWizardOpen(true)}>
          新建群聊
        </Button>
      </div>

      {error && <div className="gc-inline-error">{error}</div>}

      {loading && sorted.length === 0 ? (
        <div className="gc-session-loading">
          <Spin />
        </div>
      ) : sorted.length === 0 ? (
        <Empty
          description="还没有群聊会话，点击「新建群聊」选择至少 2 个角色开始"
          image={Empty.PRESENTED_IMAGE_SIMPLE}
        />
      ) : (
        <div className="gc-session-grid">
          {sorted.map((summary) => (
            <div
              key={summary.id}
              className="gc-session-card"
              onClick={() => void openSession(summary.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void openSession(summary.id);
              }}
            >
              <AvatarStack summary={summary} />
              <div className="gc-session-card-body">
                <div className="gc-session-card-title">{summary.title}</div>
                <div className="gc-session-card-cast">{summary.castNames.join(' · ')}</div>
                {summary.lastMessagePreview && (
                  <div className="gc-session-card-preview">{summary.lastMessagePreview}</div>
                )}
                <div className="gc-session-card-meta">
                  <span>{summary.messageCount} 条消息</span>
                  <span>{formatTime(summary.updatedAt)}</span>
                </div>
              </div>
              <Tooltip title="删除会话">
                <Popconfirm
                  title="删除后不可恢复，确认删除该群聊？"
                  okText="删除"
                  cancelText="取消"
                  onConfirm={(event) => {
                    event?.stopPropagation();
                    void deleteSession(summary.id);
                  }}
                >
                  <button
                    type="button"
                    className="gc-session-delete"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <DeleteOutlined />
                  </button>
                </Popconfirm>
              </Tooltip>
            </div>
          ))}
        </div>
      )}

      <GroupChatNewSessionWizard open={wizardOpen} onClose={() => setWizardOpen(false)} />
    </div>
  );
};
