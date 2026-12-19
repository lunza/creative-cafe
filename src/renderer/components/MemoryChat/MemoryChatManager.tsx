/**
 * 记忆中心（原「记忆管理」页）
 *
 * 统一承载：
 *  - 叙事记忆（主轨道）：按角色卡查看 / 管理事件时间线、事实档案、摘要与注入预览
 *  - 角色卡聊天记录：聊天记录文件管理与向量化
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Tabs, message } from 'antd';
import {
  DatabaseOutlined,
  CommentOutlined
} from '@ant-design/icons';
import ChatManager from './ChatManager';
import NarrativeMemoryPanel from './NarrativeMemoryPanel';
import { StoragePathDisplay } from '../Common/StoragePathDisplay';
import { useUIStore } from '../../stores/uiStore';
import '../../styles/list-common.css';
import '../../styles/shared/MemoryChatManager.css';

const MemoryChatManager: React.FC = () => {
  const [activeTab, setActiveTab] = useState('narrative');
  const [memoryDir, setMemoryDir] = useState<string>('');
  const appTheme = useUIStore(s => s.theme);

  useEffect(() => {
    loadMemoryDir();
  }, []);

  const loadMemoryDir = useCallback(async () => {
    try {
      const dir = await window.electronAPI.memory.getMemoryDirectory();
      setMemoryDir(dir);
    } catch (error) {
      console.error('Failed to load memory directory:', error);
    }
  }, []);

  const handleOpenFolder = async () => {
    try {
      if (!memoryDir) return;
      await window.electronAPI.file.openFolder(memoryDir);
    } catch (error) {
      message.error('打开文件夹失败');
    }
  };

  const handleCopyPath = async () => {
    try {
      if (!memoryDir) return;
      await navigator.clipboard.writeText(memoryDir);
      message.success('路径已复制到剪贴板');
    } catch (error) {
      message.error('复制路径失败');
    }
  };

  const tabItems = [
    {
      key: 'narrative',
      label: '叙事记忆',
      icon: <DatabaseOutlined />,
      children: <NarrativeMemoryPanel />
    },
    {
      key: 'chats',
      label: '聊天记录',
      icon: <CommentOutlined />,
      children: <ChatManager />
    }
  ];

  return (
    <div className={`memory-chat-manager-container list-container ${appTheme === 'dark' ? 'dark' : ''}`}>
      <h2>记忆中心</h2>
      {memoryDir && (
        <StoragePathDisplay
          label="存储路径"
          path={memoryDir}
          onOpenFolder={handleOpenFolder}
          onCopyPath={handleCopyPath}
        />
      )}
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={tabItems}
        type="card"
      />
    </div>
  );
};

export default MemoryChatManager;
