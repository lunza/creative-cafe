import { describe, it, expect } from 'vitest';
import {
  TRPG_JUDGE_ROLE_ID,
  type GroupChatGeneratedRole,
  type GroupChatGeneratedSetup,
} from '../../../../../../shared/types/groupChat.types';
import { createGeneratedGroupChatSession } from '../castFactory';

function makeGeneratedRole(name: string): GroupChatGeneratedRole {
  return {
    name,
    displayName: `${name}展示名`,
    personality: `${name} 的性格`,
    description: `${name} 的背景`,
    scenario: `${name} 的处境`,
    firstMes: `${name} 的开场白`,
    systemPrompt: `${name} 的扮演规则`,
    tags: ['测试'],
    stateDefs: [{ key: 'hp', label: '生命', initial: 80, min: 0, max: 100 }],
  };
}

function makeSetup(overrides: Partial<GroupChatGeneratedSetup> = {}): GroupChatGeneratedSetup {
  return {
    title: '雨夜列车',
    mode: 'trpg',
    scene: '暴雨中的夜车',
    globalGoal: '查清失踪真相',
    globalRules: '不得离开车厢',
    boundaries: '禁止血腥描写',
    judge: {
      name: '守秘人',
      displayName: '守秘人',
      personality: '冷静',
      description: '负责裁定',
      scenario: '',
      firstMes: '',
      systemPrompt: '你是守秘人',
      tags: ['主持人'],
      stateDefs: [],
    },
    roles: [makeGeneratedRole('林'), makeGeneratedRole('周')],
    outline: [],
    ...overrides,
  };
}

describe('createGeneratedGroupChatSession', () => {
  it('trpg：产出法官 + N 个角色席位，角色不绑定角色卡', async () => {
    const session = await createGeneratedGroupChatSession({
      setup: makeSetup(),
      userName: '旅人',
    });

    expect(session.cast).toHaveLength(3);
    const judge = session.cast.find((role) => role.kind === 'judge');
    expect(judge).toBeDefined();
    expect(judge?.id).toBe(TRPG_JUDGE_ROLE_ID);
    expect(judge?.order).toBe(-1);
    expect(judge?.characterCardContent).toBe('负责裁定');

    const players = session.cast.filter((role) => role.kind !== 'judge');
    expect(players).toHaveLength(2);
    for (const role of players) {
      expect(role.characterCardId).toBe('');
      expect(['林', '周']).toContain(role.characterCardName);
      expect(role.enabled).toBe(true);
      expect(role.avatarDataUrl).toBeUndefined();
    }

    expect(session.config.trpg.enabled).toBe(true);
    expect(session.config.trpg.judgeRoleId).toBe(TRPG_JUDGE_ROLE_ID);
    expect(session.config.userName).toBe('旅人');
    expect(session.config.rules.scene).toBe('暴雨中的夜车');
    expect(session.config.rules.globalGoal).toBe('查清失踪真相');
    expect(session.config.rules.globalRules).toBe('不得离开车厢');
    expect(session.config.rules.boundaries).toBe('禁止血腥描写');
    // 保持 v2，打开时由既有迁移转 v3
    expect(session.schemaVersion).toBe(2);
  });

  it('角色 stateDefs 映射为完整 CharacterStateDef（20 阶段 + 初始值）', async () => {
    const session = await createGeneratedGroupChatSession({ setup: makeSetup() });
    const player = session.cast.find((role) => role.kind !== 'judge');

    expect(player?.stateDefs).toHaveLength(1);
    const stateDef = player!.stateDefs[0];
    expect(stateDef.key).toBe('hp');
    expect(stateDef.label).toBe('生命');
    expect(stateDef.defaultValue).toBe(80);
    expect(stateDef.isBuiltin).toBe(false);
    expect(stateDef.stages).toHaveLength(20);
    expect(stateDef.stages[0].index).toBe(1);
  });

  it('script：outline.enabled=true 且首节点 active，其余 pending', async () => {
    const session = await createGeneratedGroupChatSession({
      setup: makeSetup({
        mode: 'script',
        outline: [
          { title: '开场', goal: '建立悬念', keyEvents: ['登场'] },
          { title: '推进', goal: '展开冲突', keyEvents: ['冲突'] },
        ],
      }),
    });

    expect(session.cast.some((role) => role.kind === 'judge')).toBe(false);
    expect(session.outline.enabled).toBe(true);
    expect(session.outline.nodes).toHaveLength(2);
    expect(session.outline.nodes[0].status).toBe('active');
    expect(session.outline.nodes[1].status).toBe('pending');
    expect(session.config.trpg.enabled).toBe(false);
  });

  it('free：outline.enabled=false 且无节点', async () => {
    const session = await createGeneratedGroupChatSession({
      setup: makeSetup({ mode: 'free' }),
    });

    expect(session.outline.enabled).toBe(false);
    expect(session.outline.nodes).toEqual([]);
    expect(session.config.trpg.enabled).toBe(false);
  });
});
