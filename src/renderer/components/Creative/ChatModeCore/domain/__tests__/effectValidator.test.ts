/**
 * `effectValidator` 单测：逐条覆盖 spec 4.2 的硬编码校验规则与 4.3 的降级分级。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 0.4
 */
import { describe, expect, it } from 'vitest';
import type { CharacterStateDef } from '../../../../../../shared/characterState/types';
import type {
  ChatSessionV3,
  TrpgRolePermissionV3,
} from '../../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../../shared/types/groupChat.types';
import { validateReport } from '../effectValidator';
import { parseAndValidate } from '../judgeProtocol';
import type { JudgeReportV3, ValidationResult } from '../effectValidator';

/** 构造最小状态定义。 */
function makeStateDef(key: string, min?: number, max?: number): CharacterStateDef {
  return {
    key,
    label: key,
    defaultValue: 0,
    isBuiltin: false,
    stages: [],
    min,
    max,
  };
}

/** 构造最小角色席位。 */
function makeRole(
  id: string,
  options: {
    enabled?: boolean;
    kind?: 'player' | 'judge';
    stateDefs?: CharacterStateDef[];
  } = {},
): GroupChatRole {
  return {
    id,
    characterCardId: `card-${id}`,
    characterCardName: id,
    displayName: id,
    color: '#000000',
    enabled: options.enabled ?? true,
    order: 0,
    params: {},
    stateDefs: options.stateDefs ?? [makeStateDef('affinity', -100, 100)],
    memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
    knowledgeBaseIds: [],
    kind: options.kind ?? 'player',
  };
}

/** 构造最小 v3 会话（仅跑团模式所需字段）。 */
function makeSession(
  roles: GroupChatRole[],
  rolePermissions?: Record<string, TrpgRolePermissionV3>,
): ChatSessionV3 {
  return {
    schemaVersion: 3,
    id: 'session-1',
    title: '测试会话',
    mode: 'trpg',
    cast: roles,
    config: {
      trpg: {
        judgeName: '法官',
        judgePrompt: '',
        defaultDeclarationVisibility: 'judge',
        userInterjectVisibility: 'public',
        allowWhisper: true,
        budget: {
          maxRounds: 3,
          roleTimeoutMs: 1000,
          judgeTimeoutMs: 1000,
          roleContextTokens: 1000,
          judgeContextTokens: 1000,
        },
        rolePermissions: rolePermissions ?? {},
      },
    },
    messages: [],
    runtime: {
      status: 'idle',
      roundIndex: 0,
      phase: 'IDLE',
      totalLlmCalls: 0,
      totalTokens: 0,
    },
    createdAt: 0,
    updatedAt: 0,
  };
}

/** 两名玩家 + 一名法官的默认会话。 */
function defaultSession(): ChatSessionV3 {
  return makeSession([makeRole('a'), makeRole('b'), makeRole('judge', { kind: 'judge' })]);
}

/** 一份全合法的基准法官输出。 */
function baseReport(): Record<string, unknown> {
  return {
    narration: ['旁白'],
    rulings: [
      {
        roleId: 'a',
        actionId: 'act-1',
        outcome: 'success',
        summary: '成功',
        effects: [{ key: 'affinity', delta: 3 }],
      },
    ],
    directed: [],
    hidden: [],
    nextPhase: 'next_round',
    roundBrief: '摘要',
  };
}

/** 断言 accepted 并取出规范化报告。 */
function expectReport(result: ValidationResult): JudgeReportV3 {
  expect(result.accepted).toBe(true);
  expect(result.report).toBeDefined();
  return result.report as JudgeReportV3;
}

