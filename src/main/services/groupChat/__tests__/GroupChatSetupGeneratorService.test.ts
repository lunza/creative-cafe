import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock 日志，避免测试污染日志文件
vi.mock('../../memory/chatLogService', () => ({ addLog: vi.fn() }));

// Mock AIService，避免 import 时初始化真实服务
vi.mock('../../AIService', () => ({
  aiService: {
    getConfig: vi.fn().mockResolvedValue({ baseUrl: '', model: 'test-model', apiKey: '' }),
    getEngineConfig: vi.fn().mockResolvedValue({ temperature: 0.7, maxTokens: 2048 }),
    callChatAPI: vi.fn(),
  },
  ChatMessage: {} as any,
}));

import { aiService } from '../../AIService';
import { groupChatSetupGeneratorService } from '../GroupChatSetupGeneratorService';
import type { GroupChatGeneratedRole } from '../../../../shared/types/groupChat.types';

const callChatAPI = aiService.callChatAPI as unknown as ReturnType<typeof vi.fn>;

function makeRole(name: string, overrides: Partial<GroupChatGeneratedRole> = {}): GroupChatGeneratedRole {
  return {
    name,
    displayName: name,
    personality: `${name} 的性格`,
    description: `${name} 的背景`,
    scenario: `${name} 的处境`,
    firstMes: `${name} 的开场白`,
    systemPrompt: `${name} 的扮演规则`,
    tags: ['测试'],
    stateDefs: [],
    ...overrides,
  };
}

function makePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: '雨夜列车',
    mode: 'trpg',
    scene: '一列停在暴雨中的夜车',
    globalGoal: '查清乘客失踪的真相',
    globalRules: '不得离开车厢',
    boundaries: '禁止血腥描写',
    judge: {
      name: '守秘人',
      displayName: '守秘人',
      personality: '冷静',
      description: '负责裁定',
      systemPrompt: '你是守秘人',
    },
    roles: [makeRole('林'), makeRole('周')],
    outline: [],
    reasoning: '描述包含回合与裁定',
    ...overrides,
  };
}

