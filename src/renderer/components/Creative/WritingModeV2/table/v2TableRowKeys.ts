/**
 * 数据层行 key ↔ UI 列名 key 双向映射（V2 表格）。
 *
 * 主进程存储约定（与对话/记忆模块表格一致，TableEditCommandExecutor 落盘格式）：
 *   key "0" = 流水号（系统内部，UI 不展示）
 *   key "1" = 唯一id（实体去重键，UI 以虚拟首列「唯一id」完整展示，可编辑）
 *   key k(k≥2) = 模板表头第 k-1 列（headers[k-2]）
 * （AI prompt 字段索引 1 基 [1:流水号, 2:唯一id, 3+:模板字段]，解析器统一减 1 后落盘）
 *
 * V2TableView 用 header 字符串作为列 dataIndex（row["姓名"]）。
 * remapRowToHeaderKeys 把数字 key 映射为 header 名；"1" 映射为虚拟列 UNIQUE_ID_COLUMN
 * （保存时经 remapRowToIndexKeys 映射回 "1"）；"0"(流水号) 不映射（UI 不展示）；
 * 已是 header 名的 key 原样保留（幂等）。
 * ⚠️ 唯一id 展示列与存储键 "1" 的双向映射必须同步（本文件两个函数 + CSV 导出），
 * 任一侧漏改都会导致保存丢 ID。
 */
export const UNIQUE_ID_COLUMN = '唯一id';

export function remapRowToHeaderKeys(
  row: Record<string, unknown> | null | undefined,
  headers: string[]
): Record<string, unknown> {
  if (!row) return {};
  const mapped: Record<string, unknown> = {};
  for (const key of Object.keys(row)) {
    if (/^\d+$/.test(key)) {
      const idx = parseInt(key, 10);
      if (idx >= 2) {
        mapped[headers[idx - 2] ?? key] = row[key];
      } else if (idx === 1) {
        // "1"(唯一id)：虚拟首列展示（可编辑，保存回 "1"）
        mapped[UNIQUE_ID_COLUMN] = row[key];
      }
      // "0"(流水号)：系统键，不映射（UI 不展示）
    } else {
      mapped[key] = row[key];
    }
  }
  return mapped;
}

/**
 * remapRowToHeaderKeys 的逆操作：UI 列名 key → 数据层存储 key。
 * 保存前调用，确保落盘格式与主进程数据层一致（dedup/AI prompt 依赖存储键约定）。
 * 数字 key（含系统键 "0"/"1"）原样保留；「唯一id」列名映射回存储键 "1"；
 * 其余非数字 key（表头名）按 header 索引转回存储键（第 c 列 → String(c + 2)）。
 */
export function remapRowToIndexKeys(
  row: Record<string, unknown> | null | undefined,
  headers: string[]
): Record<string, unknown> {
  if (!row) return {};
  const mapped: Record<string, unknown> = {};
  for (const key of Object.keys(row)) {
    if (/^\d+$/.test(key)) {
      mapped[key] = row[key];
    } else if (key === UNIQUE_ID_COLUMN) {
      mapped['1'] = row[key];
    } else {
      const idx = headers.indexOf(key);
      mapped[idx >= 0 ? String(idx + 2) : key] = row[key];
    }
  }
  return mapped;
}
