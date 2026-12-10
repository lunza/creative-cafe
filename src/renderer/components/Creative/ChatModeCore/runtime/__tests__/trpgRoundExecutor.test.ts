/**
 * `TrpgRoundExecutor` 单测：申报 / 裁决 / 发布 / 泄漏审计 / 降级 / 不可变 / effects。
 *
 * Spec: redesign-trpg-optimal-architecture / 二、2.2 单轮数据流、十一 异常降级矩阵。
 * 全部使用 fake LlmPort，不真实调用模型。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CharacterStateDef } from '../../../../../../shared/characterState/types';
import type {
  ChatMessageEnvelope,
  ChatSessionV3,
} from '../../../../../../shared/types/chatMode.types';
import { createDefaultTrpgConfigV3 } from '../../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../../shared/types/groupChat.types';
import type { LlmGenerateRequest, LlmGenerateResult, LlmPort } from '../../ports/llmPort';
import type { LoreEntry, LorePort, LoreQuery } from '../../ports/lorePort';
import type { StatePort } from '../../ports/statePort';
import type { JudgeTurnResult } from '../../orchestrator/sessionOrchestrator';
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

/** 构造最小状态定义。 */
function makeStateDef(key: string): CharacterStateDef {
  return { key, label: key, defaultValue: 0, isBuiltin: false, stages: [], min: -100, max: 100 };
}

/** 构造席位（测试只需最小字段集）。 */
function makeRole(
  id: string,
  options: { kind?: 'player' | 'judge'; enabled?: boolean } = {},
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
    stateDefs: [makeStateDef('affinity')],
    memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
    knowledgeBaseIds: [],
    kind: options.kind ?? 'player',
  };
}

/** 构造一条消息信封。 */
function makeMessage(
  id: string,
  authorId: string,
  overrides: Partial<ChatMessageEnvelope> = {},
): ChatMessageEnvelope {
  return {
    id,
    sessionId: 'session-1',
    roundIndex: ROUND_INDEX,
    phase: 'declaration',
    authorId,
    kind: 'declare',
    visibility: 'public',
    content: `${id} 的内容`,
    createdAt: NOW,
    ...overrides,
  };
}

