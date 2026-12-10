import React, { useEffect, useMemo, useRef } from 'react';
import type { GroupChatMessage, GroupChatSession } from '../../../../../shared/types/groupChat.types';
import {
  buildReadingAreaVars,
  buildReadingTextVars,
  useReadingSettingsStore,
} from '../../../../stores/readingSettingsStore';
import { GroupChatMessageBubble } from './GroupChatMessageBubble';

/**
 * 群聊消息区：流式增量渲染 + 阅读排印 + 自动滚动。
 * Spec: add-group-chat-mode / Task 4.4 / 4.6
 */

export interface GroupChatMessageAreaProps {
  session: GroupChatSession;
  onGenerateImage?: (message: GroupChatMessage) => void;
  generatingImageMessageId?: string;
}

export const GroupChatMessageArea: React.FC<GroupChatMessageAreaProps> = ({
  session,
  onGenerateImage,
  generatingImageMessageId,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const readingSettings = useReadingSettingsStore();
  const reading = session.config.reading;
  const useGlobal = reading.useGlobalReading;

  const rolesById = useMemo(() => {
    const map = new Map<string, GroupChatSession['cast'][number]>();
    session.cast.forEach((role) => map.set(role.id, role));
    return map;
  }, [session.cast]);

  const roleNames = useMemo(() => {
    const map: Record<string, string> = {};
    session.cast.forEach((role) => {
      map[role.id] = role.displayName || role.characterCardName;
    });
    return map;
  }, [session.cast]);

  const trpgEnabled = !!session.config.trpg?.enabled;

  const lastMessage = session.messages[session.messages.length - 1];
  const scrollKey = `${session.messages.length}:${lastMessage?.content?.length || 0}`;

  useEffect(() => {
    if (!reading.autoScroll) return;
    const container = containerRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }, [scrollKey, reading.autoScroll]);

  const areaStyle = useGlobal ? buildReadingAreaVars(readingSettings) : undefined;
  const textStyle = useGlobal ? buildReadingTextVars(readingSettings) : undefined;

  return (
    <div className="gc-message-area" style={areaStyle}>
      {session.messages.length === 0 && (
        <div className="gc-message-empty">
          <p>群聊已就绪。</p>
          <p>点击「开始」让角色自主推进，或直接在下方输入发言介入。</p>
        </div>
      )}
      <div
        ref={containerRef}
        className={`gc-messages gc-align-${reading.bubbleAlign}`}
        style={textStyle}
      >
        {session.messages.map((message) => {
          const role = rolesById.get(message.speakerId);
          const align =
            reading.bubbleAlign === 'center'
              ? 'center'
              : reading.bubbleAlign === 'alternate'
                ? message.speakerId === 'user'
                  ? 'right'
                  : 'left'
                : message.speakerId === 'user'
                  ? 'right'
                  : 'left';
          return (
            <GroupChatMessageBubble
              key={message.id}
              message={message}
              role={role}
              showAvatar={reading.showAvatar}
              showSpeakerName={reading.showSpeakerName}
              align={align}
              trpgEnabled={trpgEnabled}
              roleNames={roleNames}
              onGenerateImage={onGenerateImage}
              generatingImage={generatingImageMessageId === message.id}
            />
          );
        })}
      </div>
    </div>
  );
};
