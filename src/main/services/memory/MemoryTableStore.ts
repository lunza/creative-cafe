/**
 * 记忆表格 SQLite 存储 —— 结构化数据行级存储 + 检索稳定性
 *
 * Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 7（轨道 C）
 *
 * 背景：记忆表格此前以整文件 JSON（{chatlog}/{safeChatId}.json）读写，整文件重写易损
 * （写盘中途崩溃 → JSON 损坏，丢整表数据）。本模块将表格迁入 SQLite，行级存储、
 * 事务原子写，WAL 模式提升并发读性能，对外 {sheets, headers, data} 模型保持不变。
 *
 * 设计：
 *  - 同步 API：better-sqlite3 是同步原生模块，打开后所有查询同步执行。与既有表格
 *    读写路径（getTableData / saveTableData / tableTemplateService 行操作）的同步签名一致，
 *    无需将调用链异步化。
 *  - 行级 schema：table_sheets（每 sheet 一行，存 headers）+ table_rows（每行一行，row_seq 定位）。
 *    整表替换 / 按行 upsert / 按行删除均为单事务，崩溃不残留半行。
 *  - 一次性迁移：load 时若 DB 无该 chat 数据而旧 JSON 存在，事务内导入 JSON 到 DB，
 *    此后 JSON 仅作为迁移源，不再被写入（避免双写发散）。
 *  - 降级：better-sqlite3 缺失 / 打开失败时，全部操作回退到旧 JSON 路径，主流程不中断。
 *    （对齐 StateVersionService 的降级范式；测试经构造器注入 fake dbFactory。）
 */
import fs from 'fs';
import path from 'path';
import { getUserDataPath } from '../../utils/appPath';
import {
  type SqliteDatabase,
  runTransaction,
  ensureSchema,
  prepareStatement,
} from '../agent/infra/sqliteUtils';
import { getSafeChatId } from './logger';

/** 表格数据模型（与旧 JSON 文件 {sheets, headers, data, sheetDescriptions} 结构一致） */
export interface MemoryTable {
  sheets: string[];
  headers: Record<string, string[]>;
  data: Record<string, Record<string, unknown>[]>;
  sheetDescriptions?: Record<string, string>;
}

export interface MemoryTableStoreOptions {
  /** DB 文件路径，默认 {userData}/data/memories/memory-tables.db */
  dbPath?: string;
  /** 旧 JSON 目录（一次性迁移源），默认 {userData}/data/memories/chatlog */
  legacyDir?: string;
  /** 测试注入：DB 工厂（同步）。默认用 better-sqlite3 打开。 */
  dbFactory?: (p: string) => SqliteDatabase;
}

