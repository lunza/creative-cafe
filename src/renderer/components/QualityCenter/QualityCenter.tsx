/**
 * 质检中心 — 统一承载对话质量检查与角色信息审计两个入口
 *
 * 1) 对话质量检查：基于角色卡当前对话记录做人设一致性 / 连贯性 / 情感表达三维度评分与修正
 * 2) 角色信息审计：基于角色卡已有图片素材反查描述 / 标签（只修冲突、只补缺失）
 *
 * 说明：本页只做统一入口与上下文装配，检查 / 审计逻辑仍由既有面板与 hook 承担；
 * 旧入口（对话页操作栏「质量检查」、角色编辑弹窗内审计按钮）保持可用。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card, Empty, Space, Spin, Tabs, Typography, message } from 'antd';
import { PictureOutlined } from '@ant-design/icons';
import { useDataStore } from '../../stores/dataStore';
import { characterChat } from '../../services/characterChatService';
import DialogueQualityCheckPanel from '../Character/CharacterDialogueChat/DialogueQualityCheckPanel';
import CharacterInfoAuditModal from '../Character/CharacterInfoAuditModal';
import { useCharacterInfoAudit } from '../Character/hooks/useCharacterInfoAudit';
import type { ChatMessage } from '../../../shared/types/chat.types';
import type { CharacterInfo } from '../Character/CharacterDialogueChat/CharacterDialogueChat.types';
import type { AuditFields } from '@shared/utils/characterInfoAudit';
// [2026-12-18] 重名角色卡在列表与搜索中通过文件名 / 路径区分；v2.3.2 选择器带头像
import { buildCharacterSelectOptions } from '../../utils/characterSelectOptions';
import CharacterSelect from '../Character/CharacterSelect';
import './QualityCenter.css';

const { Title, Paragraph } = Typography;

/** 角色卡 tags 字段（数组或字符串）转为逗号分隔文本 */
function tagsToText(tags: unknown): string {
  if (Array.isArray(tags)) return tags.map((t) => String(t)).filter(Boolean).join(', ');
  return typeof tags === 'string' ? tags : '';
}

/** 文本标签按中英文逗号拆成数组（与角色编辑弹窗保存口径一致） */
function textToTags(text: string): string[] {
  return (text || '')
    .split(/[,，]/)
    .map((t) => t.trim())
    .filter(Boolean);
}