describe('validateReport 基础契约', () => {
  it('全合法输入原样规范化，degradedLevel=none', () => {
    const result = validateReport(baseReport(), defaultSession());

    const report = expectReport(result);
    expect(result.degradedLevel).toBe('none');
    expect(result.rejected).toEqual([]);
    expect(report.narration).toEqual(['旁白']);
    expect(report.rulings).toHaveLength(1);
    expect(report.rulings[0]).toEqual({
      roleId: 'a',
      actionId: 'act-1',
      outcome: 'success',
      summary: '成功',
      effects: [{ roleId: 'a', key: 'affinity', delta: 3 }],
    });
    expect(report.nextPhase).toBe('next_round');
    expect(report.roundBrief).toBe('摘要');
  });

  it('空对象不抛异常，accepted=false 且 degradedLevel=full', () => {
    const result = validateReport({}, defaultSession());

    expect(result.accepted).toBe(false);
    expect(result.report).toBeUndefined();
    expect(result.degradedLevel).toBe('full');
  });

  it('非对象输入（字符串 / null / 数组 / 数字）不抛异常，按 full 降级', () => {
    const inputs: unknown[] = ['not-json', null, [], 42];
    for (const input of inputs) {
      const result = validateReport(input, defaultSession());
      expect(result.accepted).toBe(false);
      expect(result.report).toBeUndefined();
      expect(result.degradedLevel).toBe('full');
    }
  });
});

describe('规则 1：roleId 必须存在且启用', () => {
  it('角色存在时保留该条裁决', () => {
    const result = validateReport(baseReport(), defaultSession());
    expect(expectReport(result).rulings[0].roleId).toBe('a');
  });

  it('编造角色（ghost）丢弃整条裁决并记录路径', () => {
    const raw = {
      ...baseReport(),
      rulings: [{ roleId: 'ghost', outcome: 'success', summary: 's', effects: [] }],
    };
    const result = validateReport(raw, defaultSession());

    const report = expectReport(result);
    expect(report.rulings).toHaveLength(0);
    expect(result.degradedLevel).toBe('partial');
    expect(result.rejected.map((item) => item.path)).toContain('rulings[0].roleId');
  });

  it('角色存在但 enabled=false 同样丢弃', () => {
    const session = makeSession([makeRole('a', { enabled: false }), makeRole('b')]);
    const raw = {
      ...baseReport(),
      rulings: [{ roleId: 'a', outcome: 'success', summary: 's', effects: [] }],
    };
    const result = validateReport(raw, session);

    expect(expectReport(result).rulings).toHaveLength(0);
    expect(result.rejected[0].path).toBe('rulings[0].roleId');
    expect(result.rejected[0].reason).toContain('未启用');
  });
});

describe('规则 2：key 白名单', () => {
  it('stateDefs 内的 key 保留', () => {
    const result = validateReport(baseReport(), defaultSession());
    expect(expectReport(result).rulings[0].effects[0].key).toBe('affinity');
  });

  it('未知 key 丢弃该效果但保留裁决', () => {
    const raw = {
      ...baseReport(),
      rulings: [
        {
          roleId: 'a',
          outcome: 'success',
          summary: '部分成功',
          effects: [
            { key: 'unknown', delta: 5 },
            { key: 'affinity', delta: 2 },
          ],
        },
      ],
    };
    const result = validateReport(raw, defaultSession());

    const report = expectReport(result);
    expect(report.rulings).toHaveLength(1);
    expect(report.rulings[0].effects).toEqual([{ roleId: 'a', key: 'affinity', delta: 2 }]);
    expect(result.rejected.map((item) => item.path)).toContain('rulings[0].effects[0].key');
    expect(result.degradedLevel).toBe('partial');
  });
});

