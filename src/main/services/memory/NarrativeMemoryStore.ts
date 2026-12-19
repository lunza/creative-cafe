/**
 * 叙事记忆存储 —— 三层记忆（事实档案 / 事件时间线 / 分层摘要）
 *
 * Spec: refactor-memory-table-to-narrative-timeline / Task 1
 *
 * 背景与设计目标：
 *  1. **写入门槛**：模型只输出自然语言摘要与自然键事实，不接触任何表格/行/字段数字索引。
 *  2. **写入性能**：事件 append-only（单行 INSERT，O(1)），事实按 (entity, field) 主键 upsert，
 *     彻底消除旧表格「读全表 → 改内存 → 删全表重插」的写放大。
 *  3. **注入可控**：按 token 预算取「近期事件 + 分层摘要 + 事实档案」，不再整表拼进 system prompt。
 *  4. **幂等/可追溯**：事件带 dedupe_key 唯一约束，重复事件不落库；事实记录 source_turn 供卷回追溯。
 *
 * 存储：
 *  - SQLite（默认 {userData}/data/memories/narrative-memory.db，WAL）
 *  - better-sqlite3 不可用时自动降级为进程内内存后端（不阻断对话，只丢持久化）
 *  - 测试可注入 `forceMemory: true` 直接测业务逻辑（原生模块 ABI 与纯 node vitest 不兼容，
 *    与 MemoryTableStore.test.ts 的处理方式一致）
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getUserDataPath } from '../../utils/appPath';
import { inferStoryTimeFromText } from '../../../shared/utils/narrativeTime';
import {
  type SqliteDatabase,
  runTransaction,
  ensureSchema,
  prepareStatement,
} from '../agent/infra/sqliteUtils';
import { getSafeChatId } from './logger';

// ==================== 对外数据结构 ====================

/** 单条剧情事件（append-only） */
export interface NarrativeEvent {
  seq: number;
  turn: number;
  summary: string;
  participants: string[];
  storyTime?: string;
  location?: string;
  /** 0=日常 1=重要 2=关键（关键事件优先保留在注入内容里） */
  importance: number;
  dedupeKey: string;
  createdAt: number;
}

/** 单条事实档案（覆盖式） */
export interface NarrativeFact {
  entity: string;
  field: string;
  value: string;
  updatedTurn: number;
  sourceTurn: number;
  updatedAt: number;
}

/** 分层摘要 */
export interface NarrativeArc {
  level: number;
  fromSeq: number;
  toSeq: number;
  summary: string;
  createdAt: number;
}

/** 写入入参（解析器产出，未分配 seq / dedupeKey） */
export interface NarrativeEventInput {
  summary: string;
  participants?: string[];
  storyTime?: string;
  location?: string;
  importance?: number;
}

export interface NarrativeFactInput {
  entity: string;
  field: string;
  value: string;
}

export interface NarrativeSnapshot {
  events: NarrativeEvent[];
  facts: NarrativeFact[];
  arcs: NarrativeArc[];
  meta: Record<string, string>;
}

export interface NarrativeStats {
  events: number;
  facts: number;
  arcs: number;
  maxSeq: number;
  lastArcSeq: number;
}

export interface AppendEventsResult {
  inserted: number;
  skipped: number;
  events: NarrativeEvent[];
}

/** 卷回结果（按轮次回退记忆） */
export interface NarrativeRollbackResult {
  deletedEvents: number;
  /** 恢复为旧值的事实数 */
  restoredFacts: number;
  /** 因创建于被回退轮次而直接删除的事实数 */
  removedFacts: number;
  deletedArcs: number;
}

export interface NarrativeMemoryStoreOptions {
  dbPath?: string;
  dbFactory?: (p: string) => SqliteDatabase;
  /** 测试/降级：直接使用内存后端，不打开 SQLite */
  forceMemory?: boolean;
}

// ==================== 常量 ====================

/** 单条事件摘要上限（超出截断，避免模型输出长段落挤占预算） */
export const MAX_EVENT_SUMMARY_CHARS = 120;
/** 单次写入事件上限（防模型一次性灌入过多条目） */
export const MAX_EVENTS_PER_WRITE = 20;
/** 单次写入事实上限 */
export const MAX_FACTS_PER_WRITE = 30;

const NARRATIVE_SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS memory_events (
     chat_id TEXT NOT NULL,
     seq INTEGER NOT NULL,
     turn INTEGER NOT NULL,
     summary TEXT NOT NULL,
     participants_json TEXT,
     story_time TEXT,
     location TEXT,
     importance INTEGER DEFAULT 0,
     dedupe_key TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (chat_id, seq)
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_events_dedupe ON memory_events(chat_id, dedupe_key)`,
  `CREATE INDEX IF NOT EXISTS idx_memory_events_turn ON memory_events(chat_id, turn)`,
  // [2026-12-05] 事实历史：卷回 / 重新生成时按 turn 恢复被覆盖的旧值
  `CREATE TABLE IF NOT EXISTS memory_fact_history (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     chat_id TEXT NOT NULL,
     entity_key TEXT NOT NULL,
     field_key TEXT NOT NULL,
     entity TEXT NOT NULL,
     field TEXT NOT NULL,
     new_value TEXT NOT NULL,
     replaced_value TEXT,
     replaced_updated_turn INTEGER,
     replaced_source_turn INTEGER,
     turn INTEGER NOT NULL,
     created_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_memory_fact_history_turn ON memory_fact_history(chat_id, turn)`,
  `CREATE TABLE IF NOT EXISTS memory_facts (
     chat_id TEXT NOT NULL,
     entity_key TEXT NOT NULL,
     field_key TEXT NOT NULL,
     entity TEXT NOT NULL,
     field TEXT NOT NULL,
     value TEXT NOT NULL,
     updated_turn INTEGER NOT NULL,
     source_turn INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     PRIMARY KEY (chat_id, entity_key, field_key)
   )`,
  `CREATE TABLE IF NOT EXISTS memory_arcs (
     chat_id TEXT NOT NULL,
     level INTEGER NOT NULL,
     from_seq INTEGER NOT NULL,
     to_seq INTEGER NOT NULL,
     summary TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (chat_id, level, from_seq)
   )`,
  `CREATE TABLE IF NOT EXISTS memory_meta (
     chat_id TEXT NOT NULL,
     key TEXT NOT NULL,
     value TEXT NOT NULL,
     PRIMARY KEY (chat_id, key)
   )`,
];

// ==================== 归一化与去重键 ====================

/**
 * 摘要归一化：全角转半角、去空白、去标点、转小写。
 * 用于判断「同一事件是否被相邻两轮重复记录」。
 */
export function normalizeSummary(summary: string): string {
  return String(summary ?? '')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, '')
    .replace(/[，。！？；：、,.!?;:'"“”‘’（）()【】\[\]—…·~`]/g, '')
    .toLowerCase();
}

