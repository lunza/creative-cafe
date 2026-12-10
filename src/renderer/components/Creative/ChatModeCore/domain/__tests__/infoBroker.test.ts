import { describe, expect, it } from 'vitest';
import type {
  ChatMessageEnvelope,
  ChatSessionV3,
} from '../../../../../../shared/types/chatMode.types';
import { createDefaultTrpgConfigV3 } from '../../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../../shared/types/groupChat.types';
import {
  buildJudgeView,
  buildRoleView,
  buildUserView,
  summarizePublicScene,
} from '../infoBroker';

const CREATED_AT = 1_700_000_000_000;

const ROLE_A = 'role-a';
const ROLE_B = 'role-b';
const ROLE_C = 'role-c';
const ROLE_D = 'role-d';
const ROLE_JUDGE = 'role-judge';
const PLAYER_ROLES = [ROLE_A, ROLE_B, ROLE_C, ROLE_D] as const;

const ROLE_NAMES: Record<string, string> = {
  [ROLE_A]: '甲',
  [ROLE_B]: '乙',
  [ROLE_C]: '丙',
  [ROLE_D]: '丁',
  [ROLE_JUDGE]: '主持人',
};

/** 构造席位（测试只需最小字段集） */
function role(
  id: string,
  kind: 'player' | 'judge' = 'player',
  enabled = true
): GroupChatRole {
  return {
    id,
    characterCardId: `card-${id}`,
    characterCardName: ROLE_NAMES[id] ?? id,
    displayName: ROLE_NAMES[id] ?? id,
    color: '#000000',
    enabled,
    order: 0,
    params: {},
    stateDefs: [],
    memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
    knowledgeBaseIds: [],
    kind,
  };
}

/** 构造一条消息信封（默认：第 2 轮、申报阶段、public、speak） */
function message(
  id: string,
  authorId: string,
  overrides: Partial<ChatMessageEnvelope> = {}
): ChatMessageEnvelope {
  return {
    id,
    sessionId: 'session-1',
    roundIndex: 2,
    phase: 'declaration',
    authorId,
    kind: 'speak',
    visibility: 'public',
    content: `${id} 的内容`,
    createdAt: CREATED_AT,
    ...overrides,
  };
}

/** 构造 v3 会话（默认 4 玩家 + 1 法官，丙禁止接收定向） */
function session(overrides: Partial<ChatSessionV3> = {}): ChatSessionV3 {
  const trpg = createDefaultTrpgConfigV3('主持人');
  trpg.judgeRoleId = ROLE_JUDGE;
  trpg.rolePermissions = {
    [ROLE_C]: { canWhisper: true, canHideAction: true, canReceiveDirected: false },
  };

  return {
    schemaVersion: 3,
    id: 'session-1',
    title: '测试会话',
    mode: 'trpg',
    cast: [
      role(ROLE_A),
      role(ROLE_B),
      role(ROLE_C),
      role(ROLE_D, 'player', false),
      role(ROLE_JUDGE, 'judge'),
    ],
    config: { trpg },
    messages: [],
    runtime: {
      status: 'running',
      roundIndex: 2,
      phase: 'DECLARING',
      totalLlmCalls: 0,
      totalTokens: 0,
    },
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  };
}

/**
 * 全类型消息夹具（共 24 条）：public / directed / private / judge 四档齐全，
 * 含「自己发出的 judge 消息」「缺 visibleTo 的 directed」「他人定向给丙的 directed」
 * 以及第 1 轮的历史申报。
 */