describe('规则 3：delta 有限性与双重夹紧', () => {
  it('delta = -100 / 100 保持原值', () => {
    const raw = {
      ...baseReport(),
      rulings: [
        {
          roleId: 'a',
          outcome: 'success',
          summary: 's',
          effects: [
            { key: 'affinity', delta: -100 },
            { key: 'affinity', delta: 100 },
          ],
        },
      ],
    };
    const result = validateReport(raw, defaultSession());
    const effects = expectReport(result).rulings[0].effects;

    expect(effects[0].delta).toBe(-100);
    expect(effects[1].delta).toBe(100);
    expect(result.rejected).toEqual([]);
  });

  it('delta = -101 / 101 夹紧到 -100 / 100 且不算拒绝', () => {
    const raw = {
      ...baseReport(),
      rulings: [
        {
          roleId: 'a',
          outcome: 'success',
          summary: 's',
          effects: [
            { key: 'affinity', delta: -101 },
            { key: 'affinity', delta: 101 },
          ],
        },
      ],
    };
    const result = validateReport(raw, defaultSession());
    const effects = expectReport(result).rulings[0].effects;

    expect(effects[0].delta).toBe(-100);
    expect(effects[1].delta).toBe(100);
    expect(result.rejected).toEqual([]);
    expect(result.degradedLevel).toBe('none');
  });

  it('delta = NaN 丢弃该效果并记录 delta 路径', () => {
    const raw = {
      ...baseReport(),
      rulings: [
        {
          roleId: 'a',
          outcome: 'success',
          summary: 's',
          effects: [{ key: 'affinity', delta: Number.NaN }],
        },
      ],
    };
    const result = validateReport(raw, defaultSession());

    expect(expectReport(result).rulings[0].effects).toHaveLength(0);
    expect(result.rejected.map((item) => item.path)).toContain('rulings[0].effects[0].delta');
    expect(result.degradedLevel).toBe('partial');
  });

  it('提供 stateValues 时按 min/max 夹紧（对称型当前 98 + 10 → 2）', () => {
    const raw = {
      ...baseReport(),
      rulings: [
        {
          roleId: 'a',
          outcome: 'success',
          summary: 's',
          effects: [{ key: 'affinity', delta: 10 }],
        },
      ],
    };
    const result = validateReport(raw, defaultSession(), {
      stateValues: { a: { affinity: 98 } },
    });

    expect(expectReport(result).rulings[0].effects[0].delta).toBe(2);
  });

  it('绝对型状态按自定义 min/max 夹紧（0~200，当前 199 + 5 → 1）', () => {
    const session = makeSession([makeRole('a', { stateDefs: [makeStateDef('hp', 0, 200)] })]);
    const raw = {
      ...baseReport(),
      rulings: [
        {
          roleId: 'a',
          outcome: 'success',
          summary: 's',
          effects: [{ key: 'hp', delta: 5 }],
        },
      ],
    };
    const result = validateReport(raw, session, { stateValues: { a: { hp: 199 } } });

    expect(expectReport(result).rulings[0].effects[0].delta).toBe(1);
  });

  // [2026-11-10] 集成级（B-1 回归）：走执行器真正使用的入口 parseAndValidate（parse → validate），
  // 证明 stateValues 能从调用方一路带到夹紧逻辑，而不是只靠 ±100 绝对值上限兜底。
  it('集成：parseAndValidate 传入 stateValues 时越界 delta 被夹紧（98 + 50 → 2）', () => {
    const raw = JSON.stringify({
      ...baseReport(),
      rulings: [
        { roleId: 'a', outcome: 'success', summary: '成功', effects: [{ key: 'affinity', delta: 50 }] },
      ],
    });

    const withState = parseAndValidate(raw, defaultSession(), {
      stateValues: { a: { affinity: 98 } },
    });
    expect(expectReport(withState.validation).rulings[0].effects[0].delta).toBe(2);

    // 对照：不传 stateValues 时只剩 ±100 上限，50 原样通过 —— 证明上面的 2 来自状态夹紧
    const withoutState = parseAndValidate(raw, defaultSession());
    expect(expectReport(withoutState.validation).rulings[0].effects[0].delta).toBe(50);
  });

  it('未提供 stateValues 时不做数值边界夹紧（-100~100 之外仍取夹紧值）', () => {
    const raw = {
      ...baseReport(),
      rulings: [
        {
          roleId: 'a',
          outcome: 'success',
          summary: 's',
          effects: [{ key: 'affinity', delta: 60 }],
        },
      ],
    };
    const result = validateReport(raw, defaultSession());
    expect(expectReport(result).rulings[0].effects[0].delta).toBe(60);
  });
});