/** 生成事件去重键（chat + turn + 归一化摘要） */
export function buildDedupeKey(chatId: string, turn: number, summary: string): string {
  const raw = `${getSafeChatId(chatId)}|${turn}|${normalizeSummary(summary)}`;
  return crypto.createHash('sha1').update(raw).digest('hex');
}

/** 实体/字段归一化键（保守：只做 trim + ASCII 小写 + 去空白，不做激进别名合并） */
export function normalizeEntityKey(name: string): string {
  return String(name ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toLowerCase();
}

// ==================== 后端接口 ====================

interface NarrativeBackend {
  /** 事务封装：SQLite 走真实事务，内存后端直接执行 */
  transaction<T>(fn: () => T): T;
  nextSeq(chatId: string): number;
  insertEvent(chatId: string, ev: NarrativeEvent): boolean;
  updateEventSummary(chatId: string, seq: number, summary: string): boolean;
  deleteEvent(chatId: string, seq: number): boolean;
  recentEvents(chatId: string, limit: number): NarrativeEvent[];
  allEvents(chatId: string): NarrativeEvent[];
  eventCount(chatId: string): number;
  /** 当前最大轮次（无事件返回 0） */
  maxTurn(chatId: string): number;
  maxArcSeq(chatId: string): number;
  upsertFact(chatId: string, fact: NarrativeFact): void;
  deleteFact(chatId: string, entity: string, field: string): boolean;
  listFacts(chatId: string, limit?: number): NarrativeFact[];
  insertArc(chatId: string, arc: NarrativeArc): void;
  listArcs(chatId: string): NarrativeArc[];
  /** 卷回：删除 turn >= cutoffTurn 的事件 / 摘要，并把事实恢复到该轮之前 */
  rollbackToTurn(chatId: string, cutoffTurn: number): NarrativeRollbackResult;
  /** 迁移：旧 chatId 的全部记忆改挂到新 chatId（目标已有数据时返回 false 不覆盖） */
  renameChat(oldChatId: string, newChatId: string): boolean;
  deleteChat(chatId: string): void;
  getMeta(chatId: string): Record<string, string>;
  setMeta(chatId: string, key: string, value: string): void;
  close(): void;
}

// ---------- 内存后端（降级 / 测试） ----------

interface FactHistoryRow {
  id: number;
  entityKey: string;
  fieldKey: string;
  entity: string;
  field: string;
  newValue: string;
  replacedValue: string | null;
  replacedUpdatedTurn: number | null;
  replacedSourceTurn: number | null;
  turn: number;
  createdAt: number;
}

interface MemoryBucket {
  events: NarrativeEvent[];
  facts: Map<string, NarrativeFact>;
  factHistory: FactHistoryRow[];
  historySeq: number;
  arcs: NarrativeArc[];
  meta: Record<string, string>;
  dedupe: Set<string>;
}

function emptyBucket(): MemoryBucket {
  return {
    events: [],
    facts: new Map(),
    factHistory: [],
    historySeq: 0,
    arcs: [],
    meta: {},
    dedupe: new Set(),
  };
}

class InMemoryNarrativeBackend implements NarrativeBackend {
  private buckets = new Map<string, MemoryBucket>();

  transaction<T>(fn: () => T): T {
    // 内存后端无持久化事务语义：直接执行（测试覆盖的是业务逻辑而非 SQL）
    return fn();
  }

  private bucket(chatId: string): MemoryBucket {
    const key = getSafeChatId(chatId);
    let b = this.buckets.get(key);
    if (!b) {
      b = emptyBucket();
      this.buckets.set(key, b);
    }
    return b;
  }

  nextSeq(chatId: string): number {
    const b = this.bucket(chatId);
    return b.events.length === 0 ? 1 : b.events[b.events.length - 1].seq + 1;
  }

  insertEvent(chatId: string, ev: NarrativeEvent): boolean {
    const b = this.bucket(chatId);
    if (b.dedupe.has(ev.dedupeKey)) return false;
    b.dedupe.add(ev.dedupeKey);
    b.events.push({ ...ev });
    return true;
  }

  recentEvents(chatId: string, limit: number): NarrativeEvent[] {
    const b = this.bucket(chatId);
    return b.events.slice(Math.max(0, b.events.length - limit)).map((e) => ({ ...e }));
  }

  updateEventSummary(chatId: string, seq: number, summary: string): boolean {
    const ev = this.bucket(chatId).events.find((e) => e.seq === seq);
    if (!ev) return false;
    ev.summary = summary;
    return true;
  }

  deleteEvent(chatId: string, seq: number): boolean {
    const b = this.bucket(chatId);
    const idx = b.events.findIndex((e) => e.seq === seq);
    if (idx < 0) return false;
    b.dedupe.delete(b.events[idx].dedupeKey);
    b.events.splice(idx, 1);
    return true;
  }

  allEvents(chatId: string): NarrativeEvent[] {
    return this.bucket(chatId).events.map((e) => ({ ...e }));
  }

  eventCount(chatId: string): number {
    return this.bucket(chatId).events.length;
  }

  maxTurn(chatId: string): number {
    return this.bucket(chatId).events.reduce((max, e) => (e.turn > max ? e.turn : max), 0);
  }

  maxArcSeq(chatId: string): number {
    const arcs = this.bucket(chatId).arcs;
    return arcs.length === 0 ? 0 : Math.max(...arcs.map((a) => a.toSeq));
  }

  upsertFact(chatId: string, fact: NarrativeFact): void {
    const b = this.bucket(chatId);
    const entityKey = normalizeEntityKey(fact.entity);
    const fieldKey = normalizeEntityKey(fact.field);
    const k = `${entityKey}\u0000${fieldKey}`;
    const existing = b.facts.get(k);
    // 记录历史，供卷回时恢复旧值
    b.historySeq += 1;
    b.factHistory.push({
      id: b.historySeq,
      entityKey,
      fieldKey,
      entity: fact.entity,
      field: fact.field,
      newValue: fact.value,
      replacedValue: existing ? existing.value : null,
      replacedUpdatedTurn: existing ? existing.updatedTurn : null,
      replacedSourceTurn: existing ? existing.sourceTurn : null,
      turn: fact.updatedTurn,
      createdAt: fact.updatedAt,
    });
    b.facts.set(k, { ...fact });
  }

  deleteFact(chatId: string, entity: string, field: string): boolean {
    const b = this.bucket(chatId);
    const entityKey = normalizeEntityKey(entity);
    const fieldKey = normalizeEntityKey(field);
    const k = `${entityKey}\u0000${fieldKey}`;
    if (!b.facts.delete(k)) return false;
    // 手动删除事实时一并清理其历史，避免以后卷回时被旧值"复活"
    b.factHistory = b.factHistory.filter(
      (h) => !(h.entityKey === entityKey && h.fieldKey === fieldKey)
    );
    return true;
  }

  listFacts(chatId: string, limit?: number): NarrativeFact[] {
    const list = Array.from(this.bucket(chatId).facts.values())
      .sort((a, b) => b.updatedTurn - a.updatedTurn || b.updatedAt - a.updatedAt)
      .map((f) => ({ ...f }));
    return typeof limit === 'number' ? list.slice(0, limit) : list;
  }

  insertArc(chatId: string, arc: NarrativeArc): void {
    const b = this.bucket(chatId);
    const idx = b.arcs.findIndex((a) => a.level === arc.level && a.fromSeq === arc.fromSeq);
    if (idx >= 0) b.arcs[idx] = { ...arc };
    else b.arcs.push({ ...arc });
  }

  listArcs(chatId: string): NarrativeArc[] {
    return this.bucket(chatId).arcs
      .slice()
      .sort((a, b) => a.fromSeq - b.fromSeq)
      .map((a) => ({ ...a }));
  }

  rollbackToTurn(chatId: string, cutoffTurn: number): NarrativeRollbackResult {
    const b = this.bucket(chatId);
    const cutoff = Math.max(1, Math.floor(cutoffTurn));
    let deletedEvents = 0;

    if (b.events.some((ev) => ev.turn >= cutoff)) {
      const kept: NarrativeEvent[] = [];
      for (const ev of b.events) {
        if (ev.turn >= cutoff) {
          b.dedupe.delete(ev.dedupeKey);
          deletedEvents += 1;
        } else {
          kept.push(ev);
        }
      }
      b.events = kept;
    }

    let restoredFacts = 0;
    const removedHistory = b.factHistory
      .filter((h) => h.turn >= cutoff)
      .sort((a, b2) => b2.id - a.id);
    for (const h of removedHistory) {
      const k = `${h.entityKey}\u0000${h.fieldKey}`;
      if (h.replacedValue === null) {
        if (b.facts.delete(k)) restoredFacts += 1;
      } else {
        b.facts.set(k, {
          entity: h.entity,
          field: h.field,
          value: h.replacedValue,
          updatedTurn: h.replacedUpdatedTurn ?? 0,
          sourceTurn: h.replacedSourceTurn ?? 0,
          updatedAt: h.createdAt,
        });
        restoredFacts += 1;
      }
    }
    if (removedHistory.length > 0) {
      b.factHistory = b.factHistory.filter((h) => h.turn < cutoff);
    }

    // 兼容旧数据：没有历史记录、但更新轮次落在回退区的事实直接删除
    let removedFacts = 0;
    for (const [k, fact] of Array.from(b.facts.entries())) {
      if (fact.updatedTurn >= cutoff) {
        b.facts.delete(k);
        removedFacts += 1;
      }
    }

    const keepSeq = b.events.reduce((max, ev) => Math.max(max, ev.seq), 0);
    const arcCount = b.arcs.length;
    b.arcs = b.arcs.filter((arc) => arc.toSeq <= keepSeq);

    return { deletedEvents, restoredFacts, removedFacts, deletedArcs: arcCount - b.arcs.length };
  }

  deleteChat(chatId: string): void {
    this.buckets.delete(getSafeChatId(chatId));
  }

  getMeta(chatId: string): Record<string, string> {
    return { ...this.bucket(chatId).meta };
  }

  setMeta(chatId: string, key: string, value: string): void {
    this.bucket(chatId).meta[key] = value;
  }

  renameChat(oldChatId: string, newChatId: string): boolean {
    const oldKey = getSafeChatId(oldChatId);
    const newKey = getSafeChatId(newChatId);
    if (!oldKey || !newKey || oldKey === newKey) return false;
    const src = this.buckets.get(oldKey);
    if (!src) return false;
    if (this.buckets.has(newKey)) return false;
    this.buckets.set(newKey, src);
    this.buckets.delete(oldKey);
    return true;
  }

  close(): void {
    this.buckets.clear();
  }
}

// ---------- SQLite 后端 ----------

function parseParticipants(raw: unknown): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) ? parsed.map((p) => String(p)) : [];
  } catch {
    return [];
  }
}

