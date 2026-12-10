import fs from 'fs/promises';
import path from 'path';
import { getUserDataPath } from '../../utils/appPath';
import {
  GROUP_CHAT_SCHEMA_VERSION,
  findJudgeRole,
  normalizeGroupChatSession,
  type GroupChatSession,
  type GroupChatSessionSummary,
} from '../../../shared/types/groupChat.types';
import type { ChatSessionV3 } from '../../../shared/types/chatMode.types';

/** 合法的 v3 会话模式（用于无 `schemaVersion` 时的形状兜底判定）。 */
const CHAT_MODES: ReadonlySet<string> = new Set(['free', 'script', 'trpg']);

/**
 * v3 会话结构守卫（仅本文件使用，不外露到 shared）。
 *
 * v3 会话必须直通存储：`normalizeGroupChatSession` 会做**全量重建**，
 * 把 `mode`、`schemaVersion: 3` 以及消息信封字段（`kind` / `visibility` /
 * `roundIndex` / `phase` / `audit`）全部剥掉，导致「存进去读不回来」。
 * 这里只校验继续使用所必需的最小结构，命中即原样读写。
 */
function isChatSessionV3(raw: unknown): raw is ChatSessionV3 {
  if (typeof raw !== 'object' || raw === null) return false;

  const candidate = raw as {
    schemaVersion?: unknown;
    id?: unknown;
    cast?: unknown;
    messages?: unknown;
    mode?: unknown;
  };

  if (typeof candidate.id !== 'string') return false;
  if (!Array.isArray(candidate.cast) || !Array.isArray(candidate.messages)) return false;
  if (candidate.schemaVersion === 3) return true;

  // `schemaVersion` 在部分链路（旧 store 回写、外部导入）可能缺失。
  // 只要消息信封具备 v3 形状（roundIndex / visibility / kind）且 mode 合法，同样按 v3 直通，
  // 否则会走 `normalizeGroupChatSession` 把 mode 与消息字段整体剥掉，造成「消息落盘为空」。
  if (typeof candidate.mode !== 'string' || !CHAT_MODES.has(candidate.mode)) return false;
  if (candidate.messages.length === 0) return false;

  return candidate.messages.every((message) => {
    if (typeof message !== 'object' || message === null) return false;
    const envelope = message as { roundIndex?: unknown; visibility?: unknown; kind?: unknown };
    return (
      typeof envelope.roundIndex === 'number' &&
      typeof envelope.visibility === 'string' &&
      typeof envelope.kind === 'string'
    );
  });
}

/** 存储层可落盘的会话：v2（历史结构）与 v3（当前结构）。 */
type StoredSession = GroupChatSession | ChatSessionV3;

/** 归档子目录（与主文件同目录，不参与 `listSessions` 扫描）。 */
const ARCHIVE_DIR = 'archive';

/** 主文件字节上限：超过才考虑滚动归档。 */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** 触发归档的最小消息条数（少于该值不归档，避免频繁拆小文件）。 */
const MIN_MESSAGES_TO_ARCHIVE = 400;

/** 主文件保留的最近消息条数。 */
const RETAINED_MESSAGES = 200;

/**
 * 群聊会话持久化服务。
 *
 * Spec: add-group-chat-mode / Task 1.2
 *
 * - 目录独立：`{userData}/data/groupChats`，与既有 `data/memories/chats` 完全隔离。
 * - 文件名 = 安全化后的会话 id，禁止路径穿越。
 * - 写入采用「临时文件 + rename」原子替换，避免半截 JSON。
 */
class GroupChatStorageService {
  private readonly baseDir: string;

  constructor(baseDir?: string) {
    // 允许注入目录（单测使用临时目录，避免写入真实 AppData）
    this.baseDir = baseDir || path.join(getUserDataPath(), 'data', 'groupChats');
  }

  /** 仅允许字母/数字/下划线/短横线，长度 ≤ 80，防止路径穿越与非法文件名 */
  sanitizeSessionId(id: string): string {
    const raw = typeof id === 'string' ? id.trim() : '';
    const safe = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    return safe || '';
  }

  private async ensureDir(): Promise<void> {
    await fs.mkdir(this.baseDir, { recursive: true });
  }

  private filePath(id: string): string {
    return path.join(this.baseDir, `${this.sanitizeSessionId(id)}.json`);
  }

  private archiveDir(): string {
    return path.join(this.baseDir, ARCHIVE_DIR);
  }

  /** 归档文件名：`<sessionId>-r<起始轮次>.json`（起始轮次取首条归档消息的 roundIndex）。 */
  private archivePath(sessionId: string, startRound: number): string {
    return path.join(this.archiveDir(), `${sessionId}-r${startRound}.json`);
  }

  /** 读取单条消息的轮次（v2 可选字段缺省视为 1）。 */
  private messageRound(message: unknown): number {
    const round = (message as { roundIndex?: unknown } | null)?.roundIndex;
    return typeof round === 'number' && Number.isFinite(round) ? round : 1;
  }

