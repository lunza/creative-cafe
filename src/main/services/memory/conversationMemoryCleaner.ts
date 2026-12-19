/**
 * 对话范围记忆清理。
 *
 * 记忆表格已下线，对话范围只需清理叙事记忆（事件 / 事实 / 摘要）。
 * PC 端 IPC（memory:clearConversation）与 LAN（移动端）清空接口共用。
 */

import { narrativeMemoryStore } from './NarrativeMemoryStore';

export interface ConversationMemoryClearResult {
  /** 叙事记忆是否清空成功 */
  narrativeCleared: boolean;
  errors: string[];
}

/**
 * 清空某个对话（chatId = 角色卡名，回退角色卡 id）的叙事记忆。
 * 只清理记忆，不触碰聊天消息本身（消息由调用方负责）。
 */
export function clearConversationMemory(chatId: string): ConversationMemoryClearResult {
  const errors: string[] = [];
  let narrativeCleared = false;

  try {
    narrativeMemoryStore.clear(chatId);
    narrativeCleared = true;
  } catch (error) {
    errors.push(`叙事记忆清理失败：${error instanceof Error ? error.message : String(error)}`);
  }

  return { narrativeCleared, errors };
}
