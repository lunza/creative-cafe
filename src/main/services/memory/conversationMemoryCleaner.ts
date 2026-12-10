/**
 * 对话范围记忆清理（Spec: fix-clear-chat-does-not-clear-memory）
 *
 * 背景：用户报障「清空对话之后，记忆表格没有跟随清空」。
 * 根因是清空对话只删了消息与角色数值，没有清理对话范围的两套记忆：
 *  - 旧记忆表格（chatLogService.clearTableData：行数据 + 整理进度 + 会话处理状态）
 *  - 叙事记忆（narrativeMemoryStore.clear：事件 / 事实 / 摘要）
 *
 * 本函数把两套清理收敛到一处，PC 端 IPC 与 LAN（移动端）清空接口共用，
 * 避免两端行为再次漂移。单套清理失败不阻断另一套，并以 errors 返回。
 */

import { chatLogService } from './chatLogService';
import { narrativeMemoryStore } from './NarrativeMemoryStore';

export interface ConversationMemoryClearResult {
  /** 旧记忆表格是否清空成功 */
  tableCleared: boolean;
  /** 叙事记忆是否清空成功 */
  narrativeCleared: boolean;
  errors: string[];
}

/**
 * 清空某个对话（chatId = 角色卡名，回退角色卡 id）的记忆表格与叙事记忆。
 * 只清理记忆，不触碰聊天消息本身（消息由调用方负责）。
 */
export function clearConversationMemory(chatId: string): ConversationMemoryClearResult {
  const errors: string[] = [];
  let tableCleared = false;
  let narrativeCleared = false;

  try {
    chatLogService.clearTableData(chatId);
    tableCleared = true;
  } catch (error) {
    errors.push(`记忆表格清理失败：${error instanceof Error ? error.message : String(error)}`);
  }

  try {
    narrativeMemoryStore.clear(chatId);
    narrativeCleared = true;
  } catch (error) {
    errors.push(`叙事记忆清理失败：${error instanceof Error ? error.message : String(error)}`);
  }

  return { tableCleared, narrativeCleared, errors };
}
