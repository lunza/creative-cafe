import { ipcMain } from 'electron';
import { chatStorageService, ChatMessage, TestChatData } from '../../services/ChatStorageService';
import { chatVectorizationService } from '../../services/ChatVectorizationService';
import { chatVersionService } from '../../services/ChatVersionService';
import { versionLinkerService } from '../../services/VersionLinkerService';
import type { CharacterTraitItem } from '../../../shared/types/characterTrait.types';
// [2026-10-29] Spec: build-human-style-sample-calibration / Task 6（对话保存时采集人类表达样本）
import { humanStyleService } from '../../services/humanStyle/humanStyleService';
// [2026-12-27] 对话多会话：会话索引、级联清理与 chatId 派生
import { getDialogueSessionService } from '../../services/dialogueSessionService';
import { getCharacterStateService } from '../../services/characterStateService';
import { clearConversationMemory } from '../../services/memory/conversationMemoryCleaner';
import { deriveSessionChatId, sanitizeDialogueSessionId } from '../../../shared/utils/chatIdentity';

function getCharacterTestChat(creativeId: string, characterCardId: string, sessionId?: string): Promise<TestChatData | null> {
  return chatStorageService.getTestChat(creativeId, characterCardId, sessionId);
}

async function saveCharacterTestChat(
  creativeId: string,
  characterCardId: string,
  characterCardName: string,
  messages: ChatMessage[],
  // 【Spec: enhance-conversation-image-auditability / Task 7.2】
  // sessionTraits 为对话级字段（不在 messages 内），由渲染进程 characterChatStore
  // 从 currentTestChat.sessionTraits 读取后透传。undefined 表示重置（不写入或清空字段）。
  sessionTraits?: CharacterTraitItem[],
  // [2026-12-27] 所属对话会话（缺省 = 默认会话，兼容存量数据）
  dialogueSessionId?: string
): Promise<TestChatData> {
  const sid = sanitizeDialogueSessionId(dialogueSessionId);
  const existingChat = await chatStorageService.getTestChat(creativeId, characterCardId, sid);

  if (existingChat) {
    existingChat.messages = messages;
    existingChat.updatedAt = Date.now();
    existingChat.dialogueSessionId = sid;
    // 透传 sessionTraits：undefined 时显式置为 undefined（JSON.stringify 会省略该字段，
    // 实现重置语义）；数组时直接赋值（渲染进程已深拷贝，主进程无需再次拷贝）
    existingChat.sessionTraits = sessionTraits;
    await chatStorageService.saveTestChat(existingChat);
  } else {
    const newChat: TestChatData = {
      id: `test-chat-${Date.now()}`,
      creativeId,
      characterCardId,
      characterCardName,
      messages,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      dialogueSessionId: sid,
      // 仅当传入有效数组时写入 sessionTraits（undefined 时省略字段，保持新对话默认无临时特征）
      ...(Array.isArray(sessionTraits) ? { sessionTraits } : {})
    };
    await chatStorageService.saveTestChat(newChat);
  }

  // [2026-12-27] 同步会话元信息（消息数 / 摘要 / 更新时间），供会话列表展示
  try {
    const last = [...messages].reverse().find(m => m && typeof m.content === 'string' && m.content.trim());
    await getDialogueSessionService().touch(creativeId, characterCardId, sid, {
      messageCount: messages.length,
      preview: last ? last.content.replace(/\s+/g, ' ').slice(0, 80) : '',
      title: characterCardName,
    });
  } catch (error) {
    console.warn('[saveCharacterTestChat] 会话元信息同步失败（忽略）:', error);
  }

  // 创建聊天版本（UI 版本列表依赖此文件）
  const chatVersionFilePath = await chatVersionService.createVersion(characterCardName, messages, {
    creativeId,
    characterCardId,
    characterCardName,
    savedAt: Date.now(),
  });

  // 【Spec: enhance-conversation-image-auditability / Task 1】
  // 创建联动版本：复用 createVersion 已生成的聊天版本文件，写入版本索引。
  try {
    await versionLinkerService.createLinkedVersion(characterCardName, {
      messages,
      triggerType: 'auto',
      source: 'system',
      description: 'Auto-saved linked version',
      existingChatVersionFilePath: chatVersionFilePath,
    });
  } catch (error) {
    console.error('[saveCharacterTestChat] Failed to create linked version:', error);
  }

  // 返回最新保存的对话（与 saveTestChat 返回值一致）
  const saved = await chatStorageService.getTestChat(creativeId, characterCardId, sid);

  // [2026-10-29] Spec: build-human-style-sample-calibration / Task 6
  // 采集用户真实消息为人类表达样本。失败只记日志，不影响保存结果与返回值。
  // （humanStyleService 只依赖 ChatStorageService，不反向依赖本 handler，无循环依赖）
  try {
    await humanStyleService.collectFromChat(
      messages,
      `${creativeId}::${characterCardId}`,
      characterCardName
    );
  } catch (error) {
    console.error('[saveCharacterTestChat] humanStyle 采集失败:', error);
  }

  return saved ?? {
    id: `test-chat-${Date.now()}`,
    creativeId,
    characterCardId,
    characterCardName,
    messages,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    dialogueSessionId: sid,
    sessionTraits,
  };
}