describe('GroupChatSetupGeneratorService', () => {
  beforeEach(() => {
    callChatAPI.mockReset();
  });

  it('合法 JSON：解析成功并归一化模式 / 角色 / 状态值', async () => {
    callChatAPI.mockResolvedValue(
      JSON.stringify(
        makePayload({
          roles: [
            makeRole('林', {
              stateDefs: [{ key: 'hp', label: '生命', initial: 120, min: 0, max: 100 }],
            }),
            makeRole('周'),
          ],
        })
      )
    );

    const result = await groupChatSetupGeneratorService.generateSetup({ description: '一个跑团冒险' });

    expect(result.success).toBe(true);
    const setup = result.setup!;
    expect(setup.mode).toBe('trpg');
    expect(setup.title).toBe('雨夜列车');
    expect(setup.roles).toHaveLength(2);
    // initial 超上限被夹紧到 max
    expect(setup.roles[0].stateDefs[0]).toEqual({ key: 'hp', label: '生命', initial: 100, min: 0, max: 100 });
    expect(setup.judge.name).toBe('守秘人');
  });

  it('容忍 ```json 围栏与前后解释文字', async () => {
    callChatAPI.mockResolvedValue(
      '好的，以下是设定：\n```json\n' + JSON.stringify(makePayload({ title: '围栏标题' })) + '\n```\n希望你喜欢。'
    );

    const result = await groupChatSetupGeneratorService.generateSetup({ description: '跑团' });

    expect(result.success).toBe(true);
    expect(result.setup?.title).toBe('围栏标题');
  });

  // [2026-11-09] 语义变更：以前非法 JSON 直接 success=false（用户白等、设定白写）。
  // 现在改为「重试 + 用用户原文兜底」，只有原文也为空时才失败。
  it('非法 JSON：重试后仍失败则用原文兜底，不抛异常', async () => {
    callChatAPI.mockResolvedValue('抱歉，我无法生成。');

    const result = await groupChatSetupGeneratorService.generateSetup({ description: '跑团' });

    expect(result.success).toBe(true);
    expect(result.setup?.sourceRules).toBe('跑团');
    // 重试一次 → 共调用 2 次
    expect(callChatAPI).toHaveBeenCalledTimes(2);
  });

  it('描述为空：仍返回失败（没有原文可兜底）', async () => {
    const result = await groupChatSetupGeneratorService.generateSetup({ description: '   ' });

    expect(result.success).toBe(false);
    expect(result.setup).toBeUndefined();
  });

  it('角色数超限：未指定 roleCount 时夹紧到 6', async () => {
    const roles = Array.from({ length: 8 }, (_, index) => makeRole(`角色${index + 1}`));
    callChatAPI.mockResolvedValue(JSON.stringify(makePayload({ roles })));

    const result = await groupChatSetupGeneratorService.generateSetup({ description: '跑团' });

    expect(result.success).toBe(true);
    expect(result.setup?.roles).toHaveLength(6);
  });

  it('指定 roleCount 时以目标值截断（仍在 2-6 内）', async () => {
    const roles = Array.from({ length: 6 }, (_, index) => makeRole(`角色${index + 1}`));
    callChatAPI.mockResolvedValue(JSON.stringify(makePayload({ roles })));

    const result = await groupChatSetupGeneratorService.generateSetup({
      description: '跑团',
      roleCount: 3,
    });

    expect(result.setup?.roles).toHaveLength(3);
  });

  it('角色重名去重（追加序号）', async () => {
    callChatAPI.mockResolvedValue(
      JSON.stringify(makePayload({ roles: [makeRole('林'), makeRole('林'), makeRole('林')] }))
    );

    const result = await groupChatSetupGeneratorService.generateSetup({ description: '跑团' });
    const names = result.setup!.roles.map((role) => role.name);

    expect(new Set(names).size).toBe(3);
    expect(names[0]).toBe('林');
  });

  it('script 模式空大纲：用 3 条通用节点兜底', async () => {
    callChatAPI.mockResolvedValue(
      JSON.stringify(makePayload({ mode: 'script', outline: [] }))
    );

    const result = await groupChatSetupGeneratorService.generateSetup({
      description: '一个多幕剧本',
    });

    expect(result.setup?.mode).toBe('script');
    expect(result.setup?.outline).toHaveLength(3);
  });

  it('mode 非法时按描述关键词回退', async () => {
    callChatAPI.mockResolvedValue(JSON.stringify(makePayload({ mode: 'weird' })));

    const result = await groupChatSetupGeneratorService.generateSetup({
      description: '这是一个需要回合制裁定的冒险',
    });

    expect(result.setup?.mode).toBe('trpg');
  });

  it('judge 缺失时给默认守秘人', async () => {
    callChatAPI.mockResolvedValue(JSON.stringify(makePayload({ judge: undefined })));

    const result = await groupChatSetupGeneratorService.generateSetup({ description: '跑团' });

    expect(result.setup?.judge.name).toBe('守秘人');
    expect(result.setup?.judge.systemPrompt).toBeTruthy();
  });

  // [2026-11-09] JSON 非法时重试一次（本地模型偶发输出坏 JSON）
  it('输出非法 JSON 时重试，第二次成功则正常返回', async () => {
    callChatAPI
      .mockResolvedValueOnce('{"title": "坏掉的输出" "missing": comma}')
      .mockResolvedValueOnce(JSON.stringify(makePayload({ title: '重试成功' })));

    const result = await groupChatSetupGeneratorService.generateSetup({ description: '跑团' });

    expect(callChatAPI).toHaveBeenCalledTimes(2);
    expect(result.setup?.title).toBe('重试成功');
  });

  // [2026-11-09] 两次都失败：用用户原文兜底，绝不返回「什么都没有」
  it('两次都非法时用用户原文兜底，规则不丢细节', async () => {
    const rules = '地点：公寓、健身房、商店。NPC：理查德、琪琪。第15天触发求助。结算表：债务总额。';
    callChatAPI.mockResolvedValue('完全不是 JSON');

    const result = await groupChatSetupGeneratorService.generateSetup({ description: rules });

    expect(result.success).toBe(true);
    expect(result.setup?.globalRules).toContain('理查德');
    expect(result.setup?.globalRules).toContain('第15天');
    expect(result.setup?.globalRules).toContain('债务总额');
    // 原文同时保留在 sourceRules，创建会话时会并入 trpg.scenarioRules
    expect(result.setup?.sourceRules).toBe(rules);
    expect(result.setup?.roles.length).toBeGreaterThanOrEqual(2);
  });

  it('调用抛异常时同样兜底，不把服务故障变成用户设定白写', async () => {
    callChatAPI.mockRejectedValue(new Error('ECONNREFUSED'));

    const result = await groupChatSetupGeneratorService.generateSetup({
      description: '地点：桑拿房。NPC：陶德、贝拉。',
    });

    expect(result.success).toBe(true);
    expect(result.setup?.sourceRules).toContain('桑拿房');
    expect(result.setup?.sourceRules).toContain('贝拉');
  });

  // [2026-11-09] 用户原文必须随生成结果带回，作为细节权威底稿
  it('生成成功时也带回用户原文 sourceRules', async () => {
    callChatAPI.mockResolvedValue(JSON.stringify(makePayload({})));
    const description = '地点：垃圾场。NPC：种马、诺埃尔。';

    const result = await groupChatSetupGeneratorService.generateSetup({ description });

    expect(result.setup?.sourceRules).toBe(description);
  });

  // [2026-11-10] CEO 决策护栏：引擎 maxTokens 被调小（本文件 mock 为 2048）时，
  // 设定生成的下行 maxTokens 必须自行抬到 6000 下限，
  // 否则整份 JSON 会在 roles 段被截断（finish=length）→ 解析失败 → 用户设定白写。
  it('下行 maxTokens 不低于 6000 下限（引擎配置 2048 时抬到 6000）', async () => {
    callChatAPI.mockResolvedValue(JSON.stringify(makePayload({})));

    await groupChatSetupGeneratorService.generateSetup({ description: '地点：码头。' });

    const options = callChatAPI.mock.calls[0]?.[1] as { maxTokens?: number } | undefined;
    expect(options?.maxTokens).toBeGreaterThanOrEqual(6000);
  });
});

