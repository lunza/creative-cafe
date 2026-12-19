import React, { useState } from 'react';
import { Button, Switch, Select } from 'antd';
import { EyeOutlined } from '@ant-design/icons';
import VectorizationPanel from './VectorizationPanel';
// [2026-12-04] 叙事记忆预览（只读查看当前已记录内容）
import NarrativeMemoryPreviewModal from './NarrativeMemoryPreviewModal';
// [2026-12-18] B-01：会话标识与对话链路同源（角色卡 ID 哈希）
import { deriveChatId } from '@shared/utils/chatIdentity';

export interface MemoryConfigTabProps {
  characterCardId: string;
  characterCardName?: string;
  boundKnowledgeBaseIds: string[];
  onBindKnowledgeBase: (documentId: string) => void;
  onUnbindKnowledgeBase: (documentId: string) => void;
  /** 叙事记忆自动记录开关（内部命名；持久化键仍为 memoryTableAutoOrganize） */
  memoryAutoRecord: boolean;
  // 记忆模式与写入档位（记忆表格已下线，仅 narrative / off）
  memoryMode?: 'narrative' | 'off';
  memoryWriteLevel?: 'lite' | 'structured';
  memoryCompactEveryTurns?: number;
  onMemoryModeChange?: (mode: 'narrative' | 'off') => void;
  onMemoryWriteLevelChange?: (level: 'lite' | 'structured') => void;
  onMemoryCompactEveryTurnsChange?: (turns: number) => void;
  onMemoryAutoRecordToggle: (enabled: boolean) => void;
}

const MemoryConfigTab: React.FC<MemoryConfigTabProps> = ({
  characterCardId,
  characterCardName,
  boundKnowledgeBaseIds,
  onBindKnowledgeBase,
  onUnbindKnowledgeBase,
  memoryAutoRecord,
  memoryMode,
  memoryWriteLevel,
  memoryCompactEveryTurns,
  onMemoryModeChange,
  onMemoryWriteLevelChange,
  onMemoryCompactEveryTurnsChange,
  onMemoryAutoRecordToggle,
}) => {
  // [2026-12-04] 叙事记忆预览弹窗
  const [narrativePreviewOpen, setNarrativePreviewOpen] = useState(false);

  return (
    <>
      <div>
        <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--config-panel-sub-title-color)', marginBottom: 8 }}>
          记忆模式
        </div>
        <Select
          size="small"
          style={{ width: '100%' }}
          value={memoryMode ?? 'off'}
          onChange={(v) => onMemoryModeChange?.(v)}
          options={[
            { value: 'narrative', label: '叙事记忆（推荐）' },
            { value: 'off', label: '关闭记忆' },
          ]}
        />
        <div style={{ fontSize: '12px', color: 'var(--config-panel-sub-text-color, #94a3b8)', marginTop: 4 }}>
          {memoryMode === 'narrative'
            ? '以第三人称剧情时间线 + 事实档案注入上下文：无表格索引，弱模型更稳定，长度受预算约束'
            : '关闭后不写入也不注入任何记忆'}
        </div>
        {memoryMode === 'narrative' && (
          <div style={{ marginTop: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <Switch size="small" checked={memoryAutoRecord} onChange={onMemoryAutoRecordToggle} />
              <span style={{ fontSize: 12 }}>自动记录记忆（每轮）</span>
            </div>
            {!memoryAutoRecord && (
              <div style={{ fontSize: 12, color: '#faad14', marginBottom: 8 }}>
                未开启时不会写入任何事件，预览里也会是空的
              </div>
            )}
            <div style={{ fontSize: '12px', color: 'var(--config-panel-sub-text-color, #94a3b8)', marginBottom: 4 }}>
              写入档位
            </div>
            <Select
              size="small"
              style={{ width: '100%' }}
              value={memoryWriteLevel ?? 'lite'}
              onChange={(v) => onMemoryWriteLevelChange?.(v)}
              options={[
                { value: 'lite', label: '精简：只记事件（适合小模型）' },
                { value: 'structured', label: '完整：事件 + 事实档案' },
              ]}
            />
            <div style={{ fontSize: '12px', color: 'var(--config-panel-sub-text-color, #94a3b8)', marginTop: 10, marginBottom: 4 }}>
              摘要间隔
            </div>
            <Select
              size="small"
              style={{ width: '100%' }}
              value={memoryCompactEveryTurns ?? 10}
              onChange={(v) => onMemoryCompactEveryTurnsChange?.(v)}
              options={[5, 10, 20, 50].map((n) => ({
                value: n,
                label: `每 ${n} 轮：把更早的事件压缩为摘要`,
              }))}
            />
            <div style={{ fontSize: 11, color: 'var(--config-panel-sub-text-color, #94a3b8)', marginTop: 4 }}>
              最近 N 轮保持逐条事件，更早的压成摘要以控制上下文长度
            </div>
            <Button
              size="small"
              type="link"
              icon={<EyeOutlined />}
              style={{ paddingLeft: 0, marginTop: 4 }}
              onClick={() => setNarrativePreviewOpen(true)}
            >
              预览当前记忆
            </Button>
          </div>
        )}
      </div>
      <div className="config-panel-divider" />
      <div>
        <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--config-panel-sub-title-color)', marginBottom: 8 }}>
          记忆与上下文增强
        </div>
        <VectorizationPanel
          characterCardId={characterCardId}
          boundKnowledgeBaseIds={boundKnowledgeBaseIds}
          onBindKnowledgeBase={onBindKnowledgeBase}
          onUnbindKnowledgeBase={onUnbindKnowledgeBase}
        />
        <div style={{ fontSize: '12px', color: 'var(--config-panel-sub-text-color, #94a3b8)', marginTop: 4 }}>
          从文档中检索相关知识注入上下文
        </div>
      </div>
      {/* 叙事记忆预览：只读查看当前事件 / 档案 / 摘要 / 真实注入文本 */}
      <NarrativeMemoryPreviewModal
        open={narrativePreviewOpen}
        onClose={() => setNarrativePreviewOpen(false)}
        chatId={deriveChatId(characterCardId, characterCardName)}
        autoOrganize={memoryAutoRecord}
      />
    </>
  );
};

export default MemoryConfigTab;