describe('规则 4：单角色 effects 条数上限', () => {
  const fiveEffects = Array.from({ length: 5 }, () => ({ key: 'affinity', delta: 1 }));

  it('恰好 5 条全部保留且无拒绝记录', () => {
    const raw = {
      ...baseReport(),
      rulings: [{ roleId: 'a', outcome: 'success', summary: 's', effects: fiveEffects }],
    };
    const result = validateReport(raw, defaultSession());

    expect(expectReport(result).rulings[0].effects).toHaveLength(5);
    expect(result.rejected).toEqual([]);
    expect(result.degradedLevel).toBe('none');
  });

  it('6 条截断为 5 条并记录 effects 路径', () => {
    const raw = {
      ...baseReport(),
      rulings: [
        {
          roleId: 'a',
          outcome: 'success',
          summary: 's',
          effects: [...fiveEffects, { key: 'affinity', delta: 1 }],
        },
      ],
    };
    const result = validateReport(raw, defaultSession());

    expect(expectReport(result).rulings[0].effects).toHaveLength(5);
    expect(result.rejected.map((item) => item.path)).toContain('rulings[0].effects');
    expect(result.degradedLevel).toBe('partial');
  });
});

describe('规则 5：rulings 条数上限 = 活跃玩家数', () => {
  function rulingFor(roleId: string): Record<string, unknown> {
    return { roleId, outcome: 'success', summary: 's', effects: [] };
  }

  it('恰好等于活跃玩家数时全部保留', () => {
    const raw = {
      ...baseReport(),
      rulings: [rulingFor('a'), rulingFor('b')],
    };
    const result = validateReport(raw, defaultSession());

    expect(expectReport(result).rulings).toHaveLength(2);
    expect(result.rejected).toEqual([]);
  });

  it('超出 1 条时截断并记录 rulings 路径', () => {
    const raw = {
      ...baseReport(),
      rulings: [rulingFor('a'), rulingFor('b'), rulingFor('a')],
    };
    const result = validateReport(raw, defaultSession());

    expect(expectReport(result).rulings).toHaveLength(2);
    expect(result.rejected.map((item) => item.path)).toContain('rulings');
    expect(result.degradedLevel).toBe('partial');
  });

  it('法官席位不计入活跃玩家数', () => {
    const raw = { ...baseReport(), rulings: [rulingFor('a'), rulingFor('b')] };
    const session = makeSession([makeRole('a'), makeRole('b'), makeRole('judge', { kind: 'judge' })]);
    const result = validateReport(raw, session);

    expect(expectReport(result).rulings).toHaveLength(2);
    expect(result.rejected).toEqual([]);
  });
});

