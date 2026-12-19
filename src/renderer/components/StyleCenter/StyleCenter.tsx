/**
 * 风格中心 — 统一承载三套风格能力入口
 *
 * 1) 对话风格：角色语言风格学习（CharacterStyleLearningPanel，按角色卡持久化）
 * 2) 写作风格：写作模式文本风格学习（V2StyleLearningPanel）
 * 3) 去AI味基线：人类表达基线校准（HumanStyleCalibrationModal 的内联模式）
 *
 * 说明：本页只做统一入口与上下文装配，学习/解析/存储逻辑仍由各自既有服务的面板组件承担；
 * [2026-12-18] D-08 / M-06：对话风格为本能力唯一入口（素材管理弹窗的「风格学习」Tab 已下线），
 * 学习得到的风格档案会注入该角色的后续对话提示词（桌面端与移动端一致）。
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Card, Empty, Space, Spin, Tabs, Typography } from 'antd';
import { useDataStore } from '../../stores/dataStore';
import { characterChat } from '../../services/characterChatService';
import CharacterStyleLearningPanel from '../Character/CharacterDialogueChat/CharacterStyleLearningPanel';
import V2StyleLearningPanel from '../Creative/WritingModeV2/assets/V2StyleLearningPanel';
import HumanStyleCalibrationModal from '../Settings/HumanStyleCalibrationModal';
import type { ChatMessage } from '../../../shared/types/chat.types';
// [2026-12-18] 重名角色卡在列表与搜索中通过文件名 / 路径区分；v2.3.2 选择器带头像
import { buildCharacterSelectOptions } from '../../utils/characterSelectOptions';
import CharacterSelect from '../Character/CharacterSelect';
import './StyleCenter.css';

const { Title, Paragraph } = Typography;

interface DialogueCharacterMeta {
  name: string;
  description: string;
  personality: string;
}

const StyleCenter: React.FC = () => {
  const characters = useDataStore(s => s.characters);
  const fetchCharacters = useDataStore(s => s.fetchCharacters);
  const loading = useDataStore(s => s.loading);

  const [selectedCardId, setSelectedCardId] = useState<string>('');
  const [charMeta, setCharMeta] = useState<DialogueCharacterMeta | null>(null);
  const [dialogueMessages, setDialogueMessages] = useState<ChatMessage[] | null>(null);
  const [charLoading, setCharLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<string>('dialogue');

  useEffect(() => {
    void fetchCharacters();
  }, [fetchCharacters]);

  // [2026-12-18] 重名角色卡自动追加文件名/父目录区分（value 仍为唯一角色卡路径）
  const options = useMemo(() => buildCharacterSelectOptions(characters), [characters]);

  // 选中角色后读取设定与当前对话历史（对话风格学习基于 AI 回复历史）
  useEffect(() => {
    let cancelled = false;
    if (!selectedCardId) {
      setCharMeta(null);
      setDialogueMessages(null);
      return;
    }
    setCharLoading(true);
    (async () => {
      try {
        const [chat, content] = await Promise.all([
          characterChat.getTestChat(selectedCardId, selectedCardId).catch(() => null),
          window.electronAPI.character.read(selectedCardId).catch(() => null),
        ]);
        if (cancelled) return;
        const data = content?.data || {};
        const fallbackName = options.find(o => o.value === selectedCardId)?.label || '角色';
        setCharMeta({
          name: data.name || fallbackName,
          description: data.description || '',
          personality: data.personality || '',
        });
        setDialogueMessages(chat?.messages || []);
      } finally {
        if (!cancelled) setCharLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedCardId, options]);

  const dialogueTab = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Paragraph style={{ margin: 0, color: '#9ca3af', fontSize: 12 }}>
        选择角色卡，基于其当前对话历史中的 AI 回复学习该角色的语言风格（一角色一份档案，覆盖重学）。
        学习完成后，风格档案会自动注入该角色的后续对话提示词，无需手动配置。
      </Paragraph>
      <Space wrap>
        <span style={{ fontSize: 13 }}>角色卡：</span>
        <CharacterSelect
          characters={characters}
          value={selectedCardId}
          onChange={val => setSelectedCardId(val || '')}
          style={{ width: 320 }}
          placeholder="请选择要分析的角色卡"
          loading={loading}
        />
      </Space>
      {!options.length && !loading ? (
        <Empty description="尚未添加角色卡，请先在「角色卡」页添加" />
      ) : !selectedCardId ? (
        <Empty description="选择角色卡后即可查看/学习其对话风格" image={Empty.PRESENTED_IMAGE_SIMPLE} />
      ) : charLoading || !charMeta ? (
        <div style={{ textAlign: 'center', padding: 40 }}>
          <Spin />
        </div>
      ) : (
        <CharacterStyleLearningPanel
          key={selectedCardId}
          characterCardId={selectedCardId}
          characterName={charMeta.name}
          characterDescription={charMeta.description}
          characterPersonality={charMeta.personality}
          dialogueMessages={dialogueMessages || []}
        />
      )}
    </Space>
  );

  const writingTab = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Paragraph style={{ margin: 0, color: '#9ca3af', fontSize: 12 }}>
        上传文本样本，后台学习写作语言风格；学习完成的风格档案可在写作模式中选用。
      </Paragraph>
      <V2StyleLearningPanel />
    </Space>
  );

  const humanTab = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Paragraph style={{ margin: 0, color: '#9ca3af', fontSize: 12 }}>
        收集你在对话中真实发出的消息，手动触发 AI 总结与试说验收；本期只收集与验收，不改变对话回复。
      </Paragraph>
      <HumanStyleCalibrationModal open inline onClose={() => {}} />
    </Space>
  );

  return (
    <div className="style-center-container">
      <Card className="style-center-card" bordered={false}>
        <Title level={4} style={{ marginTop: 0, marginBottom: 4 }}>
          风格中心
        </Title>
        <Paragraph style={{ marginBottom: 16, color: '#9ca3af' }}>
          统一管理对话风格、写作风格与人类表达基线（去 AI 味）三套风格能力
        </Paragraph>
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            { key: 'dialogue', label: '对话风格', children: dialogueTab },
            { key: 'writing', label: '写作风格', children: writingTab },
            { key: 'human', label: '去AI味基线', children: humanTab },
          ]}
        />
      </Card>
    </div>
  );
};

export default StyleCenter;
