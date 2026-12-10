/**
 * 角色列表磁盘缓存单测（[2026-12-06] 冷启动性能）
 *
 * 仅测试纯缓存契约：单卡/整表指纹、按单卡命中、Date 还原、删除清理、损坏容错。
 * 不读取任何真实角色卡或用户数据，全部使用自构造数据 + 临时目录。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import {
  buildCharacterListFingerprint,
  buildCharacterFileFingerprint,
  readCharacterListCache,
  writeCharacterListCache,
  deleteCharacterListCache,
} from '../characterListCache';

describe('characterListCache', () => {
  let dir: string;
  let cachePath: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cafe-char-cache-'));
    cachePath = path.join(dir, 'character-list-cache.json');
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  const charA = {
    file: 'a.png',
    fingerprint: buildCharacterFileFingerprint({ size: 1024, mtimeMs: 123 }),
    item: {
      name: 'a.png',
      path: '/cards/a.png',
      size: 1024,
      modified: new Date('2026-12-06T01:00:00Z'),
      characterName: '甲',
      tags: ['x'],
    },
  };
  const charB = {
    file: 'b.png',
    fingerprint: buildCharacterFileFingerprint({ size: 2048, mtimeMs: 456 }),
    item: {
      name: 'b.png',
      path: '/cards/b.png',
      size: 2048,
      modified: new Date('2026-12-05T02:00:00Z'),
      characterName: '乙',
      tags: [],
    },
  };

  it('单卡指纹只随该卡 size/mtime 变化', () => {
    const fp = buildCharacterFileFingerprint({ size: 1, mtimeMs: 100 });
    expect(fp).toBe('1|100');
    expect(buildCharacterFileFingerprint({ size: 2, mtimeMs: 100 })).not.toBe(fp);
    expect(buildCharacterFileFingerprint({ size: 1, mtimeMs: 101 })).not.toBe(fp);
  });

  it('整表指纹随文件名/大小/mtime 变化（仅用于进程内缓存）', () => {
    const base = [{ file: 'a.png', size: 1, mtimeMs: 100 }];
    const fp = buildCharacterListFingerprint(base);
    expect(fp).toBe('a.png|1|100');
    expect(buildCharacterListFingerprint([{ file: 'a.png', size: 2, mtimeMs: 100 }])).not.toBe(fp);
    expect(buildCharacterListFingerprint([{ file: 'b.png', size: 1, mtimeMs: 100 }])).not.toBe(fp);
  });

  it('写入后可命中，并把 modified 还原为 Date', async () => {
    await writeCharacterListCache(cachePath, '/cards', [charA, charB]);
    const cache = await readCharacterListCache(cachePath, '/cards');
    expect(cache).not.toBeNull();
    expect(cache!.size).toBe(2);
    expect(cache!.get('a.png')!.item.characterName).toBe('甲');
    expect(cache!.get('a.png')!.item.modified).toBeInstanceOf(Date);
    expect((cache!.get('a.png')!.item.modified as Date).toISOString()).toBe('2026-12-06T01:00:00.000Z');
  });

  it('按单卡指纹判断命中：未变化的卡可复用，变化的卡需重解析', async () => {
    await writeCharacterListCache(cachePath, '/cards', [charA, charB]);
    const cache = await readCharacterListCache(cachePath, '/cards');
    expect(cache!.get('a.png')!.fingerprint).toBe(buildCharacterFileFingerprint({ size: 1024, mtimeMs: 123 }));
    // 模拟 a.png 内容变化：指纹不同，服务层会只重解析这一张
    expect(cache!.get('a.png')!.fingerprint).not.toBe(buildCharacterFileFingerprint({ size: 1024, mtimeMs: 999 }));
    // b.png 未变化，仍命中
    expect(cache!.get('b.png')!.fingerprint).toBe(buildCharacterFileFingerprint({ size: 2048, mtimeMs: 456 }));
  });

  it('重写缓存会移除已删除的卡', async () => {
    await writeCharacterListCache(cachePath, '/cards', [charA, charB]);
    await writeCharacterListCache(cachePath, '/cards', [charA]);
    const cache = await readCharacterListCache(cachePath, '/cards');
    expect(cache!.has('a.png')).toBe(true);
    expect(cache!.has('b.png')).toBe(false);
  });

  it('目录或版本不一致时不命中', async () => {
    await writeCharacterListCache(cachePath, '/cards', [charA]);
    expect(await readCharacterListCache(cachePath, '/other')).toBeNull();
    await fs.writeFile(
      cachePath,
      JSON.stringify({ version: 1, dir: '/cards', fingerprint: 'x', items: [] }),
      'utf-8'
    );
    expect(await readCharacterListCache(cachePath, '/cards')).toBeNull();
  });

  it('缓存损坏 / 文件不存在时静默返回 null', async () => {
    expect(await readCharacterListCache(cachePath, '/cards')).toBeNull();
    await fs.writeFile(cachePath, '{ not json', 'utf-8');
    expect(await readCharacterListCache(cachePath, '/cards')).toBeNull();
  });

  it('删除缓存后不再命中', async () => {
    await writeCharacterListCache(cachePath, '/cards', [charA]);
    await deleteCharacterListCache(cachePath);
    expect(await readCharacterListCache(cachePath, '/cards')).toBeNull();
  });
});