/** 构造 v3 跑团会话：甲、乙两名玩家 + 法官。 */
function makeSession(
  options: {
    /** 申报可见性（缺省沿用 createDefaultTrpgConfigV3 的 'judge'） */
    declarationVisibility?: 'judge' | 'public';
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
    cast: [makeRole(ROLE_A), makeRole(ROLE_B), makeRole(ROLE_JUDGE, { kind: 'judge' })],
    config: { trpg },
    messages: [makeMessage('m-public', ROLE_B, { content: '我守在门口。' })],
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

/** 全合法的法官裁决。 */
function validReport(): Record<string, unknown> {
  return {
    narration: ['甲推开门，走廊尽头传来脚步声。'],
    rulings: [
      {
        roleId: ROLE_A,
        actionId: 'act-1',
        outcome: 'success',
        summary: '成功推门',
        effects: [{ key: 'affinity', delta: 3 }],
      },
    ],
    directed: [{ to: [ROLE_B], content: '你听到门后有人低语。' }],
    hidden: ['门后藏着线人。'],
    nextPhase: 'next_round',
    roundBrief: '甲推开了门。',
  };
}

/** 用 fake generate 构造 LlmPort。 */
function makeLlm(
  generate: (request: LlmGenerateRequest) => Promise<LlmGenerateResult>,
): LlmPort {
  return { generate, stream: (request) => generate(request) };
}

/** 未中止信号。 */
function liveSignal(): AbortSignal {
  return new AbortController().signal;
}

/** 无副作用的占位 LLM（publish/closeRound 不使用）。 */
function unusedLlm(): LlmPort {
  return makeLlm(async () => ({ content: '' }));
}

describe('runRoleTurn', () => {
  it('正常返回 content / tokens，并带 system 人设与可见历史', async () => {
    const requests: LlmGenerateRequest[] = [];
    const generate = vi.fn(async (request: LlmGenerateRequest) => {
      requests.push(request);
      return { content: '我拔剑冲上前。', tokens: 88 };
    });
    const executor = new TrpgRoundExecutor({ llm: makeLlm(generate), now: () => NOW });

    const result = await executor.runRoleTurn({
      session: makeSession(),
      roleId: ROLE_A,
      roundIndex: ROUND_INDEX,
      signal: liveSignal(),
    });

    expect(result).toEqual({ roleId: ROLE_A, content: '我拔剑冲上前。', tokens: 88 });
    const request = requests[0];
    if (!request) throw new Error('未捕获 LLM 请求');
    expect(request.messages[0].role).toBe('system');
    expect(request.messages[0].content).toContain('甲');
    expect(request.messages.map((message) => message.content).join('\n')).toContain('我守在门口。');
  });

  it('LLM 抛错时返回 absent，不抛异常', async () => {
    // [2026-11-09] 失败现在会打 warn 日志，测试里静音以免污染输出
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => {
        throw new Error('模型不可用');
      }),
      now: () => NOW,
    });

    const result = await executor.runRoleTurn({
      session: makeSession(),
      roleId: ROLE_A,
      roundIndex: ROUND_INDEX,
      signal: liveSignal(),
    });

    // 断言「缺席」语义与具体文案，不锁死 absentReason 全字段
    expect(result).toMatchObject({ roleId: ROLE_A, content: '', absent: true });
    expect(result.absentReason).toContain('模型不可用');
  });

  // [2026-11-09] 回归：本地引擎未启动时申报异常曾被 `catch {}` 静默吞掉，
  // 真实会话里只剩「本轮裁决暂缺，申报已保留。」（取证见 trpgRoundExecutor.ts 常量注释）。
  it('LLM 抛错时带回 absentReason（保留真实错误文案）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => {
        throw new Error('fetch failed');
      }),
      now: () => NOW,
    });

    const result = await executor.runRoleTurn({
      session: makeSession(),
      roleId: ROLE_A,
      roundIndex: ROUND_INDEX,
      signal: liveSignal(),
    });

    expect(result.absent).toBe(true);
    expect(result.absentReason).toContain('fetch failed');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('模型返回空内容 → absent 且 absentReason=empty', async () => {
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => ({ content: '   ', tokens: 5 })),
      now: () => NOW,
    });

    const result = await executor.runRoleTurn({
      session: makeSession(),
      roleId: ROLE_A,
      roundIndex: ROUND_INDEX,
      signal: liveSignal(),
    });

    expect(result).toMatchObject({ roleId: ROLE_A, content: '', absent: true, absentReason: 'empty' });
  });

  it('信号已中止 → absent 且 absentReason=aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const executor = new TrpgRoundExecutor({ llm: unusedLlm(), now: () => NOW });

    const result = await executor.runRoleTurn({
      session: makeSession(),
      roleId: ROLE_A,
      roundIndex: ROUND_INDEX,
      signal: controller.signal,
    });

    expect(result).toMatchObject({ absent: true, absentReason: 'aborted' });
  });
});

describe('runJudgeTurn', () => {
  it('合法 JSON → degraded=false，且发送一条 judge_attempt', async () => {
    const raw = JSON.stringify(validReport());
    const requests: LlmGenerateRequest[] = [];
    const generate = vi.fn(async (request: LlmGenerateRequest) => {
      requests.push(request);
      return { content: raw, tokens: 42 };
    });
    const events: AuditSinkEvent[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(generate),
      now: () => NOW,
      onAuditEvent: (event) => events.push(event),
    });

    const result = await executor.runJudgeTurn({
      session: makeSession(),
      roundIndex: ROUND_INDEX,
      declarations: [{ roleId: ROLE_A, content: '我推门进去' }],
      signal: liveSignal(),
    });

    expect(result.raw).toBe(raw);
    expect(result.tokens).toBe(42);
    expect(result.degraded).toBe(false);
    expect(result.empty).toBe(false);
    expect(events.filter((event) => event.type === 'judge_attempt')).toHaveLength(1);
    const request = requests[0];
    if (!request) throw new Error('未捕获法官请求');
    expect(request.messages.map((message) => message.content).join('\n')).toContain('我推门进去');
  });

  it('非 JSON → degraded=true / empty=true', async () => {
    const events: AuditSinkEvent[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => ({ content: '抱歉，我无法给出裁决。' })),
      now: () => NOW,
      onAuditEvent: (event) => events.push(event),
    });

    const result = await executor.runJudgeTurn({
      session: makeSession(),
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });

    expect(result.degraded).toBe(true);
    expect(result.empty).toBe(true);
    expect(events.filter((event) => event.type === 'judge_attempt')).toHaveLength(1);
  });

  it('roleId 非法 → degraded=true，且仍发 judge_attempt', async () => {
    const raw = JSON.stringify({
      rulings: [{ roleId: 'ghost-role', outcome: 'success', summary: '不存在的人行动', effects: [] }],
    });
    const events: AuditSinkEvent[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => ({ content: raw })),
      now: () => NOW,
      onAuditEvent: (event) => events.push(event),
    });

    const result = await executor.runJudgeTurn({
      session: makeSession(),
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });

    expect(result.degraded).toBe(true);
    expect(events.filter((event) => event.type === 'judge_attempt')).toHaveLength(1);
  });
});

