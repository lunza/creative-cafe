/**
 * 对话多会话索引服务（主进程）。
 *
 * [2026-12-27] 需求：同一角色卡可保存多个对话会话并切换，不再只能「清空后重开」。
 *
 * 存储：`<数据根>/data/memories/dialogue-sessions/cs_<hash16>.json`
 *   { version, activeSessionId, sessions: [{ id, title, createdAt, updatedAt, messageCount, preview }] }
 *
 * 隔离方式：会话标识只追加到 chatId / 聊天文件名后缀（见 shared/utils/chatIdentity），
 * 因此角色状态、叙事记忆、状态版本、对话历史向量天然按会话隔离，无需改动既有存储。
 * 默认会话 `default` 沿用旧 chatId 与旧聊天文件，存量数据零迁移。
 */
import fs from 'fs/promises';
import path from 'path';
import { mkdirSync } from 'fs';
import { getUserDataPath } from '../utils/appPath';
import {
  DEFAULT_DIALOGUE_SESSION,
  deriveSessionChatId,
  sanitizeDialogueSessionId,
  stableHash16,
} from '../../shared/utils/chatIdentity';
export interface DialogueSessionMeta {
  /** 会话标识（追加到 chatId / 聊天文件名后缀） */
  id: string;
  /** 展示标题 */
  title: string;
  createdAt: number;
  updatedAt: number;
  /** 消息条数（保存时同步，用于列表展示） */
  messageCount: number;
  /** 最近一条消息摘要 */
  preview: string;
}

export interface DialogueSessionIndex {
  version: 1;
  activeSessionId: string;
  sessions: DialogueSessionMeta[];
}

/** 列表返回体（附带各会话对应的 chatId，供渲染层直接使用） */
export interface DialogueSessionListResult {
  activeSessionId: string;
  sessions: Array<DialogueSessionMeta & { chatId: string }>;
}

const DEFAULT_TITLE = '主会话';

function safeTitle(raw?: string | null): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