async function deleteCharacterTestChat(creativeId: string, characterCardId: string, sessionId?: string): Promise<boolean> {
  return await chatStorageService.deleteTestChat(creativeId, characterCardId, sessionId);
}

/**
 * [2026-12-27] 删除某个对话会话并级联清理其数据：
 * 聊天记录 → 角色状态与状态版本 → 叙事记忆 → 会话索引项。任一步失败不阻断其余步骤。
 */
async function deleteDialogueSession(
  creativeId: string,
  characterCardId: string,
  characterCardName: string,
  sessionId: string
) {
  const sid = sanitizeDialogueSessionId(sessionId);
  const chatId = deriveSessionChatId(characterCardId, characterCardName, sid);
  await chatStorageService.deleteTestChat(creativeId, characterCardId, sid).catch(error => {
    console.warn('[dialogueSession:delete] 聊天记录清理失败:', error);
  });
  try {
    await getCharacterStateService().delete(chatId);
  } catch (error) {
    console.warn('[dialogueSession:delete] 状态清理失败:', error);
  }
  try {
    clearConversationMemory(chatId);
  } catch (error) {
    console.warn('[dialogueSession:delete] 叙事记忆清理失败:', error);
  }
  return await getDialogueSessionService().remove(creativeId, characterCardId, sid);
}

function getAllCharacterTestChats(): Promise<TestChatData[]> {
  return chatStorageService.getAllTestChats();
}

