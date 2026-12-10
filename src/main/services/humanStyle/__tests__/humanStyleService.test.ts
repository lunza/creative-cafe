/**
 * humanStyleService 单测
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 6
 *
 * 用 os.tmpdir() 注入真实 SampleStore / ProfileStore（真实 fs），
 * mock 设置读取 / AI 配置 / AI HTTP 调用 / 聊天存储，覆盖：
 * 样本不足不调用 AI、达标成功落盘 reviewing、并发拒绝重入、AI 失败不改状态、
 * 采集开关关闭时不入库。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import type { UserMessageSample } from '../../../../shared/types/humanStyle';

// vi.mock 工厂被提升到模块顶部，不能引用模块作用域变量，故统一放进 vi.hoisted
const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(() => ({ humanStyle: { collectEnabled: true, sampleBudgetChars: 6000 } })),
  getAIConfig: vi.fn(() => ({
    baseUrl: 'http://x',
    apiKey: 'k',
    modelName: 'm',
    apiKeyTransmission: 'header',
    systemPrompt: '',
  })),
  callAIAPIWithFetch: vi.fn(),
  getAllTestChats: vi.fn(async () => [] as unknown[]),
}));

vi.mock('../../../utils/appPath', () => ({
  getUserDataPath: () => '/fake/user-data',
  getDataRoot: () => '/fake/user-data',
}));

vi.mock('../../storageService', () => ({
  getStorageService: () => ({ getSettings: mocks.getSettings }),
}));

vi.mock('../../ai/AIConfigProvider', () => ({
  aiConfigProvider: { getAIConfig: mocks.getAIConfig },
}));

vi.mock('../../ai/aiHttpClient', () => ({
  callAIAPIWithFetch: mocks.callAIAPIWithFetch,
}));

vi.mock('../../ChatStorageService', () => ({
  chatStorageService: { getAllTestChats: mocks.getAllTestChats },
}));

import { HumanStyleService } from '../humanStyleService';
import { SampleStore } from '../sampleStore';
import { ProfileStore } from '../profileStore';

/** 构造 n 条样本（每条 charCount 指定，id 唯一） */
function makeSamples(count: number, charCount: number, prefix = 's'): UserMessageSample[] {
  return Array.from({ length: count }, (_, i) => {
    const index = i + 1;
    return {
      id: `${prefix}${index}`,
      content: `${prefix}-${index} ` + 'x'.repeat(Math.max(0, charCount - prefix.length - String(index).length - 2)),
      chatKey: 'c1::card1',
      charName: '角色A',
      createdAt: index,
      collectedAt: index,
      charCount,
      source: 'live' as const,
    };
  });
}

const VALID_AI_OUTPUT = '<summary>短句为主，多用口语语气词。</summary>\n<trial>我跟你讲，这事儿吧，真没你想的那么复杂。</trial>';

