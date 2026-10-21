/**
 * MemoryTableStore 单测（Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 7.5）
 *
 * better-sqlite3 为 Electron ABI 原生模块，纯 node vitest 加载失败。
 * 故经构造器注入内存 fake DB（实现 store 用到的 SQL 子集 + 事务回滚），覆盖：
 *   - 整表保存/读取往返
 *   - JSON 一次性迁移（不重复导入）
 *   - 按行 upsert/delete 原子性
 *   - (chat_id, sheet) 检索
 *   - 崩溃安全（写事务回滚不残留半行）
 *
 * 注：chatId 用 'chat1'（无特殊字符），使 getSafeChatId 不变形，legacy 文件名与 chatId 一致。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { MemoryTableStore, type MemoryTable } from '../MemoryTableStore';
import type { SqliteDatabase } from '../../agent/infra/sqliteUtils';

// ---------- 内存 fake DB（实现 store 用到的 SQL 子集） ----------
type SheetRow = { chat_id: string; sheet: string; headers_json: string | null };
type RowRow = { chat_id: string; sheet: string; row_seq: number; row_json: string };

const POISON = '__POISON__';

function makeFakeDb(): SqliteDatabase {
  const sheets = new Map<string, SheetRow>(); // key: chatId\u0000sheet
  const rows = new Map<string, RowRow>();     // key: chatId\u0000sheet\u0000rowSeq

  const sKey = (c: string, s: string) => `${c}\u0000${s}`;
  const rKey = (c: string, s: string, n: number) => `${c}\u0000${s}\u0000${n}`;

  const snapshot = () => ({ sheets: new Map(sheets), rows: new Map(rows) });
  const restore = (snap: ReturnType<typeof snapshot>) => {
    sheets.clear(); rows.clear();
    snap.sheets.forEach((v, k) => sheets.set(k, v));
    snap.rows.forEach((v, k) => rows.set(k, v));
  };

  return {
    pragma: () => ({}),
    exec: () => { /* CREATE TABLE / CREATE INDEX no-op */ },
    close: () => { /* no-op */ },
    transaction: (fn) => () => {
      const snap = snapshot();
      try {
        return fn();
      } catch (e) {
        restore(snap); // 崩溃安全：事务内抛错 → 回滚到快照
        throw e;
      }
    },
    prepare: (sql) => {
      const norm = sql.replace(/\s+/g, ' ').trim();
      const insertRow = (chatId: string, sheet: string, rowSeq: number, rowJson: string) => {
        if (rowJson.includes(POISON)) throw new Error('poison row');
        rows.set(rKey(chatId, sheet, rowSeq), { chat_id: chatId, sheet, row_seq: rowSeq, row_json: rowJson });
      };
      const insertSheet = (chatId: string, sheet: string, headersJson: string | null, ignore = false) => {
        if (headersJson && headersJson.includes(POISON)) throw new Error('poison sheet');
        if (ignore && sheets.has(sKey(chatId, sheet))) return;
        sheets.set(sKey(chatId, sheet), { chat_id: chatId, sheet, headers_json: headersJson });
      };
      return {
        run: (...params: unknown[]) => {
          if (/INSERT/i.test(norm) && norm.includes('table_sheets')) {
            if (norm.includes('VALUES(?,?,NULL,?)')) {
              const [c, s] = params as [string, string]; // headers 为字面量 NULL，第 3 参是 updated_at
              insertSheet(c, s, null, norm.includes('OR IGNORE'));
            } else {
              const [c, s, h] = params as [string, string, string];
              insertSheet(c, s, h, norm.includes('OR IGNORE'));
            }
            return { changes: 1, lastInsertRowid: 1 };
          }
          if (/INSERT/i.test(norm) && norm.includes('table_rows')) {
            const [c, s, n, j] = params as [string, string, number, string];
            insertRow(c, s, n, j);
            return { changes: 1, lastInsertRowid: 1 };
          }
          if (norm === 'DELETE FROM table_rows WHERE chat_id=? AND sheet=? AND row_seq=?') {
            rows.delete(rKey(params[0] as string, params[1] as string, params[2] as number));
            return { changes: 1, lastInsertRowid: 0 };
          }
          if (norm === 'DELETE FROM table_rows WHERE chat_id=? AND sheet=?') {
            const prefix = sKey(params[0] as string, params[1] as string) + '\u0000';
            [...rows.keys()].filter(k => k.startsWith(prefix)).forEach(k => rows.delete(k));
            return { changes: 0, lastInsertRowid: 0 };
          }
          if (norm === 'DELETE FROM table_rows WHERE chat_id=?') {
            const prefix = (params[0] as string) + '\u0000';
            [...rows.keys()].filter(k => k.startsWith(prefix)).forEach(k => rows.delete(k));
            return { changes: 0, lastInsertRowid: 0 };
          }
          if (norm === 'DELETE FROM table_sheets WHERE chat_id=?') {
            const prefix = (params[0] as string) + '\u0000';
            [...sheets.keys()].filter(k => k.startsWith(prefix)).forEach(k => sheets.delete(k));
            return { changes: 0, lastInsertRowid: 0 };
          }
          throw new Error(`Fake DB: unsupported run SQL: ${norm}`);
        },
        get: (...params: unknown[]) => {
          if (norm === 'SELECT COUNT(*) c FROM table_sheets WHERE chat_id=?') {
            const prefix = (params[0] as string) + '\u0000';
            let c = 0; sheets.forEach((_v, k) => { if (k.startsWith(prefix)) c++; });
            return { c };
          }
          if (norm === 'SELECT COUNT(*) c FROM table_rows WHERE chat_id=?') {
            const prefix = (params[0] as string) + '\u0000';
            let c = 0; rows.forEach((_v, k) => { if (k.startsWith(prefix)) c++; });
            return { c };
          }
          if (norm === 'SELECT COUNT(*) c FROM table_rows WHERE chat_id=? AND sheet=?') {
            const prefix = sKey(params[0] as string, params[1] as string) + '\u0000';
            let c = 0; rows.forEach((_v, k) => { if (k.startsWith(prefix)) c++; });
            return { c };
          }
          return undefined;
        },
        all: (...params: unknown[]) => {
          const c = params[0] as string;
          if (norm === 'SELECT sheet FROM table_sheets WHERE chat_id=?') {
            return [...sheets.values()].filter(s => s.chat_id === c).map(s => ({ sheet: s.sheet }));
          }
          if (norm === 'SELECT sheet, headers_json FROM table_sheets WHERE chat_id=?') {
            return [...sheets.values()].filter(s => s.chat_id === c).map(s => ({ sheet: s.sheet, headers_json: s.headers_json }));
          }
          if (norm.startsWith('SELECT sheet, row_seq, row_json FROM table_rows WHERE chat_id=?')) {
            return [...rows.values()].filter(r => r.chat_id === c)
              .sort((a, b) => a.sheet.localeCompare(b.sheet) || a.row_seq - b.row_seq)
              .map(r => ({ sheet: r.sheet, row_seq: r.row_seq, row_json: r.row_json }));
          }
          return [];
        },
      };
    },
  };
}