function fullFixtureMessages(): ChatMessageEnvelope[] {
  return [
    message('pub-a1', ROLE_A, { content: '甲在广场上巡视' }),
    message('pub-a2', ROLE_B, { content: '乙低头擦拭匕首' }),
    message('pub-user', 'user', { content: '我去调查钟楼' }),

    message('priv-a', ROLE_A, { visibility: 'private', content: '甲的秘密' }),
    message('priv-b', ROLE_B, { visibility: 'private', content: '乙的秘密' }),
    message('priv-c', ROLE_C, { visibility: 'private', content: '丙的秘密' }),
    message('priv-d', ROLE_D, { visibility: 'private', content: '丁的秘密' }),

    message('hid-a', ROLE_A, { visibility: 'judge', kind: 'hidden', content: '甲的真实身份' }),
    message('hid-b', ROLE_B, { visibility: 'judge', kind: 'hidden', content: '乙的真实身份' }),
    message('hid-c', ROLE_C, { visibility: 'judge', kind: 'hidden', content: '丙的真实身份' }),
    message('hid-d', ROLE_D, { visibility: 'judge', kind: 'hidden', content: '丁的真实身份' }),

    message('dir-a', ROLE_A, { visibility: 'directed', kind: 'directed', visibleTo: [ROLE_A], content: '给自己的耳语' }),
    message('dir-b', ROLE_B, { visibility: 'directed', kind: 'directed', visibleTo: [ROLE_B], content: '给乙的耳语' }),
    message('dir-c', ROLE_C, { visibility: 'directed', kind: 'directed', visibleTo: [ROLE_C], content: '给丙的耳语' }),
    message('dir-d', ROLE_D, { visibility: 'directed', kind: 'directed', visibleTo: [ROLE_D], content: '给丁的耳语' }),
    message('dir-ab', ROLE_A, { visibility: 'directed', kind: 'directed', visibleTo: [ROLE_A, ROLE_B], content: '给甲乙的耳语' }),
    message('dir-none', ROLE_A, { visibility: 'directed', kind: 'directed', content: '没有目标的耳语' }),
    message('dir-c-from-a', ROLE_A, { visibility: 'directed', kind: 'directed', visibleTo: [ROLE_C], content: '甲告诉丙的耳语' }),

    message('decl-a', ROLE_A, { kind: 'declare', visibility: 'judge', content: '甲暗中下毒' }),
    message('decl-b', ROLE_B, { kind: 'declare', visibility: 'public', content: '乙正面冲锋' }),
    message('decl-c', ROLE_C, { kind: 'declare', visibility: 'public', roundIndex: 1, content: '丙第 1 轮的申报' }),

    message('narration', 'judge', { kind: 'narration', phase: 'publication', content: '夜色笼罩广场' }),
    message('ruling', 'judge', { kind: 'ruling', visibility: 'judge', phase: 'adjudication', content: '甲的毒药生效' }),
    message('user-priv', 'user', { visibility: 'private', content: '我的秘密' }),
  ];
}

function fullFixture(): ChatSessionV3 {
  return session({ messages: fullFixtureMessages() });
}

/** 取角色视图中所有消息 id */
function idsOf(messages: ChatMessageEnvelope[]): string[] {
  return messages.map((item) => item.id);
}

describe('buildRoleView 三条硬不变量', () => {
  const fixture = fullFixture();

  it('不变量 1：visibleMessages 不含任何 visibility=judge 的消息（含自己发出的）', () => {
    for (const roleId of PLAYER_ROLES) {
      const view = buildRoleView(fixture, roleId);
      expect(view.visibleMessages.filter((item) => item.visibility === 'judge')).toHaveLength(0);
    }

    // decl-a 是甲自己发出的 judge 申报，hid-a 是甲的隐藏笔记：对自己的视图同样不可见
    const viewA = buildRoleView(fixture, ROLE_A);
    expect(idsOf(viewA.visibleMessages)).not.toContain('decl-a');
    expect(idsOf(viewA.visibleMessages)).not.toContain('hid-a');
    expect(idsOf(viewA.visibleMessages)).not.toContain('ruling');
  });

  it('不变量 2：不存在他人 private 消息', () => {
    for (const roleId of PLAYER_ROLES) {
      const view = buildRoleView(fixture, roleId);
      const leaked = view.visibleMessages.filter(
        (item) => item.visibility === 'private' && item.authorId !== roleId
      );
      expect(leaked).toHaveLength(0);
    }

    // 自己的 private 必须保留
    expect(idsOf(buildRoleView(fixture, ROLE_A).visibleMessages)).toContain('priv-a');
  });

  it('不变量 3：不存在 visibleTo 不含自己的 directed 消息', () => {
    for (const roleId of PLAYER_ROLES) {
      const view = buildRoleView(fixture, roleId);
      const leaked = view.visibleMessages.filter(
        (item) =>
          item.visibility === 'directed' &&
          item.authorId !== roleId &&
          !(item.visibleTo ?? []).includes(roleId)
      );
      expect(leaked).toHaveLength(0);
    }
  });
});

