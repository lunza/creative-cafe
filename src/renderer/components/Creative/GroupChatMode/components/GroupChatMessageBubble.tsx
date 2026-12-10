import React from 'react';
import { Collapse, Spin, Tag } from 'antd';
import { PictureOutlined } from '@ant-design/icons';
import type { GroupChatMessage, GroupChatRole } from '../../../../../shared/types/groupChat.types';

/**
 * 单条群聊消息气泡。
 * Spec: add-group-chat-mode / Task 4.4
 */

export interface GroupChatMessageBubbleProps {
  message: GroupChatMessage;
  role?: GroupChatRole;
  showAvatar: boolean;
  showSpeakerName: boolean;
  align: 'left' | 'right' | 'center';
  /** 跑团模式下展示可见性 / 行动类型徽标 */
  trpgEnabled?: boolean;
  /** 席位 id → 展示名（用于定向消息解析目标角色） */
  roleNames?: Record<string, string>;
  onGenerateImage?: (message: GroupChatMessage) => void;
  generatingImage?: boolean;
}

export const GroupChatMessageBubble: React.FC<GroupChatMessageBubbleProps> = ({
  message,
  role,
  showAvatar,
  showSpeakerName,
  align,
  trpgEnabled,
  roleNames,
  onGenerateImage,
  generatingImage,
}) => {
  const isUser = message.speakerId === 'user';
  const isJudge = role?.kind === 'judge';
  const color = role?.color || (isUser ? 'var(--gc-user-color, #64748b)' : '#6366f1');
  const displayName = message.speakerName || role?.displayName || '未知角色';
  const initial = displayName.slice(0, 1).toUpperCase();
  const hasReasoning = !!message.reasoning?.trim();
  const image = message.image;

  const badges: Array<{ key: string; text: string; className: string }> = [];
  if (trpgEnabled) {
    if (message.visibility === 'judge') {
      badges.push({ key: 'visibility', text: '仅法官', className: 'gc-msg-badge-judge' });
    } else if (message.visibility === 'directed') {
      const targets = (message.visibleTo || []).map((id) => roleNames?.[id] || id).filter(Boolean);
      badges.push({
        key: 'visibility',
        text: `定向→${targets.length > 0 ? targets.join('、') : '指定角色'}`,
        className: 'gc-msg-badge-directed',
      });
    } else if (message.visibility === 'private') {
      badges.push({ key: 'visibility', text: '私密', className: 'gc-msg-badge-private' });
    }
    if (message.actionKind === 'declare') {
      badges.push({ key: 'action', text: '申报', className: 'gc-msg-badge-action' });
    } else if (message.actionKind === 'judge') {
      badges.push({ key: 'action', text: '裁决', className: 'gc-msg-badge-judge-action' });
    }
  }

  return (
    <div className={`gc-message-row gc-message-${align}`}>
      {showAvatar && align !== 'center' && (
        <div
          className={`gc-message-avatar${isJudge ? ' gc-message-avatar-judge' : ''}`}
          style={{ borderColor: color }}
        >
          {role?.avatarDataUrl ? (
            <img src={role.avatarDataUrl} alt={displayName} />
          ) : (
            <span style={{ color }}>{initial}</span>
          )}
        </div>
      )}

      <div
        className={`gc-message-bubble${isUser ? ' gc-message-bubble-user' : ''}${
          isJudge ? ' gc-message-bubble-judge' : ''
        }`}
        style={{ borderColor: `${color}55` }}
      >
        {(showSpeakerName || badges.length > 0) && (
          <div className="gc-message-meta">
            {showSpeakerName && (
              <span className="gc-message-speaker" style={{ color }}>
                {displayName}
              </span>
            )}
            {badges.map((badge) => (
              <span key={badge.key} className={`gc-msg-badge ${badge.className}`}>
                {badge.text}
              </span>
            ))}
            {message.status === 'interrupted' && <Tag color="orange">已中断</Tag>}
            {message.status === 'error' && <Tag color="red">生成失败</Tag>}
            {message.status === 'sending' && <Tag color="processing">生成中</Tag>}
          </div>
        )}

        {hasReasoning && (
          <Collapse
            ghost
            size="small"
            className="gc-message-reasoning"
            items={[
              {
                key: 'reasoning',
                label: '思考过程',
                children: <pre className="gc-reasoning-text">{message.reasoning}</pre>,
              },
            ]}
          />
        )}

        <div className="gc-message-content">
          {message.content || (message.status === 'sending' ? <span className="gc-typing">正在输入…</span> : '')}
        </div>

        {image && (
          <div className="gc-message-image">
            {image.status === 'generating' ? (
              <div className="gc-image-placeholder">
                <Spin size="small" />
                <span>正在生成配图…</span>
              </div>
            ) : image.status === 'error' ? (
              <div className="gc-image-placeholder gc-image-error">{image.errorMessage || '图片生成失败'}</div>
            ) : image.dataUrl ? (
              <img src={image.dataUrl} alt="群聊配图" />
            ) : null}
          </div>
        )}

        {onGenerateImage && !isUser && message.status === 'sent' && !image && (
          <button
            type="button"
            className="gc-message-image-btn"
            onClick={() => onGenerateImage(message)}
            disabled={generatingImage}
          >
            <PictureOutlined /> 生成配图
          </button>
        )}
      </div>
    </div>
  );
};