describe('规则 6 / 8：narration 条数与总字数上限', () => {
  it('[2026-11-10] 模型旁白上限 2 条：恰好 2 条全部保留', () => {
    const raw = {
      ...baseReport(),
      narration: Array.from({ length: 2 }, (_, i) => `旁白${i}`),
    };
    const result = validateReport(raw, defaultSession());

    expect(expectReport(result).narration).toHaveLength(2);
    expect(result.rejected).toEqual([]);
  });

  it('超过 2 条时截断并记录被丢弃条目的路径', () => {
    const raw = {
      ...baseReport(),
      narration: Array.from({ length: 3 }, (_, i) => `旁白${i}`),
    };
    const result = validateReport(raw, defaultSession());

    const narration = expectReport(result).narration;
    expect(narration).toHaveLength(2);
    expect(narration[1]).toBe('旁白1');
    expect(result.rejected.map((item) => item.path)).toContain('narration[2]');
    expect(result.degradedLevel).toBe('partial');
  });

  it('[2026-11-10] 定向消息降级来的公开旁白不占「模型旁白」名额', () => {
    const raw = {
      ...baseReport(),
      narration: ['旁白0', '旁白1', '旁白2'],
      directed: [{ to: ['ghost'], content: '秘密信息' }],
    };
    const result = validateReport(raw, defaultSession());

    const report = expectReport(result);
    // 2 条模型旁白（第 3 条被条数上限截断）+ 1 条降级旁白（不受条数上限约束）
    expect(report.narration).toHaveLength(3);
    expect(report.narration[2]).toBe('（公开）秘密信息');
    expect(result.narrationStats).toEqual({
      modelNarration: 3,
      degradedDirected: 1,
      keptNarration: 3,
    });
  });

  it('合计恰好 1200 字不做截断', () => {
    const raw = { ...baseReport(), narration: ['字'.repeat(1200)] };
    const result = validateReport(raw, defaultSession());

    expect(expectReport(result).narration[0]).toHaveLength(1200);
    expect(result.rejected).toEqual([]);
  });

  it('合计 1201 字截断到最后一条恰好 1200 字', () => {
    const raw = { ...baseReport(), narration: ['字'.repeat(1201)] };
    const result = validateReport(raw, defaultSession());

    const narration = expectReport(result).narration;
    expect(narration).toHaveLength(1);
    expect(narration[0]).toHaveLength(1200);
    expect(result.rejected.map((item) => item.path)).toContain('narration[0]');
    expect(result.degradedLevel).toBe('partial');
  });

  // [2026-11-10] 定向降级旁白有独立字数额度：模型旁白写满 1200 字也不能把它挤掉。
  it('模型旁白写满额度时，降级定向仍按预留额度保留', () => {
    const raw = {
      ...baseReport(),
      narration: ['字'.repeat(1200)],
      directed: [{ to: ['ghost'], content: '秘密信息' }],
    };
    const result = validateReport(raw, defaultSession());

    const report = expectReport(result);
    // 降级定向优先占额度：它只花了 8 字 → 模型旁白可用 1200 - 8 = 1192 字，
    // 而不是被硬凑满预留额度（预留是上限，不是消费额）。
    expect(report.narration[0]).toHaveLength(1200 - '（公开）秘密信息'.length);
    expect(report.narration[1]).toBe('（公开）秘密信息');
    expect(result.rejected.length).toBeGreaterThan(0);
  });

  it('降级定向自身的预留额度也有上限（超出部分截断并记录）', () => {
    const raw = {
      ...baseReport(),
      narration: [],
      directed: [{ to: ['ghost'], content: '字'.repeat(500) }],
    };
    const result = validateReport(raw, defaultSession());

    const report = expectReport(result);
    expect(report.narration).toHaveLength(1);
    expect(report.narration[0]).toHaveLength(400);
    expect(result.rejected.map((item) => item.path)).toContain('directed[0].to');
  });

  it('多条累加超限时最后一条部分截断', () => {
    const raw = {
      ...baseReport(),
      narration: ['a'.repeat(500), 'b'.repeat(800)],
    };
    const result = validateReport(raw, defaultSession());

    const narration = expectReport(result).narration;
    expect(narration).toHaveLength(2);
    expect(narration[0]).toHaveLength(500);
    expect(narration[1]).toHaveLength(700);
    expect(result.rejected.map((item) => item.path)).toContain('narration[1]');
  });
});