// ---------- 测试 ----------
describe('MemoryTableStore', () => {
  let tmpDir: string;
  let legacyDir: string;
  let store: MemoryTableStore;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mtable-'));
    legacyDir = path.join(tmpDir, 'chatlog');
    fs.mkdirSync(legacyDir, { recursive: true });
    store = new MemoryTableStore({
      dbPath: path.join(tmpDir, 'memory-tables.db'),
      legacyDir,
      dbFactory: makeFakeDb,
    });
  });

  it('整表保存/读取往返（多 sheet + 行）', () => {
    const table: MemoryTable = {
      sheets: ['角色表格', '物品表格'],
      headers: { '角色表格': ['流水号', '唯一id', '角色名'], '物品表格': ['流水号', '唯一id', '物品名'] },
      data: {
        '角色表格': [{ '0': '1', '1': 'id_1', '2': '朱迪' }, { '0': '2', '1': 'id_2', '2': '尼克' }],
        '物品表格': [{ '0': '1', '1': 'id_9', '2': '胡萝卜' }],
      },
      sheetDescriptions: {},
    };
    store.save('chat1', table);
    const loaded = store.load('chat1');
    expect(loaded).not.toBeNull();
    expect(loaded!.sheets).toEqual(['角色表格', '物品表格']);
    expect(loaded!.headers['角色表格']).toEqual(['流水号', '唯一id', '角色名']);
    expect(loaded!.data['角色表格']).toEqual([{ '0': '1', '1': 'id_1', '2': '朱迪' }, { '0': '2', '1': 'id_2', '2': '尼克' }]);
    expect(loaded!.data['物品表格']).toEqual([{ '0': '1', '1': 'id_9', '2': '胡萝卜' }]);
  });

  it('JSON 一次性迁移（不重复导入）', () => {
    // 预置旧 JSON
    const legacy: MemoryTable = {
      sheets: ['角色表格'],
      headers: { '角色表格': ['流水号', '唯一id', '角色名'] },
      data: { '角色表格': [{ '0': '1', '1': 'id_1', '2': '朱迪' }] },
    };
    fs.writeFileSync(path.join(legacyDir, 'chat1.json'), JSON.stringify(legacy, null, 2), 'utf8');

    // 首次 load → 迁移到 DB
    const first = store.load('chat1');
    expect(first!.data['角色表格']).toHaveLength(1);

    // 迁移后追加一行（DB 现在有 2 行）
    store.appendRows('chat1', '角色表格', [{ '0': '2', '1': 'id_2', '2': '尼克' }]);

    // 再次 load → 读 DB（2 行），不重复导入旧 JSON（否则会回到 1 行）
    const second = store.load('chat1');
    expect(second!.data['角色表格']).toHaveLength(2);
    expect(second!.data['角色表格'][1]['2']).toBe('尼克');
  });

  it('按行 upsert/delete 原子性', () => {
    store.replaceSheet('chat1', '物品表格', [
      { '0': '1', '1': 'id_1', '2': '胡萝卜' },
      { '0': '2', '1': 'id_2', '2': '苹果' },
      { '0': '3', '1': 'id_3', '2': '香蕉' },
    ]);
    // upsert 第 1 行（row_seq=1）
    store.upsertRow('chat1', '物品表格', 1, { '0': '2', '1': 'id_2', '2': '苹果(已更新)' });
    let rows = store.getSheetRows('chat1', '物品表格');
    expect(rows).toHaveLength(3);
    expect(rows[1]['2']).toBe('苹果(已更新)');
    // delete 第 1 行（row_seq=1）
    store.deleteRow('chat1', '物品表格', 1);
    rows = store.getSheetRows('chat1', '物品表格');
    expect(rows).toHaveLength(2);
    expect(rows.find(r => r['1'] === 'id_2')).toBeUndefined();
  });

  it('(chat_id, sheet) 检索：getSheetRows 仅返回指定 sheet 的行', () => {
    store.save('chat1', {
      sheets: ['角色表格', '物品表格'],
      headers: { '角色表格': ['流水号'], '物品表格': ['流水号'] },
      data: {
        '角色表格': [{ '0': '1', '2': '朱迪' }],
        '物品表格': [{ '0': '1', '2': '胡萝卜' }, { '0': '2', '2': '苹果' }],
      },
    });
    expect(store.getSheetRows('chat1', '角色表格')).toEqual([{ '0': '1', '2': '朱迪' }]);
    expect(store.getSheetRows('chat1', '物品表格')).toHaveLength(2);
    // 不存在的 sheet → 空数组
    expect(store.getSheetRows('chat1', '社交表格')).toEqual([]);
  });

  it('崩溃安全：写事务回滚不残留半行', () => {
    // 先存一份有效数据
    store.save('chat1', {
      sheets: ['角色表格'],
      headers: { '角色表格': ['流水号'] },
      data: { '角色表格': [{ '0': '1', '2': '朱迪' }] },
    });
    expect(store.getSheetRows('chat1', '角色表格')).toHaveLength(1);

    // 尝试保存含 POISON 行的整表 → 事务内 INSERT 抛错 → 整体回滚
    expect(() => store.save('chat1', {
      sheets: ['角色表格'],
      headers: { '角色表格': ['流水号'] },
      data: { '角色表格': [{ '0': '1', '2': '朱迪' }, { '0': '2', '2': POISON }] },
    })).toThrow();

    // 回滚后仍是保存前的有效数据（无半行残留、无脏 sheet）
    const after = store.load('chat1');
    expect(after!.data['角色表格']).toHaveLength(1);
    expect(after!.data['角色表格'][0]['2']).toBe('朱迪');
  });

  it('clear 清空 DB 行与 sheet，并删除旧 JSON', () => {
    const legacy: MemoryTable = { sheets: ['角色表格'], headers: { '角色表格': ['流水号'] }, data: { '角色表格': [{ '0': '1', '2': '朱迪' }] } };
    fs.writeFileSync(path.join(legacyDir, 'chat1.json'), JSON.stringify(legacy), 'utf8');
    store.load('chat1'); // 触发迁移
    store.clear('chat1');
    expect(store.load('chat1')).toBeNull();
    expect(fs.existsSync(path.join(legacyDir, 'chat1.json'))).toBe(false);
  });
});
