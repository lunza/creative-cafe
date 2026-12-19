/**
 * 记忆中心类型定义（记忆表格已下线，仅保留聊天记录管理所需类型）
 */

export interface CharacterChatRecord {
  fileName: string;
  characterCardName: string;
  fileSize: number;
  lastModified: string;
  messageCount: number;
  filePath: string;
  creativeId: string;
  characterCardId: string;
  thumbnailPath?: string | null;
}

export interface VectorizeChatResult {
  success: boolean;
  messagesVectorized?: number;
  messagesFailed?: number;
  error?: string;
  messageVectorIds?: string[];
}