describe('publish', () => {
  it('合法裁决 → 按 kind/visibility 追加消息并累计 runtime', async () => {
    const session = makeSession();
    const effects: Array<{ roleId: string; key: string; delta: number }> = [];
    const executor = new TrpgRoundExecutor({
      llm: unusedLlm(),
      now: () => NOW,
      onEffects: (items) => effects.push(...items),
    });
    const judge: JudgeTurnResult = { raw: JSON.stringify(validReport()), tokens: 50 };

    const next = await executor.publish({ session, roundIndex: ROUND_INDEX, judge, declarations: [] });
    const added = next.messages.slice(session.messages.length);

    expect(added.map((message) => message.kind)).toEqual(
      expect.arrayContaining(['narration', 'directed', 'hidden', 'ruling', 'brief']),
    );
    expect(added.find((message) => message.kind === 'hidden')?.visibility).toBe('judge');
    expect(added.find((message) => message.kind === 'directed')?.visibility).toBe('directed');
    expect(next.runtime.phase).toBe('PUBLISHING');
    expect(next.runtime.roundIndex).toBe(ROUND_INDEX);
    // [2026-11-10] 调用计数 / token 的唯一真源是编排层（pendingLlmCalls + correctRuntimeCounters）；
    // 执行器不再自行 +1，否则同一轮会被记两遍（实测 3 轮 10 次请求被记成 18）。
    expect(next.runtime.totalLlmCalls).toBe(session.runtime.totalLlmCalls);
    expect(next.runtime.totalTokens).toBe(session.runtime.totalTokens);
    expect(effects).toEqual([{ roleId: ROLE_A, key: 'affinity', delta: 3 }]);
  });

  it('[2026-11-10] 法官旁白替角色写台词 → 剥离为占位说明并记 degraded', async () => {
    const session = makeSession();
    const events: AuditSinkEvent[] = [];
    const executor = new TrpgRoundExecutor({
      llm: unusedLlm(),
      now: () => NOW,
      onAuditEvent: (event) => events.push(event),
    });

    const judge: JudgeTurnResult = {
      raw: JSON.stringify({
        ...validReport(),
        // 法官替「甲」写台词（角色侧早就有这道闸门，法官侧此前没有）
        narration: ['甲：「我这就去开门」，走廊尽头传来脚步声。'],
      }),
    };

    const next = await executor.publish({
      session,
      roundIndex: ROUND_INDEX,
      judge,
      declarations: [],
    });

    const narration = next.messages.find(
      (message) => message.authorId === 'judge' && message.kind === 'narration',
    );
    expect(narration?.content).toContain('（此处已移除替「甲」代写的台词）');
    expect(narration?.content).not.toContain('我这就去开门');
    expect(narration?.content).toContain('走廊尽头传来脚步声');
    expect(
      events.some((event) => event.type === 'degraded' && (event.detail ?? '').includes('代写了')),
    ).toBe(true);
  });

  it('跑团发布 → 角色申报以本人身份公开写入，且排在法官产物之前', async () => {
    const session = makeSession();
    const executor = new TrpgRoundExecutor({ llm: unusedLlm(), now: () => NOW });

    const next = await executor.publish({
      session,
      roundIndex: ROUND_INDEX,
      judge: { raw: JSON.stringify(validReport()) },
      declarations: [
        { roleId: ROLE_A, content: '我推开门。' },
        { roleId: ROLE_B, content: '   ' },
        { roleId: ROLE_JUDGE, content: '不该出现', absent: true },
      ],
    });
    const added = next.messages.slice(session.messages.length);

    expect(added[0]).toMatchObject({
      id: `${ROUND_INDEX}:declare:${ROLE_A}`,
      authorId: ROLE_A,
      kind: 'declare',
      // [2026-11-10] 缺省配置（defaultDeclarationVisibility='judge'）下申报为 private：
      // 作者本人 + 法官可见，其他角色不可见（旧实现硬编码 public，配置完全不生效）
      visibility: 'private',
      phase: 'declaration',
      content: '我推开门。',
    });
    // 空内容与被跳过的角色不生成申报消息
    expect(added.filter((message) => message.kind === 'declare')).toHaveLength(1);
    // 角色申报在前，法官产物在后
    expect(added.findIndex((message) => message.kind === 'narration')).toBeGreaterThan(0);
  });

  it('跑团裁决不可用 → 角色申报仍保留，旁白追加在申报之后', async () => {
    const session = makeSession();
    const executor = new TrpgRoundExecutor({ llm: unusedLlm(), now: () => NOW });

    const next = await executor.publish({
      session,
      roundIndex: ROUND_INDEX,
      judge: { raw: '不是 JSON' },
      declarations: [{ roleId: ROLE_A, content: '我先观察四周。' }],
    });
    const added = next.messages.slice(session.messages.length);

    expect(added).toHaveLength(2);
    // [2026-11-10] 缺省配置下申报为 private（作者 + 法官），不再是硬编码 public
    expect(added[0]).toMatchObject({ authorId: ROLE_A, kind: 'declare', visibility: 'private' });
    expect(added[1]).toMatchObject({ authorId: 'judge', kind: 'narration', visibility: 'public' });
  });

  // [2026-11-09] 回归：角色申报与法官调用同时失败时，旧实现只写一句
  // 「本轮裁决暂缺，申报已保留。」——与事实矛盾且看不到是谁没发言。
  it('角色与法官均失败 → 每个缺席角色留公开占位，且不谎称「申报已保留」', async () => {
    const session = makeSession();
    const events: AuditSinkEvent[] = [];
    const executor = new TrpgRoundExecutor({
      llm: unusedLlm(),
      now: () => NOW,
      onAuditEvent: (event) => events.push(event),
    });

    const next = await executor.publish({
      session,
      roundIndex: ROUND_INDEX,
      judge: { raw: '' },
      declarations: [
        { roleId: ROLE_A, content: '', absent: true, absentReason: 'fetch failed' },
        { roleId: ROLE_B, content: '', absent: true, absentReason: 'aborted' },
      ],
    });
    const added = next.messages.slice(session.messages.length);

    // 两个角色各一条占地，作者是角色本人、公开可见
    const notices = added.filter((message) => message.id.startsWith(`${ROUND_INDEX}:absent:`));
    expect(notices).toHaveLength(2);
    expect(notices.map((message) => message.authorId)).toEqual([ROLE_A, ROLE_B]);
    // [2026-11-10] 缺席占位跟随会话的申报可见性（缺省 private），不再是硬编码 public
    expect(notices[0]).toMatchObject({ kind: 'narration', visibility: 'private' });
    expect(notices[0].content).toContain('未能形成申报');

    // 法官旁白不再声称申报已保留
    const judgeMessage = added[added.length - 1];
    expect(judgeMessage.authorId).toBe('judge');
    expect(judgeMessage.content).not.toContain('申报已保留');
    expect(judgeMessage.content).toContain('角色申报与法官调用均未成功');

    // 缺席原因逐条进审计，便于排障
    const absentEvents = events.filter((event) => event.detail?.includes('角色缺申报'));
    expect(absentEvents).toHaveLength(2);
    expect(absentEvents[0].detail).toContain('fetch failed');
  });

  it('有角色申报但法官失败 → 仍用「申报已保留」文案', async () => {
    const session = makeSession();
    const executor = new TrpgRoundExecutor({ llm: unusedLlm(), now: () => NOW });

    const next = await executor.publish({
      session,
      roundIndex: ROUND_INDEX,
      judge: { raw: '' },
      declarations: [
        { roleId: ROLE_A, content: '我先观察四周。' },
        { roleId: ROLE_B, content: '', absent: true, absentReason: 'aborted' },
      ],
    });
    const added = next.messages.slice(session.messages.length);
    const judgeMessage = added[added.length - 1];

    expect(judgeMessage.content).toBe('本轮裁决暂缺，申报已保留。');
    // 缺席角色仍留下占位，有申报角色正常写入 declare
    expect(added.filter((message) => message.kind === 'declare')).toHaveLength(1);
    expect(added.filter((message) => message.id.startsWith(`${ROUND_INDEX}:absent:`))).toHaveLength(1);
  });

  it('公开旁白包含 hidden 原句 → 改为公开占位、标 leakSuspected 并逐条发事件', async () => {
    const session = makeSession();
    const events: AuditSinkEvent[] = [];
    const executor = new TrpgRoundExecutor({
      llm: unusedLlm(),
      now: () => NOW,
      onAuditEvent: (event) => events.push(event),
    });
    const report = validReport();
    report.narration = ['门后藏着线人。'];
    report.hidden = ['门后藏着线人。'];
    const judge: JudgeTurnResult = { raw: JSON.stringify(report) };

    const next = await executor.publish({ session, roundIndex: ROUND_INDEX, judge, declarations: [] });
    const narration = next.messages.find((message) => message.id === `${ROUND_INDEX}:narration:0`);

    // [2026-11-10] 不再整条降级（消息会从时间线消失），改为保留消息位 + 公开占位
    expect(narration?.visibility).toBe('public');
    expect(narration?.content).toBe('（该段公开信息涉及隐秘行动，已隐藏）');
    expect(narration?.audit?.leakSuspected).toBe(true);
    expect(events.filter((event) => event.type === 'leak_suspected').length).toBeGreaterThan(0);
  });

  it('裁决不可用 → 追加公开旁白「本轮裁决暂缺，申报已保留。」并记录 degraded', async () => {
    const session = makeSession();
    const events: AuditSinkEvent[] = [];
    const executor = new TrpgRoundExecutor({
      llm: unusedLlm(),
      now: () => NOW,
      onAuditEvent: (event) => events.push(event),
    });

    const next = await executor.publish({
      session,
      roundIndex: ROUND_INDEX,
      judge: { raw: '不是 JSON' },
      // [2026-11-09] 该文案的前提是「本轮有申报」，故本用例必须带一条真实申报
      declarations: [{ roleId: ROLE_A, content: '我上前推门。' }],
    });
    const added = next.messages[next.messages.length - 1];

    expect(added.kind).toBe('narration');
    expect(added.visibility).toBe('public');
    expect(added.content).toBe('本轮裁决暂缺，申报已保留。');
    expect(next.runtime.phase).toBe(session.runtime.phase);
    expect(events.some((event) => event.type === 'degraded')).toBe(true);
  });

  it('不可变：不修改传入 session', async () => {
    const session = makeSession();
    const beforeLength = session.messages.length;
    const beforeUpdatedAt = session.updatedAt;
    const executor = new TrpgRoundExecutor({ llm: unusedLlm(), now: () => NOW });

    await executor.publish({
      session,
      roundIndex: ROUND_INDEX,
      judge: { raw: JSON.stringify(validReport()), tokens: 1 },
      declarations: [],
    });

    expect(session.messages).toHaveLength(beforeLength);
    expect(session.updatedAt).toBe(beforeUpdatedAt);
  });
});

