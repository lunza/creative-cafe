/**
 * [2026-11-10] 本轮 P0/P1 修复的回归用例（独立文件，避免改动既有大测试文件的锚点）。
 *
 * 覆盖：
 * - P0-01 申报可见性来自 `config.trpg.defaultDeclarationVisibility`（private ≠ judge）
 * - P0-04 泄漏治理：结构化摘要不再被整条降级；命中改为公开占位
 * - P0-03 结算表算术自检（410 vs 440 那类）
 * - P1-06 角色越权结算闸门（【当前状态结算】/【结算表】）
 * - P1-10 无状态 key 时不发起 L1 修复重试
 * - P1-12 席位采样参数透传
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CharacterStateDef } from '../../../../../../shared/characterState/types';
import type { ChatSessionV3 } from '../../../../../../shared/types/chatMode.types';
import { createDefaultTrpgConfigV3 } from '../../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../../shared/types/groupChat.types';
import type { LlmGenerateRequest, LlmGenerateResult, LlmPort } from '../../ports/llmPort';
import { buildJudgeView, buildRoleView } from '../../domain/infoBroker';
import { TrpgRoundExecutor } from '../trpgRoundExecutor';
import type { AuditSinkEvent } from '../trpgRoundExecutor';

const ROLE_A = 'role-a';
const ROLE_B = 'role-b';
const ROLE_JUDGE = 'role-judge';
const ROUND_INDEX = 3;
const NOW = 1_700_000_000_000;

const ROLE_NAMES: Record<string, string> = {
  [ROLE_A]: '甲',
  [ROLE_B]: '乙',
  [ROLE_JUDGE]: '主持人',
};

function makeStateDef(key: string): CharacterStateDef {
  return { key, label: key, defaultValue: 0, isBuiltin: false, stages: [], min: -100, max: 100 };
}

function makeRole(
  id: string,
  options: { kind?: 'player' | 'judge'; enabled?: boolean; stateDefs?: CharacterStateDef[] } = {},
): GroupChatRole {
  return {
    id,
    characterCardId: `card-${id}`,
    characterCardName: ROLE_NAMES[id] ?? id,
    displayName: ROLE_NAMES[id] ?? id,
    color: '#000000',
    enabled: options.enabled ?? true,
    order: 0,
    params: {},
    stateDefs: options.stateDefs ?? [makeStateDef('affinity')],
    memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
    knowledgeBaseIds: [],
    kind: options.kind ?? 'player',
  };
}

function makeSession(
  options: {
    declarationVisibility?: 'judge' | 'public';
    stateDefs?: CharacterStateDef[];
    messages?: ChatSessionV3['messages'];
  } = {},
): ChatSessionV3 {
  const trpg = createDefaultTrpgConfigV3('主持人');
  trpg.judgeRoleId = ROLE_JUDGE;
  if (options.declarationVisibility) {
    trpg.defaultDeclarationVisibility = options.declarationVisibility;
  }

  return {
    schemaVersion: 3,
    id: 'session-1',
    title: '测试会话',
    mode: 'trpg',
    cast: [
      makeRole(ROLE_A, { stateDefs: options.stateDefs ?? [makeStateDef('affinity')] }),
      makeRole(ROLE_B, { stateDefs: options.stateDefs ?? [makeStateDef('affinity')] }),
      makeRole(ROLE_JUDGE, { kind: 'judge' }),
    ],
    config: { trpg },
    messages: options.messages ?? [],
    runtime: {
      status: 'running',
      roundIndex: ROUND_INDEX,
      phase: 'ADJUDICATING',
      totalLlmCalls: 0,
      totalTokens: 0,
    },
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeLlm(
  generate: (request: LlmGenerateRequest) => Promise<LlmGenerateResult>,
): LlmPort {
  return { generate, stream: (request) => generate(request) };
}

function liveSignal(): AbortSignal {
  return new AbortController().signal;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('P0-01 申报可见性', () => {
  it('judge 配置 → declare 为 private（作者 + 法官），缺席占位同档', async () => {
    const executor = new TrpgRoundExecutor({ llm: makeLlm(async () => ({ content: '' })), now: () => NOW });
    const session = makeSession();
    const next = await executor.publish({
      session,
      roundIndex: ROUND_INDEX,
      judge: { raw: '' },
      declarations: [
        { roleId: ROLE_A, content: '我去后巷。' },
        { roleId: ROLE_B, content: '', absent: true, absentReason: 'timeout' },
      ],
    });

    const added = next.messages.slice(session.messages.length);
    const declare = added.find((message) => message.kind === 'declare');
    const absent = added.find((message) => message.id.startsWith(`${ROUND_INDEX}:absent:`));
    expect(declare?.visibility).toBe('private');
    expect(absent?.visibility).toBe('private');
  });

  it('public 配置 → declare 仍为 public', async () => {
    const executor = new TrpgRoundExecutor({ llm: makeLlm(async () => ({ content: '' })), now: () => NOW });
    const session = makeSession({ declarationVisibility: 'public' });
    const next = await executor.publish({
      session,
      roundIndex: ROUND_INDEX,
      judge: { raw: '' },
      declarations: [{ roleId: ROLE_A, content: '我去后巷。' }],
    });
    const declare = next.messages.slice(session.messages.length).find((m) => m.kind === 'declare');
    expect(declare?.visibility).toBe('public');
  });

  it('private 申报：本人 RoleView 看得到自己的，看不到对方的；JudgeView 两者都看得到', async () => {
    const executor = new TrpgRoundExecutor({ llm: makeLlm(async () => ({ content: '' })), now: () => NOW });
    const session = makeSession();
    const next = await executor.publish({
      session,
      roundIndex: ROUND_INDEX,
      judge: { raw: '' },
      declarations: [
        { roleId: ROLE_A, content: '甲的私密行动。' },
        { roleId: ROLE_B, content: '乙的私密行动。' },
      ],
    });

    const viewA = buildRoleView(next, ROLE_A, { roundIndex: ROUND_INDEX });
    const ownA = viewA.ownMessages.filter((message) => message.kind === 'declare');
    expect(ownA.map((message) => message.content)).toEqual(['甲的私密行动。']);
    expect(viewA.visibleMessages.some((message) => message.content === '乙的私密行动。')).toBe(false);

    const judgeView = buildJudgeView(next, { roundIndex: ROUND_INDEX });
    const allDeclarations = judgeView.roles.flatMap((role) =>
      role.declarations.map((message) => message.content),
    );
    expect(allDeclarations.join('\n')).toContain('甲的私密行动。');
    expect(allDeclarations.join('\n')).toContain('乙的私密行动。');
  });

  it('私密申报 → 对应裁决改为 directed（本人可见、对方不可见）', async () => {
    const report = {
      narration: ['夜幕降临。'],
      rulings: [
        { roleId: ROLE_A, outcome: 'success', summary: '赚到 200 美元。', effects: [] },
        { roleId: ROLE_B, outcome: 'success', summary: '赚到 75 美元。', effects: [] },
      ],
      directed: [],
      hidden: [],
      nextPhase: 'next_round',
      roundBrief: '',
    };
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => ({ content: JSON.stringify(report) })),
      now: () => NOW,
    });
    const session = makeSession();
    const judge = await executor.runJudgeTurn({
      session,
      roundIndex: ROUND_INDEX,
      declarations: [
        { roleId: ROLE_A, content: '甲的私密行动。' },
        { roleId: ROLE_B, content: '乙的私密行动。' },
      ],
      signal: liveSignal(),
    });
    const next = await executor.publish({
      session,
      roundIndex: ROUND_INDEX,
      judge,
      declarations: [
        { roleId: ROLE_A, content: '甲的私密行动。' },
        { roleId: ROLE_B, content: '乙的私密行动。' },
      ],
    });

    const rulings = next.messages
      .slice(session.messages.length)
      .filter((message) => message.kind === 'ruling');
    expect(rulings).toHaveLength(2);
    for (const ruling of rulings) {
      expect(ruling.visibility).toBe('directed');
      expect(ruling.visibleTo).toHaveLength(1);
    }
    expect(rulings.map((ruling) => ruling.visibleTo?.[0]).sort()).toEqual([ROLE_A, ROLE_B]);
  });
});

describe('P1-06 角色越权结算闸门', () => {
  it('剥离【当前状态结算】段，保留【行动申报】段（用真实会话第 1 轮结构）', async () => {
    const raw = [
      '（我起身穿上破旧的衣服，在镜子里看了看自己蓝色的皮毛。）',
      '',
      '***',
      '',
      '**【当前状态结算】**',
      '**日期：** 第1天 / 早晨',
      '**剩余债务：** 10,000 美元',
      '**保罗状态：** 健康 5 / 地位 5',
      '',
      '**【保罗的行动申报】**',
      '**行动：** 工作（1行动点）',
    ].join('\n');
    const events: AuditSinkEvent[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => ({ content: raw })),
      now: () => NOW,
      onAuditEvent: (event) => events.push(event),
    });

    const result = await executor.runRoleTurn({
      session: makeSession(),
      roleId: ROLE_A,
      roundIndex: ROUND_INDEX,
      signal: liveSignal(),
    });

    expect(result.absent).not.toBe(true);
    expect(result.content).toContain('【保罗的行动申报】');
    expect(result.content).toContain('工作（1行动点）');
    expect(result.content).not.toContain('当前状态结算');
    expect(result.content).not.toContain('10,000');
    expect(events.some((event) => event.detail?.includes('角色越权结算'))).toBe(true);
  });

  it('【结算表】在结尾时整段剥离且不留残余分隔线', async () => {
    const raw = [
      '（我把钱塞进兜里，快步走开。）',
      '',
      '**【我的行动】**',
      '**行动：** 售卖卵子',
      '',
      '***',
      '',
      '**【结算表】**',
      '**当前资金：** 230 美元',
      '**夫妻好感度：** 80',
    ].join('\n');
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => ({ content: raw })),
      now: () => NOW,
    });

    const result = await executor.runRoleTurn({
      session: makeSession(),
      roleId: ROLE_A,
      roundIndex: ROUND_INDEX,
      signal: liveSignal(),
    });

    expect(result.content).toContain('售卖卵子');
    expect(result.content).not.toContain('结算表');
    expect(result.content).not.toContain('230 美元');
    expect(result.content.trimEnd().endsWith('***')).toBe(false);
  });

  it('不误伤：正常叙事里出现「结算」二字保持不变', async () => {
    const raw = '（我走到柜台前，对老板说：我们先把今天的账结算一下。）';
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => ({ content: raw })),
      now: () => NOW,
    });
    const result = await executor.runRoleTurn({
      session: makeSession(),
      roleId: ROLE_A,
      roundIndex: ROUND_INDEX,
      signal: liveSignal(),
    });
    expect(result.content).toBe(raw);
  });

  it('整条输出只有结算表 → 视为无有效申报', async () => {
    const raw = ['**【当前状态结算】**', '**剩余债务：** 10,000 美元'].join('\n');
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => ({ content: raw })),
      now: () => NOW,
    });
    const result = await executor.runRoleTurn({
      session: makeSession(),
      roleId: ROLE_A,
      roundIndex: ROUND_INDEX,
      signal: liveSignal(),
    });
    expect(result.absent).toBe(true);
    expect(result.absentReason).toBe('settlement_only');
  });
});

describe('P0-04 泄漏治理', () => {
  function reportWith(overrides: Record<string, unknown>): Record<string, unknown> {
    return {
      narration: ['本轮局势平稳。'],
      rulings: [],
      directed: [],
      hidden: [],
      nextPhase: 'next_round',
      roundBrief: '',
      ...overrides,
    };
  }

  it('与 hidden 重合的 brief / ruling 不再被整条降级（#16 / #26 误伤回归）', async () => {
    const report = reportWith({
      hidden: ['保罗随机事件判定：-50美元（勒索）', '保罗隐秘判定：1d100=34 (成功)'],
      roundBrief: '两人尝试随机事件，保罗被勒索50美元，克莱尔捡漏获利80美元。',
      rulings: [
        {
          roleId: ROLE_A,
          outcome: 'success',
          summary: '保罗：隐秘判定成功，戴套卖淫获得200美元。',
          effects: [],
        },
      ],
    });
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => ({ content: JSON.stringify(report) })),
      now: () => NOW,
    });
    const session = makeSession({ declarationVisibility: 'public' });
    const judge = await executor.runJudgeTurn({
      session,
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });
    const next = await executor.publish({ session, roundIndex: ROUND_INDEX, judge, declarations: [] });
    const added = next.messages.slice(session.messages.length);

    const brief = added.find((message) => message.kind === 'brief');
    const ruling = added.find((message) => message.kind === 'ruling');
    expect(brief?.visibility).toBe('public');
    expect(brief?.content).toContain('保罗被勒索50美元');
    expect(ruling?.visibility).toBe('public');
    expect(ruling?.audit?.leakSuspected).toBeUndefined();
  });

  it('共享词（随机事件 / 隐秘判定）不再把 narration 判成泄漏', async () => {
    const report = reportWith({
      narration: ['两人尝试随机事件，保罗被勒索50美元。'],
      hidden: ['保罗随机事件判定：-50美元（勒索）'],
    });
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => ({ content: JSON.stringify(report) })),
      now: () => NOW,
    });
    const session = makeSession({ declarationVisibility: 'public' });
    const judge = await executor.runJudgeTurn({
      session,
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });
    const next = await executor.publish({ session, roundIndex: ROUND_INDEX, judge, declarations: [] });
    const narration = next.messages
      .slice(session.messages.length)
      .find((message) => message.kind === 'narration');

    expect(narration?.content).toBe('两人尝试随机事件，保罗被勒索50美元。');
    expect(narration?.audit?.leakSuspected).toBeUndefined();
  });

  it('字面泄漏的 narration 改为公开占位（消息不消失）', async () => {
    const report = reportWith({
      narration: ['你注意到门后藏着线人张三的影子。'],
      hidden: ['门后藏着线人张三。'],
    });
    const events: AuditSinkEvent[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => ({ content: JSON.stringify(report) })),
      now: () => NOW,
      onAuditEvent: (event) => events.push(event),
    });
    const session = makeSession({ declarationVisibility: 'public' });
    const judge = await executor.runJudgeTurn({
      session,
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });
    const next = await executor.publish({ session, roundIndex: ROUND_INDEX, judge, declarations: [] });
    const narration = next.messages
      .slice(session.messages.length)
      .find((message) => message.kind === 'narration');

    expect(narration).toBeDefined();
    expect(narration?.visibility).toBe('public');
    expect(narration?.content).toBe('（该段公开信息涉及隐秘行动，已隐藏）');
    expect(narration?.audit?.leakSuspected).toBe(true);
    expect(events.some((event) => event.type === 'leak_suspected')).toBe(true);
  });
});

describe('P0-03 结算表算术自检', () => {
  const previousSettlement = [
    '**第 2 轮结算**',
    '',
    '| 结算项 | 当前值 | 本轮变化 | 说明 |',
    '| --- | --- | --- | --- |',
    '| 当前资金 | 230 | +30 | 保罗-50，克莱尔+80 |',
  ].join('\n');

  function sessionWithPrevious(): ChatSessionV3 {
    return makeSession({
      messages: [
        {
          id: 'prev-settlement',
          sessionId: 'session-1',
          roundIndex: 2,
          phase: 'publication',
          authorId: 'judge',
          kind: 'settlement',
          visibility: 'public',
          content: previousSettlement,
          createdAt: NOW - 1000,
        },
      ],
    });
  }

  it('本会话第 3 轮真实表格（410/+180，note 合计 +210）必须报出并触发修复重试', async () => {
    const report = {
      narration: ['夜幕降临。'],
      rulings: [
        { roleId: ROLE_A, outcome: 'success', summary: '卖淫得手。', effects: [] },
      ],
      directed: [],
      hidden: [],
      settlement: {
        rows: [
          { item: '剩余债务', value: '10,000', change: '0', note: '尚未还款' },
          {
            item: '当前资金',
            value: '410',
            change: '+180',
            note: '保罗: 200-15 / 克莱尔: +75 / 每日开销: -50',
          },
        ],
      },
      nextPhase: 'next_round',
      roundBrief: '两人各自秘密赚钱。',
    };

    const requests: LlmGenerateRequest[] = [];
    const events: AuditSinkEvent[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async (request) => {
        requests.push(request);
        return { content: JSON.stringify(report) };
      }),
      now: () => NOW,
      onAuditEvent: (event) => events.push(event),
    });

    const judge = await executor.runJudgeTurn({
      session: sessionWithPrevious(),
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });

    // 触发 L1 修复重试（2 次调用），修复后仍不一致 → 保留原文 + 审计
    expect(requests).toHaveLength(2);
    expect(requests[1].messages.some((message) => message.content.includes('settlement.rows[1].change'))).toBe(true);
    expect(judge.llmCalls).toBe(2);
    expect(judge.raw).toContain('410');
    expect(judge.raw).toContain('+180');
    expect(events.some((event) => event.detail?.includes('结算表数值不一致'))).toBe(true);
  });

  it('正确表格（440 / +210）不触发重试', async () => {
    const report = {
      narration: ['夜幕降临。'],
      rulings: [],
      directed: [],
      hidden: [],
      settlement: {
        rows: [
          {
            item: '当前资金',
            value: '440',
            change: '+210',
            note: '保罗: 200-15 / 克莱尔: +75 / 每日开销: -50',
          },
        ],
      },
      nextPhase: 'next_round',
      roundBrief: '',
    };

    const requests: LlmGenerateRequest[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async (request) => {
        requests.push(request);
        return { content: JSON.stringify(report) };
      }),
      now: () => NOW,
    });

    const judge = await executor.runJudgeTurn({
      session: sessionWithPrevious(),
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });

    expect(requests).toHaveLength(1);
    expect(judge.llmCalls).toBe(1);
  });

  it('复合值（5/5）与无法解析的上一轮表格一律跳过，不误报', async () => {
    const report = {
      narration: ['平静的一轮。'],
      rulings: [],
      directed: [],
      hidden: [],
      settlement: {
        rows: [{ item: '保罗-健康/地位', value: '5/5', change: '-1/-1', note: '复合值' }],
      },
      nextPhase: 'next_round',
      roundBrief: '',
    };
    const requests: LlmGenerateRequest[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async (request) => {
        requests.push(request);
        return { content: JSON.stringify(report) };
      }),
      now: () => NOW,
    });
    const judge = await executor.runJudgeTurn({
      session: makeSession(),
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });
    expect(requests).toHaveLength(1);
    expect(judge.llmCalls).toBe(1);
  });
});

describe('P1-10 无状态 key 时不发起 L1 修复重试', () => {
  it('stateDefs 全为空 + 仅 effects.key 被拒 → 只调用 1 次并审计', async () => {
    const report = {
      narration: ['夜幕降临。'],
      rulings: [
        {
          roleId: ROLE_A,
          outcome: 'success',
          summary: '卖淫得手。',
          effects: [
            { key: '健康状态', delta: -1 },
            { key: '家庭地位', delta: -1 },
          ],
        },
      ],
      directed: [],
      hidden: [],
      nextPhase: 'next_round',
      roundBrief: '',
    };

    const requests: LlmGenerateRequest[] = [];
    const events: AuditSinkEvent[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async (request) => {
        requests.push(request);
        return { content: JSON.stringify(report) };
      }),
      now: () => NOW,
      onAuditEvent: (event) => events.push(event),
    });

    const judge = await executor.runJudgeTurn({
      session: makeSession({ stateDefs: [] }),
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });

    expect(requests).toHaveLength(1);
    expect(requests[0].messages.map((m) => m.content).join('\n')).toContain(
      '本局没有配置任何可结算状态 key',
    );
    expect(judge.llmCalls).toBe(1);
    expect(judge.degraded).toBe(true);
    expect(events.some((event) => event.detail?.includes('跳过 L1 修复重试'))).toBe(true);
    expect(events.some((event) => event.detail?.includes('状态结算全部被丢弃'))).toBe(true);
  });
});

describe('P1-12 席位采样参数透传', () => {
  it('角色席位 params 进入 LlmGenerateRequest.params', async () => {
    const requests: LlmGenerateRequest[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async (request) => {
        requests.push(request);
        return { content: '我上前一步。' };
      }),
      now: () => NOW,
    });
    const session = makeSession();
    const roleA = session.cast.find((role) => role.id === ROLE_A);
    if (roleA) roleA.params = { temperature: 0.31, max_tokens: 123 };

    await executor.runRoleTurn({
      session,
      roleId: ROLE_A,
      roundIndex: ROUND_INDEX,
      signal: liveSignal(),
    });

    expect(requests[0].params).toMatchObject({ temperature: 0.31, max_tokens: 123 });
  });

  it('法官席位 params 同样进入请求', async () => {
    const requests: LlmGenerateRequest[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async (request) => {
        requests.push(request);
        return { content: JSON.stringify({ narration: ['平稳。'], nextPhase: 'next_round' }) };
      }),
      now: () => NOW,
    });
    const session = makeSession();
    const judgeRole = session.cast.find((role) => role.id === ROLE_JUDGE);
    if (judgeRole) judgeRole.params = { temperature: 0.11, max_tokens: 456 };

    await executor.runJudgeTurn({
      session,
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });

    expect(requests[0].params).toMatchObject({ temperature: 0.11, max_tokens: 456 });
  });
});