const MEMORY_TABLE_SCHEMA: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS table_sheets (chat_id TEXT NOT NULL, sheet TEXT NOT NULL, headers_json TEXT, updated_at INTEGER, PRIMARY KEY(chat_id, sheet))`,
  `CREATE TABLE IF NOT EXISTS table_rows (chat_id TEXT NOT NULL, sheet TEXT NOT NULL, row_seq INTEGER NOT NULL, row_json TEXT NOT NULL, updated_at INTEGER, PRIMARY KEY(chat_id, sheet, row_seq))`,
  `CREATE INDEX IF NOT EXISTS idx_table_rows_chat_sheet ON table_rows(chat_id, sheet)`,
];

export class MemoryTableStore {
  private db: SqliteDatabase | null = null;
  private readonly dbPath: string;
  private readonly legacyDir: string;
  private readonly dbFactory: (p: string) => SqliteDatabase;

  constructor(opts?: MemoryTableStoreOptions) {
    this.dbPath = opts?.dbPath ?? path.join(getUserDataPath(), 'data', 'memories', 'memory-tables.db');
    this.legacyDir = opts?.legacyDir ?? path.join(getUserDataPath(), 'data', 'memories', 'chatlog');
    this.dbFactory = opts?.dbFactory ?? openMemoryTableDatabase;
  }

  /** 懒初始化 DB（幂等）。失败返回 null（降级到 JSON）。 */
  private ensureDb(): SqliteDatabase | null {
    if (this.db) return this.db;
    try {
      const dir = path.dirname(this.dbPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      this.db = this.dbFactory(this.dbPath);
      ensureSchema(this.db, MEMORY_TABLE_SCHEMA);
      return this.db;
    } catch (e) {
      console.warn('[MemoryTableStore] DB init failed (degrading to JSON):', (e as Error)?.message ?? e);
      this.db = null;
      return null;
    }
  }

  // ============ 旧 JSON 路径（迁移源 + 降级目标） ============
  private legacyPath(chatId: string): string {
    return path.join(this.legacyDir, `${getSafeChatId(chatId)}.json`);
  }

  private readLegacyJson(chatId: string): MemoryTable | null {
    const p = this.legacyPath(chatId);
    if (!fs.existsSync(p)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
      return {
        sheets: raw.sheets || [],
        headers: raw.headers || {},
        data: raw.data || {},
        sheetDescriptions: raw.sheetDescriptions || {},
      };
    } catch {
      return null;
    }
  }

  private writeLegacyJson(chatId: string, table: MemoryTable): void {
    if (!fs.existsSync(this.legacyDir)) fs.mkdirSync(this.legacyDir, { recursive: true });
    fs.writeFileSync(this.legacyPath(chatId), JSON.stringify(table, null, 2), 'utf8');
  }

  // ============ 读 ============

  /**
   * 读取整表。DB 优先（首次从旧 JSON 一次性迁移）；无 DB 时降级读旧 JSON。
   * @returns 表格数据，或 null（DB 与旧 JSON 均无数据）。
   */
  load(chatId: string): MemoryTable | null {
    const db = this.ensureDb();
    if (db) {
      const key = getSafeChatId(chatId);
      const hasSheets = (prepareStatement(db, 'SELECT COUNT(*) c FROM table_sheets WHERE chat_id=?').get(key) as { c: number } | undefined)?.c ?? 0;
      const hasRows = (prepareStatement(db, 'SELECT COUNT(*) c FROM table_rows WHERE chat_id=?').get(key) as { c: number } | undefined)?.c ?? 0;
      if (hasSheets > 0 || hasRows > 0) {
        return this.readFromDb(db, key);
      }
      // DB 无数据 → 一次性迁移旧 JSON
      const legacy = this.readLegacyJson(chatId);
      if (legacy && (legacy.sheets.length > 0 || Object.keys(legacy.data || {}).length > 0)) {
        this.saveToDb(db, key, legacy);
        return this.readFromDb(db, key);
      }
      return null;
    }
    return this.readLegacyJson(chatId);
  }

  /** 取某 sheet 的行（用于行级编辑前的读取）。 */
  getSheetRows(chatId: string, sheetName: string): Record<string, unknown>[] {
    const table = this.load(chatId);
    return table?.data?.[sheetName] ?? [];
  }

  // ============ 写（整表 / 按行） ============

  /** 整表事务替换（快照恢复 / 手动全量保存 / 迁移写入用）。 */
  save(chatId: string, table: MemoryTable): void {
    const db = this.ensureDb();
    if (db) {
      this.saveToDb(db, getSafeChatId(chatId), table);
      return;
    }
    this.writeLegacyJson(chatId, table);
  }

  /** 替换单 sheet 的全部行（可选更新 headers）。单事务。 */
  replaceSheet(chatId: string, sheetName: string, rows: Record<string, unknown>[], headers?: string[]): void {
    const db = this.ensureDb();
    if (db) {
      const key = getSafeChatId(chatId);
      runTransaction(db, () => {
        const now = Date.now();
        prepareStatement(db, 'DELETE FROM table_rows WHERE chat_id=? AND sheet=?').run(key, sheetName);
        prepareStatement(
          db,
          `INSERT INTO table_sheets(chat_id, sheet, headers_json, updated_at) VALUES(?,?,?,?)
           ON CONFLICT(chat_id, sheet) DO UPDATE SET headers_json=excluded.headers_json, updated_at=excluded.updated_at`
        ).run(key, sheetName, JSON.stringify(headers ?? []), now);
        const ins = prepareStatement(db, 'INSERT INTO table_rows(chat_id, sheet, row_seq, row_json, updated_at) VALUES(?,?,?,?,?)');
        rows.forEach((row, i) => ins.run(key, sheetName, i, JSON.stringify(row), now));
      });
      return;
    }
    // JSON 降级：读旧 → 改 → 写回
    const table = this.readLegacyJson(chatId) ?? { sheets: [], headers: {}, data: {} };
    if (!table.sheets.includes(sheetName)) table.sheets.push(sheetName);
    table.data[sheetName] = rows;
    if (headers) table.headers[sheetName] = headers;
    this.writeLegacyJson(chatId, table);
  }

  /** 追加行到某 sheet（organize 落盘 / AI 结果写入用）。单事务。 */
  appendRows(chatId: string, sheetName: string, rows: Record<string, unknown>[]): void {
    if (!rows || rows.length === 0) return;
    const db = this.ensureDb();
    if (db) {
      const key = getSafeChatId(chatId);
      runTransaction(db, () => {
        const now = Date.now();
        prepareStatement(db, 'INSERT OR IGNORE INTO table_sheets(chat_id, sheet, headers_json, updated_at) VALUES(?,?,NULL,?)').run(key, sheetName, now);
        const cnt = (prepareStatement(db, 'SELECT COUNT(*) c FROM table_rows WHERE chat_id=? AND sheet=?').get(key, sheetName) as { c: number } | undefined)?.c ?? 0;
        const ins = prepareStatement(db, 'INSERT INTO table_rows(chat_id, sheet, row_seq, row_json, updated_at) VALUES(?,?,?,?,?)');
        rows.forEach((row, i) => ins.run(key, sheetName, cnt + i, JSON.stringify(row), now));
      });
      return;
    }
    const table = this.readLegacyJson(chatId) ?? { sheets: [], headers: {}, data: {} };
    if (!table.sheets.includes(sheetName)) table.sheets.push(sheetName);
    if (!Array.isArray(table.data[sheetName])) table.data[sheetName] = [];
    table.data[sheetName].push(...rows);
    this.writeLegacyJson(chatId, table);
  }

  /** 按 row_seq 定位 upsert 单行（不重写其它行）。 */
  upsertRow(chatId: string, sheetName: string, rowSeq: number, row: Record<string, unknown>): void {
    const db = this.ensureDb();
    if (db) {
      const key = getSafeChatId(chatId);
      runTransaction(db, () => {
        const now = Date.now();
        prepareStatement(db, 'INSERT OR IGNORE INTO table_sheets(chat_id, sheet, headers_json, updated_at) VALUES(?,?,NULL,?)').run(key, sheetName, now);
        prepareStatement(
          db,
          `INSERT INTO table_rows(chat_id, sheet, row_seq, row_json, updated_at) VALUES(?,?,?,?,?)
           ON CONFLICT(chat_id, sheet, row_seq) DO UPDATE SET row_json=excluded.row_json, updated_at=excluded.updated_at`
        ).run(key, sheetName, rowSeq, JSON.stringify(row), now);
      });
      return;
    }
    const table = this.readLegacyJson(chatId) ?? { sheets: [], headers: {}, data: {} };
    if (!table.sheets.includes(sheetName)) table.sheets.push(sheetName);
    if (!Array.isArray(table.data[sheetName])) table.data[sheetName] = [];
    table.data[sheetName][rowSeq] = row;
    this.writeLegacyJson(chatId, table);
  }

  /** 按 row_seq 删除单行（不重写其它行）。 */
  deleteRow(chatId: string, sheetName: string, rowSeq: number): void {
    const db = this.ensureDb();
    if (db) {
      const key = getSafeChatId(chatId);
      prepareStatement(db, 'DELETE FROM table_rows WHERE chat_id=? AND sheet=? AND row_seq=?').run(key, sheetName, rowSeq);
      return;
    }
    const table = this.readLegacyJson(chatId);
    if (table && Array.isArray(table.data[sheetName])) {
      table.data[sheetName].splice(rowSeq, 1);
      this.writeLegacyJson(chatId, table);
    }
  }

  /** 清空该 chat 的所有 sheet + 行，并删除旧 JSON（清理表格数据用）。 */
  clear(chatId: string): void {
    const db = this.ensureDb();
    if (db) {
      const key = getSafeChatId(chatId);
      runTransaction(db, () => {
        prepareStatement(db, 'DELETE FROM table_rows WHERE chat_id=?').run(key);
        prepareStatement(db, 'DELETE FROM table_sheets WHERE chat_id=?').run(key);
      });
    }
    const p = this.legacyPath(chatId);
    if (fs.existsSync(p)) {
      try { fs.unlinkSync(p); } catch { /* 忽略删除失败 */ }
    }
  }

  // ============ 内部 DB 读写 ============

  private readFromDb(db: SqliteDatabase, key: string): MemoryTable {
    const sheetNames = (prepareStatement(db, 'SELECT sheet FROM table_sheets WHERE chat_id=?').all(key) as { sheet: string }[]).map(r => r.sheet);
    const headerRows = prepareStatement(db, 'SELECT sheet, headers_json FROM table_sheets WHERE chat_id=?').all(key) as { sheet: string; headers_json: string | null }[];
    const headers: Record<string, string[]> = {};
    for (const h of headerRows) headers[h.sheet] = h.headers_json ? (JSON.parse(h.headers_json) as string[]) : [];
    const rowRows = prepareStatement(db, 'SELECT sheet, row_seq, row_json FROM table_rows WHERE chat_id=? ORDER BY sheet, row_seq').all(key) as { sheet: string; row_seq: number; row_json: string }[];
    const data: Record<string, Record<string, unknown>[]> = {};
    for (const r of rowRows) {
      if (!data[r.sheet]) data[r.sheet] = [];
      data[r.sheet].push(JSON.parse(r.row_json));
    }
    // 空 sheet 也返回空数组（保持 {sheets, headers, data} 模型完整）
    for (const s of sheetNames) if (!data[s]) data[s] = [];
    return { sheets: sheetNames, headers, data, sheetDescriptions: {} };
  }

  private saveToDb(db: SqliteDatabase, key: string, table: MemoryTable): void {
    runTransaction(db, () => {
      const now = Date.now();
      prepareStatement(db, 'DELETE FROM table_rows WHERE chat_id=?').run(key);
      prepareStatement(db, 'DELETE FROM table_sheets WHERE chat_id=?').run(key);
      const insSheet = prepareStatement(db, 'INSERT INTO table_sheets(chat_id, sheet, headers_json, updated_at) VALUES(?,?,?,?)');
      const insRow = prepareStatement(db, 'INSERT INTO table_rows(chat_id, sheet, row_seq, row_json, updated_at) VALUES(?,?,?,?,?)');
      const writeSheet = (sheet: string, rows: Record<string, unknown>[]) => {
        insSheet.run(key, sheet, JSON.stringify(table.headers?.[sheet] ?? []), now);
        (rows ?? []).forEach((row, i) => insRow.run(key, sheet, i, JSON.stringify(row), now));
      };
      for (const sheet of table.sheets ?? []) writeSheet(sheet, table.data?.[sheet] ?? []);
      // 防御：data 中存在但 sheets 未列出的 sheet（旧数据可能不一致）
      for (const [sheet, rows] of Object.entries(table.data ?? {})) {
        if (!(table.sheets ?? []).includes(sheet)) writeSheet(sheet, rows);
      }
    });
  }

  close(): void {
    if (this.db) { this.db.close(); this.db = null; }
  }
}

/**
 * 同步打开 better-sqlite3（原生模块 require 为同步）。
 * 与 sqliteUtils.openAgentDatabase 的 WAL/foreign_keys/busy_timeout/synchronous 配置保持一致。
 */
function openMemoryTableDatabase(dbPath: string): SqliteDatabase {
  const Database = eval('require')('better-sqlite3');
  const db: SqliteDatabase = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  return db;
}

export const memoryTableStore = new MemoryTableStore();
