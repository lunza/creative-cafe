/**
 * 角色列表元数据磁盘缓存（[2026-12-06] 冷启动性能）
 *
 * 背景（实测）：
 *  - `listCharacters()` 冷启动要把角色卡目录下全部 PNG 读入并解析
 *    （本机 31 张卡约 90MB）；自构造 6MB 卡数据的 base64+JSON 解析约 356ms/张，
 *    31 张即约 11.6s 的主线程阻塞。
 *  - 原实现只有进程内 `listCache`，每次重启应用都会重新解析一遍，
 *    期间主进程事件循环被占满，表现为「刚启动后点任何功能都要等很久」。
 *
 * 方案：按**单张卡**的文件指纹（size + mtime）持久化列表元数据。
 *  - 冷启动只做 readdir + stat；未变化的卡直接复用缓存，不读 PNG；
 *  - 新增/修改的卡只解析它自己，不再因为一张卡变化而重解析整份列表；
 *  - 缓存目录/版本不符或文件损坏时静默回退解析。
 *
 * 注意：缓存只含列表展示用的轻量字段（名称/版本/作者/标签等），
 * 不缓存角色正文；角色正文仍由 `readCharacter` 按需读取。
 */
import fs from 'fs/promises';
import path from 'path';

/** 缓存结构版本：字段变更时递增，旧缓存自动失效 */
const CACHE_VERSION = 2;

export interface CharacterListFingerprintEntry {
  file: string;
  size: number;
  mtimeMs: number;
}

export interface CharacterListCacheEntry {
  /** 单文件指纹（size|mtimeMs） */
  fingerprint: string;
  item: Record<string, any>;
}

export type CharacterListCacheMap = Map<string, CharacterListCacheEntry>;

interface CharacterListCachePayload {
  version: number;
  dir: string;
  /** 文件名 → { 单文件指纹, 列表元数据 } */
  entries: Record<string, CharacterListCacheEntry>;
}

/** 整份列表指纹：仅用于进程内缓存比对（文件名 + 大小 + mtime） */
export function buildCharacterListFingerprint(entries: CharacterListFingerprintEntry[]): string {
  return entries.map((e) => `${e.file}|${e.size}|${e.mtimeMs}`).join(';');
}

/** 单张卡指纹：一张卡变化不影响其他卡 */
export function buildCharacterFileFingerprint(entry: { size: number; mtimeMs: number }): string {
  return `${entry.size}|${entry.mtimeMs}`;
}

/**
 * 读取磁盘缓存（按目录隔离）。
 * @returns 文件名 → 缓存项；未命中/损坏/版本或目录不符时返回 null
 */
export async function readCharacterListCache(
  cachePath: string,
  dir: string
): Promise<CharacterListCacheMap | null> {
  try {
    const raw = await fs.readFile(cachePath, 'utf-8');
    const parsed = JSON.parse(raw) as CharacterListCachePayload;
    if (!parsed || parsed.version !== CACHE_VERSION) return null;
    if (parsed.dir !== dir) return null;
    if (!parsed.entries || typeof parsed.entries !== 'object') return null;

    const map: CharacterListCacheMap = new Map();
    for (const [file, entry] of Object.entries(parsed.entries)) {
      if (!entry || typeof entry !== 'object' || !entry.item) continue;
      // Date 经 JSON 序列化为 ISO 字符串，读回时还原
      map.set(file, {
        fingerprint: String(entry.fingerprint ?? ''),
        item: {
          ...entry.item,
          modified: entry.item.modified ? new Date(entry.item.modified) : new Date(0),
        },
      });
    }
    return map;
  } catch {
    return null;
  }
}

/** 写入磁盘缓存（tmp + rename 原子替换，失败不阻断主流程） */
export async function writeCharacterListCache(
  cachePath: string,
  dir: string,
  entries: Array<{ file: string; fingerprint: string; item: Record<string, any> }>
): Promise<void> {
  const entryMap: Record<string, CharacterListCacheEntry> = {};
  for (const entry of entries) {
    entryMap[entry.file] = { fingerprint: entry.fingerprint, item: entry.item };
  }
  const payload: CharacterListCachePayload = {
    version: CACHE_VERSION,
    dir,
    entries: entryMap,
  };
  const cacheDir = path.dirname(cachePath);
  await fs.mkdir(cacheDir, { recursive: true });
  const tmpPath = `${cachePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    await fs.writeFile(tmpPath, JSON.stringify(payload), 'utf-8');
    await fs.rename(tmpPath, cachePath);
  } catch (error) {
    await fs.unlink(tmpPath).catch(() => {});
    throw error;
  }
}

/** 删除磁盘缓存（写/删/导入/切换目录后调用；失败忽略） */
export async function deleteCharacterListCache(cachePath: string): Promise<void> {
  await fs.unlink(cachePath).catch(() => {});
}
