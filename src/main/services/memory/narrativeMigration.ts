/**
 * 旧记忆表格 → 叙事记忆 一次性迁移
 *
 * Spec: refactor-memory-table-to-narrative-timeline / Task 6
 *
 * 映射规则（保守：能进档案的进档案，其余压成事件摘要，绝不丢行）：
 *  - 角色表格 → facts（角色名 → 身份/关系/特征）
 *  - 物品表格 → facts（物品名 → 类型/状态/持有人/描述）
 *  - 时空表格 → facts（地点/当前场景 → 时间/描述）
 *  - 事件表格 → events（时间 + 事件名 + 描述 + 影响）
 *  - 其它自定义表格 → events（逐行拼成一句）
 *
 * 幂等：以 memory_meta.migrated_from_table 标记，重复触发直接返回已迁移。
 * 原 table_* 数据保留只读（不删除），保证可回退。
 */
import { memoryTableStore, type MemoryTable } from './MemoryTableStore';
import { narrativeMemoryStore, type NarrativeMemoryStore } from './NarrativeMemoryStore';
import { addLog } from './logger';

export interface MigrationResult {
  alreadyMigrated: boolean;
  facts: number;
  events: number;
  sheets: number;
  warnings: string[];
}

function cell(row: Record<string, unknown>, index: number): string {
  const value = row[String(index)] ?? row[index as unknown as string];
  return value === undefined || value === null ? '' : String(value).trim();
}

function headerIndex(headers: string[], name: string): number {
  return headers.findIndex((h) => h === name);
}

function pickCell(row: Record<string, unknown>, headers: string[], name: string): string {
  const idx = headerIndex(headers, name);
  return idx >= 0 ? cell(row, idx) : '';
}

function joinNonEmpty(parts: Array<string | undefined>): string {
  return parts.map((p) => (p ?? '').trim()).filter(Boolean).join('，');
}

function isRoleSheet(name: string): boolean {
  return /角色/.test(name);
}
function isItemSheet(name: string): boolean {
  return /物品/.test(name);
}
function isSceneSheet(name: string): boolean {
  return /时空/.test(name);
}
function isEventSheet(name: string): boolean {
  return /事件/.test(name);
}

/**
 * 执行迁移。
 * @param chatId 会话 ID（与表格/叙事记忆同一 key）
 */
export function migrateTableToNarrative(
  chatId: string,
  store: NarrativeMemoryStore = narrativeMemoryStore
): MigrationResult {
  const result: MigrationResult = {
    alreadyMigrated: false,
    facts: 0,
    events: 0,
    sheets: 0,
    warnings: [],
  };

  const meta = store.getMeta(chatId);
  if (meta.migrated_from_table === '1') {
    result.alreadyMigrated = true;
    return result;
  }

  let table: MemoryTable | null = null;
  try {
    table = memoryTableStore.load(chatId);
  } catch (e) {
    result.warnings.push(`读取旧表格失败: ${(e as Error).message}`);
    return result;
  }

  if (!table || (table.sheets?.length ?? 0) === 0) {
    // 没有旧数据也打标记，避免每次轮询都尝试
    store.setMeta(chatId, 'migrated_from_table', '1');
    return result;
  }

  for (const sheetName of table.sheets) {
    const headers = table.headers?.[sheetName] ?? [];
    const rows = table.data?.[sheetName] ?? [];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    result.sheets++;

    for (const row of rows as Array<Record<string, unknown>>) {
      try {
        if (isRoleSheet(sheetName)) {
          const name = pickCell(row, headers, '角色名') || pickCell(row, headers, '唯一id');
          if (!name) {
            result.warnings.push(`${sheetName}: 跳过无名称行`);
            continue;
          }
          const fields: Array<[string, string]> = [
            ['身份', pickCell(row, headers, '身份')],
            ['关系', pickCell(row, headers, '关系')],
            ['特征', pickCell(row, headers, '特征')],
            ['备注', pickCell(row, headers, '备注')],
          ];
          const written = store.upsertFacts(
            chatId,
            fields.filter(([, v]) => v).map(([field, value]) => ({ entity: name, field, value })),
            0
          );
          result.facts += written;
        } else if (isItemSheet(sheetName)) {
          const name = pickCell(row, headers, '物品名') || pickCell(row, headers, '唯一id');
          if (!name) {
            result.warnings.push(`${sheetName}: 跳过无名称行`);
            continue;
          }
          const fields: Array<[string, string]> = [
            ['类型', pickCell(row, headers, '类型')],
            ['描述', pickCell(row, headers, '描述')],
            ['状态', pickCell(row, headers, '状态')],
            ['持有人', pickCell(row, headers, '备注/持有人') || pickCell(row, headers, '持有人')],
          ];
          const written = store.upsertFacts(
            chatId,
            fields.filter(([, v]) => v).map(([field, value]) => ({ entity: name, field, value })),
            0
          );
          result.facts += written;
        } else if (isSceneSheet(sheetName)) {
          const entity = pickCell(row, headers, '地点') || '当前场景';
          const fields: Array<[string, string]> = [
            ['时间', pickCell(row, headers, '时间')],
            ['描述', pickCell(row, headers, '描述')],
            ['备注', pickCell(row, headers, '备注')],
          ];
          const written = store.upsertFacts(
            chatId,
            fields.filter(([, v]) => v).map(([field, value]) => ({ entity, field, value })),
            0
          );
          result.facts += written;
        } else if (isEventSheet(sheetName)) {
          const summary = joinNonEmpty([
            pickCell(row, headers, '时间'),
            pickCell(row, headers, '事件名'),
            pickCell(row, headers, '描述'),
            pickCell(row, headers, '影响'),
          ]);
          if (!summary) continue;
          const participants = pickCell(row, headers, '参与人')
            .split(/[、,，;；\/|]/)
            .map((s) => s.trim())
            .filter(Boolean);
          const appended = store.appendEvents(
            chatId,
            [{
              summary,
              participants,
              storyTime: pickCell(row, headers, '时间') || undefined,
              location: pickCell(row, headers, '地点') || undefined,
            }],
            0
          );
          result.events += appended.inserted;
        } else {
          // 自定义表格：整行压成一句，避免信息丢失
          const values = headers
            .map((h, i) => (h === '流水号' || h === '唯一id' ? '' : cell(row, i)))
            .filter(Boolean);
          if (values.length === 0) continue;
          const appended = store.appendEvents(
            chatId,
            [{ summary: `${sheetName}：${values.join('，')}` }],
            0
          );
          result.events += appended.inserted;
        }
      } catch (e) {
        result.warnings.push(`${sheetName}: ${(e as Error).message}`);
      }
    }
  }

  // 迁移后事件较多时先压一批，避免注入首屏超预算（迁移事件 turn=0，按轮次规则不会触发）
  try {
    store.compactOldest(chatId, 20);
  } catch (e) {
    result.warnings.push(`迁移后压缩失败: ${(e as Error).message}`);
  }

  store.setMeta(chatId, 'migrated_from_table', '1');
  addLog(
    `[NarrativeMemory] 旧表格迁移完成: sheets=${result.sheets}, facts=${result.facts}, events=${result.events}, warnings=${result.warnings.length}`,
    result.warnings.length > 0 ? 'warn' : 'info'
  );
  return result;
}
