/**
 * 聊天记录目录 / 读取服务（精简版）。
 *
 * 记忆表格及其整理/模板/外部处理已全部下线；本文件仅保留：
 *   - 日志与上下文工具 re-export（writing/* 等模块继续从这里 import addLog）
 *   - 聊天记录目录管理（chatsDir）
 *   - 聊天记录读取/搜索/筛选（供 AI agent searchChatHistory 使用）
 */

import path from 'path';
import { getUserDataPath } from '../../utils/appPath';

export {
  logger,
  addLog,
  generateNewRequestId,
  getCurrentRequestId,
  setRequestId,
  type ChatMessage,
  type ChatSession,
} from './logger';

import { createInitialContext, addLog, type ChatLogContext } from './logger';
import {
  getChatSessions,
  getChatSession,
  getChatMessages,
  searchChatMessages,
  filterChatMessages,
} from './chatSessionRepository';

export class ChatLogService {
  private ctx: ChatLogContext;

  constructor() {
    this.ctx = createInitialContext();
    const userDataPath = getUserDataPath();
    this.ctx.chatsDir = path.join(userDataPath, 'data', 'memories', 'chats');
    addLog(`聊天记录目录: ${this.ctx.chatsDir}`, 'debug');
  }

  /** 动态设置聊天记录目录 */
  setChatsDir(dir: string): void {
    this.ctx.chatsDir = dir;
    addLog(`聊天记录目录设置为: ${dir}`, 'debug');
  }

  getChatsDir(): string {
    return this.ctx.chatsDir;
  }

  async getChatSessions() {
    return getChatSessions(this.ctx);
  }

  async getChatSession(chatId: string) {
    return getChatSession(this.ctx, chatId);
  }

  async getChatMessages(chatId: string, page: number = 1, pageSize: number = 50) {
    return getChatMessages(this.ctx, chatId, page, pageSize);
  }

  async searchChatMessages(keyword: string, chatId?: string) {
    return searchChatMessages(this.ctx, keyword, chatId);
  }

  async filterChatMessages(chatId: string, filters: { sheetName?: string; startTime?: string; endTime?: string }) {
    return filterChatMessages(this.ctx, chatId, filters);
  }
}

export const chatLogService = new ChatLogService();
