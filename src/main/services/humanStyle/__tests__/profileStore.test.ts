/**
 * profileStore 单测
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 5
 *
 * 覆盖：默认 collecting、saveReview → reviewing、approve 成功/非法状态抛错、
 * reject 目标条数计算（公式 max(current+30, ceil(current×1.5))）、
 * rejectNotes 只保留最近 3 条、跨实例读回、reset 回 collecting。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import type {
  HumanStyleAnalysis,
  HumanStyleProfile,
  HumanStylePrompt,
} from '../../../../shared/types/humanStyle';

// vi.mock 会被提升到模块顶部，工厂内不能引用模块作用域变量，故用常量路径
vi.mock('../../../utils/appPath', () => ({
  getUserDataPath: () => '/fake/user-data',
  getDataRoot: () => '/fake/user-data',
}));

import { ProfileStore, getProfileStore } from '../profileStore';

const ANALYSIS: HumanStyleAnalysis = {
  summary: '句子短、爱用省略号，几乎不用书面连接词',
  trial: '行吧，我先去睡了……明天再说。',
  fallback: false,
};

const PROMPT: HumanStylePrompt = {
  system: 'system 提示词',
  user: 'user 提示词',
  sampleCount: 30,
  totalChars: 1500,
  truncated: false,
};

/** 置为 reviewing（后续 approve / reject 需要） */
async function toReviewing(store: ProfileStore, sampleCount = 30): Promise<HumanStyleProfile> {
  return store.saveReview({ analysis: ANALYSIS, prompt: PROMPT, sampleCount, model: 'test-model' });
}

let tmpDir: string;
let store: ProfileStore;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-profile-'));
  store = new ProfileStore(tmpDir);
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('ProfileStore 默认值与状态转移', () => {
  it('文件不存在时返回默认 collecting', async () => {
    const profile = await store.getProfile();
    expect(profile.version).toBe(1);
    expect(profile.status).toBe('collecting');
    expect(profile.rejectNotes).toEqual([]);
  });

  it('saveReview 写入 reviewing 与提示词快照', async () => {
    const profile = await toReviewing(store);
    const saved = await store.getProfile();

    expect(profile.status).toBe('reviewing');
    expect(saved.status).toBe('reviewing');
    expect(saved.summary).toBe(ANALYSIS.summary);
    expect(saved.trial).toBe(ANALYSIS.trial);
    expect(saved.sampleCountAtAnalysis).toBe(30);
    expect(saved.model).toBe('test-model');
    expect(saved.fallback).toBe(false);
    expect(typeof saved.analyzedAt).toBe('number');
    expect(saved.promptSnapshot).toMatchObject({
      system: PROMPT.system,
      user: PROMPT.user,
      sampleCount: PROMPT.sampleCount,
      totalChars: PROMPT.totalChars,
      truncated: false,
    });
    expect(typeof saved.promptSnapshot?.createdAt).toBe('number');
  });

  it('reviewing 下 approve 成功并写入 approvedAt（允许编辑后的文本）', async () => {
    await toReviewing(store);
    const approved = await store.approve('改过的总结', '改过的试说');

    expect(approved.status).toBe('approved');
    expect(approved.summary).toBe('改过的总结');
    expect(approved.trial).toBe('改过的试说');
    expect(typeof approved.approvedAt).toBe('number');

    // 跨实例读回（模拟重启）
    const reread = await new ProfileStore(tmpDir).getProfile();
    expect(reread.status).toBe('approved');
    expect(typeof reread.approvedAt).toBe('number');
  });

  it('非 reviewing 状态下 approve / reject 抛中文错误', async () => {
    await expect(store.approve('s', 't')).rejects.toThrow(/待验收|reviewing|状态/);

    await toReviewing(store);
    await store.approve('s', 't');
    // approved 状态下再次通过也应被拒（必须先重新分析）
    await expect(store.approve('s2', 't2')).rejects.toThrow(/待验收|reviewing|状态/);
    await expect(store.reject('原因', 30)).rejects.toThrow(/待验收|reviewing|状态/);
  });

  it('approved 后再次 saveReview 回到 reviewing 并清除 approvedAt', async () => {
    await toReviewing(store);
    await store.approve('s', 't');
    const again = await store.saveReview({ analysis: ANALYSIS, prompt: PROMPT, sampleCount: 40 });

    expect(again.status).toBe('reviewing');
    expect(again.approvedAt).toBeUndefined();
    expect((await store.getProfile()).status).toBe('reviewing');
  });
});

describe('ProfileStore reject 目标条数', () => {
  it('current=40 时 target = max(40+30, ceil(40×1.5)) = 70', async () => {
    // 说明：spec.md 场景示例写作 60（只算了 1.5 倍），但 spec 与任务给出的公式是
    // max(current+30, ceil(current×1.5))，此处以公式为准（40+30=70 > 60）。
    await toReviewing(store);
    const rejected = await store.reject('太书面了', 40);

    expect(rejected.status).toBe('collecting');
    expect(rejected.targetSampleCount).toBe(70);
  });

  it('current=100 时 target = max(100+30, ceil(100×1.5)) = 150', async () => {
    await toReviewing(store);
    const rejected = await store.reject(undefined, 100);

    expect(rejected.targetSampleCount).toBe(150);
  });

  it('rejectNotes 只保留最近 3 条，空原因不入库', async () => {
    for (const note of ['原因一', '原因二', '原因三', '原因四']) {
      await toReviewing(store);
      await store.reject(note, 10);
    }
    // 空原因（undefined / 空串）不追加
    await toReviewing(store);
    await store.reject('   ', 10);

    const profile = await store.getProfile();
    expect(profile.rejectNotes).toEqual(['原因二', '原因三', '原因四']);
  });

  it('reject 保留 summary/trial 作历史留档但状态回到 collecting', async () => {
    await toReviewing(store);
    const rejected = await store.reject('不像我说话的节奏', 30);

    expect(rejected.status).toBe('collecting');
    expect(rejected.approvedAt).toBeUndefined();
    expect(rejected.summary).toBe(ANALYSIS.summary);
    expect(rejected.trial).toBe(ANALYSIS.trial);

    // 跨实例读回
    const reread = await new ProfileStore(tmpDir).getProfile();
    expect(reread.status).toBe('collecting');
    expect(reread.targetSampleCount).toBe(60); // max(30+30, ceil(30×1.5)=45) = 60
  });
});

describe('ProfileStore reset 与单例', () => {
  it('reset 后回到默认 collecting 且文件被删除', async () => {
    await toReviewing(store);
    await store.approve('s', 't');
    expect((await store.getProfile()).status).toBe('approved');

    const reset = await store.reset();
    expect(reset.status).toBe('collecting');
    expect(reset.rejectNotes).toEqual([]);

    const reread = await store.getProfile();
    expect(reread.status).toBe('collecting');
    expect(reread.summary).toBeUndefined();
  });

  it('getProfileStore 返回单例', () => {
    expect(getProfileStore()).toBe(getProfileStore());
  });
});
