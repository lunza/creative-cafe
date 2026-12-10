/**
 * sampleStore 单测
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 3
 *
 * 用 os.tmpdir() 临时目录走真实 fs IO，覆盖：追加 / 去重 / 上限 FIFO 淘汰 /
 * 并发写入不丢数据 / 清空 / 损坏 JSON 降级 / 回填标记读写。
 * 用 vi.mock 隔离 appPath（避免 electron 依赖；本测试始终显式注入 baseDir）。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import type { UserMessageSample } from '../../../../shared/types/humanStyle';

// vi.mock 会被提升到模块顶部，工厂内不能引用模块作用域变量，故用常量路径
vi.mock('../../../utils/appPath', () => ({
  getUserDataPath: () => '/fake/user-data',
  getDataRoot: () => '/fake/user-data',
}));

import { SampleStore, getSampleStore } from '../sampleStore';

/** 轻量样本构造器（store 只依赖 id 去重与 charCount 统计） */
function makeSample(index: number, charCount = 5, collectedAt = index): UserMessageSample {
  return {
    id: `s${index}`,
    content: `m${index}`,
    chatKey: 'c1::card1',
    createdAt: index,
    collectedAt,
    charCount,
    source: 'live',
  };
}

let tmpDir: string;
let store: SampleStore;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-'));
  store = new SampleStore(tmpDir);
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('SampleStore 基本读写', () => {
  it('追加 2 条后 stats 正确', async () => {
    const added = await store.appendSamples([makeSample(1, 10), makeSample(2, 20, 100)]);
    expect(added).toBe(2);

    const stats = await store.getStats();
    expect(stats.count).toBe(2);
    expect(stats.totalChars).toBe(30);
    expect(stats.lastCollectedAt).toBe(100);

    const samples = await store.getSamples();
    expect(samples.map((s) => s.id)).toEqual(['s1', 's2']);
  });

  it('重复 id 不重复计数', async () => {
    await store.appendSamples([makeSample(1, 10)]);
    const added = await store.appendSamples([makeSample(1, 10), makeSample(2, 20)]);
    expect(added).toBe(1);
    expect((await store.getStats()).count).toBe(2);
  });

  it('清空后 count=0，且清空不存在的文件不抛错', async () => {
    await store.appendSamples([makeSample(1), makeSample(2)]);
    await store.clear();
    expect((await store.getStats()).count).toBe(0);
    await expect(store.clear()).resolves.toBeUndefined();
  });

  // [2026-10-29] 修复：clear() 曾用 unlink 删文件，导致 backfilled 标记丢失 → 清除后又自动回填
  it('清空后保留 backfilled 标记（不会再次触发历史回填）', async () => {
    await store.markBackfilled();
    expect(await store.isBackfilled()).toBe(true);

    await store.appendSamples([makeSample(1), makeSample(2)]);
    await store.clear();

    expect((await store.getStats()).count).toBe(0);
    expect(await store.isBackfilled()).toBe(true);
  });
});

describe('SampleStore 上限淘汰', () => {
  it('超过 2000 条时从最旧（collectedAt 最小）开始淘汰', async () => {
    const incoming = Array.from({ length: 2001 }, (_, i) => makeSample(i, 1, i));
    const added = await store.appendSamples(incoming);
    expect(added).toBe(2001);

    const samples = await store.getSamples();
    expect(samples).toHaveLength(2000);
    // 最旧的第 0 条被淘汰，最新的第 2000 条仍在
    expect(samples.some((s) => s.id === 's0')).toBe(false);
    expect(samples.some((s) => s.id === 's2000')).toBe(true);
  });
});

describe('SampleStore 并发安全', () => {
  it('并发 20 次 append 不丢数据', async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => store.appendSamples([makeSample(i, 10, i)]))
    );
    const stats = await store.getStats();
    expect(stats.count).toBe(20);
    expect(stats.totalChars).toBe(200);
  });
});

describe('SampleStore 容错与回填标记', () => {
  it('损坏 JSON 时返回空库且不抛错', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await fs.writeFile(path.join(tmpDir, 'samples.json'), '{ 这不是 JSON', 'utf8');

    await expect(store.getSamples()).resolves.toEqual([]);
    expect((await store.getStats()).count).toBe(0);
    // 损坏后仍可继续追加（覆盖写）
    expect(await store.appendSamples([makeSample(1, 10)])).toBe(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('backfilled 标记读写，且文件不存在时视为 false', async () => {
    await expect(store.isBackfilled()).resolves.toBe(false);
    await store.markBackfilled();
    await expect(store.isBackfilled()).resolves.toBe(true);
    // 新实例读回（跨重启场景）
    await expect(new SampleStore(tmpDir).isBackfilled()).resolves.toBe(true);
    // 标记不清空既有样本
    await store.appendSamples([makeSample(1)]);
    const raw = JSON.parse(await fs.readFile(path.join(tmpDir, 'samples.json'), 'utf8'));
    expect(raw.backfilled).toBe(true);
    expect(raw.samples).toHaveLength(1);
  });

  it('getSampleStore 返回单例', () => {
    expect(getSampleStore()).toBe(getSampleStore());
  });
});
