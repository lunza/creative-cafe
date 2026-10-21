/**
 * StateVersionService 单元测试（SQLite 数值状态版本库）
 *
 * Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 1.6
 *
 * better-sqlite3 为 Electron ABI 编译，纯 node vitest 加载失败，故按仓库范式（见
 * agent/learning/__tests__/fakeBackend.ts）注入内存版 DB 工厂，仅实现本服务用到的 SQL 子集。
 * 验证：record 落行 / restoreAt 取目标点之前最近快照 / restoreByVersionLinkId 精确 /
 *       无版本返回 null / prune 保留 N 条 / 降级不抛错。
 */
import { describe, it, expect } from 'vitest';
import { StateVersionService } from '../StateVersionService';
import type { SqliteDatabase } from '../agent/infra/sqliteUtils';

type Row = {
  id: number; chat_id: string; version_link_id: string | null; message_id: string | null;
  timestamp: number; trigger_type: string; values_json: string; deltas_json: string | null;
};

/** 内存版 DB 工厂：每个调用返回一个全新内存库，仅实现 StateVersionService 用到的 SQL。 */
function makeFakeDbFactory(): (p: string) => Promise<SqliteDatabase> {
  return async () => {
    let rows: Row[] = [];
    let nextId = 1;
    const prepare = (sql: string) => {
      const norm = sql.replace(/\s+/g, ' ').trim();
      if (/^INSERT INTO state_versions/i.test(norm)) {
        return {
          run: (...params: unknown[]) => {
            const [chat_id, version_link_id, message_id, timestamp, trigger_type, values_json, deltas_json] = params;
            rows.push({ id: nextId++, chat_id, version_link_id, message_id, timestamp, trigger_type, values_json, deltas_json });
            return { changes: 1, lastInsertRowid: nextId - 1 };
          },
          get: () => undefined, all: () => [],
        };
      }
      if (/^SELECT values_json FROM state_versions WHERE chat_id = \? AND timestamp <= \?/i.test(norm)) {
        return {
          run: () => ({ changes: 0, lastInsertRowid: 0 }),
          get: (...params: unknown[]) => {
            const [chat_id, ts] = params;
            const hit = rows.filter(r => r.chat_id === chat_id && r.timestamp <= (ts as number)).sort((a, b) => b.timestamp - a.timestamp || b.id - a.id)[0];
            return hit ? { values_json: hit.values_json } : undefined;
          },
          all: () => [],
        };
      }
      if (/^SELECT values_json FROM state_versions WHERE chat_id = \? AND version_link_id = \?/i.test(norm)) {
        return {
          run: () => ({ changes: 0, lastInsertRowid: 0 }),
          get: (...params: unknown[]) => {
            const [chat_id, link] = params;
            const hit = rows.filter(r => r.chat_id === chat_id && r.version_link_id === link).sort((a, b) => b.timestamp - a.timestamp || b.id - a.id)[0];
            return hit ? { values_json: hit.values_json } : undefined;
          },
          all: () => [],
        };
      }
      if (/^SELECT timestamp, trigger_type, values_json FROM state_versions WHERE chat_id = \?/i.test(norm)) {
        return {
          run: () => ({ changes: 0, lastInsertRowid: 0 }),
          get: () => undefined,
          all: (...params: unknown[]) => {
            const [chat_id, limit] = params;
            return rows.filter(r => r.chat_id === chat_id).sort((a, b) => b.timestamp - a.timestamp || b.id - a.id).slice(0, limit as number)
              .map(r => ({ timestamp: r.timestamp, trigger_type: r.trigger_type, values_json: r.values_json }));
          },
        };
      }
      if (/^DELETE FROM state_versions WHERE chat_id = \? AND id NOT IN/i.test(norm)) {
        return {
          run: (...params: unknown[]) => {
            const [chat_id, , keep] = params;
            const chatRows = rows.filter(r => r.chat_id === chat_id).sort((a, b) => b.timestamp - a.timestamp || b.id - a.id);
            const keepIds = new Set(chatRows.slice(0, keep as number).map(r => r.id));
            const before = rows.length;
            rows = rows.filter(r => r.chat_id !== chat_id || keepIds.has(r.id));
            return { changes: before - rows.length, lastInsertRowid: 0 };
          },
          get: () => undefined, all: () => [],
        };
      }
      throw new Error(`[fakeDb] unhandled SQL: ${norm}`);
    };
    return { pragma: () => {}, exec: () => {}, prepare, transaction: (fn) => () => fn(), close: () => {} } as unknown as SqliteDatabase;
  };
}

