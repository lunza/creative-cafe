/**
 * 设定生成提示词单测（Spec: 群聊 AI 生成设定支持角色卡 / 世界书）
 *
 * 只测纯函数 buildSetupPrompt，不触达角色卡/世界书读取与模型调用。
 */
import { describe, it, expect, vi } from 'vitest';

// 被测模块会间接引入 worldBookService → VectorRegistryService（依赖 electron app.getPath）。
// 纯函数单测不需要真实 Electron，这里只桩掉 app 与 ipcMain。
vi.mock('electron', () => ({
  app: { getPath: () => process.cwd(), isPackaged: false },
  ipcMain: { handle: () => undefined },
  BrowserWindow: class {},
  shell: {},
}));

import { buildSetupPrompt, mergeStateDefs, type SetupReferenceContext } from '../GroupChatSetupGeneratorService';
import type { CharacterStateDef } from '../../../../shared/characterState/types';
import type { GroupChatGeneratedStateDef } from '../../../../shared/types/groupChat.types';

const cardStateDefs: CharacterStateDef[] = [
  {
    key: 'affinity',
    label: '好感度',
    defaultValue: 10,
    isBuiltin: true,
    min: -100,
    max: 100,
    stages: [{ index: 1, anchorValue: -100, name: '憎恨', behavior: '冷淡疏离' }],
  },
];

const reference: SetupReferenceContext = {
  text: [
    '【参考角色卡（必须作为角色使用）】',
    '- 名称：莱西',
    '  描述：已婚的兽人主妇',
    '  性格：谨慎、容易害羞',
    '  已有状态：好感度(affinity, -100~100, 初始10)',
    '【参考世界书（世界观与设定依据）】',
    '《阿卡姆档案》',
    '- 地点：阿卡姆图书馆：馆内禁止大声喧哗',
  ].join('\n'),
  characterNames: ['莱西'],
  worldBookNames: ['阿卡姆档案'],
  characterStates: { 莱西: cardStateDefs },
  warnings: [],
};

describe('buildSetupPrompt — 角色卡 / 世界书参考', () => {
  it('参考材料与使用要求进入提示词', () => {
    const prompt = buildSetupPrompt(
      { description: '', referenceCharacterPaths: ['a.png'], referenceWorldBookPaths: ['b.json'] },
      '',
      reference,
    );
    expect(prompt).toContain('【参考角色卡（必须作为角色使用）】');
    expect(prompt).toContain('莱西');
    expect(prompt).toContain('《阿卡姆档案》');
    expect(prompt).toContain('参考角色卡中的人物必须作为 roles 出现');
    expect(prompt).toContain('不得改名、替换或改写核心设定');
    expect(prompt).toContain('世界书中的世界观、地点、组织、NPC、规则与数值以参考世界书为准');
  });

  it('描述留空时给出明确占位，而不是空段', () => {
    const prompt = buildSetupPrompt({ description: '' }, '', reference);
    expect(prompt).toContain('用户未填写文字描述');
    expect(prompt).toContain('请根据参考角色卡与世界书自行设计');
  });

  it('目标模式为跑团时强制指定并忽略关键词判定', () => {
    const prompt = buildSetupPrompt({ description: '随便写点什么', modePreference: 'trpg' }, '随便写点什么');
    expect(prompt).toContain('必须为 "trpg"（忽略关键词判定）');
    expect(prompt).toContain('以【目标模式】为准');
  });

  it('目标模式为自动时走关键词判定', () => {
    const prompt = buildSetupPrompt({ description: '想跑团', modePreference: 'auto' }, '想跑团');
    expect(prompt).toContain('按下方规则判定');
    expect(prompt).not.toContain('（忽略关键词判定）');
  });

  it('没有参考材料时不出现参考段落', () => {
    const prompt = buildSetupPrompt({ description: '一个普通剧本' }, '一个普通剧本');
    expect(prompt).not.toContain('【参考角色卡（必须作为角色使用）】');
    expect(prompt).not.toContain('参考材料使用要求');
  });

  it('角色卡已有状态进入参考材料，并要求原样沿用 + 只允许追加', () => {
    const prompt = buildSetupPrompt({ description: '', modePreference: 'trpg' }, '', reference);
    expect(prompt).toContain('已有状态：好感度(affinity, -100~100, 初始10)');
    expect(prompt).toContain('必须原样出现在该角色的 stateDefs 里');
    expect(prompt).toContain('追加 1-3 个跑团专属状态');
    expect(prompt).toContain('不需要输出 stages');
  });
});

describe('mergeStateDefs — 角色卡状态继承 + AI 扩展', () => {
  it('卡片状态完整保留（含阶段），AI 只能追加不重复状态', () => {
    const aiDefs: GroupChatGeneratedStateDef[] = [
      { key: 'affinity', label: '好感度', initial: 50, min: 0, max: 100 },
      { key: 'hp', label: '生命', initial: 100, min: 0, max: 100 },
      { key: 'san', label: '理智', initial: 60, min: 0, max: 100 },
      { key: 'ap', label: '行动点', initial: 3, min: 0, max: 10 },
      { key: 'extra', label: '多余状态', initial: 1, min: 0, max: 5 },
    ];
    const merged = mergeStateDefs(aiDefs, cardStateDefs);

    // 1 个卡片状态 + 最多 3 个 AI 扩展（affinity 重复、extra 超额被丢弃）
    expect(merged).toHaveLength(4);
    expect(merged[0]).toMatchObject({
      key: 'affinity',
      label: '好感度',
      initial: 10,
      min: -100,
      max: 100,
      source: 'card',
      enabled: true,
    });
    expect(merged[0].stages).toHaveLength(1);
    expect(merged.slice(1).map((def) => def.key)).toEqual(['hp', 'san', 'ap']);
    expect(merged.slice(1).every((def) => def.source === 'ai')).toBe(true);
  });

  it('没有卡片状态时全部视为 AI 扩展', () => {
    const merged = mergeStateDefs([
      { key: 'hp', label: '生命', initial: 100, min: 0, max: 100 },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].source).toBe('ai');
    expect(merged[0].enabled).toBe(true);
  });
});
