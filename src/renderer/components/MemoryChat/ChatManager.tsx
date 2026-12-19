/**
 * 角色卡聊天记录管理组件
 * 以列表视图展示角色卡聊天记录，支持编辑、向量化和删除操作。
 * 记忆表格已下线，本页仅保留聊天记录文件管理与向量化。
 */

import React, { useState, useEffect, useCallback } from 'react';
import { LRUCache } from 'lru-cache';
import { Button, Input, Space, message, Tag, Typography, Spin, Empty, Popconfirm, Table } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../Common/AppModal';
import {
  ThunderboltOutlined,
  DeleteOutlined,
  ReloadOutlined,
  EditOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { CharacterChatRecord } from '../../types/memory';
import '../../styles/shared/MemoryChatManager.css';

const { Title } = Typography;
const { TextArea } = Input;

// 缩略图缓存（LRU 容器，max:100，防止长会话场景下无界增长）
const thumbnailCache = new LRUCache<string, string>({ max: 100 });
const thumbnailErrorCache = new LRUCache<string, boolean>({ max: 100 });

// 角色卡缩略图组件
const CharacterThumbnail: React.FC<{ thumbnailPath: string | null; name: string }> = ({ thumbnailPath, name }) => {
  const [imageSrc, setImageSrc] = useState<string | null>(thumbnailPath ? thumbnailCache.get(thumbnailPath) || null : null);
  const [loading, setLoading] = useState(thumbnailPath ? !thumbnailCache.has(thumbnailPath) : false);
  const [error, setError] = useState(thumbnailPath ? thumbnailErrorCache.get(thumbnailPath) || false : true);

  useEffect(() => {
    if (!thumbnailPath) {
      setError(true);
      return;
    }

    if (thumbnailCache.has(thumbnailPath)) {
      setImageSrc(thumbnailCache.get(thumbnailPath) || null);
      setLoading(false);
      setError(thumbnailErrorCache.get(thumbnailPath) || false);
      return;
    }

    let cancelled = false;
    let retryTimer: NodeJS.Timeout | null = null;
    let timeoutTimer: NodeJS.Timeout | null = null;

    const load = async (retryCount: number = 0) => {
      setLoading(true);
      setError(false);

      if (timeoutTimer) clearTimeout(timeoutTimer);
      timeoutTimer = setTimeout(() => {
        if (!cancelled && !thumbnailCache.has(thumbnailPath)) {
          setLoading(false);
          setError(true);
          thumbnailErrorCache.set(thumbnailPath, true);
        }
      }, 5000);

      try {
        const result = await window.electronAPI.file.readAsBase64(thumbnailPath);
        if (!cancelled) {
          if (result && result.success && result.data) {
            if (timeoutTimer) clearTimeout(timeoutTimer);
            thumbnailCache.set(thumbnailPath, result.data);
            setImageSrc(result.data);
            setLoading(false);
            setError(false);
            thumbnailErrorCache.set(thumbnailPath, false);
          } else if (retryCount < 2) {
            if (timeoutTimer) clearTimeout(timeoutTimer);
            retryTimer = setTimeout(() => load(retryCount + 1), 500);
          } else {
            if (timeoutTimer) clearTimeout(timeoutTimer);
            setLoading(false);
            setError(true);
            thumbnailErrorCache.set(thumbnailPath, true);
          }
        }
      } catch {
        if (!cancelled) {
          if (retryCount < 2) {
            if (timeoutTimer) clearTimeout(timeoutTimer);
            retryTimer = setTimeout(() => load(retryCount + 1), 500);
          } else {
            if (timeoutTimer) clearTimeout(timeoutTimer);
            setLoading(false);
            setError(true);
            thumbnailErrorCache.set(thumbnailPath, true);
          }
        }
      }
    };

    load();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
    };
  }, [thumbnailPath]);

  if (loading) {
    return (
      <div style={{
        width: 64,
        height: 64,
        borderRadius: '50%',
        background: 'rgba(255,255,255,0.06)',
        border: '2px solid rgba(255,255,255,0.08)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
      }}>
        <ReloadOutlined style={{ fontSize: 20, color: '#888' }} spin />
      </div>
    );
  }

  if (error || !imageSrc) {
    return (
      <div style={{
        width: 64,
        height: 64,
        borderRadius: '50%',
        background: 'linear-gradient(135deg, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0.02) 100%)',
        border: '2px solid rgba(255,255,255,0.08)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
      }}>
        <UserOutlined style={{ fontSize: 28, color: '#666' }} />
      </div>
    );
  }

  return (
    <div style={{
      width: 64,
      height: 64,
      borderRadius: '50%',
      overflow: 'hidden',
      border: '2px solid rgba(255,255,255,0.12)',
      flexShrink: 0,
      boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
    }}>
      <img
        src={imageSrc}
        alt={name}
        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
      />
    </div>
  );
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

const ChatManager: React.FC = () => {
  const [records, setRecords] = useState<CharacterChatRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [currentRecord, setCurrentRecord] = useState<CharacterChatRecord | null>(null);

  const [editModalVisible, setEditModalVisible] = useState(false);
  const [editContent, setEditContent] = useState('');
  const [editLoading, setEditLoading] = useState(false);
  const [editSaving, setEditSaving] = useState(false);

  const [vectorizingRecord, setVectorizingRecord] = useState<string | null>(null);
  const [deletingRecord, setDeletingRecord] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState(10);

  const loadCharacterChatRecords = useCallback(async () => {
    setLoading(true);
    try {
      const data = await window.electronAPI.memory.getCharacterChatRecords();

      const recordsWithThumbnails = await Promise.all(
        data.map(async (record: CharacterChatRecord) => {
          try {
            const thumbnailPath = await window.electronAPI.memory.getCharacterThumbnail(record.characterCardName);
            return { ...record, thumbnailPath };
          } catch {
            return { ...record, thumbnailPath: null };
          }
        })
      );

      setRecords(recordsWithThumbnails);
    } catch (error) {
      console.error('加载角色卡聊天记录失败:', error);
      message.error('加载角色卡聊天记录失败');
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCharacterChatRecords();
  }, [loadCharacterChatRecords]);

  const handleOpenEdit = async (record: CharacterChatRecord) => {
    setCurrentRecord(record);
    setEditModalVisible(true);
    setEditLoading(true);
    try {
      const data = await window.electronAPI.memory.getCharacterChatRecord(record.fileName);
      setEditContent(JSON.stringify(data, null, 2));
    } catch (error) {
      message.error('加载聊天记录内容失败');
      setEditContent('');
    } finally {
      setEditLoading(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!currentRecord) return;
    setEditSaving(true);
    try {
      const result = await window.electronAPI.memory.saveCharacterChatRecord(currentRecord.fileName, editContent);
      if (result.success) {
        message.success('保存成功');
        setEditModalVisible(false);
        loadCharacterChatRecords();
      } else {
        message.error('保存失败: ' + (result.error || '未知错误'));
      }
    } catch (error) {
      message.error('保存失败: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setEditSaving(false);
    }
  };

  const handleVectorize = async (record: CharacterChatRecord) => {
    setVectorizingRecord(record.fileName);
    try {
      const result = await window.electronAPI.memory.vectorizeCharacterChat(record.fileName);
      if (result.success) {
        message.success(`向量化成功${result.messagesVectorized !== undefined ? `（${result.messagesVectorized} 条消息）` : ''}`);
      } else {
        message.error('向量化失败: ' + (result.error || '未知错误'));
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      message.error('向量化失败: ' + errMsg);
    } finally {
      setVectorizingRecord(null);
    }
  };

  const handleDelete = async (record: CharacterChatRecord) => {
    setDeletingRecord(record.fileName);
    try {
      const result = await window.electronAPI.memory.deleteCharacterChatRecord(record.fileName, record.characterCardName);
      if (result.success) {
        message.success('删除成功');
        loadCharacterChatRecords();
      } else {
        message.error('删除失败: ' + (result.error || '未知错误'));
      }
    } catch (error) {
      message.error('删除失败: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setDeletingRecord(null);
    }
  };

  const columns = [
    {
      title: '角色卡',
      dataIndex: 'characterCardName',
      key: 'characterCardName',
      width: 160,
      ellipsis: true,
      render: (text: string, record: CharacterChatRecord) => (
        <Space>
          <CharacterThumbnail
            thumbnailPath={record.thumbnailPath ?? null}
            name={text || record.fileName}
          />
          <span style={{ fontWeight: 500 }}>{text || record.fileName}</span>
        </Space>
      )
    },
    {
      title: '文件名',
      dataIndex: 'fileName',
      key: 'fileName',
      width: 140,
      ellipsis: true
    },
    {
      title: '大小',
      dataIndex: 'fileSize',
      key: 'fileSize',
      width: 80,
      render: (bytes: number) => formatFileSize(bytes)
    },
    {
      title: '消息',
      dataIndex: 'messageCount',
      key: 'messageCount',
      width: 70,
      render: (count: number) => <Tag>{count} 条</Tag>
    },
    {
      title: '更新时间',
      dataIndex: 'lastModified',
      key: 'lastModified',
      width: 160,
      render: (text: string) => new Date(text).toLocaleString('zh-CN')
    },
    {
      title: '操作',
      key: 'action',
      width: 220,
      fixed: 'right' as const,
      render: (_: any, record: CharacterChatRecord) => (
        <Space size="small">
          <Button
            type="link"
            size="small"
            icon={<EditOutlined />}
            onClick={() => handleOpenEdit(record)}
          >
            编辑
          </Button>
          <Button
            type="link"
            size="small"
            icon={<ThunderboltOutlined />}
            loading={vectorizingRecord === record.fileName}
            onClick={() => handleVectorize(record)}
          >
            向量化
          </Button>
          <Popconfirm
            title="确定要删除该聊天记录吗？此操作不可恢复"
            onConfirm={() => handleDelete(record)}
            okText="确定"
            cancelText="取消"
          >
            <Button
              type="link"
              size="small"
              danger
              icon={<DeleteOutlined />}
              loading={deletingRecord === record.fileName}
            >
              删除
            </Button>
          </Popconfirm>
        </Space>
      )
    }
  ];

  return (
    <div className="chat-record-manager">
      <div className="chat-record-header">
        <Title level={4}>角色卡聊天记录</Title>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={loadCharacterChatRecords}>刷新</Button>
          <span>共 {records.length} 条记录</span>
        </Space>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: 40 }}>
          <Spin size="large" />
        </div>
      ) : records.length === 0 ? (
        <Empty description="暂无聊天记录" />
      ) : (
        <Table
          className="chat-record-table"
          columns={columns}
          dataSource={records}
          rowKey="filePath"
          virtual
          scroll={{ y: 500 }}
          pagination={{ pageSize, showSizeChanger: true, showTotal: (total) => `共 ${total} 条记录`, onChange: (_page, size) => { setPageSize(size); } }}
        />
      )}

      <Modal
        title="编辑聊天记录"
        open={editModalVisible}
        onCancel={() => setEditModalVisible(false)}
        onOk={handleSaveEdit}
        okText="保存"
        cancelText="取消"
        width={800}
        confirmLoading={editSaving}
      >
        {editLoading ? (
          <div style={{ textAlign: 'center', padding: 40 }}>
            <Spin tip="加载中..." />
          </div>
        ) : (
          <TextArea
            rows={18}
            value={editContent}
            onChange={(e) => setEditContent(e.target.value)}
            style={{ fontFamily: 'monospace' }}
          />
        )}
      </Modal>
    </div>
  );
};

export default ChatManager;
