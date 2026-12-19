/**
 * 对话出图上下文截断工具（渲染层与主进程共用）。
 *
 * 长对话若把全部消息塞进提示词，会拖慢 LLM 请求并可能超出上下文窗口；
 * 统一保留末尾 maxChars 个字符（与场景改写路径的 slice(-1500) 思路一致）。
 */
export const MAX_CONVERSATION_CONTEXT_CHARS = 3000;

export function truncateConversationContext(
  text: string,
  maxChars: number = MAX_CONVERSATION_CONTEXT_CHARS
): string {
  const trimmed = (text || '').trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `…${trimmed.slice(-maxChars)}`;
}
