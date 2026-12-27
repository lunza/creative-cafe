/**
 * 对话多会话管理弹窗（v2.10.0）。
 *
 * 列表展示该角色卡的全部会话（标题 / 消息数 / 最近摘要 / 更新时间），支持：
 * 切换、新建、重命名、删除。删除由主进程级联清理该会话的聊天记录、角色状态、
 * 状态版本与叙事记忆；默认会话（存量数据）不可删除。
 */
import React, { useState } from 'react';
import { Button, Input, Space, Tag, Tooltip, Typography } from 'antd';
import { PlusOutlined, EditOutlined, DeleteOutlined, SwapOutlined } from '@ant-design/icons';
import { AppModal as Modal } from '../../Common/AppModal';
import type { DialogueSessionMetaView } from '@shared/types/dialogueSession.types';

export interface DialogueSessionModalProps {
  open: boolean;
  onClose: () => void;
  sessions: DialogueSessionMetaView[];
  activeSessionId: string;
  onSwitch: (sessionId: string) => void | Promise<void>;
  onCreate: () => void | Promise<void>;
  onRename: (sessionId: string, title: string) => void | Promise<void>;
  onDelete: (sessionId: string) => void | Promise<void>;
}

function formatTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const DialogueSessionModal: React.FC<DialogueSessionModalProps> = ({
  open,
  onClose,
  sessions,
  activeSessionId,
  onSwitch,
  onCreate,
  onRename,
  onDelete,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const commitRename = async () => {
    const id = editingId;
    const title = editingTitle.trim();
    setEditingId(null);
    if (!id || !title) return;
    await onRename(id, title);
  };

  return (
    <Modal
      title="对话会话"
      open={open}
      onCancel={onClose}
      footer={null}
      width={620}
      destroyOnClose
    >
      <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          每个会话独立保存聊天记录、角色状态与叙事记忆，切换不会丢失内容。
        </Typography.Text>
        <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => void onCreate()}>
          新建会话
        </Button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 460, overflowY: 'auto' }}>
        {sessions.length === 0 && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>暂无会话</Typography.Text>
        )}
        {sessions.map(session => {
          const isActive = session.id === activeSessionId;
          const isEditing = editingId === session.id;
          const isDefault = session.id === 'default';
          return (
            <div
              key={session.id}
              style={{
                border: `1px solid ${isActive ? 'var(--accent-purple, #8b5cf6)' : 'var(--config-panel-card-border, rgba(255,255,255,0.12))'}`,
                borderRadius: 8,
                padding: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {isEditing ? (
                  <Input
                    size="small"
                    autoFocus
                    value={editingTitle}
                    onChange={(e) => setEditingTitle(e.target.value)}
                    onPressEnter={() => void commitRename()}
                    onBlur={() => void commitRename()}
                    maxLength={40}
                    style={{ width: 220 }}
                  />
                ) : (
                  <span style={{ fontWeight: 600 }}>{session.title || '未命名会话'}</span>
                )}
                {isActive && <Tag color="purple" style={{ margin: 0 }}>当前</Tag>}
                {isDefault && <Tag style={{ margin: 0 }}>默认</Tag>}
                <Space size={4} style={{ marginLeft: 'auto' }}>
                  {!isActive && (
                    <Tooltip title="切换到该会话">
                      <Button
                        size="small"
                        icon={<SwapOutlined />}
                        loading={busyId === session.id}
                        onClick={async () => {
                          setBusyId(session.id);
                          try { await onSwitch(session.id); } finally { setBusyId(null); }
                        }}
                      >
                        切换
                      </Button>
                    </Tooltip>
                  )}
                  <Tooltip title="重命名">
                    <Button
                      size="small"
                      icon={<EditOutlined />}
                      onClick={() => { setEditingId(session.id); setEditingTitle(session.title || ''); }}
                    />
                  </Tooltip>
                  <Tooltip title={isDefault ? '默认会话承载存量数据，不可删除' : '删除该会话及其聊天记录 / 状态 / 记忆'}>
                    <Button
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      disabled={isDefault}
                      onClick={() => {
                        Modal.confirm({
                          title: `删除会话「${session.title || '未命名会话'}」？`,
                          content: '该会话的聊天记录、角色状态、状态版本与叙事记忆都会一并删除，且无法恢复。',
                          okText: '删除',
                          okButtonProps: { danger: true },
                          cancelText: '取消',
                          onOk: async () => { await onDelete(session.id); },
                        });
                      }}
                    />
                  </Tooltip>
                </Space>
              </div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {session.messageCount} 条消息 · {formatTime(session.updatedAt)}
              </Typography.Text>
              {session.preview && (
                <Typography.Text type="secondary" style={{ fontSize: 12, opacity: 0.8 }} ellipsis>
                  {session.preview}
                </Typography.Text>
              )}
            </div>
          );
        })}
      </div>
    </Modal>
  );
};

export default DialogueSessionModal;