describe('closeRound / openRound', () => {
  // [2026-11-09] 整局上限改由 `config.trpg.totalRounds` 决定，`null` 表示不限
  // （用户按 30 天设定跑团时，旧的 budget.maxRounds=3 会把一局误判为「打完 3 轮就结束」）。
  it('达到整局上限返回 ended=true 且 phase=ENDED', async () => {
    const executor = new TrpgRoundExecutor({ llm: unusedLlm(), now: () => NOW });
    const limited = makeSession();
    if (!limited.config.trpg) throw new Error('缺少 trpg 配置');
    limited.config.trpg.totalRounds = 3;

    const ended = await executor.closeRound({ session: limited, roundIndex: 3 });
    expect(ended.ended).toBe(true);
    expect(ended.session.runtime.phase).toBe('ENDED');

    const ongoing = await executor.closeRound({ session: limited, roundIndex: 2 });
    expect(ongoing.ended).toBe(false);
    expect(ongoing.session.runtime.phase).toBe('ROUND_CLOSE');
  });

  it('整局上限为 null（不限）时不在第 3 轮结束', async () => {
    const executor = new TrpgRoundExecutor({ llm: unusedLlm(), now: () => NOW });
    const unlimited = makeSession();
    if (!unlimited.config.trpg) throw new Error('缺少 trpg 配置');
    unlimited.config.trpg.totalRounds = null;

    const result = await executor.closeRound({ session: unlimited, roundIndex: 3 });
    expect(result.ended).toBe(false);
    expect(result.session.runtime.phase).toBe('ROUND_CLOSE');
  });

  it('openRound 原样返回会话', async () => {
    const executor = new TrpgRoundExecutor({ llm: unusedLlm(), now: () => NOW });
    const session = makeSession();

    const next = await executor.openRound({ session, roundIndex: ROUND_INDEX, signal: liveSignal() });
    expect(next).toBe(session);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('L1 修复重试 / judgeAttempts（6.2.1 / 6.2.2）', () => {
  it('首次校验失败 → 用修复提示再调一次，最终采用第二次结果并记录两次尝试', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);

    const invalid = JSON.stringify({
      rulings: [{ roleId: 'ghost-role', outcome: 'success', summary: '不存在的人行动', effects: [] }],
    });
    const valid = JSON.stringify(validReport());
    const responses = [invalid, valid];
    const requests: LlmGenerateRequest[] = [];
    const generate = vi.fn(async (request: LlmGenerateRequest) => {
      requests.push(request);
      return { content: responses.shift() ?? '', tokens: 7 };
    });
    const executor = new TrpgRoundExecutor({ llm: makeLlm(generate), now: () => NOW });

    const session = makeSession();
    const result = await executor.runJudgeTurn({
      session,
      roundIndex: ROUND_INDEX,
      declarations: [{ roleId: ROLE_A, content: '我推门进去' }],
      signal: liveSignal(),
    });

    expect(generate).toHaveBeenCalledTimes(2);
    expect(result.raw).toBe(valid);
    expect(result.degraded).toBe(false);
    expect(result.empty).toBe(false);
    // 第二次请求包含回灌的修复提示
    const repairText = requests[1].messages.map((message) => message.content).join('\n');
    expect(repairText).toContain('未通过格式校验');

    const next = await executor.publish({
      session,
      roundIndex: ROUND_INDEX,
      judge: result,
      declarations: [],
    });
    const attempts = next.runtime.judgeAttempts ?? [];
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toMatchObject({ roundIndex: ROUND_INDEX, attempt: 1, ok: false, degraded: true });
    expect(attempts[0].errorCodes?.length ?? 0).toBeGreaterThan(0);
    expect(attempts[1]).toMatchObject({ roundIndex: ROUND_INDEX, attempt: 2, ok: true, degraded: false });
  });

  it('两次都失败 → 调用 2 次后走 L3，并保留两条失败尝试', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);

    const generate = vi.fn(async () => ({ content: '抱歉，我无法给出裁决。' }));
    const executor = new TrpgRoundExecutor({ llm: makeLlm(generate), now: () => NOW });

    const session = makeSession();
    const result = await executor.runJudgeTurn({
      session,
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });

    expect(generate).toHaveBeenCalledTimes(2);
    expect(result.empty).toBe(true);
    expect(result.degraded).toBe(true);

    const next = await executor.publish({
      session,
      roundIndex: ROUND_INDEX,
      judge: result,
      declarations: [],
    });
    const added = next.messages[next.messages.length - 1];
    // [2026-11-09] 本轮无任何申报，不能再说「申报已保留」
    expect(added.content).toContain('角色申报与法官调用均未成功');

    const attempts = next.runtime.judgeAttempts ?? [];
    expect(attempts).toHaveLength(2);
    expect(attempts.every((attempt) => attempt.ok === false)).toBe(true);
    expect(attempts[0].errorCodes?.[0]).toContain('parse:');
  });
});