describe('规则 7：directed 目标校验与公开降级', () => {
  it('目标存在且启用时保留定向消息', () => {
    const raw = { ...baseReport(), directed: [{ to: ['b'], content: '悄悄话' }] };
    const result = validateReport(raw, defaultSession());

    const report = expectReport(result);
    expect(report.directed).toEqual([{ to: ['b'], content: '悄悄话' }]);
    expect(result.rejected).toEqual([]);
  });

  it('部分目标非法时静默过滤，只保留合法目标', () => {
    const raw = { ...baseReport(), directed: [{ to: ['ghost', 'b'], content: '悄悄话' }] };
    const result = validateReport(raw, defaultSession());

    const report = expectReport(result);
    expect(report.directed).toEqual([{ to: ['b'], content: '悄悄话' }]);
    expect(result.rejected).toEqual([]);
    expect(result.degradedLevel).toBe('none');
  });

  it('目标全部非法时降级为公开旁白并记 rejected', () => {
    const raw = { ...baseReport(), directed: [{ to: ['ghost'], content: '秘密' }] };
    const result = validateReport(raw, defaultSession());

    const report = expectReport(result);
    expect(report.directed).toEqual([]);
    expect(report.narration[report.narration.length - 1]).toBe('（公开）秘密');
    expect(result.rejected.map((item) => item.path)).toContain('directed[0].to');
    expect(result.degradedLevel).toBe('partial');
  });

  it('目标存在但 canReceiveDirected=false 时同样降级为公开旁白', () => {
    const session = makeSession([makeRole('a'), makeRole('b')], {
      b: { canWhisper: false, canHideAction: false, canReceiveDirected: false },
    });
    const raw = { ...baseReport(), directed: [{ to: ['b'], content: '不能收' }] };
    const result = validateReport(raw, session);

    const report = expectReport(result);
    expect(report.directed).toEqual([]);
    expect(report.narration[report.narration.length - 1]).toBe('（公开）不能收');
    expect(result.rejected.map((item) => item.path)).toContain('directed[0].to');
  });

  it('to 缺失或为空数组时按全非法降级', () => {
    const raw = { ...baseReport(), directed: [{ content: '无目标' }] };
    const result = validateReport(raw, defaultSession());

    const report = expectReport(result);
    expect(report.directed).toEqual([]);
    expect(report.narration[report.narration.length - 1]).toBe('（公开）无目标');
  });
});

describe('规则 9 / 10：outcome 与 nextPhase 枚举', () => {
  it('outcome=partial 合法保留', () => {
    const raw = {
      ...baseReport(),
      rulings: [{ roleId: 'a', outcome: 'partial', summary: '部分', effects: [] }],
    };
    const result = validateReport(raw, defaultSession());

    expect(expectReport(result).rulings[0].outcome).toBe('partial');
    expect(result.rejected).toEqual([]);
  });

  it('outcome 非法时丢弃整条裁决并记录路径', () => {
    const raw = {
      ...baseReport(),
      rulings: [{ roleId: 'a', outcome: 'critical', summary: 's', effects: [] }],
    };
    const result = validateReport(raw, defaultSession());

    expect(expectReport(result).rulings).toHaveLength(0);
    expect(result.rejected.map((item) => item.path)).toContain('rulings[0].outcome');
    expect(result.degradedLevel).toBe('partial');
  });

  it('nextPhase=ended 合法保留', () => {
    const raw = { ...baseReport(), nextPhase: 'ended' };
    const result = validateReport(raw, defaultSession());
    expect(expectReport(result).nextPhase).toBe('ended');
    expect(result.rejected).toEqual([]);
  });

  it('nextPhase 非法时回退 next_round 并记 rejected', () => {
    const raw = { ...baseReport(), nextPhase: 'finish' };
    const result = validateReport(raw, defaultSession());

    expect(expectReport(result).nextPhase).toBe('next_round');
    expect(result.rejected.map((item) => item.path)).toContain('nextPhase');
    expect(result.degradedLevel).toBe('partial');
  });

  it('nextPhase 缺失时回退 next_round 并记 rejected', () => {
    const raw = baseReport();
    delete raw.nextPhase;
    const result = validateReport(raw, defaultSession());

    expect(expectReport(result).nextPhase).toBe('next_round');
    expect(result.rejected.map((item) => item.path)).toContain('nextPhase');
  });
});