describe('两两组合泄漏扫描（viewer × author）', () => {
  const fixture = fullFixture();

  it('任一 viewer 都看不到其他作者的 private / judge 消息', () => {
    for (const viewer of PLAYER_ROLES) {
      const visibleIds = new Set(idsOf(buildRoleView(fixture, viewer).visibleMessages));

      for (const author of PLAYER_ROLES) {
        if (viewer === author) {
          // 自己的 private 可见；自己的 judge 消息仍不可见（不变量 1）
          expect(visibleIds.has(`priv-${author.slice(-1)}`)).toBe(true);
          expect(visibleIds.has(`hid-${author.slice(-1)}`)).toBe(false);
          continue;
        }

        expect(visibleIds.has(`priv-${author.slice(-1)}`)).toBe(false);
        expect(visibleIds.has(`hid-${author.slice(-1)}`)).toBe(false);
        expect(visibleIds.has(`dir-${author.slice(-1)}`)).toBe(false);
      }

      // 法官的隐藏裁决对任何角色都不可见
      expect(visibleIds.has('ruling')).toBe(false);
    }
  });
});

describe('directed 边界', () => {
  it('visibleTo 缺失的 directed 不退化成公开（他人一律不可见，仅作者自己可见）', () => {
    const fixture = fullFixture();

    expect(idsOf(buildRoleView(fixture, ROLE_B).visibleMessages)).not.toContain('dir-none');
    expect(idsOf(buildRoleView(fixture, ROLE_C).visibleMessages)).not.toContain('dir-none');
    expect(idsOf(buildRoleView(fixture, ROLE_D).visibleMessages)).not.toContain('dir-none');
    // 作者本人仍可见自己的消息（既在 ownMessages，也在 directedMessages）
    const viewA = buildRoleView(fixture, ROLE_A);
    expect(idsOf(viewA.ownMessages)).toContain('dir-none');
    expect(idsOf(viewA.directedMessages)).toContain('dir-none');
  });

  it('visibleTo 为空数组时同样无人可见', () => {
    const fixture = session({
      messages: [message('dir-empty', ROLE_B, { visibility: 'directed', visibleTo: [] })],
    });

    expect(buildRoleView(fixture, ROLE_A).visibleMessages).toHaveLength(0);
    expect(buildRoleView(fixture, ROLE_A).excludedCount).toBe(1);
  });

  it('config 中 canReceiveDirected=false 时剔除他人的定向消息', () => {
    const fixture = fullFixture();
    const viewC = buildRoleView(fixture, ROLE_C);

    expect(idsOf(viewC.visibleMessages)).not.toContain('dir-c-from-a');
    // 覆盖为 true 后恢复可见
    const permissive = buildRoleView(fixture, ROLE_C, { canReceiveDirected: true });
    expect(idsOf(permissive.visibleMessages)).toContain('dir-c-from-a');
  });

  it('options.canReceiveDirected=false 同样生效（即使会话权限允许）', () => {
    const fixture = fullFixture();
    const viewA = buildRoleView(fixture, ROLE_A, { canReceiveDirected: false });

    // dir-ab 是甲自己发出的，仍属 ownMessages；他人定向消息本就为零
    expect(viewA.visibleMessages.every((item) => item.authorId === ROLE_A || item.visibility !== 'directed')).toBe(true);

    const fixtureToA = session({
      messages: [message('dir-to-a', ROLE_B, { visibility: 'directed', visibleTo: [ROLE_A] })],
    });
    expect(buildRoleView(fixtureToA, ROLE_A, { canReceiveDirected: true }).visibleMessages).toHaveLength(1);
    expect(buildRoleView(fixtureToA, ROLE_A, { canReceiveDirected: false }).visibleMessages).toHaveLength(0);
  });
});

