import { slashCommandRegistry } from './SlashCommandRegistry';

// 命令回调接口（由 ChatInputBar 注入实际实现）
export interface SlashCommandCallbacks {
  onRetry?: () => void;
  onContinue?: () => void;
  onAIReply?: () => void;
  onClear?: () => void;
  onRollDice?: () => void;
  onHelp?: () => void;
}

let callbacksRef: SlashCommandCallbacks = {};

export function setSlashCommandCallbacks(callbacks: SlashCommandCallbacks) {
  callbacksRef = callbacks;
}

export function registerBuiltinCommands() {
  slashCommandRegistry.register({
    name: 'help',
    description: '显示可用命令列表',
    handler: () => callbacksRef.onHelp?.(),
  });

  slashCommandRegistry.register({
    name: 'retry',
    description: '重新生成上一条 AI 回复',
    handler: () => callbacksRef.onRetry?.(),
  });

  slashCommandRegistry.register({
    name: 'continue',
    description: '继续生成上一条 AI 回复',
    handler: () => callbacksRef.onContinue?.(),
  });

  slashCommandRegistry.register({
    name: 'ai-reply',
    description: '以当前用户人设生成对话回复',
    aliases: ['ai', 'reply'],
    handler: () => callbacksRef.onAIReply?.(),
  });

  // [2026-12-18] M-05：/reset 与 /clear 行为完全相同，合并为唯一 /clear，
  // /reset 保留为别名（兼容既有习惯），两者共用同一确认流程与处理器。
  slashCommandRegistry.register({
    name: 'clear',
    description: '清空当前对话（重置消息、叙事记忆与角色状态）',
    aliases: ['reset'],
    requireConfirm: true,
    handler: () => callbacksRef.onClear?.(),
  });

  slashCommandRegistry.register({
    name: 'roll',
    description: '掷一次 1-100 判定点数（下一条消息生效）',
    aliases: ['check', '鉴定', '掷点'],
    handler: () => callbacksRef.onRollDice?.(),
  });
}
