import React, { useMemo, useState } from 'react';
import { Empty, Segmented, Tag, Typography } from 'antd';
import type { GroupChatMessage, GroupChatSession } from '../../../../../shared/types/groupChat.types';
import './TrpgPanels.css';

const { Text } = Typography;

interface TrpgJudgePanelProps {
  session: GroupChatSession;
}

interface RoundGroup {
  roundIndex: number;
  messages: GroupChatMessage[];
}

function visibilityTag(message: GroupChatMessage, session: GroupChatSession): React.ReactNode {
  if (message.visibility === 'judge' || message.visibility === 'private') {
    return <Tag color="gold">仅法官</Tag>;
  }
  if (message.visibility === 'directed') {
    const names = (message.visibleTo || [])
      .map((roleId) => {
        const role = session.cast.find((item) => item.id === roleId);
        return role?.displayName || role?.characterCardName || roleId;
      })
      .join('、');
    return <Tag color="blue">定向 → {names || '未知'}</Tag>;
  }
  return <Tag color="green">公开</Tag>;
}

function isJudgementMessage(message: GroupChatMessage): boolean {
  return (message.actionKind === 'judge' && message.phase === 'publication') || message.visibility === 'judge';
}

/** 法官日志：公开旁白 / 定向分发 / 隐藏笔记 / 行动结果 / 状态判定 */
const TrpgJudgePanel: React.FC<TrpgJudgePanelProps> = ({ session }) => {
  const [scope, setScope] = useState<'current' | 'all'>('current');
  const currentRound = session.runtime.roundIndex || 1;

  const groups = useMemo<RoundGroup[]>(() => {
    const byRound = new Map<number, GroupChatMessage[]>();
    for (const message of session.messages) {
      if (!isJudgementMessage(message)) continue;
      const round = message.roundIndex ?? currentRound;
      if (scope === 'current' && round !== currentRound) continue;
      const list = byRound.get(round) || [];
      list.push(message);
      byRound.set(round, list);
    }
    return [...byRound.entries()]
      .map(([roundIndex, messages]) => ({ roundIndex, messages }))
      .sort((a, b) => b.roundIndex - a.roundIndex);
  }, [session.messages, scope, currentRound]);

  return (
    <div className="trpg-judge-panel">
      <div className="trpg-panel-toolbar">
        <Segmented
          size="small"
          value={scope}
          onChange={(value) => setScope(value as 'current' | 'all')}
          options={[
            { label: '本轮裁决', value: 'current' },
            { label: '全部日志', value: 'all' },
          ]}
        />
        <Text type="secondary">仅你（用户）与法官可见</Text>
      </div>

      {groups.length === 0 ? (
        <Empty description="本轮还没有法官裁决" image={Empty.PRESENTED_IMAGE_SIMPLE} />
      ) : (
        groups.map((group) => (
          <div key={group.roundIndex} className="trpg-judge-round">
            <div className="trpg-judge-round-title">第 {group.roundIndex} 轮</div>
            {group.messages.map((message) => (
              <div
                key={message.id}
                className={`trpg-judge-entry${
                  message.visibility === 'public' ? ' is-public' : ' is-hidden'
                }`}
              >
                <div className="trpg-judge-entry-head">
                  {visibilityTag(message, session)}
                  {message.phase && <Tag>{message.phase === 'publication' ? '发布' : '裁决'}</Tag>}
                </div>
                <div className="trpg-judge-entry-content">{message.content}</div>
              </div>
            ))}
          </div>
        ))
      )}
    </div>
  );
};

export default TrpgJudgePanel;
