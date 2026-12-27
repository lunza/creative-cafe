/**
 * 数值状态版本存储服务（主进程，SQLite）
 *
 * Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 1
 *
 * 把每次数值状态变动（AI 标签更新 / 手动编辑 / 重置 / 首轮初始化）记录为一条不可变版本行，
 * 支持按时间戳 / 版本关联 id 回退到任意历史点。区别于 characterStateService 的 20 轮 JSON 历史：
 * 这里是无上限的 SQLite 审计/回退数据源，回退时按 (chat_id, timestamp) 精确取目标点之前的最近快照。
 *
 * 复用 agent/infra/sqliteUtils（WAL + 事务 + 预编译缓存），构造器可注入 dbPath（测试用临时目录）。
 * 全程降级：better-sqlite3 缺失 / DB 打开失败 / 单条写入异常都不抛错，主流程照常。
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  openAgentDatabase,
  runTransaction,
  ensureSchema,
  prepareStatement,
  type SqliteDatabase,
} from './agent/infra/sqliteUtils';
import { getUserDataPath } from '../utils/appPath';

export type StateTriggerType = 'ai' | 'manual' | 'reset' | 'init' | 'rollback';

export interface StateVersionDelta {
  key: string;
  delta: number;
}

export interface RecordVersionInput {
  values: Record<string, number>;
  deltas?: StateVersionDelta[];
  triggerType?: StateTriggerType;
  versionLinkId?: string;
  messageId?: string;
  timestamp?: number;
}

interface StateVersionRow {
  timestamp: number;
  trigger_type: string;
  values_json: string;
}

const STATE_VERSION_SCHEMA: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS state_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    version_link_id TEXT,
    message_id TEXT,
    timestamp INTEGER NOT NULL,
    trigger_type TEXT NOT NULL DEFAULT 'ai',
    values_json TEXT NOT NULL,
    deltas_json TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_state_versions_chat_ts ON state_versions(chat_id, timestamp)`,
  `CREATE INDEX IF NOT EXISTS idx_state_versions_chat_link ON state_versions(chat_id, version_link_id)`,
];

/** 将 chatId 规整为存储键（防路径穿越 / 空值） */
function sanitizeChatId(chatId: string): string {
  return String(chatId ?? '').replace(/[/\\]/g, '_').replace(/\.\./g, '_').trim() || 'default';
}

export class StateVersionService {
  private db: SqliteDatabase | null = null;
  private readonly dbPath: string;
  private readonly dbFactory: (p: string) => Promise<SqliteDatabase>;

  /**
   * @param dbPath 可选数据库文件路径（测试注入临时目录）；缺省为 userData 下的 state-versions.db
   * @param dbFactory 可选数据库工厂（测试注入内存 fake）；缺省为 openAgentDatabase
   */
  constructor(dbPath?: string, dbFactory?: (p: string) => Promise<SqliteDatabase>) {
    this.dbPath = dbPath ?? path.join(getUserDataPath(), 'data', 'memories', 'state-versions.db');
    this.dbFactory = dbFactory ?? openAgentDatabase;
  }

