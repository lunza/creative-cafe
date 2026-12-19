/**
 * 叙事记忆管理面板（记忆中心「叙事记忆」页签）
 *
 * [2026-12-16] 记忆双轨收口：把叙事记忆的查看与管理（事件编辑 / 删除、清空）
 * 从对话配置侧栏的只读预览弹窗收拢到统一的记忆中心页。
 *
 * [2026-12-18] B-01：chatId 约定与对话链路同源 —— 由所选角色卡路径（characterCardId）
 * 经 `deriveChatId` 派生，不再依赖角色显示名，因此无需先读卡解析名称。
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Empty, Space, Typography } from 'antd';
import { useDataStore } from '../../stores/dataStore';
import { deriveChatId } from '@shared/utils/chatIdentity';
// [2026-12-18] 角色卡允许重名：重名时在名称后追加文件名/父目录区分；v2.3.2 选择器带头像
import { buildCharacterSelectOptions } from '../../utils/characterSelectOptions';
import CharacterSelect from '../Character/CharacterSelect';
import NarrativeMemoryView from './NarrativeMemoryView';

const { Paragraph } = Typography;

const NarrativeMemoryPanel: React.FC = () => {
  const characters = useDataStore((s) => s.characters);
  const fetchCharacters = useDataStore((s) => s.fetchCharacters);
  const loading = useDataStore((s) => s.loading);

  const [selectedCardId, setSelectedCardId] = useState('');

  useEffect(() => {
    void fetchCharacters();
  }, [fetchCharacters]);

  // 重名角色卡自动追加文件名 / 父目录区分；value 仍为角色卡路径（唯一身份）
  const options = useMemo(() => buildCharacterSelectOptions(characters), [characters]);

  // 会话键直接由角色卡路径派生（与对话链路同源，无需读卡）
  const chatId = useMemo(() => (selectedCardId ? deriveChatId(selectedCardId) : ''), [selectedCardId]);
  const selectedLabel = useMemo(
    () => options.find((o) => o.value === selectedCardId)?.label || '',
    [options, selectedCardId],
  );

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Paragraph style={{ margin: 0, color: '#9ca3af', fontSize: 12 }}>
        叙事记忆以「第三人称事件时间线 + 事实档案 + 分层摘要」记录对话。
        记忆模式与「自动记录记忆（每轮）」在角色对话配置面板的「记忆」页签中设置。
      </Paragraph>
      <Space wrap>
        <span style={{ fontSize: 13 }}>角色卡：</span>
        <CharacterSelect
          characters={characters}
          value={selectedCardId}
          onChange={(val) => setSelectedCardId(val || '')}
          style={{ width: 320 }}
          placeholder="请选择要查看 / 管理的角色卡"
          loading={loading}
        />
      </Space>
      {!options.length && !loading ? (
        <Empty description="尚未添加角色卡，请先在「角色卡」页添加" />
      ) : !selectedCardId ? (
        <Empty description="选择角色卡后即可查看和管理其叙事记忆" image={Empty.PRESENTED_IMAGE_SIMPLE} />
      ) : !chatId ? (
        <Empty description="无法解析该角色卡的会话标识" image={Empty.PRESENTED_IMAGE_SIMPLE} />
      ) : (
        <>
          <Alert
            type="info"
            showIcon
            message={
              <span style={{ fontSize: 12 }}>
                当前角色卡：<strong>{selectedLabel || '未命名角色'}</strong>
                <span style={{ marginLeft: 8, color: '#9ca3af' }}>会话标识：<code>{chatId}</code></span>
              </span>
            }
          />
          <NarrativeMemoryView key={chatId} chatId={chatId} editable />
        </>
      )}
    </Space>
  );
};

export default NarrativeMemoryPanel;
