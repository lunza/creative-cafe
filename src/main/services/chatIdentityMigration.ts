/**
 * [2026-12-18] B-01 会话标识迁移服务。
 *
 * 背景：v2.3.0 之前对话会话键（chatId）规则为 `characterCardName || characterCardId`，
 * 聊天文件名为角色名截断 50 字。同名 / 长名近似角色会共享聊天文件、叙事记忆、
 * 角色状态与状态版本（串档）。
 *
 * 迁移规则：
 *  - 以 chats 目录中每份会话文件的 characterCardId 为准，重算新键 `deriveChatId(cardId)`；
 *  - 旧键 = `getLegacyChatId(name, cardId)`；旧键与新键不同时，把叙事记忆（SQLite）、
 *    角色状态文件、状态版本（SQLite）从旧键改挂到新键；
 *  - 目标键已有数据时一律不覆盖（幂等、可重复执行）；
 *  - 聊天文件本身的改名由 ChatStorageService.initDirectories() 的 migrateLegacyChatFiles 完成。
 *
 * 注意：对话历史向量（sourceId = chatId）不做迁移，新键下会由增量向量化自动重建；
 * 旧键下的向量条目成为孤立数据，不再被任何角色检索命中（不会串档）。
 */

import { chatStorageService, type TestChatData } from './ChatStorageService';
import { narrativeMemoryStore } from './memory/NarrativeMemoryStore';
import { getCharacterStateService } from './characterStateService';
import { getStateVersionService } from './StateVersionService';
import { deriveChatId, getLegacyChatId } from '../../shared/utils/chatIdentity';

export interface ChatIdentityMigrationResult {
  /** 扫描到的会话文件数 */
  scanned: number;
  /** 至少迁移了一项数据的会话数 */
  migrated: number;
  /** 无需迁移（已是新键或旧键不存在）的会话数 */
  skipped: number;
  errors: string[];
}

/**
 * 执行会话标识迁移（幂等）。主进程启动期在 IPC 就绪前 await 调用一次。
 */
export async function migrateChatIdentity(): Promise<ChatIdentityMigrationResult> {
  const result: ChatIdentityMigrationResult = { scanned: 0, migrated: 0, skipped: 0, errors: [] };

  let chats: TestChatData[] = [];
  try {
    // 触发 ChatStorageService 初始化（含旧聊天文件改名）
    chats = await chatStorageService.getAllTestChats();
  } catch (error) {
    result.errors.push(`读取会话列表失败：${error instanceof Error ? error.message : String(error)}`);
    return result;
  }

  const stateService = getCharacterStateService();
  const versionService = getStateVersionService();

  for (const chat of chats) {
    result.scanned++;
    const cardId = String(chat?.characterCardId || '').trim();
    if (!cardId) {
      result.skipped++;
      continue;
    }
    const newChatId = deriveChatId(cardId, chat?.characterCardName);
    const oldChatId = getLegacyChatId(chat?.characterCardName, cardId);
    if (!newChatId || !oldChatId || oldChatId === newChatId) {
      result.skipped++;
      continue;
    }

    let changed = false;

    try {
      if (narrativeMemoryStore.renameChat(oldChatId, newChatId)) changed = true;
    } catch (error) {
      result.errors.push(`叙事记忆迁移失败(${chat.characterCardName || cardId})：${error instanceof Error ? error.message : String(error)}`);
    }

    try {
      if (await stateService.renameChat(oldChatId, newChatId)) changed = true;
    } catch (error) {
      result.errors.push(`角色状态迁移失败(${chat.characterCardName || cardId})：${error instanceof Error ? error.message : String(error)}`);
    }

    try {
      if (await versionService.renameChat(oldChatId, newChatId)) changed = true;
    } catch (error) {
      result.errors.push(`状态版本迁移失败(${chat.characterCardName || cardId})：${error instanceof Error ? error.message : String(error)}`);
    }

    if (changed) result.migrated++;
    else result.skipped++;
  }

  return result;
}