/** 生成新会话 id：s_<时间 base36><随机 4 位>，文件系统安全且可排序 */
function newSessionId(): string {
  return `s_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export class DialogueSessionService {
  private dir: string;

  constructor(baseDir?: string) {
    const root = baseDir ?? getUserDataPath();
    this.dir = path.join(root, 'data', 'memories', 'dialogue-sessions');
    try {
      mkdirSync(this.dir, { recursive: true });
    } catch {
      /* 目录创建失败由后续读写抛出真实错误 */
    }
  }

  /**
   * 索引文件路径：只按角色卡 id 派生（对话会话属于角色卡，不随创意变化）。
   * 这样桌面端与 LAN / 移动端（拿不到 creativeId）能命中同一份会话索引。
   */
  private indexPath(characterCardId: string): string {
    const key = stableHash16(String(characterCardId ?? ''));
    return path.join(this.dir, `cs_${key}.json`);
  }

  private toList(_creativeId: string, characterCardId: string, index: DialogueSessionIndex): DialogueSessionListResult {
    return {
      activeSessionId: index.activeSessionId,
      sessions: index.sessions.map(s => ({
        ...s,
        chatId: deriveSessionChatId(characterCardId, '', s.id),
      })),
    };
  }

  private async readIndex(_creativeId: string, characterCardId: string): Promise<DialogueSessionIndex> {
    try {
      const raw = await fs.readFile(this.indexPath(characterCardId), 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.sessions) && parsed.sessions.length > 0) {
        const sessions: DialogueSessionMeta[] = parsed.sessions
          .filter((s: any) => s && typeof s.id === 'string' && s.id)
          .map((s: any) => ({
            id: sanitizeDialogueSessionId(s.id),
            title: safeTitle(s.title) || DEFAULT_TITLE,
            createdAt: Number.isFinite(s.createdAt) ? Number(s.createdAt) : Date.now(),
            updatedAt: Number.isFinite(s.updatedAt) ? Number(s.updatedAt) : Date.now(),
            messageCount: Number.isFinite(s.messageCount) ? Number(s.messageCount) : 0,
            preview: typeof s.preview === 'string' ? s.preview.slice(0, 120) : '',
          }));
        if (sessions.length > 0) {
          const active = sanitizeDialogueSessionId(parsed.activeSessionId);
          return {
            version: 1,
            activeSessionId: sessions.some(s => s.id === active) ? active : sessions[0].id,
            sessions,
          };
        }
      }
    } catch {
      /* 不存在或损坏 → 重建默认会话（旧聊天文件仍按默认会话读取） */
    }
    const now = Date.now();
    return {
      version: 1,
      activeSessionId: DEFAULT_DIALOGUE_SESSION,
      sessions: [{
        id: DEFAULT_DIALOGUE_SESSION,
        title: DEFAULT_TITLE,
        createdAt: now,
        updatedAt: now,
        messageCount: 0,
        preview: '',
      }],
    };
  }

  private async writeIndex(_creativeId: string, characterCardId: string, index: DialogueSessionIndex): Promise<void> {
    try {
      mkdirSync(this.dir, { recursive: true });
      await fs.writeFile(this.indexPath(characterCardId), JSON.stringify(index, null, 2), 'utf-8');
    } catch (error) {
      console.error('[DialogueSession] 写入会话索引失败:', error);
    }
  }

  /** 列出该角色卡的全部会话（不存在时自动建立默认会话，保证至少一个） */
  async list(creativeId: string, characterCardId: string): Promise<DialogueSessionListResult> {
    const index = await this.readIndex(creativeId, characterCardId);
    await this.writeIndex(creativeId, characterCardId, index);
    return this.toList(creativeId, characterCardId, index);
  }

  /** 读取当前活动会话 id（LAN / 保存兜底用） */
  async getActiveSessionId(creativeId: string, characterCardId: string): Promise<string> {
    const index = await this.readIndex(creativeId, characterCardId);
    return index.activeSessionId;
  }

  /**
   * [2026-12-27] 解析某角色卡「当前活动会话」的 chatId。
   * 供 LAN / 移动端与首轮初始化等拿不到会话列表的链路复用，保证两端命中同一会话数据。
   */
  async getActiveChatId(characterCardId: string, characterCardName: string): Promise<string> {
    const active = await this.getActiveSessionId('', characterCardId);
    return deriveSessionChatId(characterCardId, characterCardName, active);
  }

  /** 新建会话并切换为活动会话 */
  async create(creativeId: string, characterCardId: string, title?: string): Promise<DialogueSessionListResult> {
    const index = await this.readIndex(creativeId, characterCardId);
    const id = newSessionId();
    const now = Date.now();
    index.sessions.push({
      id,
      title: safeTitle(title) || `会话 ${index.sessions.length + 1}`,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      preview: '',
    });
    index.activeSessionId = id;
    await this.writeIndex(creativeId, characterCardId, index);
    return this.toList(creativeId, characterCardId, index);
  }

  /** 切换活动会话 */
  async activate(creativeId: string, characterCardId: string, sessionId: string): Promise<DialogueSessionListResult> {
    const index = await this.readIndex(creativeId, characterCardId);
    const sid = sanitizeDialogueSessionId(sessionId);
    if (index.sessions.some(s => s.id === sid)) {
      index.activeSessionId = sid;
      await this.writeIndex(creativeId, characterCardId, index);
    }
    return this.toList(creativeId, characterCardId, index);
  }

  /** 重命名会话 */
  async rename(creativeId: string, characterCardId: string, sessionId: string, title: string): Promise<DialogueSessionListResult> {
    const index = await this.readIndex(creativeId, characterCardId);
    const sid = sanitizeDialogueSessionId(sessionId);
    const next = safeTitle(title);
    if (next) {
      const target = index.sessions.find(s => s.id === sid);
      if (target) {
        target.title = next;
        target.updatedAt = Date.now();
        await this.writeIndex(creativeId, characterCardId, index);
      }
    }
    return this.toList(creativeId, characterCardId, index);
  }

  /**
   * 删除会话（索引层）。会话数据（聊天文件 / 状态 / 记忆）由调用方一并清理。
   * 默认会话不允许删除（它承载存量数据），至少保留一个会话。
   */
  async remove(creativeId: string, characterCardId: string, sessionId: string): Promise<DialogueSessionListResult> {
    const index = await this.readIndex(creativeId, characterCardId);
    const sid = sanitizeDialogueSessionId(sessionId);
    if (sid === DEFAULT_DIALOGUE_SESSION) return this.toList(creativeId, characterCardId, index);
    const remaining = index.sessions.filter(s => s.id !== sid);
    if (remaining.length === 0) return this.toList(creativeId, characterCardId, index);
    index.sessions = remaining;
    if (index.activeSessionId === sid) index.activeSessionId = remaining[0].id;
    await this.writeIndex(creativeId, characterCardId, index);
    return this.toList(creativeId, characterCardId, index);
  }

  /**
   * 保存时同步会话元信息（消息数 / 摘要 / 更新时间）。
   * 会话不存在时自动登记（兼容「先用后建」的旧数据路径）。
   */
  async touch(
    creativeId: string,
    characterCardId: string,
    sessionId: string,
    info: { messageCount: number; preview?: string; title?: string }
  ): Promise<void> {
    const index = await this.readIndex(creativeId, characterCardId);
    const sid = sanitizeDialogueSessionId(sessionId);
    let target = index.sessions.find(s => s.id === sid);
    if (!target) {
      const now = Date.now();
      target = {
        id: sid,
        title: safeTitle(info.title) || (sid === DEFAULT_DIALOGUE_SESSION ? DEFAULT_TITLE : `会话 ${index.sessions.length + 1}`),
        createdAt: now,
        updatedAt: now,
        messageCount: 0,
        preview: '',
      };
      index.sessions.push(target);
    }
    target.messageCount = Math.max(0, Math.floor(info.messageCount || 0));
    if (typeof info.preview === 'string') target.preview = info.preview.slice(0, 120);
    target.updatedAt = Date.now();
    await this.writeIndex(creativeId, characterCardId, index);
  }
}

let _instance: DialogueSessionService | null = null;
export function getDialogueSessionService(): DialogueSessionService {
  if (!_instance) _instance = new DialogueSessionService();
  return _instance;
}
