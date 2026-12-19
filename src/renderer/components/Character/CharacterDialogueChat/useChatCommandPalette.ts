/**
 * 【Phase 2 / M1 - conversation-mode-optimization-report】命令面板 Hook（God Component 拆分）。
 *
 * 收纳原 CharacterDialogueChat.tsx 中的 commandPaletteItems（useMemo）
 * 与 Ctrl+K 快捷键监听 effect，供 ChatOverlays 渲染 CommandPalette。
 */
import { useEffect, useMemo } from 'react';
import type { CommandPaletteItem } from '../../Common/CommandPalette';
import { useChatUIStore } from './stores/useChatUIStore';
import type { ChatHook } from './CharacterDialogueChat.hooks';
import type { ChatExportActions } from './useChatExport';
import type { ChatInputActions } from './useChatInputActions';

export function useChatCommandPalette(
  chat: ChatHook,
  exportActions: ChatExportActions,
  inputActions: ChatInputActions,
) {
  const isFullscreen = useChatUIStore(s => s.isFullscreen);
  const setCommandPaletteVisible = useChatUIStore(s => s.setCommandPaletteVisible);
  const toggleFullscreen = useChatUIStore(s => s.toggleFullscreen);
  const setConfigPanelCollapsed = useChatUIStore(s => s.setConfigPanelCollapsed);

  // Ctrl+K 命令面板快捷键（原 tsx effect 随命令面板逻辑一并迁入）
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        setCommandPaletteVisible(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setCommandPaletteVisible]);

  // 命令面板命令列表
  const commandPaletteItems = useMemo<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = [];

    // 导航类
    // [2026-12-18] O-13：与快捷菜单 / 头部按钮统一描述；清空与斜杠 /clear（含别名 /reset）同义
    items.push({
      key: 'nav-clear',
      label: '清空对话',
      description: '清空当前对话（消息、叙事记忆与角色状态，需确认；同 /clear）',
      category: 'navigation',
      shortcut: '/clear',
      onExecute: () => chat.confirmClearChat(),
    });
    items.push({
      key: 'nav-fullscreen',
      label: isFullscreen ? '退出全屏' : '全屏',
      category: 'navigation',
      shortcut: '',
      onExecute: () => toggleFullscreen(),
    });
    items.push({
      key: 'nav-export-copy',
      label: '导出对话 - 复制到剪贴板',
      category: 'navigation',
      onExecute: () => exportActions.handleExportMenuClick('copy'),
    });
    items.push({
      key: 'nav-export-save',
      label: '导出对话 - 保存为文件',
      category: 'navigation',
      onExecute: () => exportActions.handleExportMenuClick('save'),
    });

    // 操作类
    items.push({
      key: 'action-retry',
      label: '重新生成',
      description: '重试上一条 AI 回复（同 /retry）',
      category: 'actions',
      shortcut: '/retry',
      onExecute: () => {
        const lastAssistantMsg = [...chat.stateWithVersionInfo.messages].reverse().find(m => m.role === 'assistant');
        if (lastAssistantMsg) {
          chat.retryMessage(lastAssistantMsg.id);
        }
      },
    });
    items.push({
      key: 'action-continue',
      label: '继续生成',
      description: '续写上一条 AI 回复（同 /continue）',
      category: 'actions',
      shortcut: '/continue',
      onExecute: () => chat.continueConversation(),
    });
    items.push({
      key: 'action-ai-reply',
      label: 'AI 回复',
      description: '以当前用户人设生成对话回复（同输入栏「AI 回复」按钮 / /ai-reply）',
      category: 'actions',
      onExecute: () => inputActions.handleGenerateUserReply(),
    });

    // 设置类
    items.push({
      key: 'settings-params',
      label: '参数设置',
      description: '打开参数面板',
      category: 'settings',
      onExecute: () => {
        setConfigPanelCollapsed(false);
        setTimeout(() => {
          const panel = document.querySelector('[data-config-panel]') as HTMLElement;
          if (panel) panel.scrollIntoView({ behavior: 'smooth' });
        }, 0);
      },
    });

    return items;
  }, [chat, isFullscreen, toggleFullscreen, exportActions, inputActions, setConfigPanelCollapsed]);

  return commandPaletteItems;
}