describe('法官世界书注入（6.2.3）', () => {
  it('注入 constant 与命中条目，位置在场景之后、申报之前', async () => {
    const entries: LoreEntry[] = [
      { id: 'constant-1', content: '常驻设定：王国位于北境。' },
      { id: 'hit-1', content: '命中设定：推门会触发机关。' },
    ];
    const collectForJudge = vi.fn(async (_query: LoreQuery) => entries);
    const lore: LorePort = { collectForRole: async () => [], collectForJudge };

    const requests: LlmGenerateRequest[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async (request) => {
        requests.push(request);
        return { content: JSON.stringify(validReport()), tokens: 3 };
      }),
      lore,
      now: () => NOW,
    });

    const result = await executor.runJudgeTurn({
      session: makeSession(),
      roundIndex: ROUND_INDEX,
      declarations: [{ roleId: ROLE_A, content: '我推门进去' }],
      signal: liveSignal(),
    });

    expect(result.empty).toBe(false);
    expect(collectForJudge).toHaveBeenCalledTimes(1);
    const query = collectForJudge.mock.calls[0][0] as { visibleText: string };
    expect(query.visibleText).toContain('我守在门口。');

    const text = requests[0].messages.map((message) => message.content).join('\n');
    const sceneIndex = text.indexOf('我守在门口。');
    const constantIndex = text.indexOf('常驻设定：王国位于北境。');
    const hitIndex = text.indexOf('命中设定：推门会触发机关。');
    const declarationIndex = text.indexOf('我推门进去');

    expect(sceneIndex).toBeGreaterThanOrEqual(0);
    expect(constantIndex).toBeGreaterThan(sceneIndex);
    expect(hitIndex).toBeGreaterThan(constantIndex);
    expect(declarationIndex).toBeGreaterThan(hitIndex);
  });

  it('检索失败只告警并跳过世界书块，裁决照常产出', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const lore: LorePort = {
      collectForRole: async () => [],
      collectForJudge: async () => {
        throw new Error('索引不可用');
      },
    };

    const requests: LlmGenerateRequest[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async (request) => {
        requests.push(request);
        return { content: JSON.stringify(validReport()), tokens: 3 };
      }),
      lore,
      now: () => NOW,
    });

    const result = await executor.runJudgeTurn({
      session: makeSession(),
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });

    expect(result.empty).toBe(false);
    expect(warn).toHaveBeenCalledWith('[ChatMode][lore] 法官检索失败，跳过世界书块');
    expect(requests[0].messages.map((message) => message.content).join('\n')).not.toContain('世界书');
  });
});

