/**
 * 【Phase 2 / M1 - conversation-mode-optimization-report】操作栏组件（God Component 拆分 U1-2）。
 *
 * 收纳原 CharacterDialogueChat.tsx 中的输入区：
 * - ChatInputBar 及其 quickActionItems（对话/内容/设置三组快捷操作）
 */
import React, { useState } from 'react';
import ChatInputBar from './ChatInputBar';
import { useChatUIStore } from './stores/useChatUIStore';
import { SelfDriveModal } from './SelfDriveModal';
import type { ChatHook } from './CharacterDialogueChat.hooks';
import type { ChatInputActions } from './useChatInputActions';
import type { ChatExportActions } from './useChatExport';
import type { CharacterInfo } from './CharacterDialogueChat.types';

interface ChatActionBarProps {
  chat: ChatHook;
  characterInfo: CharacterInfo;
  inputActions: ChatInputActions;
  exportActions: ChatExportActions;
}

const ChatActionBar: React.FC<ChatActionBarProps> = ({ chat, characterInfo, inputActions, exportActions }) => {
  const isFullscreen = useChatUIStore(s => s.isFullscreen);
  const toggleFullscreen = useChatUIStore(s => s.toggleFullscreen);
  const generatedReplyText = useChatUIStore(s => s.generatedReplyText);
  const polishFlashKey = useChatUIStore(s => s.polishFlashKey);

  // [2026-12-08] 角色自驱弹层开关（Spec: add-character-self-drive）
  const [selfDriveOpen, setSelfDriveOpen] = useState(false);
  const retryLastAssistant = () => {
    const lastAssistant = [...chat.stateWithVersionInfo.messages].reverse().find(m => m.role === 'assistant');
    if (lastAssistant) chat.retryMessage(lastAssistant.id);
  };

  return (
    <>
      <ChatInputBar
        onSend={chat.sendMessage}
        onCancel={chat.cancelRequest}
        isStreaming={chat.state.isStreaming}
        placeholder={`Message ${characterInfo.characterCardName}...`}
        onGenerateUserReply={inputActions.handleGenerateUserReply}
        isGeneratingUserReply={chat.isGeneratingUserReply}
        generatedReplyText={generatedReplyText}
        onGeneratedReplyTextConsumed={inputActions.handleGeneratedReplyTextConsumed}
        userReplyPerson={chat.characterConfig?.userReplyPerson}
        onUserReplyPersonChange={inputActions.handleUserReplyPersonChange}
        onPolishInput={inputActions.handlePolishInput}
        isPolishingInput={chat.isPolishingInput}
        polishFlashKey={polishFlashKey}
        onRetry={retryLastAssistant}
        onContinue={chat.continueConversation}
        onClear={chat.clearChat}
        onRollDice={chat.rollDice}
        onSelfDrive={() => setSelfDriveOpen(true)}
        quickActionItems={{
          dialogueActions: [
            {
              key: 'qa-retry',
              label: '重新生成',
              shortcut: '',
              disabled: chat.isGeneratingUserReply || chat.isPolishingInput,
              onClick: retryLastAssistant,
            },
            {
              key: 'qa-continue',
              label: '继续生成',
              shortcut: '',
              disabled: chat.isGeneratingUserReply || chat.isPolishingInput,
              onClick: chat.continueConversation,
            },
          ],
          contentActions: [
            {
              key: 'qa-compress',
              label: '上下文压缩',
              shortcut: '',
              disabled: chat.isCompressing,
              onClick: chat.compressContext,
            },
            {
              key: 'qa-export',
              label: '导出对话',
              shortcut: '',
              onClick: () => exportActions.handleExportMenuClick('copy'),
            },
            // 【Phase 4 / L4】对话质量检查与人设一致性检查（N2）
            // [2026-12-18] O-14：与「质检中心（全局历史统计）」区分，明确为检查当前这次对话
            {
              key: 'qa-quality-check',
              label: '检查本次对话',
              shortcut: '',
              onClick: () => useChatUIStore.getState().setQualityCheckVisible(true),
            },
          ],
          settingActions: [
            {
              key: 'qa-fullscreen',
              label: isFullscreen ? '退出全屏' : '全屏',
              shortcut: '',
              onClick: toggleFullscreen,
            },
            {
              key: 'qa-clear',
              label: '清空对话',
              shortcut: '',
              onClick: chat.confirmClearChat,
            },
          ],
        }}
        tokenUsage={chat.tokenUsage}
        onCompressContext={chat.compressContext}
        isCompressing={chat.isCompressing}
      />

      {/* [2026-12-08] 角色自驱弹层：选时长/分段 → 让角色自主叙述这段时间的行动 */}
      <SelfDriveModal
        open={selfDriveOpen}
        onCancel={() => setSelfDriveOpen(false)}
        disabled={chat.state.isStreaming}
        characterName={characterInfo.characterCardName}
        currentStoryTime={chat.currentStoryTime}
        onConfirm={options => {
          setSelfDriveOpen(false);
          void chat.selfDrive(options);
        }}
      />
    </>
  );
};

export default ChatActionBar;
