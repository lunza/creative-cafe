/**
 * 首轮对话强制人设选择弹窗。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 10.2
 * 真首轮（chatId 消息数 = 0）打开对话时强制要求用户选择人设：
 * - 不可跳过：closable=false / footer=null / maskClosable=false / keyboard=false
 * - 通用人设排首位（采用角色卡 {{user}} 设定，偏移 0）
 * - 选择后由 hook 发起 AI 人设匹配（调整所有数值初始值），完成或失败回退后自动关闭
 *
 * [2026-10-25] 修复「人设选择框 UI 异常」：
 * 原实现把人设选项做成 antd `Button`，而 antd Button 基础样式带 `white-space: nowrap`，
 * 长人设名称/描述无法换行 → 文本溢出按钮、横向挤爆弹窗（尤其在 520px 宽度下）。
 * 现改为普通可点击 div（role=button），文本可正常换行，图标与标题/描述分层左对齐。
 *
 * [2026-10-25] 新增 `needsFirstMessage`：角色卡初始消息为空时提示用户
 * 「选择人设后会自动生成开场白」，并让 busy 文案覆盖生成阶段。
 *
 * [2026-10-27] 新增 `loading`：用户人设列表异步读取中。此前该弹窗只把「通用人设」
 * 作为硬编码项渲染，用户人设依赖 store 列表；若列表尚未加载完（或被 endSession 清空），
 * 弹窗外观就是「只能选通用的 user」。现在加载中显示占位并禁用全部选项，
 * 保证用户看到的人设集合与磁盘上的一致。
 */
import React from 'react';
import { Typography, Spin, Alert } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../../Common/AppModal';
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
  /** 用户人设列表加载中（true 时禁用选项，避免只剩「通用人设」被误选） */
  loading?: boolean;
  /** 角色卡初始消息为空：选择人设后会自动生成开场白 */
  needsFirstMessage?: boolean;
  /** 选择人设回调；null = 通用人设 */
  onSelectPersona: (persona: UserPersona | null) => void;
}

interface PersonaOptionProps {
  title: string;
  description?: string;
  disabled: boolean;
  onSelect: () => void;
}

/** 单个人设选项（可点击 div，保证长文本换行且不产生按钮内嵌块级元素的非法结构） */
const PersonaOption: React.FC<PersonaOptionProps> = ({ title, description, disabled, onSelect }) => {
  const handleSelect = () => {
    if (!disabled) onSelect();
  };
  return (
    <div
      className={`first-round-persona-option${disabled ? ' is-disabled' : ''}`}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      onClick={handleSelect}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      <span className="first-round-persona-option-icon">
        <UserOutlined />
      </span>
      <span className="first-round-persona-option-body">
        <span className="first-round-persona-option-name">{title}</span>
        {description && (
          <span className="first-round-persona-option-desc">{description}</span>
        )}
      </span>
    </div>
  );
};

const FirstRoundPersonaModal: React.FC<FirstRoundPersonaModalProps> = ({
  open,
  characterName,
  busy,
  error,
  loading = false,
  needsFirstMessage = false,
  onSelectPersona,
}) => {
  // 直接订阅会话 store 的人设列表（加载完成后自动刷新，弹窗保持打开等待用户选择）
  const personas = useChatSessionStore(s => s.personas);

  const userPersonas = personas.filter(p => !p.isGeneric);
  // 人设列表读取中或匹配进行中：选项一律禁用，防止用户在列表未就绪时误选「通用人设」
  const optionsDisabled = busy || loading;

  // [2026-10-24 修复] ChatModal 全屏模式把 body 提到 zIndex 9999，人设弹窗用默认
  // 1000 会被对话窗口完全盖住（表现为「首次对话不弹人设选择」），故显式抬到 10000，
  // 确保任何布局下都在最上层。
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
      zIndex={10000}
    >
      <Paragraph style={{ marginTop: 0, color: '#6b7280', fontSize: 13 }}>
        这是你们的首次对话。你选择的人设将影响 {characterName} 对你的初始态度——
        与角色预期冲突的身份会获得更低的初始好感，契合的身份则相反。此步骤不可跳过。
      </Paragraph>
      {needsFirstMessage && !error && (
        <Alert
          type="info"
          showIcon
          message="该角色卡没有初始消息，选择人设后会自动为你生成一条开场白。"
          style={{ marginBottom: 12 }}
        />
      )}
      {error && (
        <Alert type="warning" showIcon message={error} style={{ marginBottom: 12 }} />
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '55vh', overflowY: 'auto', paddingRight: 4 }}>
        {/* 通用人设排首位 */}
        <PersonaOption
          title="通用人设"
          description={`采用角色卡中的用户设定（{{user}}），初始态度按角色卡默认值`}
          disabled={optionsDisabled}
          onSelect={() => onSelectPersona(null)}
        />
        {userPersonas.map(p => (
          <PersonaOption
            key={p.id}
            title={p.name}
            description={
              p.description
                ? (p.description.length > 60 ? p.description.slice(0, 60) + '…' : p.description)
                : undefined
            }
            disabled={optionsDisabled}
            onSelect={() => onSelectPersona(p)}
          />
        ))}
        {/* [2026-10-27] 人设列表读取中：显式占位，避免列表为空被误判为「只有通用人设」 */}
        {loading && (
          <div style={{ textAlign: 'center', padding: '8px 0' }}>
            <Spin size="small" /> <Text type="secondary">正在读取用户人设列表…</Text>
          </div>
        )}
        {!loading && !busy && userPersonas.length === 0 && (
          <Text type="secondary" style={{ fontSize: 12 }}>
            未检测到用户人设文件（可在「头像 / 人设管理」中新增）。
          </Text>
        )}
        {busy && (
          <div style={{ textAlign: 'center', padding: '8px 0' }}>
            <Spin size="small" />{' '}
            <Text type="secondary">
              {needsFirstMessage
                ? '正在根据人设初始化数值并生成开场白…'
                : '正在根据人设匹配关系调整初始数值…'}
            </Text>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default FirstRoundPersonaModal;
