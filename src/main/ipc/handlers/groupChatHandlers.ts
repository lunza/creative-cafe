import { ipcMain } from 'electron';
import { groupChatStorageService } from '../../services/groupChat/GroupChatStorageService';
import { groupChatOutlineService } from '../../services/groupChat/GroupChatOutlineService';
import { groupChatSetupGeneratorService } from '../../services/groupChat/GroupChatSetupGeneratorService';
import type {
  GroupChatDeleteResult,
  GroupChatDirectSpeakerRequest,
  GroupChatDirectSpeakerResult,
  GroupChatGenerateOutlineRequest,
  GroupChatGenerateOutlineResult,
  GroupChatGenerateSetupRequest,
  GroupChatGenerateSetupResult,
  GroupChatListResult,
  GroupChatLoadResult,
  GroupChatSaveResult,
  GroupChatSession,
} from '../../../shared/types/groupChat.types';
import type { ChatSessionV3 } from '../../../shared/types/chatMode.types';

/**
 * 群聊模式 IPC。
 *
 * Spec: add-group-chat-mode / Task 1.3 + Task 6.1
 * 通道：groupChat:listSessions / loadSession / saveSession / deleteSession / generateOutline / directSpeaker
 */
export function registerGroupChatHandlers(): void {
  ipcMain.handle('groupChat:listSessions', async (): Promise<GroupChatListResult> => {
    try {
      const sessions = await groupChatStorageService.listSessions();
      return { success: true, sessions };
    } catch (error) {
      console.error('[group-chat] 列出会话失败:', error);
      return { success: false, sessions: [], error: String(error) };
    }
  });

  ipcMain.handle(
    'groupChat:loadSession',
    async (_event, id: string): Promise<GroupChatLoadResult> => {
      try {
        const session = await groupChatStorageService.loadSession(id);
        if (!session) {
          return { success: false, error: '会话不存在' };
        }
        // v3 会话在运行时是 GroupChatSession 的超集，渲染层由 StorageAdapter 按 schemaVersion 分流
        return { success: true, session: session as GroupChatSession };
      } catch (error) {
        console.error('[group-chat] 载入会话失败:', error);
        return { success: false, error: String(error) };
      }
    }
  );

  ipcMain.handle(
    'groupChat:saveSession',
    async (_event, session: GroupChatSession | ChatSessionV3): Promise<GroupChatSaveResult> => {
      try {
        const { updatedAt } = await groupChatStorageService.saveSession(session);
        return { success: true, updatedAt };
      } catch (error) {
        console.error('[group-chat] 保存会话失败:', error);
        return { success: false, error: String(error) };
      }
    }
  );

  ipcMain.handle(
    'groupChat:deleteSession',
    async (_event, id: string): Promise<GroupChatDeleteResult> => {
      try {
        await groupChatStorageService.deleteSession(id);
        return { success: true };
      } catch (error) {
        console.error('[group-chat] 删除会话失败:', error);
        return { success: false, error: String(error) };
      }
    }
  );

  ipcMain.handle(
    'groupChat:generateOutline',
    async (_event, request: GroupChatGenerateOutlineRequest): Promise<GroupChatGenerateOutlineResult> => {
      try {
        return await groupChatOutlineService.generateOutline(request);
      } catch (error) {
        console.error('[group-chat] 生成大纲失败:', error);
        return { success: false, error: String(error) };
      }
    }
  );

  ipcMain.handle(
    'groupChat:directSpeaker',
    async (_event, request: GroupChatDirectSpeakerRequest): Promise<GroupChatDirectSpeakerResult> => {
      try {
        return await groupChatOutlineService.pickNextSpeaker(request);
      } catch (error) {
        console.error('[group-chat] AI 选人失败:', error);
        return { success: false, error: String(error) };
      }
    }
  );

  ipcMain.handle(
    'groupChat:generateSetup',
    async (_event, request: GroupChatGenerateSetupRequest): Promise<GroupChatGenerateSetupResult> => {
      try {
        return await groupChatSetupGeneratorService.generateSetup(request);
      } catch (error) {
        console.error('[group-chat] 生成设定失败:', error);
        return { success: false, error: String(error) };
      }
    }
  );

  console.log('[group-chat] handler 已注册（会话 CRUD + 大纲 + 选人 + 设定生成）');
}
