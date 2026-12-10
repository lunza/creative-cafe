import React, { useEffect } from 'react';
import { Spin } from 'antd';
import { useGroupChatSessionStore } from './stores/useGroupChatSessionStore';
import { useGroupChatUIStore } from './stores/useGroupChatUIStore';
import { GroupChatSessionList } from './components/GroupChatSessionList';
import { GroupChatWorkspace } from './components/GroupChatWorkspace';
import './GroupChatMode.css';

/**
 * 群聊模式入口：会话列表 ↔ 工作区路由。
 * Spec: add-group-chat-mode / Task 4.1
 */

export const GroupChatEntry: React.FC = () => {
  const current = useGroupChatSessionStore((state) => state.current);
  const loading = useGroupChatSessionStore((state) => state.loading);
  const loadList = useGroupChatSessionStore((state) => state.loadList);
  const resetUI = useGroupChatUIStore((state) => state.reset);

  useEffect(() => {
    void loadList();
    return () => {
      resetUI();
    };
  }, [loadList, resetUI]);

  if (loading && !current) {
    return (
      <div className="gc-entry-loading">
        <Spin tip="加载群聊列表…" />
      </div>
    );
  }

  return (
    <div className="gc-entry">
      {current ? <GroupChatWorkspace /> : <GroupChatSessionList />}
    </div>
  );
};

export default GroupChatEntry;
