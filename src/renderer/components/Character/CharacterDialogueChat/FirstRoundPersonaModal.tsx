/**
 * 首轮对话强制人设选择弹窗。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 10.2
 * 真首轮（chatId 消息数 = 0）打开对话时强制要求用户选择人设：
 * - 不可跳过：closable=false / footer=null / maskClosable=false / keyboard=false
 * - 通用人设排首位（采用角色卡 {{user}} 设定，偏移 0）
 * - 选择后由 hook 发起 AI 人设匹配（调整所有数值初始值），完成或失败回退后自动关闭
 */
import React from 'react';
import { Modal, Button, Typography, Spin, Alert } from 'antd';
import { UserOutlined } from '@ant-design/icons';
import { useChatSessionStore } from './stores/useChatSessionStore';
import type { UserPersona } from './CharacterDialogueChat.types';

const { Text, Paragraph } = Typography;

export interface FirstRoundPersonaModalProps {
  open: boolean;
  /** 角色名（弹窗标题展示） */
  characterName: string;
  /** AI 人设匹配进行中（禁用选项、展示加载态） */
  busy: boolean;
  /** 匹配失败回退提示（非阻断，展示后仍可继续） */
  error: string | null;
  /** 选择人设回调；null = 通用人设 */
  onSelectPersona: (persona: UserPersona | null) => void;
}

const FirstRoundPersonaModal: React.FC<FirstRoundPersonaModalProps> = ({
  open,
  characterName,
  busy,
  error,
  onSelectPersona,
}) => {
  // 直接订阅会话 store 的人设列表（加载完成后自动刷新，弹窗保持打开等待用户选择）
  const personas = useChatSessionStore(s => s.personas);

  const userPersonas = personas.filter(p => !p.isGeneric);

  return (
    <Modal
      title={`开始与「${characterName}」的对话前，请选择你的人设`}
      open={open}
      closable={false}
      footer={null}
      maskClosable={false}
      keyboard={false}
      destroyOnClose
      width={520}
    >
      <Paragraph style={{ marginTop: 0, color: '#6b7280', fontSize: 13 }}>
        这是你们的首次对话。你选择的人设将影响 {characterName} 对你的初始态度——
        与角色预期冲突的身份会获得更低的初始好感，契合的身份则相反。此步骤不可跳过。
      </Paragraph>
      {error && (
        <Alert type="warning" showIcon message={error} style={{ marginBottom: 12 }} />
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '55vh', overflowY: 'auto', paddingRight: 4 }}>
        {/* 通用人设排首位 */}
        <Button
          block
          size="large"
          icon={<UserOutlined />}
          disabled={busy}
          onClick={() => onSelectPersona(null)}
          style={{ textAlign: 'left', height: 'auto', padding: '12px 16px' }}
        >
          <div>
            <Text strong>通用人设</Text>
            <Paragraph style={{ margin: '4px 0 0', fontSize: 12, color: '#9ca3af' }}>
              采用角色卡中的用户设定（{'{{user}}'}），初始态度按角色卡默认值
            </Paragraph>
          </div>
        </Button>
        {userPersonas.map(p => (
          <Button
            key={p.id}
            block
            size="large"
            icon={<UserOutlined />}
            disabled={busy}
            onClick={() => onSelectPersona(p)}
            style={{ textAlign: 'left', height: 'auto', padding: '12px 16px' }}
          >
            <div>
              <Text strong>{p.name}</Text>
              {p.description && (
                <Paragraph style={{ margin: '4px 0 0', fontSize: 12, color: '#9ca3af' }}>
                  {p.description.length > 60 ? p.description.slice(0, 60) + '…' : p.description}
                </Paragraph>
              )}
            </div>
          </Button>
        ))}
        {busy && (
          <div style={{ textAlign: 'center', padding: '8px 0' }}>
            <Spin size="small" /> <Text type="secondary">正在根据人设匹配关系调整初始数值…</Text>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default FirstRoundPersonaModal;