class SqliteNarrativeBackend implements NarrativeBackend {
  constructor(private readonly db: SqliteDatabase) {}

  transaction<T>(fn: () => T): T {
    return runTransaction(this.db, fn);
  }

  private key(chatId: string): string {
    return getSafeChatId(chatId);
  }

  nextSeq(chatId: string): number {
    const row = prepareStatement(this.db, 'SELECT MAX(seq) m FROM memory_events WHERE chat_id=?')
      .get(this.key(chatId)) as { m: number | null } | undefined;
    return (row?.m ?? 0) + 1;
  }

  insertEvent(chatId: string, ev: NarrativeEvent): boolean {
    const res = prepareStatement(
      this.db,
      `INSERT OR IGNORE INTO memory_events
       (chat_id, seq, turn, summary, participants_json, story_time, location, importance, dedupe_key, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(
      this.key(chatId),
      ev.seq,
      ev.turn,
      ev.summary,
      JSON.stringify(ev.participants ?? []),
      ev.storyTime ?? null,
      ev.location ?? null,
      ev.importance,
      ev.dedupeKey,
      ev.createdAt
    );
    return Number(res.changes) > 0;
  }

  updateEventSummary(chatId: string, seq: number, summary: string): boolean {
    const res = prepareStatement(
      this.db,
      'UPDATE memory_events SET summary=? WHERE chat_id=? AND seq=?'
    ).run(summary, this.key(chatId), seq);
    return Number(res.changes) > 0;
  }

  deleteEvent(chatId: string, seq: number): boolean {
    const res = prepareStatement(
      this.db,
      'DELETE FROM memory_events WHERE chat_id=? AND seq=?'
    ).run(this.key(chatId), seq);
    return Number(res.changes) > 0;
  }

  private mapEvent(r: Record<string, unknown>): NarrativeEvent {
    return {
      seq: Number(r.seq),
      turn: Number(r.turn),
      summary: String(r.summary ?? ''),
      participants: parseParticipants(r.participants_json),
      storyTime: r.story_time ? String(r.story_time) : undefined,
      location: r.location ? String(r.location) : undefined,
      importance: Number(r.importance ?? 0),
      dedupeKey: String(r.dedupe_key ?? ''),
      createdAt: Number(r.created_at ?? 0),
    };
  }

  recentEvents(chatId: string, limit: number): NarrativeEvent[] {
    const rows = prepareStatement(
      this.db,
      'SELECT * FROM memory_events WHERE chat_id=? ORDER BY seq DESC LIMIT ?'
    ).all(this.key(chatId), limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapEvent(r)).reverse();
  }

  allEvents(chatId: string): NarrativeEvent[] {
    const rows = prepareStatement(
      this.db,
      'SELECT * FROM memory_events WHERE chat_id=? ORDER BY seq ASC'
    ).all(this.key(chatId)) as Record<string, unknown>[];
    return rows.map((r) => this.mapEvent(r));
  }

  eventCount(chatId: string): number {
    const row = prepareStatement(this.db, 'SELECT COUNT(*) c FROM memory_events WHERE chat_id=?')
      .get(this.key(chatId)) as { c: number } | undefined;
    return row?.c ?? 0;
  }

  maxTurn(chatId: string): number {
    const row = prepareStatement(this.db, 'SELECT MAX(turn) m FROM memory_events WHERE chat_id=?')
      .get(this.key(chatId)) as { m: number | null } | undefined;
    return row?.m ?? 0;
  }

  maxArcSeq(chatId: string): number {
    const row = prepareStatement(this.db, 'SELECT MAX(to_seq) m FROM memory_arcs WHERE chat_id=?')
      .get(this.key(chatId)) as { m: number | null } | undefined;
    return row?.m ?? 0;
  }

  upsertFact(chatId: string, fact: NarrativeFact): void {
    const key = this.key(chatId);
    const entityKey = normalizeEntityKey(fact.entity);
    const fieldKey = normalizeEntityKey(fact.field);
    const existing = prepareStatement(
      this.db,
      'SELECT value, updated_turn, source_turn FROM memory_facts WHERE chat_id=? AND entity_key=? AND field_key=?'
    ).get(key, entityKey, fieldKey) as
      | { value: string; updated_turn: number; source_turn: number }
      | undefined;

    // [2026-12-05] 记录事实历史，卷回时按 turn 恢复
    prepareStatement(
      this.db,
      `INSERT INTO memory_fact_history
       (chat_id, entity_key, field_key, entity, field, new_value, replaced_value, replaced_updated_turn, replaced_source_turn, turn, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      key,
      entityKey,
      fieldKey,
      fact.entity,
      fact.field,
      fact.value,
      existing ? existing.value : null,
      existing ? existing.updated_turn : null,
      existing ? existing.source_turn : null,
      fact.updatedTurn,
      fact.updatedAt
    );

    prepareStatement(
      this.db,
      `INSERT INTO memory_facts
       (chat_id, entity_key, field_key, entity, field, value, updated_turn, source_turn, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(chat_id, entity_key, field_key) DO UPDATE SET
         entity=excluded.entity,
         field=excluded.field,
         value=excluded.value,
         updated_turn=excluded.updated_turn,
         source_turn=excluded.source_turn,
         updated_at=excluded.updated_at`
    ).run(
      key,
      entityKey,
      fieldKey,
      fact.entity,
      fact.field,
      fact.value,
      fact.updatedTurn,
      fact.sourceTurn,
      fact.updatedAt
    );
  }

  deleteFact(chatId: string, entity: string, field: string): boolean {
    const key = this.key(chatId);
    const entityKey = normalizeEntityKey(entity);
    const fieldKey = normalizeEntityKey(field);
    const existing = prepareStatement(
      this.db,
      'SELECT 1 FROM memory_facts WHERE chat_id=? AND entity_key=? AND field_key=?'
    ).get(key, entityKey, fieldKey);
    if (!existing) return false;
    prepareStatement(
      this.db,
      'DELETE FROM memory_facts WHERE chat_id=? AND entity_key=? AND field_key=?'
    ).run(key, entityKey, fieldKey);
    // 手动删除事实时一并清理其历史，避免以后卷回时被旧值"复活"
    prepareStatement(
      this.db,
      'DELETE FROM memory_fact_history WHERE chat_id=? AND entity_key=? AND field_key=?'
    ).run(key, entityKey, fieldKey);
    return true;
  }

  listFacts(chatId: string, limit?: number): NarrativeFact[] {
    const sql = limit
      ? 'SELECT * FROM memory_facts WHERE chat_id=? ORDER BY updated_turn DESC, updated_at DESC LIMIT ?'
      : 'SELECT * FROM memory_facts WHERE chat_id=? ORDER BY updated_turn DESC, updated_at DESC';
    const rows = (limit
      ? prepareStatement(this.db, sql).all(this.key(chatId), limit)
      : prepareStatement(this.db, sql).all(this.key(chatId))) as Record<string, unknown>[];
    return rows.map((r) => ({
      entity: String(r.entity ?? ''),
      field: String(r.field ?? ''),
      value: String(r.value ?? ''),
      updatedTurn: Number(r.updated_turn ?? 0),
      sourceTurn: Number(r.source_turn ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
    }));
  }

  insertArc(chatId: string, arc: NarrativeArc): void {
    prepareStatement(
      this.db,
      `INSERT INTO memory_arcs (chat_id, level, from_seq, to_seq, summary, created_at)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(chat_id, level, from_seq) DO UPDATE SET
         to_seq=excluded.to_seq, summary=excluded.summary, created_at=excluded.created_at`
    ).run(this.key(chatId), arc.level, arc.fromSeq, arc.toSeq, arc.summary, arc.createdAt);
  }

  listArcs(chatId: string): NarrativeArc[] {
    const rows = prepareStatement(
      this.db,
      'SELECT * FROM memory_arcs WHERE chat_id=? ORDER BY from_seq ASC'
    ).all(this.key(chatId)) as Record<string, unknown>[];
    return rows.map((r) => ({
      level: Number(r.level ?? 1),
      fromSeq: Number(r.from_seq ?? 0),
      toSeq: Number(r.to_seq ?? 0),
      summary: String(r.summary ?? ''),
      createdAt: Number(r.created_at ?? 0),
    }));
  }

  rollbackToTurn(chatId: string, cutoffTurn: number): NarrativeRollbackResult {
    const key = this.key(chatId);
    const cutoff = Math.max(1, Math.floor(cutoffTurn));
    return this.transaction(() => {
      const history = prepareStatement(
        this.db,
        'SELECT * FROM memory_fact_history WHERE chat_id=? AND turn>=? ORDER BY id DESC'
      ).all(key, cutoff) as Record<string, unknown>[];

      let restoredFacts = 0;
      for (const row of history) {
        const entityKey = String(row.entity_key);
        const fieldKey = String(row.field_key);
        const replaced = row.replaced_value === null || row.replaced_value === undefined
          ? null
          : String(row.replaced_value);
        if (replaced === null) {
          const res = prepareStatement(
            this.db,
            'DELETE FROM memory_facts WHERE chat_id=? AND entity_key=? AND field_key=?'
          ).run(key, entityKey, fieldKey);
          if (Number(res.changes) > 0) restoredFacts += 1;
        } else {
          prepareStatement(
            this.db,
            `UPDATE memory_facts
             SET entity=?, field=?, value=?, updated_turn=?, source_turn=?
             WHERE chat_id=? AND entity_key=? AND field_key=?`
          ).run(
            String(row.entity ?? ''),
            String(row.field ?? ''),
            replaced,
            Number(row.replaced_updated_turn ?? 0),
            Number(row.replaced_source_turn ?? 0),
            key,
            entityKey,
            fieldKey
          );
          restoredFacts += 1;
        }
      }
      if (history.length > 0) {
        prepareStatement(this.db, 'DELETE FROM memory_fact_history WHERE chat_id=? AND turn>=?').run(key, cutoff);
      }

      // 兼容旧数据：没有历史记录、但 updated_turn 落在回退区的事实直接删除
      const legacy = prepareStatement(
        this.db,
        'DELETE FROM memory_facts WHERE chat_id=? AND updated_turn>=?'
      ).run(key, cutoff);
      const removedFacts = Number(legacy.changes);

      // 摘要只保留「结束序号不超过剩余事件」的部分
      const keepRow = prepareStatement(
        this.db,
        'SELECT MAX(seq) m FROM memory_events WHERE chat_id=? AND turn<?'
      ).get(key, cutoff) as { m: number | null } | undefined;
      const keepSeq = keepRow?.m ?? 0;
      const arcRes = prepareStatement(
        this.db,
        'DELETE FROM memory_arcs WHERE chat_id=? AND to_seq>?'
      ).run(key, keepSeq);

      const evRes = prepareStatement(
        this.db,
        'DELETE FROM memory_events WHERE chat_id=? AND turn>=?'
      ).run(key, cutoff);

      return {
        deletedEvents: Number(evRes.changes),
        restoredFacts,
        removedFacts,
        deletedArcs: Number(arcRes.changes),
      };
    });
  }

  renameChat(oldChatId: string, newChatId: string): boolean {
    const oldKey = this.key(oldChatId);
    const newKey = this.key(newChatId);
    if (!oldKey || !newKey || oldKey === newKey) return false;
    const tables = ['memory_events', 'memory_facts', 'memory_fact_history', 'memory_arcs', 'memory_meta'];
    const hasRows = (chatId: string): boolean =>
      tables.some((table) => {
        const row = prepareStatement(this.db, `SELECT 1 AS x FROM ${table} WHERE chat_id=? LIMIT 1`).get(chatId);
        return Boolean(row);
      });
    if (!hasRows(oldKey)) return false;
    // 目标已有数据时不覆盖（避免把两个角色的记忆混在一起）
    if (hasRows(newKey)) return false;
    return this.transaction(() => {
      for (const table of tables) {
        prepareStatement(this.db, `UPDATE ${table} SET chat_id=? WHERE chat_id=?`).run(newKey, oldKey);
      }
      return true;
    });
  }

  deleteChat(chatId: string): void {
    const key = this.key(chatId);
    runTransaction(this.db, () => {
      prepareStatement(this.db, 'DELETE FROM memory_events WHERE chat_id=?').run(key);
      prepareStatement(this.db, 'DELETE FROM memory_facts WHERE chat_id=?').run(key);
      prepareStatement(this.db, 'DELETE FROM memory_fact_history WHERE chat_id=?').run(key);
      prepareStatement(this.db, 'DELETE FROM memory_arcs WHERE chat_id=?').run(key);
      prepareStatement(this.db, 'DELETE FROM memory_meta WHERE chat_id=?').run(key);
    });
  }

  getMeta(chatId: string): Record<string, string> {
    const rows = prepareStatement(this.db, 'SELECT key, value FROM memory_meta WHERE chat_id=?')
      .all(this.key(chatId)) as { key: string; value: string }[];
    const meta: Record<string, string> = {};
    for (const r of rows) meta[r.key] = r.value;
    return meta;
  }

  setMeta(chatId: string, key: string, value: string): void {
    prepareStatement(
      this.db,
      `INSERT INTO memory_meta (chat_id, key, value) VALUES (?,?,?)
       ON CONFLICT(chat_id, key) DO UPDATE SET value=excluded.value`
    ).run(this.key(chatId), key, value);
  }

  close(): void {
    this.db.close();
  }
}

// ==================== Store ====================

export class NarrativeMemoryStore {
  private backend: NarrativeBackend | null = null;
  private readonly dbPath: string;
  private readonly dbFactory: (p: string) => SqliteDatabase;
  private readonly forceMemory: boolean;

  constructor(opts?: NarrativeMemoryStoreOptions) {
    this.dbPath = opts?.dbPath ?? path.join(getUserDataPath(), 'data', 'memories', 'narrative-memory.db');
    this.dbFactory = opts?.dbFactory ?? openNarrativeDatabase;
    this.forceMemory = opts?.forceMemory ?? false;
  }

  /** 懒初始化；SQLite 打开失败自动降级为内存后端（不阻断主流程） */
  private ensureBackend(): NarrativeBackend {
    if (this.backend) return this.backend;
    if (this.forceMemory) {
      this.backend = new InMemoryNarrativeBackend();
      return this.backend;
    }
    try {
      const dir = path.dirname(this.dbPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const db = this.dbFactory(this.dbPath);
      ensureSchema(db, NARRATIVE_SCHEMA);
      this.backend = new SqliteNarrativeBackend(db);
    } catch (e) {
      console.warn(
        '[NarrativeMemory] SQLite init failed, degrading to in-memory backend (data will not persist):',
        (e as Error)?.message ?? e
      );
      this.backend = new InMemoryNarrativeBackend();
    }
    return this.backend;
  }

  // ---------- 写 ----------

  /**
   * 追加事件。单事务批量写入；按 dedupe_key 幂等去重。
   * 注意：事务内不做任何 await（sqlite 同步约束）。
   */
  appendEvents(chatId: string, inputs: NarrativeEventInput[], turn: number): AppendEventsResult {
    const backend = this.ensureBackend();
    const list = (inputs ?? []).slice(0, MAX_EVENTS_PER_WRITE);
    const result: AppendEventsResult = { inserted: 0, skipped: 0, events: [] };
    let seq = backend.nextSeq(chatId);
    const now = Date.now();
    runTransactionOnBackend(backend, () => {
      for (const input of list) {
        const summary = String(input.summary ?? '').trim();
        if (!summary) {
          result.skipped++;
          continue;
        }
        const dedupeKey = buildDedupeKey(chatId, turn, summary);
        // [2026-12-06] when 缺失时从摘要兜底推断时间点，持久化后预览与注入都能看到时间
        const explicitStoryTime = input.storyTime ? String(input.storyTime).trim() : '';
        const ev: NarrativeEvent = {
          seq,
          turn,
          summary: summary.length > MAX_EVENT_SUMMARY_CHARS
            ? summary.slice(0, MAX_EVENT_SUMMARY_CHARS)
            : summary,
          participants: Array.isArray(input.participants)
            ? input.participants.map((p) => String(p).trim()).filter(Boolean).slice(0, 12)
            : [],
          storyTime: (explicitStoryTime || inferStoryTimeFromText(summary) || '').slice(0, 40) || undefined,
          location: input.location ? String(input.location).trim().slice(0, 40) : undefined,
          importance: clampImportance(input.importance),
          dedupeKey,
          createdAt: now,
        };
        if (backend.insertEvent(chatId, ev)) {
          result.inserted++;
          result.events.push(ev);
          seq++;
        } else {
          result.skipped++;
        }
      }
    });
    return result;
  }

  /** 写入/覆盖事实（last-write-wins），返回实际写入条数 */
  upsertFacts(chatId: string, inputs: NarrativeFactInput[], turn: number): number {
    const backend = this.ensureBackend();
    const list = (inputs ?? []).slice(0, MAX_FACTS_PER_WRITE);
    const now = Date.now();
    let count = 0;
    runTransactionOnBackend(backend, () => {
      for (const input of list) {
        const entity = String(input.entity ?? '').trim();
        const field = String(input.field ?? '').trim();
        const value = String(input.value ?? '').trim();
        if (!entity || !field || !value) continue;
        backend.upsertFact(chatId, {
          entity: entity.slice(0, 40),
          field: field.slice(0, 40),
          value: value.slice(0, 200),
          updatedTurn: turn,
          sourceTurn: turn,
          updatedAt: now,
        });
        count++;
      }
    });
    return count;
  }

  /** 面板手动新增/编辑事实（last-write-wins，轮次取当前最大轮次） */
  saveFact(chatId: string, input: NarrativeFactInput): boolean {
    const entity = String(input.entity ?? '').trim();
    const field = String(input.field ?? '').trim();
    const value = String(input.value ?? '').trim();
    if (!entity || !field || !value) return false;
    const turn = this.ensureBackend().maxTurn(chatId);
    return this.upsertFacts(chatId, [{ entity, field, value }], turn) > 0;
  }

  /** 面板手动删除单条事实（同时清理历史记录） */
  deleteFact(chatId: string, entity: string, field: string): boolean {
    const e = String(entity ?? '').trim();
    const f = String(field ?? '').trim();
    if (!e || !f) return false;
    return this.ensureBackend().deleteFact(chatId, e, f);
  }

  /**
   * 卷回 / 重新生成：把记忆回退到 cutoffTurn 之前。
   *
   * 语义（2026-12-05，跟随「卷回到输入框 / 重新生成」）：
   *  - 删除 turn >= cutoffTurn 的事件（含该轮重新生成前的旧事件）；
   *  - 事实按历史记录恢复为这些轮次写入前的值；仅这些轮次创建的事实直接删除；
   *  - 覆盖被删事件的摘要一并删除，剩余事件可再次参与压缩；
   *  - cutoffTurn <= 0 时不动作（保护 turn=0 的开场事件）。
   */
  rollbackToTurn(chatId: string, cutoffTurn: number): NarrativeRollbackResult {
    const cutoff = Math.floor(Number(cutoffTurn));
    if (!Number.isFinite(cutoff) || cutoff <= 0) {
      return { deletedEvents: 0, restoredFacts: 0, removedFacts: 0, deletedArcs: 0 };
    }
    return this.ensureBackend().rollbackToTurn(chatId, cutoff);
  }

  /** 追加分层摘要（同 level+fromSeq 覆盖） */
  appendArc(chatId: string, level: number, fromSeq: number, toSeq: number, summary: string): void {
    const backend = this.ensureBackend();
    const text = String(summary ?? '').trim();
    if (!text) return;
    backend.insertArc(chatId, {
      level: Math.max(1, Math.floor(level)),
      fromSeq: Math.max(0, Math.floor(fromSeq)),
      toSeq: Math.max(0, Math.floor(toSeq)),
      summary: text.slice(0, 400),
      createdAt: Date.now(),
    });
  }

  // ---------- 读 ----------

  /** 面板编辑：修改单条事件摘要（去重键保持不变） */
  updateEventSummary(chatId: string, seq: number, summary: string): boolean {
    const text = String(summary ?? '').trim();
    if (!text) return false;
    return this.ensureBackend().updateEventSummary(
      chatId,
      seq,
      text.length > MAX_EVENT_SUMMARY_CHARS ? text.slice(0, MAX_EVENT_SUMMARY_CHARS) : text
    );
  }

  /** 面板删除：单条事件（释放对应去重键，允许之后重新记录同一事件） */
  deleteEvent(chatId: string, seq: number): boolean {
    return this.ensureBackend().deleteEvent(chatId, seq);
  }

  /**
   * 按轮次触发摘要：把「最近 everyTurns 轮之前」的事件压成一条摘要。
   *
   * 规则（2026-12-04 调整）：
   *  - 只压 `turn <= 当前最大轮次 - everyTurns` 的事件，最近 N 轮始终保持逐条可读；
   *  - 待压事件不足 minEvents 条时不动，避免产生大量碎摘要；
   *  - 摘要为确定性拼接（不调用模型），原始事件保留可检索。
   *
   * @param everyTurns 保留最近多少轮不压缩（默认 10）
   * @param minEvents 至少积累多少条旧事件才压缩（默认 6）
   * @param maxBatch 单次最多压缩多少条（默认 60）
   * @returns 新生成的 arc，或 null（未达到触发条件）
   */
  compactIfNeeded(chatId: string, everyTurns = 10, minEvents = 6, maxBatch = 60): NarrativeArc | null {
    const backend = this.ensureBackend();
    const maxTurn = backend.maxTurn(chatId);
    if (maxTurn <= everyTurns) return null;
    const cutoff = maxTurn - everyTurns;
    const pending = this.getUnsummarizedEvents(chatId, 500)
      .filter((e) => e.turn <= cutoff)
      .slice(0, Math.max(1, maxBatch));
    if (pending.length < Math.max(1, minEvents)) return null;
    return this.writeArc(chatId, pending);
  }

  /**
   * 无条件压缩「turn <= cutoffTurn」范围内最旧的一批未摘要事件（v2.4.9）。
   * 供预算触顶自动整理使用：保留最近 N 轮原文，窗口外分批压成摘要。
   */
  compactOldestUpToTurn(chatId: string, cutoffTurn: number, batch = 40): NarrativeArc | null {
    const cutoff = Math.floor(cutoffTurn);
    if (!Number.isFinite(cutoff)) return null;
    const pending = this.getUnsummarizedEvents(chatId, 500)
      .filter((e) => e.turn <= cutoff)
      .slice(0, Math.max(1, batch));
    if (pending.length === 0) return null;
    return this.writeArc(chatId, pending);
  }

  /** 当前最大轮次（无事件返回 0） */
  getMaxTurn(chatId: string): number {
    return this.ensureBackend().maxTurn(chatId);
  }

  /**
   * 无条件压缩最旧的一批未摘要事件（迁移后首次整理用，不受轮次限制）。
   */
  compactOldest(chatId: string, batch = 20): NarrativeArc | null {
    const pending = this.getUnsummarizedEvents(chatId, Math.max(1, batch));
    if (pending.length === 0) return null;
    return this.writeArc(chatId, pending);
  }

  private writeArc(chatId: string, slice: NarrativeEvent[]): NarrativeArc {
    const last = slice[slice.length - 1];
    // [2026-12-06] 摘要保留时间跨度，避免压缩后时间点彻底丢失
    const times = slice
      .map((e) => e.storyTime || inferStoryTimeFromText(e.summary))
      .filter((t): t is string => Boolean(t));
    const timeSpan = times.length > 0
      ? `（时间：${times[0]}${times[times.length - 1] !== times[0] ? `→${times[times.length - 1]}` : ''}）`
      : '';
    const summary = `${timeSpan}${slice.map((e) => e.summary).join('；')}`.slice(0, 400);
    this.appendArc(chatId, 1, slice[0].seq, last.seq, summary);
    return {
      level: 1,
      fromSeq: slice[0].seq,
      toSeq: last.seq,
      summary,
      createdAt: Date.now(),
    };
  }

  getRecentEvents(chatId: string, limit = 40): NarrativeEvent[] {
    return this.ensureBackend().recentEvents(chatId, Math.max(1, limit));
  }

  getAllEvents(chatId: string): NarrativeEvent[] {
    return this.ensureBackend().allEvents(chatId);
  }

  getFacts(chatId: string, limit?: number): NarrativeFact[] {
    return this.ensureBackend().listFacts(chatId, limit);
  }

  getArcs(chatId: string): NarrativeArc[] {
    return this.ensureBackend().listArcs(chatId);
  }

  /** 尚未被摘要覆盖的事件（seq > 已摘要最大 seq），按时间正序 */
  getUnsummarizedEvents(chatId: string, limit = 100): NarrativeEvent[] {
    const backend = this.ensureBackend();
    const covered = backend.maxArcSeq(chatId);
    return backend
      .allEvents(chatId)
      .filter((e) => e.seq > covered)
      .slice(0, limit);
  }

  /** 关键词 / 参与人 / 轮次区间检索（手动回忆与按需注入用） */
  searchEvents(
    chatId: string,
    query: { keywords?: string; entity?: string; fromTurn?: number; toTurn?: number; limit?: number }
  ): NarrativeEvent[] {
    const events = this.ensureBackend().allEvents(chatId);
    const kw = String(query.keywords ?? '').trim().toLowerCase();
    const entity = String(query.entity ?? '').trim().toLowerCase();
    const fromTurn = query.fromTurn ?? Number.NEGATIVE_INFINITY;
    const toTurn = query.toTurn ?? Number.POSITIVE_INFINITY;
    const limit = Math.max(1, query.limit ?? 50);
    return events
      .filter((e) => {
        if (e.turn < fromTurn || e.turn > toTurn) return false;
        if (entity) {
          const hit = e.participants.some((p) => p.toLowerCase().includes(entity))
            || e.summary.toLowerCase().includes(entity);
          if (!hit) return false;
        }
        if (kw) {
          const hay = `${e.summary} ${e.location ?? ''} ${e.participants.join(' ')}`.toLowerCase();
          if (!hay.includes(kw)) return false;
        }
        return true;
      })
      .slice(-limit);
  }

  stats(chatId: string): NarrativeStats {
    const backend = this.ensureBackend();
    return {
      events: backend.eventCount(chatId),
      facts: backend.listFacts(chatId).length,
      arcs: backend.listArcs(chatId).length,
      maxSeq: backend.nextSeq(chatId) - 1,
      lastArcSeq: backend.maxArcSeq(chatId),
    };
  }

  // ---------- 元信息 / 快照 / 清理 ----------

  getMeta(chatId: string): Record<string, string> {
    return this.ensureBackend().getMeta(chatId);
  }

  setMeta(chatId: string, key: string, value: string): void {
    this.ensureBackend().setMeta(chatId, key, value);
  }

  snapshot(chatId: string): NarrativeSnapshot {
    const backend = this.ensureBackend();
    return {
      events: backend.allEvents(chatId),
      facts: backend.listFacts(chatId),
      arcs: backend.listArcs(chatId),
      meta: backend.getMeta(chatId),
    };
  }

  /** 整会话恢复（卷回 / 快照恢复用）：先清空再写入快照内容 */
  restoreSnapshot(chatId: string, snapshot: NarrativeSnapshot): void {
    const backend = this.ensureBackend();
    backend.deleteChat(chatId);
    runTransactionOnBackend(backend, () => {
      for (const ev of snapshot.events ?? []) backend.insertEvent(chatId, ev);
      for (const fact of snapshot.facts ?? []) backend.upsertFact(chatId, fact);
      for (const arc of snapshot.arcs ?? []) backend.insertArc(chatId, arc);
      for (const [k, v] of Object.entries(snapshot.meta ?? {})) backend.setMeta(chatId, k, v);
    });
  }

  clear(chatId: string): void {
    this.ensureBackend().deleteChat(chatId);
  }

  /**
   * [2026-12-18] 会话标识迁移：把旧 chatId 的全量叙事记忆改挂到新 chatId。
   * 目标已有数据时不覆盖，返回 false。
   */
  renameChat(oldChatId: string, newChatId: string): boolean {
    if (!oldChatId || !newChatId) return false;
    return this.ensureBackend().renameChat(oldChatId, newChatId);
  }

  close(): void {
    this.backend?.close();
    this.backend = null;
  }
}

// ==================== 内部工具 ====================

function clampImportance(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(2, Math.floor(n)));
}

/**
 * 后端事务：SQLite 后端需要事务，内存后端无需（但保持同一调用形态）。
 */
function runTransactionOnBackend(backend: NarrativeBackend, fn: () => void): void {
  backend.transaction(fn);
}

function openNarrativeDatabase(dbPath: string): SqliteDatabase {
  const Database = eval('require')('better-sqlite3');
  const db: SqliteDatabase = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  return db;
}

export const narrativeMemoryStore = new NarrativeMemoryStore();