  /** 写入归档文件（覆盖同名文件，保证重复保存幂等）。 */
  private async writeArchive(sessionId: string, messages: unknown[]): Promise<string> {
    await fs.mkdir(this.archiveDir(), { recursive: true });
    const startRound = this.messageRound(messages[0]);
    const target = this.archivePath(sessionId, startRound);
    await fs.writeFile(
      target,
      JSON.stringify({ sessionId, archivedAt: Date.now(), messages }, null, 2),
      'utf-8',
    );
    return path.basename(target);
  }

  /** 按起始轮次升序合并该会话的全部归档消息（无归档时返回空数组）。 */
  private async readArchivedMessages(sessionId: string): Promise<unknown[]> {
    let names: string[];
    try {
      names = await fs.readdir(this.archiveDir());
    } catch {
      return [];
    }

    const prefix = `${sessionId}-r`;
    const matched = names
      .filter((name) => name.startsWith(prefix) && name.endsWith('.json'))
      .sort((a, b) => this.archiveStartRound(a) - this.archiveStartRound(b));

    const merged: unknown[] = [];
    for (const name of matched) {
      try {
        const raw = await fs.readFile(path.join(this.archiveDir(), name), 'utf-8');
        const parsed = JSON.parse(raw) as { messages?: unknown };
        if (Array.isArray(parsed.messages)) merged.push(...parsed.messages);
      } catch (error) {
        console.warn('[GroupChatStorage] 跳过损坏的归档文件:', name, error);
      }
    }
    return merged;
  }

  /** 从归档文件名解析起始轮次（无匹配时按 0 处理，排在最前）。 */
  private archiveStartRound(name: string): number {
    const matched = /-r(\d+)\.json$/.exec(name);
    return matched ? Number(matched[1]) : 0;
  }

  private summarize(session: GroupChatSession): GroupChatSessionSummary {
    const last = session.messages[session.messages.length - 1];
    const judge = findJudgeRole(session);
    const trpgEnabled = !!session.config.trpg?.enabled;
    return {
      id: session.id,
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      castNames: session.cast
        .filter((role) => role.kind !== 'judge')
        .map((role) => role.displayName || role.characterCardName),
      messageCount: session.messages.length,
      avatarDataUrls: session.cast
        .filter((role) => role.kind !== 'judge')
        .map((role) => role.avatarDataUrl || '')
        .filter((url): url is string => Boolean(url)),
      lastMessagePreview: last ? `${last.speakerName}: ${last.content.slice(0, 40)}` : undefined,
      mode: trpgEnabled ? 'trpg' : 'free',
      judgeName: trpgEnabled ? judge?.displayName || session.config.trpg?.judgeName : undefined,
    };
  }

  /** v3 会话摘要：字段口径与 v2 对齐，但消息作者需按 `authorId` 从席位反查。 */
  private summarizeV3(session: ChatSessionV3): GroupChatSessionSummary {
    const last = session.messages[session.messages.length - 1];
    const judge = session.cast.find((role) => role.kind === 'judge');

    let lastMessagePreview: string | undefined;
    if (last) {
      const author = session.cast.find((role) => role.id === last.authorId);
      // v3 消息没有 `speakerName`，能解析到席位就用展示名，否则退回 authorId
      const speakerName = author ? author.displayName || author.characterCardName : last.authorId;
      lastMessagePreview = `${speakerName}: ${last.content.slice(0, 40)}`;
    }

    return {
      id: session.id,
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      castNames: session.cast
        .filter((role) => role.kind !== 'judge')
        .map((role) => role.displayName || role.characterCardName),
      messageCount: session.messages.length,
      avatarDataUrls: session.cast
        .filter((role) => role.kind !== 'judge')
        .map((role) => role.avatarDataUrl || '')
        .filter((url): url is string => Boolean(url)),
      lastMessagePreview,
      // 摘要只区分「跑团 / 非跑团」，v3 的 script 归入 free 口径（共享摘要类型未改）
      mode: session.mode === 'trpg' ? 'trpg' : 'free',
      judgeName: judge ? judge.displayName || judge.characterCardName : undefined,
    };
  }

  async listSessions(): Promise<GroupChatSessionSummary[]> {
    await this.ensureDir();
    let names: string[];
    try {
      names = await fs.readdir(this.baseDir);
    } catch (error) {
      console.warn('[GroupChatStorage] 读取目录失败:', error);
      return [];
    }

    const sessions: GroupChatSessionSummary[] = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      try {
        const raw = await fs.readFile(path.join(this.baseDir, name), 'utf-8');
        const parsed: unknown = JSON.parse(raw);
        // v3 直通：normalize 会全量重建并剥掉 v3 字段，故先判版本再分流
        if (isChatSessionV3(parsed)) {
          sessions.push(this.summarizeV3(parsed));
          continue;
        }
        const session = normalizeGroupChatSession(parsed);
        if (!session) continue;
        sessions.push(this.summarize(session));
      } catch (error) {
        console.warn('[GroupChatStorage] 跳过损坏的会话文件:', name, error);
      }
    }