let tmpDir: string;
let sampleStore: SampleStore;
let profileStore: ProfileStore;
let service: HumanStyleService;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-service-'));
  sampleStore = new SampleStore(tmpDir);
  profileStore = new ProfileStore(tmpDir);
  service = new HumanStyleService({ sampleStore, profileStore });

  mocks.getSettings.mockReset();
  mocks.getSettings.mockReturnValue({ humanStyle: { collectEnabled: true, sampleBudgetChars: 6000 } });
  mocks.getAIConfig.mockReset();
  mocks.getAIConfig.mockReturnValue({
    baseUrl: 'http://x',
    apiKey: 'k',
    modelName: 'm',
    apiKeyTransmission: 'header',
    systemPrompt: '',
  });
  mocks.callAIAPIWithFetch.mockReset();
  mocks.getAllTestChats.mockReset();
  mocks.getAllTestChats.mockResolvedValue([]);
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('HumanStyleService.analyze', () => {
  it('样本不足（12 条 / 792 字）返回 insufficient 且不调用 AI', async () => {
    await sampleStore.appendSamples(makeSamples(12, 66));

    const result = await service.analyze();

    expect(result.status).toBe('insufficient');
    expect(result.current).toBe(12);
    expect(result.target).toBe(30);
    expect(mocks.callAIAPIWithFetch).not.toHaveBeenCalled();
    // 未调用 AI 不应写入 profile
    expect((await profileStore.getProfile()).status).toBe('collecting');
  });

  it('样本达标（40 条 / 2000 字）返回 success，profile 进入 reviewing 且有 promptSnapshot', async () => {
    await sampleStore.appendSamples(makeSamples(40, 50));
    mocks.callAIAPIWithFetch.mockResolvedValue(VALID_AI_OUTPUT);

    const result = await service.analyze();

    expect(result.status).toBe('success');
    expect(result.analysis?.summary).toBe('短句为主，多用口语语气词。');
    expect(result.analysis?.trial).toContain('我跟你讲');
    expect(result.prompt?.sampleCount).toBeGreaterThan(0);
    expect(mocks.callAIAPIWithFetch).toHaveBeenCalledTimes(1);

    const profile = await profileStore.getProfile();
    expect(profile.status).toBe('reviewing');
    expect(profile.promptSnapshot?.system).toBeTruthy();
    expect(profile.promptSnapshot?.user).toBeTruthy();
    expect(profile.model).toBe('m');
  });

  it('分析进行中再次 analyze 返回 error（拒绝重入）', async () => {
    await sampleStore.appendSamples(makeSamples(40, 50));

    let resolveAI: (value: string) => void = () => {};
    mocks.callAIAPIWithFetch.mockImplementation(
      () => new Promise<string>((resolve) => {
        resolveAI = resolve;
      })
    );

    const first = service.analyze();
    // 等待首个分析真正进入 AI 调用（analyzing 标志在第一次 await 前已置位）
    await vi.waitFor(() => expect(mocks.callAIAPIWithFetch).toHaveBeenCalledTimes(1));
    const second = await service.analyze();

    expect(second.status).toBe('error');
    expect(second.error).toContain('已有分析正在进行');
    expect(mocks.callAIAPIWithFetch).toHaveBeenCalledTimes(1);

    resolveAI(VALID_AI_OUTPUT);
    await expect(first).resolves.toMatchObject({ status: 'success' });
  });

  it('AI 调用抛错时返回 error，profile 仍为 collecting', async () => {
    await sampleStore.appendSamples(makeSamples(40, 50));
    mocks.callAIAPIWithFetch.mockRejectedValue(new Error('网络错误'));

    const result = await service.analyze();

    expect(result.status).toBe('error');
    expect(result.error).toBe('网络错误');
    expect(result.prompt).toBeTruthy();
    expect((await profileStore.getProfile()).status).toBe('collecting');
  });
});

describe('HumanStyleService.collectFromChat', () => {
  it('collectEnabled=false 时返回 0 且样本条数不变', async () => {
    mocks.getSettings.mockReturnValue({ humanStyle: { collectEnabled: false, sampleBudgetChars: 6000 } });

    const added = await service.collectFromChat(
      [{ role: 'user', content: '这是一条足够长的用户真实发言内容', timestamp: 1 }],
      'c1::card1',
      '角色A'
    );

    expect(added).toBe(0);
    expect((await sampleStore.getStats()).count).toBe(0);
  });

  it('collectEnabled=true 时采集到合格用户消息', async () => {
    const added = await service.collectFromChat(
      [
        { role: 'user', content: '我跟你讲，这个设定其实挺有意思的，你再想想看。', timestamp: 1 },
        { role: 'assistant', content: '好的，我来继续写下去。', timestamp: 2 },
      ],
      'c1::card1',
      '角色A'
    );

    expect(added).toBe(1);
    const samples = await sampleStore.getSamples();
    expect(samples).toHaveLength(1);
    expect(samples[0].source).toBe('live');
    expect(samples[0].chatKey).toBe('c1::card1');
    expect(samples[0].charName).toBe('角色A');
  });
});

describe('HumanStyleService 门槛与目标样本数', () => {
  it('buildPrompt 的门槛条数取 max(30, targetSampleCount)', async () => {
    await sampleStore.appendSamples(makeSamples(40, 50));
    // 模拟一次「不通过」：40 条 → max(40+30, ceil(40×1.5)) = 70
    await profileStore.saveReview({
      analysis: { summary: 's', trial: 't', fallback: false },
      prompt: { system: 'sys', user: 'u', sampleCount: 1, totalChars: 1, truncated: false },
      sampleCount: 1,
    });
    await profileStore.reject('不像我', 40);

    const view = await service.buildPrompt();
    expect(view.targetSampleCount).toBe(70);
    expect(view.ready).toBe(false);
    expect(view.sampleCount).toBe(40);

    const result = await service.analyze();
    expect(result.status).toBe('insufficient');
    expect(result.target).toBe(70);
  });
});