  /** 打开 DB（lazy + 幂等），失败降级返回 null */
  private async ensureDb(): Promise<SqliteDatabase | null> {
    if (this.db) return this.db;
    try {
      const dir = path.dirname(this.dbPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      this.db = await this.dbFactory(this.dbPath);
      ensureSchema(this.db, [...STATE_VERSION_SCHEMA]);
      return this.db;
    } catch (err) {
      console.warn(`[StateVersionService] DB init failed (degrading): ${err instanceof Error ? err.message : String(err)}`);
      this.db = null;
      return null;
    }
  }

  /** 记录一条版本（不可变追加）。失败静默降级。 */
  async recordVersion(chatId: string, input: RecordVersionInput): Promise<void> {
    const db = await this.ensureDb();
    if (!db) return;
    try {
      const chat = sanitizeChatId(chatId);
      const ts = Number.isFinite(input.timestamp) ? (input.timestamp as number) : Date.now();
      const stmt = prepareStatement(db,
        `INSERT INTO state_versions (chat_id, version_link_id, message_id, timestamp, trigger_type, values_json, deltas_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`);
      runTransaction(db, () => {
        stmt.run(
          chat,
          input.versionLinkId ?? null,
          input.messageId ?? null,
          ts,
          input.triggerType ?? 'ai',
          JSON.stringify(input.values ?? {}),
          input.deltas && input.deltas.length > 0 ? JSON.stringify(input.deltas) : null,
        );
      });
    } catch (err) {
      console.warn(`[StateVersionService] recordVersion failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** 恢复到 targetTimestamp 之前（含）最近一条版本快照的 values；无则 null。 */
  async restoreAt(chatId: string, targetTimestamp: number): Promise<Record<string, number> | null> {
    const db = await this.ensureDb();
    if (!db) return null;
    try {
      const stmt = prepareStatement(db,
        `SELECT values_json FROM state_versions WHERE chat_id = ? AND timestamp <= ? ORDER BY timestamp DESC, id DESC LIMIT 1`);
      const row = stmt.get<StateVersionRow>(sanitizeChatId(chatId), targetTimestamp);
      return row ? (JSON.parse(row.values_json) as Record<string, number>) : null;
    } catch (err) {
      console.warn(`[StateVersionService] restoreAt failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  /** 按 versionLinkId 精确取最新一条版本的 values；无则 null。 */
  async restoreByVersionLinkId(chatId: string, versionLinkId: string): Promise<Record<string, number> | null> {
    const db = await this.ensureDb();
    if (!db) return null;
    try {
      const stmt = prepareStatement(db,
        `SELECT values_json FROM state_versions WHERE chat_id = ? AND version_link_id = ? ORDER BY timestamp DESC, id DESC LIMIT 1`);
      const row = stmt.get<StateVersionRow>(sanitizeChatId(chatId), versionLinkId);
      return row ? (JSON.parse(row.values_json) as Record<string, number>) : null;
    } catch (err) {
      console.warn(`[StateVersionService] restoreByVersionLinkId failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  /** 列出该 chat 的版本（时间倒序，最多 limit 条）。 */
  async listVersions(
    chatId: string,
    limit = 50,
  ): Promise<Array<{ timestamp: number; triggerType: string; values: Record<string, number> }>> {
    const db = await this.ensureDb();
    if (!db) return [];
    try {
      const stmt = prepareStatement(db,
        `SELECT timestamp, trigger_type, values_json FROM state_versions WHERE chat_id = ? ORDER BY timestamp DESC, id DESC LIMIT ?`);
      const rows = stmt.all<StateVersionRow>(sanitizeChatId(chatId), limit);
      return rows.map(r => ({
        timestamp: r.timestamp,
        triggerType: r.trigger_type,
        values: JSON.parse(r.values_json) as Record<string, number>,
      }));
    } catch {
      return [];
    }
  }

  /** [2026-12-27] 删除某会话的全部状态版本（删除对话会话时级联清理）。返回删除条数。 */
  async deleteAll(chatId: string): Promise<number> {
    const db = await this.ensureDb();
    if (!db) return 0;
    try {
      const stmt = prepareStatement(db, `DELETE FROM state_versions WHERE chat_id = ?`);
      const r = runTransaction(db, () => stmt.run(sanitizeChatId(chatId)));
      return r.changes;
    } catch {
      return 0;
    }
  }

  /** 保留最近 keep 条，删除更早的版本。返回删除条数。 */
  async prune(chatId: string, keep: number): Promise<number> {
    const db = await this.ensureDb();
    if (!db || keep <= 0) return 0;
    try {
      const chat = sanitizeChatId(chatId);
      const stmt = prepareStatement(db,
        `DELETE FROM state_versions WHERE chat_id = ? AND id NOT IN (
           SELECT id FROM state_versions WHERE chat_id = ? ORDER BY timestamp DESC, id DESC LIMIT ?
         )`);
      const r = runTransaction(db, () => stmt.run(chat, chat, keep));
      return r.changes;
    } catch {
      return 0;
    }
  }

  /** [2026-12-18] 会话标识迁移：旧 chatId 的版本历史改挂到新 chatId（目标已有数据时跳过）。 */
  async renameChat(oldChatId: string, newChatId: string): Promise<boolean> {
    const db = await this.ensureDb();
    if (!db) return false;
    const oldKey = sanitizeChatId(oldChatId);
    const newKey = sanitizeChatId(newChatId);
    if (!oldKey || !newKey || oldKey === newKey) return false;
    try {
      const srcRow = prepareStatement(db, 'SELECT COUNT(*) AS c FROM state_versions WHERE chat_id = ?')
        .get(oldKey) as { c: number } | undefined;
      if (!srcRow || !srcRow.c) return false;
      const destRow = prepareStatement(db, 'SELECT COUNT(*) AS c FROM state_versions WHERE chat_id = ?')
        .get(newKey) as { c: number } | undefined;
      if (destRow && destRow.c > 0) return false;
      const stmt = prepareStatement(db, 'UPDATE state_versions SET chat_id = ? WHERE chat_id = ?');
      runTransaction(db, () => stmt.run(newKey, oldKey));
      return true;
    } catch (err) {
      console.warn(`[StateVersionService] renameChat failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}

let _instance: StateVersionService | null = null;
export function getStateVersionService(): StateVersionService {
  if (!_instance) _instance = new StateVersionService();
  return _instance;
}