// [2026-11-10] P0-02：中文状态 key 曾被 `/[^a-zA-Z0-9_-]/g` 清成空串后静默丢弃，
// 导致跑团会话 stateDefs 全空、法官 effects 逐条被拒、结算表照写而状态永不落地。
describe('状态定义归一化（中文 key）', () => {
  beforeEach(() => {
    callChatAPI.mockReset();
  });

  it('中文 key 原样保留（不再被清空）', async () => {
    callChatAPI.mockResolvedValue(
      JSON.stringify(
        makePayload({
          roles: [
            makeRole('保罗', {
              stateDefs: [
                { key: '健康状态', label: '健康状态', initial: 5, min: 0, max: 10 },
                { key: '家庭地位', label: '家庭地位', initial: 5, min: 0, max: 10 },
              ],
            }),
            makeRole('克莱尔', {
              stateDefs: [{ key: '怀孕概率', label: '怀孕概率', initial: 0, min: 0, max: 100 }],
            }),
          ],
        }),
      ),
    );

    const result = await groupChatSetupGeneratorService.generateSetup({ description: '债务跑团' });

    expect(result.setup?.roles[0].stateDefs.map((def) => def.key)).toEqual(['健康状态', '家庭地位']);
    expect(result.setup?.roles[1].stateDefs.map((def) => def.key)).toEqual(['怀孕概率']);
  });

  it('key 里的空白 / 引号 / 路径分隔符被剔除，汉字保留', async () => {
    callChatAPI.mockResolvedValue(
      JSON.stringify(
        makePayload({
          roles: [
            makeRole('保罗', {
              stateDefs: [{ key: '健康 状态/HP', label: '健康状态', initial: 5, min: 0, max: 10 }],
            }),
            makeRole('克莱尔'),
          ],
        }),
      ),
    );

    const result = await groupChatSetupGeneratorService.generateSetup({ description: '债务跑团' });

    expect(result.setup?.roles[0].stateDefs[0].key).toBe('健康状态HP');
  });

  it('trpg 且所有角色都没有状态定义 → 写 warn 日志（不再静默）', async () => {
    callChatAPI.mockResolvedValue(JSON.stringify(makePayload({ roles: [makeRole('林'), makeRole('周')] })));

    await groupChatSetupGeneratorService.generateSetup({ description: '一个跑团冒险' });

    const { addLog } = await import('../../memory/chatLogService');
    const warnCalls = (addLog as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(
      (call) => call[1] === 'warn' && String(call[0]).includes('没有任何角色生成数值状态'),
    );
    expect(warnCalls.length).toBeGreaterThan(0);
  });
});