describe('StateVersionService', () => {
  const svc = () => new StateVersionService('mem.db', makeFakeDbFactory());

  it('recordVersion 落行，listVersions 按时间倒序返回', async () => {
    const s = svc();
    await s.recordVersion('alice', { values: { affinity: 10 }, triggerType: 'ai', timestamp: 1000 });
    await s.recordVersion('alice', { values: { affinity: 20 }, deltas: [{ key: 'affinity', delta: 10 }], triggerType: 'ai', timestamp: 2000 });
    const versions = await s.listVersions('alice');
    expect(versions).toHaveLength(2);
    expect(versions[0].timestamp).toBe(2000);
    expect(versions[0].values).toEqual({ affinity: 20 });
    expect(versions[1].timestamp).toBe(1000);
    expect(versions[1].values).toEqual({ affinity: 10 });
  });

  it('restoreAt 取目标点之前最近快照（含等值）', async () => {
    const s = svc();
    await s.recordVersion('bob', { values: { hp: 100 }, timestamp: 1000 });
    await s.recordVersion('bob', { values: { hp: 80 }, timestamp: 2000 });
    await s.recordVersion('bob', { values: { hp: 50 }, timestamp: 3000 });
    expect(await s.restoreAt('bob', 2500)).toEqual({ hp: 80 });
    expect(await s.restoreAt('bob', 3000)).toEqual({ hp: 50 });
    expect(await s.restoreAt('bob', 500)).toBeNull();
  });

  it('restoreByVersionLinkId 精确取该版本最新一条', async () => {
    const s = svc();
    await s.recordVersion('carol', { values: { mood: 1 }, versionLinkId: 'v1', timestamp: 1000 });
    await s.recordVersion('carol', { values: { mood: 2 }, versionLinkId: 'v2', timestamp: 2000 });
    expect(await s.restoreByVersionLinkId('carol', 'v1')).toEqual({ mood: 1 });
    expect(await s.restoreByVersionLinkId('carol', 'v2')).toEqual({ mood: 2 });
    expect(await s.restoreByVersionLinkId('carol', 'nonexistent')).toBeNull();
  });

  it('无版本时 restoreAt / restoreByVersionLinkId 返回 null', async () => {
    const s = svc();
    expect(await s.restoreAt('nobody', 9999)).toBeNull();
    expect(await s.restoreByVersionLinkId('nobody', 'vx')).toBeNull();
  });

  it('prune 保留最近 keep 条，删除更早的', async () => {
    const s = svc();
    for (let i = 1; i <= 5; i++) await s.recordVersion('dave', { values: { n: i }, timestamp: i * 1000 });
    const removed = await s.prune('dave', 2);
    expect(removed).toBe(3);
    const versions = await s.listVersions('dave');
    expect(versions).toHaveLength(2);
    expect(versions.map(v => v.values.n)).toEqual([5, 4]);
  });

  it('dbFactory 抛错时降级不抛错', async () => {
    const broken = new StateVersionService('mem.db', async () => { throw new Error('no better-sqlite3'); });
    await expect(broken.recordVersion('x', { values: {} })).resolves.toBeUndefined();
    await expect(broken.restoreAt('x', 1)).resolves.toBeNull();
  });
});