describe('规则 11 / 12：字段容错与缺省值', () => {
  it('顶层字段类型错误不抛异常，全部忽略后按 full 降级', () => {
    const raw = {
      narration: 1,
      rulings: 'oops',
      directed: false,
      hidden: {},
      nextPhase: 'weird',
      roundBrief: 2,
    };
    const result = validateReport(raw, defaultSession());

    expect(result.accepted).toBe(false);
    expect(result.degradedLevel).toBe('full');
    const paths = result.rejected.map((item) => item.path);
    expect(paths).toContain('narration');
    expect(paths).toContain('rulings');
    expect(paths).toContain('directed');
    expect(paths).toContain('hidden');
    expect(paths).toContain('nextPhase');
  });

  it('hidden 与 roundBrief 缺失时取空数组 / 空串', () => {
    const raw = { narration: ['旁白'], nextPhase: 'next_round' };
    const result = validateReport(raw, defaultSession());

    const report = expectReport(result);
    expect(report.hidden).toEqual([]);
    expect(report.roundBrief).toBe('');
    expect(result.degradedLevel).toBe('none');
  });

  it('仅有 hidden 内容也视为可用内容', () => {
    const result = validateReport({ hidden: ['幕后笔记'], nextPhase: 'next_round' }, defaultSession());

    const report = expectReport(result);
    expect(report.narration).toEqual([]);
    expect(report.rulings).toEqual([]);
    expect(report.hidden).toEqual(['幕后笔记']);
    expect(result.degradedLevel).toBe('none');
  });

  it('旁白全为空串时视为无可用内容，按 full 降级', () => {
    const result = validateReport({ narration: ['', '   '], nextPhase: 'next_round' }, defaultSession());

    expect(result.accepted).toBe(false);
    expect(result.degradedLevel).toBe('full');
  });
});

// [2026-11-10] 「模型给了 effects 但全被拒」必须可被发布阶段审计。
// 真实触发条件：本局角色 stateDefs 为空 → 白名单空集合 → 每条 effect 都被丢弃，
// 而 accepted 只看 narration/rulings，于是整轮仍然 accepted，状态一个都没落地。
describe('effects 全被丢弃时的降级与统计', () => {
  it('无状态定义 + effects 非空 → accepted 仍为 true，但 degradedLevel=partial 且 droppedAllEffects=true', () => {
    const session = makeSession([
      makeRole('a', { stateDefs: [] }),
      makeRole('b', { stateDefs: [] }),
      makeRole('judge', { kind: 'judge' }),
    ]);
    const raw = {
      narration: ['旁白'],
      rulings: [
        {
          roleId: 'a',
          outcome: 'success',
          summary: '卖淫得手',
          effects: [
            { key: '健康状态', delta: -1 },
            { key: '家庭地位', delta: -1 },
          ],
        },
      ],
      nextPhase: 'next_round',
    };

    const result = validateReport(raw, session);

    expect(result.accepted).toBe(true);
    expect(result.degradedLevel).toBe('partial');
    expect(result.effectsStats).toEqual({
      modelEffects: 2,
      keptEffects: 0,
      droppedAllEffects: true,
    });
    expect(result.rejected.map((item) => item.path)).toEqual([
      'rulings[0].effects[0].key',
      'rulings[0].effects[1].key',
    ]);
  });

  it('有合法 key 时 effects 保留，droppedAllEffects=false', () => {
    const result = validateReport(baseReport(), defaultSession());

    expect(result.effectsStats).toEqual({
      modelEffects: 1,
      keptEffects: 1,
      droppedAllEffects: false,
    });
  });

  it('模型本就没给 effects 时 droppedAllEffects=false（不误报）', () => {
    const result = validateReport(
      { narration: ['旁白'], rulings: [{ roleId: 'a', outcome: 'success', summary: '观察', effects: [] }], nextPhase: 'next_round' },
      defaultSession(),
    );
    expect(result.effectsStats?.droppedAllEffects).toBe(false);
    expect(result.degradedLevel).toBe('none');
  });
});