export function registerCharacterChatHandlers(): void {
  ipcMain.handle('characterChat:getTestChat', async (_event, creativeId: string, characterCardId: string, sessionId?: string) => {
    return await getCharacterTestChat(creativeId, characterCardId, sessionId);
  });
  
  ipcMain.handle('characterChat:saveTestChat', async (
    _event,
    creativeId: string,
    characterCardId: string,
    characterCardName: string,
    messages: ChatMessage[],
    // 【Spec: enhance-conversation-image-auditability / Task 7.2】
    // 第 5 个参数：sessionTraits（可选），undefined 表示重置
    sessionTraits?: CharacterTraitItem[],
    // [2026-12-27] 第 6 个参数：所属对话会话（缺省 = 默认会话）
    dialogueSessionId?: string
  ) => {
    return await saveCharacterTestChat(creativeId, characterCardId, characterCardName, messages, sessionTraits, dialogueSessionId);
  });
  
  ipcMain.handle('characterChat:deleteTestChat', async (_event, creativeId: string, characterCardId: string, sessionId?: string) => {
    return await deleteCharacterTestChat(creativeId, characterCardId, sessionId);
  });

  // ===== 对话多会话管理（v2.10.0） =====
  ipcMain.handle('dialogueSession:list', async (_event, creativeId: string, characterCardId: string) => {
    return await getDialogueSessionService().list(creativeId, characterCardId);
  });

  ipcMain.handle('dialogueSession:create', async (_event, creativeId: string, characterCardId: string, title?: string) => {
    return await getDialogueSessionService().create(creativeId, characterCardId, title);
  });

  ipcMain.handle('dialogueSession:activate', async (_event, creativeId: string, characterCardId: string, sessionId: string) => {
    return await getDialogueSessionService().activate(creativeId, characterCardId, sessionId);
  });

  ipcMain.handle('dialogueSession:rename', async (_event, creativeId: string, characterCardId: string, sessionId: string, title: string) => {
    return await getDialogueSessionService().rename(creativeId, characterCardId, sessionId, title);
  });

  ipcMain.handle('dialogueSession:delete', async (
    _event,
    creativeId: string,
    characterCardId: string,
    characterCardName: string,
    sessionId: string
  ) => {
    return await deleteDialogueSession(creativeId, characterCardId, characterCardName, sessionId);
  });
  
  ipcMain.handle('characterChat:getAllTestChats', async () => {
    return await getAllCharacterTestChats();
  });
  
  ipcMain.handle('characterChat:clearCache', async () => {
    chatStorageService.clearCache();
    return { success: true };
  });
  
  ipcMain.handle('chatVector:vectorize', async (_event, characterId: string, messages: ChatMessage[]) => {
    return await chatVectorizationService.vectorizeChat(characterId, messages);
  });

  ipcMain.handle('chatVector:delete', async (_event, characterId: string) => {
    return await chatVectorizationService.deleteVectorization(characterId);
  });

  ipcMain.handle('chatVector:search', async (_event, characterId: string, query: string, topK?: number) => {
    return await chatVectorizationService.searchChatMessages(characterId, query, topK);
  });

  // 对话历史 RAG 检索（Spec: optimize-chat-ai-intelligence / Task 7.3）
  // chatHistory:retrieve - 检索本会话历史消息的向量相似片段，注入 system prompt"区域 2"
  // chatHistory:vectorizeIncremental - 增量向量化最近消息（fire-and-forget，失败仅日志）
  ipcMain.handle('chatHistory:retrieve', async (
    _event,
    chatId: string,
    queryText: string,
    topK?: number,
    minScore?: number
  ) => {
    console.log(`[IPC] chatHistory:retrieve: entered, chatId=${chatId}, queryLen=${queryText?.length}, topK=${topK ?? 3}`);
    try {
      return await chatVectorizationService.retrieveChatHistory(
        chatId,
        queryText,
        topK ?? 3,
        minScore ?? 0.6
      );
    } catch (error) {
      console.error(`[IPC] chatHistory:retrieve: handler error (chatId=${chatId}):`, error);
      return []; // 返回空数组，与 retrieveChatHistory 内部失败时的行为一致
    }
  });

  ipcMain.handle('chatHistory:vectorizeIncremental', async (
    _event,
    chatId: string,
    messages: ChatMessage[]
  ) => {
    console.log(`[IPC] chatHistory:vectorizeIncremental: entered, chatId=${chatId}, messages=${messages?.length}`);
    try {
      await chatVectorizationService.vectorizeIncremental(chatId, messages);
      return { success: true };
    } catch (error) {
      console.error(`[IPC] chatHistory:vectorizeIncremental: handler error (chatId=${chatId}):`, error);
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('chatVersion:getVersions', async (_event, characterCardName: string) => {
    return await chatVersionService.getVersionList(characterCardName);
  });

  ipcMain.handle('chatVersion:getVersionContent', async (_event, filePath: string) => {
    return await chatVersionService.getVersionContent(filePath);
  });

  ipcMain.handle('chatVersion:deleteVersion', async (_event, filePath: string) => {
    return await chatVersionService.deleteVersion(filePath);
  });

  ipcMain.handle('chatVersion:getVersionsDir', async (_event, characterCardName: string) => {
    return chatVersionService.getVersionsDir(characterCardName);
  });

  ipcMain.handle('chatVersion:getLinkedVersion', async (_event, characterCardName: string, versionLinkId: string) => {
    return await versionLinkerService.getLinkedVersion(characterCardName, versionLinkId);
  });

  ipcMain.handle('chatVersion:createLinkedVersion', async (_event, characterCardName: string, options: any) => {
    return await versionLinkerService.createLinkedVersion(characterCardName, options);
  });

  ipcMain.handle('chatVersion:getVersionIndex', async (_event, characterCardName: string) => {
    return await versionLinkerService.getVersionIndex(characterCardName);
  });

  ipcMain.handle('chatVersion:getChangeLog', async (_event, characterCardName: string, options?: any) => {
    return await versionLinkerService.getChangeLog(characterCardName, options);
  });

  ipcMain.handle('chatVersion:verifyConsistency', async (_event, characterCardName: string) => {
    return await versionLinkerService.verifyConsistency(characterCardName);
  });
}
