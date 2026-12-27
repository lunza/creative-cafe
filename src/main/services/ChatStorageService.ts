import fs from 'fs/promises';
import path from 'path';
import { getUserDataPath } from '../utils/appPath';
import type { CharacterTraitItem } from '../../shared/types/characterTrait.types';
import type { StateChangeRecord } from '../../shared/characterState/types';
// [2026-12-18] B-01：会话文件名由 (creativeId, characterCardId) 稳定哈希派生，避免同名/长名角色串档
// [2026-12-27] 多会话：文件名再追加会话后缀，默认会话沿用旧文件名（存量数据零迁移）
import { deriveSessionChatFileKey, DEFAULT_DIALOGUE_SESSION, sanitizeDialogueSessionId, isCurrentChatFileName } from '../../shared/utils/chatIdentity';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  suggestedOptions?: string[];
  emotion?: string;
  /** AI 思考过程全文（Spec: reasoning-content-display-for-llamacpp / Task 2，推理后端 reasoning_content 独立通道） */
  reasoning?: string;
  /** [2026-12-08] 角色自驱标记（Spec: add-character-self-drive）：存在表示该条为 AI 自主叙述时间轴 */
  selfDrive?: {
    hours: number;
    fromStoryTime?: string;
    segmentIndex?: number;
    segmentTotal?: number;
  };
  /** [2026-12-27] 本轮数值变更记录（变更值 + 理由），气泡展示用，随消息持久化 */
  stateChanges?: StateChangeRecord[];
}

interface ChatData {
  id: string;
  creativeId: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

interface TestChatData extends ChatData {
  characterCardId: string;
  characterCardName: string;
  /**
   * 当前对话的临时特征覆盖（Spec: enhance-conversation-image-auditability / Task 7）。
   *
   * - 仅随对话持久化到 chats/{characterCardName}.json，不写入角色卡 traits.json manifest
   * - 存在时 executeImageGeneration 优先从此读取，而非 characterTraitStore.traits
   * - 未设置（undefined）时回退到角色卡 traits
   * - 由渲染进程 characterChatStore 的 setSessionTraits / resetSessionTraits /
   *   updateSessionTrait / addSessionTrait / removeSessionTrait 维护
   */
  sessionTraits?: CharacterTraitItem[];
  /**
   * [2026-12-27] 所属对话会话标识（缺省 = 默认会话，兼容存量聊天文件）。
   * 会话标识仅影响聊天文件名与 chatId 后缀，不影响消息结构。
   */
  dialogueSessionId?: string;
}

interface CacheEntry {
  data: any;
  timestamp: number;
}

class ChatStorageService {
  private baseDir: string;
  private cache: Map<string, CacheEntry>;
  private initialized: boolean;
  private initPromise: Promise<void> | null;

  private readonly CACHE_TTL = 60000;

  constructor() {
    const dataDir = path.join(getUserDataPath(), 'data', 'memories', 'chats');
    this.baseDir = dataDir;
    this.cache = new Map();
    this.initialized = false;
    this.initPromise = null;
  }