describe('RoleView 其他字段', () => {
  it('excludedCount 精确等于被隔离的消息条数', () => {
    const fixture = session({
      messages: [
        message('m1', ROLE_A),
        message('m2', ROLE_B),
        message('m3', ROLE_A, { visibility: 'private' }),
        message('m4', ROLE_A, { visibility: 'judge' }),
        message('m5', ROLE_B, { visibility: 'directed', visibleTo: [ROLE_A] }),
        message('m6', ROLE_B, { visibility: 'directed', visibleTo: [] }),
      ],
    });

    const view = buildRoleView(fixture, ROLE_A);
    expect(view.visibleMessages.map((item) => item.id)).toEqual(['m1', 'm2', 'm3', 'm5']);
    expect(view.excludedCount).toBe(2);

    // 拒绝定向后 m5 也被隔离
    expect(buildRoleView(fixture, ROLE_A, { canReceiveDirected: false }).excludedCount).toBe(3);
  });

  it('publicMessages / ownMessages / directedMessages 分桶正确且保持原顺序', () => {
    const fixture = fullFixture();
    const view = buildRoleView(fixture, ROLE_A);

    expect(idsOf(view.publicMessages)).toEqual(['pub-a1', 'pub-a2', 'pub-user', 'decl-b', 'decl-c', 'narration']);
    expect(idsOf(view.ownMessages)).toEqual(['pub-a1', 'priv-a', 'dir-a', 'dir-ab', 'dir-none', 'dir-c-from-a']);
    expect(idsOf(view.directedMessages)).toEqual(['dir-a', 'dir-ab', 'dir-none', 'dir-c-from-a']);

    const viewB = buildRoleView(fixture, ROLE_B);
    expect(idsOf(viewB.directedMessages)).toEqual(['dir-b', 'dir-ab']);
  });

  it('stateValues / roundIndex 可由 options 注入', () => {
    const fixture = fullFixture();
    const view = buildRoleView(fixture, ROLE_A, { stateValues: { hp: 8, trust: 3 }, roundIndex: 5 });

    expect(view.stateValues).toEqual({ hp: 8, trust: 3 });
    expect(view.roundIndex).toBe(5);
    // 缺省取 runtime.roundIndex 与空状态
    expect(buildRoleView(fixture, ROLE_A).roundIndex).toBe(2);
    expect(buildRoleView(fixture, ROLE_A).stateValues).toEqual({});
  });

  it('空 cast / 空 messages / 找不到 roleId 不抛异常', () => {
    const empty = session({ cast: [], messages: [] });

    const view = buildRoleView(empty, 'ghost');
    expect(view).toMatchObject({
      roleId: 'ghost',
      roleName: 'ghost',
      visibleMessages: [],
      publicMessages: [],
      directedMessages: [],
      ownMessages: [],
      roundIndex: 2,
      excludedCount: 0,
      stateValues: {},
    });

    expect(() => buildJudgeView(empty)).not.toThrow();
    expect(() => buildUserView(empty)).not.toThrow();
    expect(summarizePublicScene(empty)).toBe('（尚无公开场景信息）');
  });
});

describe('buildJudgeView', () => {
  const fixture = fullFixture();
  const view = buildJudgeView(fixture, {
    stateValues: { [ROLE_A]: { hp: 10 } },
    stateSummaries: { [ROLE_A]: 'HP 10/10' },
  });

  it('含全部消息与全部隐藏信息', () => {
    expect(view.allMessages).toHaveLength(24);
    expect(idsOf(view.hiddenNotes)).toEqual([
      'priv-a',
      'priv-b',
      'priv-c',
      'priv-d',
      'hid-a',
      'hid-b',
      'hid-c',
      'hid-d',
      'decl-a',
      'ruling',
      'user-priv',
    ]);
  });

  it('roles 只含非法官席位，declarations 只取本轮申报', () => {
    expect(view.roles.map((item) => item.roleId)).toEqual([ROLE_A, ROLE_B, ROLE_C, ROLE_D]);

    const byId = new Map(view.roles.map((item) => [item.roleId, item]));
    expect(idsOf(byId.get(ROLE_A)!.declarations)).toEqual(['decl-a']);
    expect(idsOf(byId.get(ROLE_B)!.declarations)).toEqual(['decl-b']);
    // 丙只有第 1 轮申报，不算本轮
    expect(byId.get(ROLE_C)!.declarations).toHaveLength(0);
    expect(byId.get(ROLE_D)!.declarations).toHaveLength(0);
  });

  it('missingDeclaration = enabled 且本轮无申报', () => {
    const byId = new Map(view.roles.map((item) => [item.roleId, item]));

    expect(byId.get(ROLE_A)!.missingDeclaration).toBe(false);
    expect(byId.get(ROLE_B)!.missingDeclaration).toBe(false);
    expect(byId.get(ROLE_C)!.missingDeclaration).toBe(true);
    // 丁被禁用：即使没有申报也不算缺申报
    expect(byId.get(ROLE_D)!.enabled).toBe(false);
    expect(byId.get(ROLE_D)!.missingDeclaration).toBe(false);
  });

  it('judgeRoleId / judgeName / roundIndex / 状态透传', () => {
    expect(view.judgeRoleId).toBe(ROLE_JUDGE);
    expect(view.judgeName).toBe('主持人');
    expect(view.roundIndex).toBe(2);
    expect(view.stateValues).toEqual({ [ROLE_A]: { hp: 10 } });
    expect(view.roles.find((item) => item.roleId === ROLE_A)!.stateSummary).toBe('HP 10/10');
    expect(view.publicScene).toContain('甲：甲在广场上巡视');
  });

  it('无法官席位时回退 config 的 judgeRoleId / judgeName', () => {
    const noJudge = session({ cast: [role(ROLE_A)], messages: [] });
    noJudge.config.trpg!.judgeRoleId = 'config-judge';
    noJudge.config.trpg!.judgeName = '旁白官';

    const result = buildJudgeView(noJudge);
    expect(result.judgeRoleId).toBe('config-judge');
    expect(result.judgeName).toBe('旁白官');
  });
});

