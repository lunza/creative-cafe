// 角色测试聊天工具函数

import { ChatMessage, UserPersona } from './CharacterDialogueChat.types';

export { MessageRenderer, DEFAULT_RENDER_CONFIG, mergeConfig } from './MessageRenderer';
export type { RenderConfig, MessageRendererProps } from './MessageRenderer';

export {
  processMessage,
  preprocessForMarkdown,
  protectCodeBlocks,
  restoreCodeBlocks,
  encodeAngleBrackets,
  normalizeQuotes,
  replaceTemplates as replaceTemplatesExtended,
} from './utils/messageProcessor';

export {
  createSanitizeSchema,
  sanitizeConfig,
} from './utils/sanitizeConfig';

export type {
  SanitizeLevel,
  SanitizeConfigOptions,
} from './utils/sanitizeConfig';

export function generateMessageId(): string {
  return Date.now().toString() + Math.random().toString(36).substr(2, 9);
}

// 【Phase 3 / L2 - conversation-mode-optimization-report】时间格式化与导出构建器已迁移到
// shared/utils（timeFormat / exportContent），此处保留重导出兼容原有引用点。
export { formatTimestamp } from '@shared/utils/timeFormat';

import { buildExportContent } from './exportContent';

export function exportConversation(messages: ChatMessage[], characterName: string): string {
  return buildExportContent(messages, characterName, 'markdown');
}

export function throttle<T extends (...args: any[]) => any>(
  func: T,
  limit: number
): (...args: Parameters<T>) => void {
  let lastCall = 0;
  return (...args: Parameters<T>) => {
    const now = Date.now();
    if (now - lastCall >= limit) {
      lastCall = now;
      func(...args);
    }
  };
}

export function sanitizeMessageContent(content: string): string {
  if (!content) return '';
  return String(content).replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
}

/**
 * [2026-12-07] 生成占位文案：
 * 本轮触发知识库检索并命中时显示「查询到 X 条知识库，Generating...」，
 * 未命中/未检索时保持原来的「Generating...」。
 */
export function buildGeneratingLabel(knowledgeHits?: number | null): string {
  if (typeof knowledgeHits === 'number' && Number.isFinite(knowledgeHits) && knowledgeHits > 0) {
    return `查询到 ${Math.floor(knowledgeHits)} 条知识库，Generating...`;
  }
  return 'Generating...';
}

// ==================== 流式回复自动跟随（2026-12-07） ====================
// 问题：AI 回复期间每来一个 chunk 都 scrollIntoView，用户想上滑回看历史会被强行拉回底部。
// 规则：只有「用户仍在底部附近」时才跟随；一旦上滑离开底部就暂停，回到底部或点“滚动到底部”恢复。

/** 判定「仍在底部附近」的像素阈值（与滚动按钮出现阈值一致） */
export const AUTO_FOLLOW_BOTTOM_THRESHOLD = 200;

/** 计算距底部距离（非有限值按 0 处理，避免 NaN 导致误判） */
export function distanceFromBottom(metrics: {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}): number {
  const { scrollTop, scrollHeight, clientHeight } = metrics;
  if (!Number.isFinite(scrollTop) || !Number.isFinite(scrollHeight) || !Number.isFinite(clientHeight)) {
    return 0;
  }
  return Math.max(0, scrollHeight - scrollTop - clientHeight);
}

/** 距底部 ≤ 阈值时继续跟随，否则暂停（用户正在回看历史） */
export function shouldFollowBottom(distance: number): boolean {
  if (!Number.isFinite(distance)) return true;
  return distance <= AUTO_FOLLOW_BOTTOM_THRESHOLD;
}

/**
 * 新增消息时是否强制恢复跟随：
 * 仅当本次新增里包含 user 消息（用户刚发送）才恢复；流式 chunk、重试替换不强制。
 */
export function shouldForceFollowOnNewMessages(
  prevCount: number,
  messages: Array<{ role?: string }>
): boolean {
  if (messages.length <= prevCount) return false;
  const appended = messages.slice(Math.max(0, prevCount));
  return appended.some(m => m?.role === 'user');
}

export {
  replaceTemplates,
  buildCharacterContext,
  buildPersonaSection,
  parseMesExample,
} from './PromptBuilder';