  private async initDirectories(): Promise<void> {
    if (this.initialized) return;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        await fs.mkdir(this.baseDir, { recursive: true });
        await this.migrateLegacyChatFiles();
        this.initialized = true;
        console.log('[ChatStorage] Directory initialized:', this.baseDir);
      })().finally(() => {
        this.initPromise = null;
      });
    }
    await this.initPromise;
  }

  /** 对外暴露初始化（供启动期会话标识迁移等显式调用） */
  async ensureInitialized(): Promise<void> {
    await this.initDirectories();
  }

  private isCurrentChatFileName(fileName: string): boolean {
    // [2026-12-27 重点修复] 统一走 chatIdentity.isCurrentChatFileName（含 `_<sessionId>` 后缀），
    // 否则多会话聊天文件会被 migrateLegacyChatFiles 当成旧文件删除/覆盖（历史丢失 + 反复要求选开局人设）
    return isCurrentChatFileName(fileName);
  }

  /**
   * [2026-12-18] 旧聊天文件迁移：
   * 旧文件名为角色名（截断 50 字），新文件名为 `cf_<hash>.json`。
   * 按文件内 creativeId + characterCardId 重算目标文件名并重命名；若目标已存在，
   * 保留 updatedAt 较新的一份（避免覆盖更新后的会话），删除旧文件。
   * 与文件名/数据结构无关的 JSON 文件不动。
   */
  private async migrateLegacyChatFiles(): Promise<void> {
    let files: string[] = [];
    try {
      files = await fs.readdir(this.baseDir);
    } catch {
      return;
    }
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      if (this.isCurrentChatFileName(file)) continue;
      const legacyPath = path.join(this.baseDir, file);
      try {
        const raw = await fs.readFile(legacyPath, 'utf8');
        const data = JSON.parse(raw);
        if (!data || typeof data !== 'object' || typeof data.characterCardId !== 'string' || typeof data.creativeId !== 'string') {
          continue;
        }
        // [2026-12-27 双保险] 只要文件明确属于某个非默认会话，就绝不参与旧文件迁移：
        // 迁移只处理「多会话改造之前的无 sessionId 存量文件」，避免任何情况下误删/覆盖会话数据。
        if (data.dialogueSessionId && sanitizeDialogueSessionId(data.dialogueSessionId) !== DEFAULT_DIALOGUE_SESSION) {
          continue;
        }
        const targetPath = this.getChatFilePath(data.creativeId, data.characterCardId);
        if (targetPath === legacyPath) continue;
        let legacyUpdatedAt = Number(data.updatedAt) || 0;
        let targetUpdatedAt = -1;
        try {
          const targetRaw = await fs.readFile(targetPath, 'utf8');
          const targetData = JSON.parse(targetRaw);
          targetUpdatedAt = Number(targetData?.updatedAt) || 0;
        } catch {
          /* 目标不存在或损坏 → 直接以旧文件迁移 */
        }
        if (targetUpdatedAt < 0) {
          // [2026-12-27 重点修复] 目标不存在 → 直接改名为当前格式（保留数据）。
          // 旧实现落到 else 分支把旧文件 unlink 掉，注释虽写「直接以旧文件迁移」，实际是删数据。
          await fs.rename(legacyPath, targetPath);
        } else if (targetUpdatedAt < legacyUpdatedAt) {
          // 旧文件更新：用旧文件替换目标
          await fs.unlink(targetPath).catch(() => undefined);
          await fs.rename(legacyPath, targetPath);
        } else {
          // 目标已是最新（或旧文件更旧）→ 只移除旧文件
          await fs.unlink(legacyPath);
        }
        console.log('[ChatStorage] Legacy chat file migrated:', { from: file, to: path.basename(targetPath) });
      } catch (error) {
        console.warn('[ChatStorage] Legacy chat migration skipped:', file, error instanceof Error ? error.message : String(error));
      }
    }
  }

  /** 聊天文件名：由创意 ID + 角色卡 ID + 会话标识派生（默认会话沿用旧文件名） */
  private getChatFilePath(creativeId: string, characterCardId: string, sessionId?: string): string {
    const fileName = `${deriveSessionChatFileKey(creativeId, characterCardId, sessionId)}.json`;
    return path.join(this.baseDir, fileName);
  }

  private getCacheKey(type: string, ...args: string[]): string {
    return `${type}_${args.join('_')}`;
  }

  private getFromCache(key: string): any | null {
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.timestamp < this.CACHE_TTL) {
      return cached.data;
    }
    this.cache.delete(key);
    return null;
  }

  private setCache(key: string, data: any): void {
    this.cache.set(key, { data, timestamp: Date.now() });
  }

  private invalidateCache(key: string): void {
    this.cache.delete(key);
  }

  clearCache(): void {
    this.cache.clear();
    console.log('[ChatStorage] Cache cleared');
  }

  async getTestChat(creativeId: string, characterCardId: string, sessionId?: string): Promise<TestChatData | null> {
    await this.initDirectories();

    const sid = sanitizeDialogueSessionId(sessionId);
    const cacheKey = this.getCacheKey('chat', creativeId, characterCardId, sid);
    const cached = this.getFromCache(cacheKey);
    if (cached) {
      return cached;
    }

    // 1) 优先按会话直接读目标文件（多会话下不会误读其它会话）
    try {
      const directPath = this.getChatFilePath(creativeId, characterCardId, sid);
      const raw = await fs.readFile(directPath, 'utf8');
      const chatData = JSON.parse(raw);
      if (chatData && typeof chatData === 'object') {
        if (Array.isArray(chatData.sessionTraits)) {
          chatData.sessionTraits = chatData.sessionTraits.map((t: any) => ({ ...t }));
        }
        this.setCache(cacheKey, chatData);
        return chatData as TestChatData;
      }
    } catch {
      /* 文件不存在或损坏 → 走扫描兜底 */
    }

    try {
      // 2) 扫描兜底：兼容存量文件（无 dialogueSessionId，视为默认会话）
      const files = await fs.readdir(this.baseDir);

      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        const filePathFull = path.join(this.baseDir, file);
        try {
          const data = await fs.readFile(filePathFull, 'utf8');
          const chatData = JSON.parse(data);
          const fileSession = sanitizeDialogueSessionId(chatData?.dialogueSessionId ?? DEFAULT_DIALOGUE_SESSION);
          if (chatData.creativeId === creativeId && chatData.characterCardId === characterCardId && fileSession === sid) {
            // 【Spec: enhance-conversation-image-auditability / Task 7.8】
            // 安全映射 sessionTraits：每个 trait 浅拷贝为新对象，避免跨 IPC 边界共享引用
            // 导致后续编辑污染缓存或 characterTraitStore state。
            if (Array.isArray(chatData.sessionTraits)) {
              chatData.sessionTraits = chatData.sessionTraits.map((t: any) => ({ ...t }));
            }
            const chatDataWithCache: TestChatData = chatData;
            this.setCache(cacheKey, chatDataWithCache);
            return chatDataWithCache;
          }
        } catch {
          continue;
        }
      }

      return null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      console.error('[ChatStorage] Failed to read chat:', { creativeId, characterCardId, sid, error });
      return null;
    }
  }

  async saveTestChat(data: TestChatData): Promise<TestChatData> {
    await this.initDirectories();

    
    const { creativeId, characterCardId, characterCardName, dialogueSessionId } = data;
    const sid = sanitizeDialogueSessionId(dialogueSessionId);
    const filePath = this.getChatFilePath(creativeId, characterCardId, sid);
    const cacheKey = this.getCacheKey('chat', creativeId, characterCardId, sid);

    try {
      const payload: TestChatData = { ...data, dialogueSessionId: sid };
      await fs.writeFile(filePath, JSON.stringify(payload, null, 2), 'utf8');
      // 清理同一会话的其它残留文件（旧命名 / 重复文件），保证目录中每个会话只有一份。
      // ⚠️ 多会话：必须按「同一会话」过滤，绝不能删掉同角色卡的其他会话文件。
      try {
        const targetName = path.basename(filePath);
        const files = await fs.readdir(this.baseDir);
        for (const file of files) {
          if (file === targetName || !file.endsWith('.json')) continue;
          const otherPath = path.join(this.baseDir, file);
          try {
            const raw = await fs.readFile(otherPath, 'utf8');
            const other = JSON.parse(raw);
            const otherSession = sanitizeDialogueSessionId(other?.dialogueSessionId ?? DEFAULT_DIALOGUE_SESSION);
            if (
              other?.creativeId === creativeId &&
              other?.characterCardId === characterCardId &&
              otherSession === sid
            ) {
              await fs.unlink(otherPath);
            }
          } catch {
            continue;
          }
        }
      } catch { /* 清理失败不影响本次保存 */ }
      this.setCache(cacheKey, payload);
      console.log('[ChatStorage] Chat saved:', { creativeId, characterCardId, characterCardName, sessionId: sid, fileName: path.basename(filePath) });
      return payload;
    } catch (error) {
      console.error('[ChatStorage] Failed to save chat:', { creativeId, characterCardId, sid, error });
      throw error;
    }
  }

  async deleteTestChat(creativeId: string, characterCardId: string, sessionId?: string): Promise<boolean> {
    await this.initDirectories();

    const sid = sanitizeDialogueSessionId(sessionId);
    const cacheKey = this.getCacheKey('chat', creativeId, characterCardId, sid);

    try {
      const files = await fs.readdir(this.baseDir);
      let deleted = false;
      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        const filePath = path.join(this.baseDir, file);
        try {
          const data = await fs.readFile(filePath, 'utf8');
          const chatData = JSON.parse(data);
          const fileSession = sanitizeDialogueSessionId(chatData?.dialogueSessionId ?? DEFAULT_DIALOGUE_SESSION);
          if (chatData.creativeId === creativeId && chatData.characterCardId === characterCardId && fileSession === sid) {
            // 同一会话理论上只剩一份文件；仍循环清理全部匹配项，避免旧格式残留
            await fs.unlink(filePath);
            deleted = true;
            console.log('[ChatStorage] Chat deleted:', { creativeId, characterCardId, sessionId: sid, fileName: file });
          }
        } catch {
          continue;
        }
      }
      if (deleted) this.invalidateCache(cacheKey);
      return deleted;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return false;
      }
      console.error('[ChatStorage] Failed to delete chat:', { creativeId, characterCardId, error });
      throw error;
    }
  }

  async getAllTestChats(): Promise<TestChatData[]> {
    await this.initDirectories();


    const chats: TestChatData[] = [];

    try {
      const files = await fs.readdir(this.baseDir);

      for (const file of files) {
        if (!file.endsWith('.json')) continue;

        try {
          const filePath = path.join(this.baseDir, file);
          const data = await fs.readFile(filePath, 'utf8');
          const chatData: TestChatData = JSON.parse(data);
          // 【Spec: enhance-conversation-image-auditability / Task 7.8】
          // 安全映射 sessionTraits（与 getTestChat 保持一致，避免共享引用）
          if (Array.isArray(chatData.sessionTraits)) {
            chatData.sessionTraits = chatData.sessionTraits.map((t: any) => ({ ...t }));
          }
          chats.push(chatData);
        } catch (error) {
          console.warn('[ChatStorage] Failed to read chat file:', file, error);
        }
      }

      console.log('[ChatStorage] Loaded all chats:', chats.length);
      return chats;
    } catch (error) {
      console.error('[ChatStorage] Failed to list chats:', error);
      return [];
    }
  }
}

export const chatStorageService = new ChatStorageService();
export type { ChatMessage, ChatData, TestChatData };