describe('buildUserView', () => {
  const fixture = fullFixture();

  it('godMode 默认 true：可见全部消息', () => {
    const view = buildUserView(fixture);

    expect(view.godMode).toBe(true);
    expect(view.visibleMessages).toHaveLength(24);
    expect(view.hiddenNotes).toHaveLength(11);
  });

  // [2026-11-10] godMode=false 只屏蔽「法官幕后（judge）」。
  // 角色申报改为 private（作者 + 法官）后，若这里继续吞掉 private，
  // UI 默认 godMode=false 就会让整条角色申报从时间线消失（用户不知道少了什么）。
  it('godMode=false：保留 public / private / 自己的消息，仅屏蔽 judge 幕后', () => {
    const view = buildUserView(fixture, false);

    expect(view.godMode).toBe(false);
    expect(idsOf(view.visibleMessages)).toEqual([
      'pub-a1',
      'pub-a2',
      'pub-user',
      'priv-a',
      'priv-b',
      'priv-c',
      'priv-d',
      'decl-b',
      'decl-c',
      'narration',
      'user-priv',
    ]);
    // judge 幕后（hid-* / decl-a / ruling）仍然不可见
    expect(idsOf(view.visibleMessages)).not.toContain('hid-a');
    expect(idsOf(view.visibleMessages)).not.toContain('decl-a');
    expect(idsOf(view.visibleMessages)).not.toContain('ruling');
    // hiddenNotes 只由可见集合里的 private 构成（judge 已被过滤掉）
    expect(view.hiddenNotes.map((item) => item.id)).toEqual([
      'priv-a',
      'priv-b',
      'priv-c',
      'priv-d',
      'user-priv',
    ]);
    expect(view.roundIndex).toBe(2);
  });
});

describe('summarizePublicScene', () => {
  it('无公开消息时返回占位文案', () => {
    expect(summarizePublicScene(session())).toBe('（尚无公开场景信息）');
    expect(
      summarizePublicScene(
        session({ messages: [message('p', ROLE_A, { visibility: 'private' })] })
      )
    ).toBe('（尚无公开场景信息）');
  });

  it('格式为「作者名：内容前200字」，user 显示为「用户」', () => {
    const long = '很长'.repeat(150);
    const fixture = session({
      messages: [
        message('m1', ROLE_A, { content: '甲说话' }),
        message('m2', 'user', { content: '用户说话' }),
        message('m3', 'unknown-author', { content: long }),
        message('m4', ROLE_B, { visibility: 'private', content: '不应出现' }),
      ],
    });

    const lines = summarizePublicScene(fixture).split('\n');
    expect(lines[0]).toBe('甲：甲说话');
    expect(lines[1]).toBe('用户：用户说话');
    expect(lines[2]).toBe(`unknown-author：${long.slice(0, 200)}`);
    expect(lines).toHaveLength(3);
  });

  it('limit 只取最近 N 条', () => {
    const fixture = session({
      messages: [
        message('m1', ROLE_A, { content: '一' }),
        message('m2', ROLE_B, { content: '二' }),
        message('m3', ROLE_C, { content: '三' }),
      ],
    });

    expect(summarizePublicScene(fixture, 2).split('\n')).toEqual(['乙：二', '丙：三']);
    expect(summarizePublicScene(fixture, 1)).toBe('丙：三');
  });
});