    return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async loadSession(id: string): Promise<StoredSession | null> {
    const safe = this.sanitizeSessionId(id);
    if (!safe) return null;
    await this.ensureDir();
    try {
      const raw = await fs.readFile(this.filePath(safe), 'utf-8');
      const parsed: unknown = JSON.parse(raw);
      // 滚动归档：主文件只留最近 200 条，旧消息按起始轮次升序拼回，保证旧会话打开完整
      const archivedMessages = await this.readArchivedMessages(safe);
      // v3 直通：normalizeGroupChatSession 会全量重建，剥掉 mode/schemaVersion:3/消息信封字段
      if (isChatSessionV3(parsed)) {
        return this.mergeArchived(parsed, archivedMessages);
      }
      const session = normalizeGroupChatSession(parsed);
      return session ? this.mergeArchived(session, archivedMessages) : null;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        console.warn('[GroupChatStorage] 载入会话失败:', id, error);
      }
      return null;
    }
  }

  /** 把归档消息拼回主文件消息之前（无归档时原样返回）。 */
  private mergeArchived<T extends StoredSession>(session: T, archivedMessages: unknown[]): T {
    if (archivedMessages.length === 0) return session;
    return {
      ...session,
      messages: [...archivedMessages, ...session.messages],
    } as unknown as T;
  }

  async saveSession(session: StoredSession): Promise<{ updatedAt: number }> {
    const safe = this.sanitizeSessionId(session?.id);
    if (!safe) throw new Error('无效的会话 id');
    await this.ensureDir();

    const now = Date.now();
    const v3 = isChatSessionV3(session);
    let normalized: StoredSession;
    if (v3) {
      // v3 直通：normalizeGroupChatSession 会全量重建并剥掉 mode / schemaVersion: 3 /
      // 消息信封字段（kind/visibility/roundIndex/phase/audit），故只刷新 id 与 updatedAt，
      // 保留 schemaVersion: 3 原值，不改成 GROUP_CHAT_SCHEMA_VERSION（那是 v2 的结构版本）
      normalized = { ...session, id: safe, updatedAt: now };
    } else {
      const normalizedBase = normalizeGroupChatSession(session);
      if (!normalizedBase) throw new Error('无效的会话数据');
      normalized = {
        ...normalizedBase,
        id: safe,
        schemaVersion: GROUP_CHAT_SCHEMA_VERSION,
        updatedAt: now,
      };
    }

    console.log('[GroupChatStorage] save', {
      id: safe,
      v3,
      mode: (normalized as { mode?: unknown }).mode,
      messages: normalized.messages.length,
    });

    // 滚动归档：>5MB 且消息 >400 条时，把较早消息写入 archive/，主文件只留最近 200 条
    let payload: StoredSession = normalized;
    let json = JSON.stringify(normalized, null, 2);
    if (
      Buffer.byteLength(json, 'utf-8') > MAX_FILE_BYTES &&
      normalized.messages.length > MIN_MESSAGES_TO_ARCHIVE
    ) {
      const archivedMessages = normalized.messages.slice(0, normalized.messages.length - RETAINED_MESSAGES);
      const retainedMessages = normalized.messages.slice(-RETAINED_MESSAGES);
      const archiveName = await this.writeArchive(safe, archivedMessages);
      payload = {
        ...normalized,
        messages: retainedMessages,
        // 共享类型未定义该字段（不改共享类型）：用断言承载归档条数，供载入时确认归档存在
        runtime: { ...normalized.runtime, archivedMessageCount: archivedMessages.length },
      } as unknown as StoredSession;
      json = JSON.stringify(payload, null, 2);
      console.log(
        '[GroupChatStorage] 会话已滚动归档:',
        safe,
        `(${archivedMessages.length} 条 → ${archiveName}，主文件 ${retainedMessages.length} 条)`,
      );
    }

    const target = this.filePath(safe);
    const tmp = `${target}.tmp`;
    await fs.writeFile(tmp, json, 'utf-8');
    try {
      await fs.rename(tmp, target);
    } catch {
      // Windows 上目标被占用时 rename 可能失败：退化为覆盖写
      await fs.writeFile(target, json, 'utf-8');
      await fs.unlink(tmp).catch(() => undefined);
    }
    console.log('[GroupChatStorage] 会话已保存:', safe, `(${payload.messages.length} 条消息)`);
    return { updatedAt: now };
  }

  async deleteSession(id: string): Promise<void> {
    const safe = this.sanitizeSessionId(id);
    if (!safe) throw new Error('无效的会话 id');
    await this.ensureDir();
    await fs.unlink(this.filePath(safe)).catch((error) => {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') throw error;
    });
    console.log('[GroupChatStorage] 会话已删除:', safe);
  }

  getDirectory(): string {
    return this.baseDir;
  }
}

export const groupChatStorageService = new GroupChatStorageService();
export { GroupChatStorageService };
