import type {
  GroupChatImageConfig,
  GroupChatMessage,
  GroupChatRole,
  GroupChatSessionConfig,
} from '../../../../../shared/types/groupChat.types';

/**
 * 群聊图片生成触发策略（纯逻辑）。
 *
 * Spec: add-group-chat-mode / Task 2.4
 *
 * 触发类型：
 * - off：永不自动生成
 * - manual：仅用户点击气泡按钮时生成
 * - every-n：每 N 个 AI 轮次生成一张
 * - keyword：消息或场景命中关键词时生成
 * 失败由调用方降级为「仅标记图片状态」，不阻塞对话。
 */

export interface ImageTriggerInput {
  config: GroupChatImageConfig;
  /** 本会话累计 AI 轮次数（当前轮生成后 = turnCount） */
  turnCount: number;
  message: Pick<GroupChatMessage, 'content'>;
}

export interface ImageTriggerDecision {
  generate: boolean;
  reason?: string;
}

export function shouldGenerateImage(input: ImageTriggerInput): ImageTriggerDecision {
  const { config } = input;
  if (!config.enabled) return { generate: false, reason: '图片生成为关闭状态' };

  switch (config.trigger) {
    case 'off':
      return { generate: false, reason: '触发策略为 off' };
    case 'manual':
      return { generate: false, reason: '手动触发' };
    case 'every-n': {
      const everyN = Math.max(1, Math.floor(config.everyN || 1));
      if (input.turnCount > 0 && input.turnCount % everyN === 0) {
        return { generate: true, reason: `每 ${everyN} 轮触发` };
      }
      return { generate: false };
    }
    case 'keyword': {
      const keywords = config.keywords.map((keyword) => keyword.trim()).filter(Boolean);
      if (keywords.length === 0) return { generate: false, reason: '未配置关键词' };
      const hit = keywords.some((keyword) => input.message.content.includes(keyword));
      return hit
        ? { generate: true, reason: `命中关键词「${findHitKeyword(keywords, input.message.content)}」` }
        : { generate: false };
    }
    default:
      return { generate: false };
  }
}

function findHitKeyword(keywords: string[], content: string): string {
  return keywords.find((keyword) => content.includes(keyword)) || keywords[0];
}

export interface BuildImagePromptInput {
  role: GroupChatRole;
  message: Pick<GroupChatMessage, 'content'>;
  config: GroupChatSessionConfig;
}

/** 组装 SD 正向 / 负向提示词与尺寸 */
export function buildGroupImagePrompt(input: BuildImagePromptInput): {
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
} {
  const { role, message, config } = input;
  const scene = config.rules.scene.trim();
  const action = message.content.replace(/[*"“”]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  const visualTraits = [role.tags?.join(', '), role.personality?.slice(0, 80)]
    .filter(Boolean)
    .join(', ');

  const prompt = [
    'masterpiece, best quality, highly detailed',
    visualTraits,
    role.displayName,
    scene,
    action,
    config.image.stylePrompt,
  ]
    .filter((part) => part && part.trim())
    .join(', ');

  return {
    prompt,
    negativePrompt: config.image.negativePrompt,
    width: Math.max(64, Math.floor(config.image.width)),
    height: Math.max(64, Math.floor(config.image.height)),
  };
}