const QualityCenter: React.FC = () => {
  const characters = useDataStore((s) => s.characters);
  const fetchCharacters = useDataStore((s) => s.fetchCharacters);
  const loading = useDataStore((s) => s.loading);

  const [selectedCardId, setSelectedCardId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<string>('dialogue-quality');
  const [cardLoading, setCardLoading] = useState(false);
  const [rawCard, setRawCard] = useState<any | null>(null);
  const [cardMessages, setCardMessages] = useState<ChatMessage[] | null>(null);
  const [chatSessionTraits, setChatSessionTraits] = useState<any[] | undefined>(undefined);
  const [chatCardName, setChatCardName] = useState('');
  const [auditFields, setAuditFields] = useState<AuditFields>({ description: '', tags: '' });

  useEffect(() => {
    void fetchCharacters();
  }, [fetchCharacters]);

  // [2026-12-18] 重名角色卡自动追加文件名/父目录区分（选择器 value 仍为唯一角色卡路径）
  const options = useMemo(() => buildCharacterSelectOptions(characters), [characters]);

  const cardData = rawCard?.data || {};
  const characterName =
    cardData.name || options.find((o) => o.value === selectedCardId)?.label || '未命名角色';

  // 选中角色后读取角色卡设定与该角色当前对话记录
  useEffect(() => {
    let cancelled = false;
    if (!selectedCardId) {
      setRawCard(null);
      setCardMessages(null);
      setChatSessionTraits(undefined);
      setChatCardName('');
      setAuditFields({ description: '', tags: '' });
      return;
    }
    setCardLoading(true);
    (async () => {
      try {
        const [content, chat] = await Promise.all([
          window.electronAPI.character.read(selectedCardId).catch(() => null),
          characterChat.getTestChat(selectedCardId, selectedCardId).catch(() => null),
        ]);
        if (cancelled) return;
        setRawCard(content || null);
        const data = content?.data || {};
        setAuditFields({
          description: data.description || '',
          tags: tagsToText(data.tags),
        });
        setCardMessages((chat?.messages || []) as ChatMessage[]);
        setChatSessionTraits(Array.isArray(chat?.sessionTraits) ? chat.sessionTraits : undefined);
        setChatCardName(chat?.characterCardName || '');
      } finally {
        if (!cancelled) setCardLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedCardId]);

  // 角色信息审计：应用建议后直接写回角色卡文件（只改描述 / 标签，其余字段原样保留）
  const handleAuditApply = useCallback(
    async (next: AuditFields) => {
      setAuditFields(next);
      try {
        const latest = rawCard || (await window.electronAPI.character.read(selectedCardId));
        if (!latest) throw new Error('读取角色卡失败');
        const updated = {
          ...latest,
          data: {
            ...(latest.data || {}),
            description: next.description || '',
            tags: textToTags(next.tags || ''),
          },
        };
        const res = await window.electronAPI.character.write(selectedCardId, updated);
        if (res && res.success === false) throw new Error(String(res.error || '写入角色卡失败'));
        setRawCard(updated);
        await fetchCharacters();
        message.success('已写回角色卡');
      } catch (err) {
        message.error(
          `建议已应用到当前列表，但写回角色卡失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [rawCard, selectedCardId, fetchCharacters],
  );

  const infoAudit = useCharacterInfoAudit({
    characterCardId: selectedCardId || undefined,
    characterName,
    fields: auditFields,
    onApply: handleAuditApply,
    applySuccessSuffix: '',
  });
  const closeAudit = infoAudit.close;
  const cancelAudit = infoAudit.cancel;
  // 切换角色卡时取消进行中的分析并关闭上一次的审计面板，避免旧建议/进度串到新角色
  useEffect(() => {
    void cancelAudit();
    closeAudit();
  }, [selectedCardId, cancelAudit, closeAudit]);

  // 对话质量检查：采纳修正后更新本地消息并写回对话记录
  const handleApplyFix = useCallback(
    async (messageId: string, newContent: string) => {
      const prev = cardMessages || [];
      const nextMessages = prev.map((m) => (m.id === messageId ? { ...m, content: newContent } : m));
      setCardMessages(nextMessages);
      try {
        await window.electronAPI.characterChat.saveTestChat(
          selectedCardId,
          selectedCardId,
          chatCardName || characterName,
          nextMessages,
          chatSessionTraits,
        );
        message.success('修正已写回对话记录');
      } catch (err) {
        message.error(
          `修正已应用到当前列表，但写回对话记录失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [cardMessages, selectedCardId, chatCardName, characterName, chatSessionTraits],
  );

  const dialogueCharacterInfo: CharacterInfo = {
    creativeId: selectedCardId,
    characterCardId: selectedCardId,
    characterCardName: characterName,
    characterCardContent: cardData.description || '',
    personality: cardData.personality || '',
    scenario: cardData.scenario || '',
    mes_example: Array.isArray(cardData.mes_example)
      ? cardData.mes_example.join('\n\n')
      : cardData.mes_example || '',
  };

  const auditBusy = ['collecting', 'analyzing', 'aggregating', 'merging', 'applying'].includes(
    infoAudit.stage,
  );

  const dialogueTab = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Paragraph style={{ margin: 0, color: '#9ca3af', fontSize: 12 }}>
        选择角色卡，基于其当前对话记录做人设一致性 / 对话连贯性 / 情感表达三维度检查；采纳修正会直接更新该角色的对话记录。
      </Paragraph>
      {!selectedCardId ? (
        <Empty description="选择角色卡后即可检查其对话质量" image={Empty.PRESENTED_IMAGE_SIMPLE} />
      ) : cardLoading || cardMessages === null ? (
        <div style={{ textAlign: 'center', padding: 40 }}>
          <Spin />
        </div>
      ) : (
        <DialogueQualityCheckPanel
          key={selectedCardId}
          inline
          open
          onClose={() => {}}
          characterInfo={dialogueCharacterInfo}
          messages={cardMessages}
          onApplyFix={handleApplyFix}
        />
      )}
    </Space>
  );

  const auditTab = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Paragraph style={{ margin: 0, color: '#9ca3af', fontSize: 12 }}>
        逐张分析角色卡关联的图片素材（卡面 / 立绘 / 一般图像 / 三视图 / 表情），提取视觉特征后与描述 / 标签比对；只修冲突、只补缺失，应用后直接写回角色卡文件，不删除原描述里图片未体现的内容。
      </Paragraph>
      {!selectedCardId ? (
        <Empty description="选择角色卡后即可用已有图片素材审计角色信息" image={Empty.PRESENTED_IMAGE_SIMPLE} />
      ) : cardLoading ? (
        <div style={{ textAlign: 'center', padding: 40 }}>
          <Spin />
        </div>
      ) : (
        <>
          <Space wrap align="center">
            <Button
              type="primary"
              icon={<PictureOutlined />}
              loading={auditBusy}
              disabled={auditBusy}
              onClick={() => void infoAudit.start()}
            >
              {infoAudit.stage === 'reviewing' || infoAudit.stage === 'done' || infoAudit.stage === 'error'
                ? '重新分析'
                : '开始分析图片素材'}
            </Button>
            <span style={{ fontSize: 12, color: '#9ca3af' }}>
              当前描述 {auditFields.description.length} 字 · 标签 {textToTags(auditFields.tags).length} 个
            </span>
          </Space>
          <CharacterInfoAuditModal controller={infoAudit} inline />
        </>
      )}
    </Space>
  );

  return (
    <div className="quality-center-container">
      <Card className="quality-center-card" bordered={false}>
        <Title level={4} style={{ marginTop: 0, marginBottom: 4 }}>
          质检中心
        </Title>
        <Paragraph style={{ marginBottom: 12, color: '#9ca3af' }}>
          统一管理对话质量检查与角色信息审计；两者都基于所选角色卡的数据运行
        </Paragraph>
        <Space wrap style={{ marginBottom: 8 }}>
          <span style={{ fontSize: 13 }}>角色卡：</span>
          <CharacterSelect
            characters={characters}
            value={selectedCardId}
            onChange={(val) => setSelectedCardId(val || '')}
            style={{ width: 320 }}
            placeholder="请选择要检查 / 审计的角色卡"
            loading={loading}
          />
        </Space>
        {!options.length && !loading ? (
          <Empty description="尚未添加角色卡，请先在「角色卡」页添加" />
        ) : (
          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            items={[
              { key: 'dialogue-quality', label: '对话质量检查', children: dialogueTab },
              { key: 'info-audit', label: '角色信息审计', children: auditTab },
            ]}
          />
        )}
      </Card>
    </div>
  );
};

export default QualityCenter;
