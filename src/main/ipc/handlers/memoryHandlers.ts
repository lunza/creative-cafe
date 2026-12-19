/**
 * 记忆插件 IPC 处理器 - 聚合注册入口。
 *
 * 记忆表格（表格模板 / 表格文件 / AI 整理 / 外部批处理）已全部下线：
 *   - memory/memorySessionHandlers.ts   清空对话、记忆目录、角色聊天记录与向量化
 *   - memory/narrativeMemoryHandlers.ts 叙事记忆（上下文 / 写入 / 卷回 / 事实维护 / 压缩）
 */
import path from 'path';
import { resolveUserDataPlaceholder } from '../../utils/appPath';
import { getStorageService } from '../../services/storageService';
import { chatLogService } from '../../services/memory/chatLogService';
import { registerMemorySessionHandlers } from './memory/memorySessionHandlers';
import { registerNarrativeMemoryHandlers } from './memory/narrativeMemoryHandlers';

export function registerMemoryHandlers() {
  try {
    const storageService = getStorageService();
    const settings = storageService.getSettings();
    if (settings && settings.memoryPath) {
      const resolvedPath = resolveUserDataPlaceholder(settings.memoryPath);
      const chatsDir = path.join(resolvedPath, 'chats');
      console.log('[registerMemoryHandlers] 从设置中加载聊天记录路径:', chatsDir);
      chatLogService.setChatsDir(chatsDir);
    } else {
      const defaultPath = resolveUserDataPlaceholder('__USER_DATA__/data/memories');
      const chatsDir = path.join(defaultPath, 'chats');
      console.log('[registerMemoryHandlers] 使用默认聊天记录路径:', chatsDir);
      chatLogService.setChatsDir(chatsDir);
    }
  } catch (error) {
    console.error('[registerMemoryHandlers] 加载聊天记录路径失败:', error);
    const defaultPath = resolveUserDataPlaceholder('__USER_DATA__/data/memories');
    const chatsDir = path.join(defaultPath, 'chats');
    chatLogService.setChatsDir(chatsDir);
  }

  registerMemorySessionHandlers();
  registerNarrativeMemoryHandlers();

  console.log('记忆插件 IPC 处理器已注册');
}