describe('法官裁决预览回传（6.2.5）', () => {
  it('校验通过后回传预览条目（含 L2 部分采纳）', async () => {
    const previews: Array<Array<{ id: string; kind: string; visibility: string }>> = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => ({ content: JSON.stringify(validReport()) })),
      now: () => NOW,
      onJudgePreview: (preview) => previews.push(preview.map((item) => ({ ...item }))),
    });

    await executor.runJudgeTurn({
      session: makeSession(),
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });

    expect(previews).toHaveLength(1);
    expect(previews[0].map((item) => item.kind)).toEqual([
      'narration',
      'directed',
      'hidden',
      'ruling',
      'brief',
    ]);
    expect(previews[0].find((item) => item.kind === 'ruling')?.visibility).toBe('public');
  });
});

describe('状态值接入校验器（B-1 回归：call site 真的传了 stateValues）', () => {
  it('发布阶段的 effects 按 stateValues 夹紧，而不是只靠 ±100 上限', async () => {
    // 角色当前 affinity = 98，法官写 delta 50：98 + 50 = 148 → 夹到 max=100 → 实际 delta = 2
    const report = validReport();
    (report.rulings as Array<{ effects: Array<{ key: string; delta: number }> }>)[0].effects = [
      { key: 'affinity', delta: 50 },
    ];
    const applied: Array<{ roleId: string; key: string; delta: number }> = [];
    const state: StatePort = {
      read: async () => ({ affinity: 98 }),
      readMany: async () => ({}),
      apply: async () => ({ applied: 0, rejected: [], committed: true }),
    };
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async () => ({ content: JSON.stringify(report) })),
      state,
      now: () => NOW,
      onEffects: (effects) => applied.push(...effects),
    });

    const judge = await executor.runJudgeTurn({
      session: makeSession(),
      roundIndex: ROUND_INDEX,
      declarations: [],
      signal: liveSignal(),
    });
    await executor.publish({
      session: makeSession(),
      roundIndex: ROUND_INDEX,
      judge,
      declarations: [],
    });

    expect(applied).toEqual([{ roleId: ROLE_A, key: 'affinity', delta: 2 }]);
  });
});
