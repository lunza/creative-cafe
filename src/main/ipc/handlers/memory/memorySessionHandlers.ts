/**
 * 记忆插件 - 清空对话记忆 / 记忆目录 / 角色卡聊天记录管理。
 *
 * 记忆表格、模板关联、AI 整理等逻辑已下线。
 */
import { ipcMain, IpcMainInvokeEvent } from 'electron';
import path from 'path';
import { getUserDataPath } from '../../../utils/appPath';
import { characterChatRecordService } from '../../../services/memory/characterChatRecordService';
import { clearConversationMemory } from '../../../services/memory/conversationMemoryCleaner';
import { chatVectorizationService } from '../../../services/ChatVectorizationService';
import { wrapHandler } from '../utils/wrapHandler';

export function registerMemorySessionHandlers(): void {
  // ========== 清空对话记忆 ==========

  /**
   * 清空对话时清理该对话的叙事记忆（仅清记忆，不触碰聊天消息）。
   */
  ipcMain.handle(
    'memory:clearConversation',
    wrapHandler(async (_event: IpcMainInvokeEvent, chatId: string) => {
      const result = clearConversationMemory(chatId);
      console.log(
        `[IPC] memory:clearConversation chatId=${chatId}, narrative=${result.narrativeCleared}`
      );
      return result;
    })
  );

  // ========== 通用工具 ==========

  ipcMain.on('memory:addLog', (_event, message, _type) => {
    console.log(`[MEMORY] ${message}`);
  });

  /**
   * 获取记忆目录路径
   */
  ipcMain.handle(
    'memory:getMemoryDirectory',
    wrapHandler(async (): Promise<string> => {
      return path.join(getUserDataPath(), 'data', 'memories');
    })
  );

  // ========== 角色卡聊天记录管理 ==========

  ipcMain.handle('memory:getCharacterChatRecords', async () => {
    try {
      console.log('[IPC] memory:getCharacterChatRecords');
      return characterChatRecordService.getCharacterChatRecords();
    } catch (error) {
      return [];
    }
  });

  ipcMain.handle('memory:getCharacterChatRecord', async (_event: IpcMainInvokeEvent, fileName: string) => {
    try {
      console.log('[IPC] memory:getCharacterChatRecord:', fileName);
      return characterChatRecordService.getCharacterChatRecord(fileName);
    } catch (error) {
      return null;
    }
  });

  ipcMain.handle('memory:saveCharacterChatRecord', async (_event: IpcMainInvokeEvent, fileName: string, content: string) => {
    try {
      console.log('[IPC] memory:saveCharacterChatRecord:', fileName);
      return characterChatRecordService.saveCharacterChatRecord(fileName, content);
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('memory:deleteCharacterChatRecord', async (_event: IpcMainInvokeEvent, fileName: string, characterCardName: string) => {
    try {
      console.log('[IPC] memory:deleteCharacterChatRecord:', fileName, characterCardName);
      return characterChatRecordService.deleteCharacterChatRecord(fileName, characterCardName);
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('memory:vectorizeCharacterChat', async (_event: IpcMainInvokeEvent, fileName: string) => {
    try {
      console.log('[IPC] memory:vectorizeCharacterChat:', fileName);
      const record = characterChatRecordService.getCharacterChatRecord(fileName);
      if (!record) {
        return { success: false, error: 'Chat record not found' };
      }
      const characterId = record.characterCardName;
      const messages = record.messages || [];
      return await chatVectorizationService.vectorizeChat(characterId, messages);
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('memory:getCharacterThumbnail', async (_event: IpcMainInvokeEvent, characterCardName: string) => {
    try {
      console.log('[IPC] memory:getCharacterThumbnail:', characterCardName);
      return await characterChatRecordService.getCharacterThumbnail(characterCardName);
    } catch (error) {
      return null;
    }
  });
}
