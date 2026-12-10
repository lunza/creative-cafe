/**
 * `TrpgRoundExecutor` 阶段 4 单测：状态 / 世界书 / 记忆注入、剧本节流、
 * 非跑团发布、提示词同源、法官跳过、状态读取降级。
 *
 * Spec: redesign-trpg-optimal-architecture / 阶段 4
 * 依据：`spec.md` 三「三视图 / 信息隔离」、十「性能指标与预算」、十一「异常降级矩阵」。
 * 全部使用 fake LlmPort / ports，不真实调用模型、不做 IPC。
 */
import { describe, expect, it, vi } from 'vitest';
import type { CharacterStateDef } from '../../../../../../shared/characterState/types';
import type {
  ChatMessageEnvelope,
  ChatSessionV3,
} from '../../../../../../shared/types/chatMode.types';
import { createDefaultTrpgConfigV3 } from '../../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../../shared/types/groupChat.types';
import type { LoreEntry, LorePort } from '../../ports/lorePort';
import type { LlmGenerateRequest, LlmGenerateResult, LlmPort } from '../../ports/llmPort';
import type { MemoryHit, MemoryPort } from '../../ports/memoryPort';
import type { StatePort } from '../../ports/statePort';
import { buildRolePromptText, TrpgRoundExecutor } from '../trpgRoundExecutor';
import type { AuditSinkEvent } from '../trpgRoundExecutor';

const ROLE_A = 'role-a';
const ROLE_B = 'role-b';
const ROLE_JUDGE = 'role-judge';
const NOW = 1_700_000_000_000;

const ROLE_NAMES: Record<string, string> = {
  [ROLE_A]: '甲',
  [ROLE_B]: '乙',
  [ROLE_JUDGE]: '主持人',
};

/** 最小状态定义。 */
function makeStateDef(key: string): CharacterStateDef {
  return { key, label: key, defaultValue: 0, isBuiltin: false, stages: [], min: -100, max: 100 };
}

/** 构造席位（测试只需最小字段集）。 */
function makeRole(
  id: string,
  options: { kind?: 'player' | 'judge'; systemPrompt?: string } = {},
): GroupChatRole {
  return {
    id,
    characterCardId: `card-${id}`,
    characterCardName: ROLE_NAMES[id] ?? id,
    displayName: ROLE_NAMES[id] ?? id,
    color: '#000000',
    enabled: true,
    order: 0,
    params: {},
    system_prompt: options.systemPrompt,
    stateDefs: [makeStateDef('affinity')],
    memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
    knowledgeBaseIds: [],
    kind: options.kind ?? 'player',
  };
}

/** 构造消息信封。 */
function makeMessage(id: string, authorId: string, content: string): ChatMessageEnvelope {
  return {
    id,
    sessionId: 'session-1',
    roundIndex: 1,
    phase: 'publication',
    authorId,
    kind: 'speak',
    visibility: 'public',
    content,
    createdAt: NOW,
  };
}

/** 构造 v3 跑团会话（含场景大纲）。 */
function makeTrpgSession(): ChatSessionV3 {
  const trpg = createDefaultTrpgConfigV3('主持人');
  trpg.judgeRoleId = ROLE_JUDGE;

  return {
    schemaVersion: 3,
    id: 'session-1',
    title: '测试会话',
    mode: 'trpg',
    cast: [makeRole(ROLE_A, { systemPrompt: '设定P1' }), makeRole(ROLE_B), makeRole(ROLE_JUDGE, { kind: 'judge' })],
    config: { trpg },
    messages: [makeMessage('m-public', ROLE_B, '历史标记：我守在门口。')],
    runtime: {
      status: 'running',
      roundIndex: 1,
      phase: 'DECLARING',
      totalLlmCalls: 0,
      totalTokens: 0,
    },
    outline: {
      enabled: true,
      nodes: [{ id: 'n1', title: '场景标记', goal: '目标G', status: 'active' }],
      currentNodeId: 'n1',
      updatedAt: NOW,
    },
    createdAt: NOW,
    updatedAt: NOW,
  };
}

/** 构造 v3 剧本会话（含 3 个大纲节点）。 */
function makeScriptSession(roundIndex: number): ChatSessionV3 {
  return {
    schemaVersion: 3,
    id: 'session-script',
    title: '剧本会话',
    mode: 'script',
    cast: [makeRole(ROLE_A), makeRole(ROLE_B)],
    config: { script: { enabled: true, sceneInjectionEveryRounds: 3 } },
    messages: [],
    runtime: {
      status: 'running',
      roundIndex,
      phase: 'DECLARING',
      totalLlmCalls: 0,
      totalTokens: 0,
    },
    outline: {
      enabled: true,
      nodes: [
        { id: 'n1', title: '场景标记', goal: '目标G', status: 'active' },
        { id: 'n2', title: '第二幕', goal: '目标2', status: 'pending' },
        { id: 'n3', title: '第三幕', goal: '目标3', status: 'pending' },
      ],
      currentNodeId: 'n1',
      updatedAt: NOW,
    },
    createdAt: NOW,
    updatedAt: NOW,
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

/** 无副作用占位 LLM。 */
function unusedLlm(): LlmPort {
  return makeLlm(async () => ({ content: '' }));
}

/** fake 状态端口（只实现 read）。 */
function makeStatePort(values: Record<string, number>): StatePort {
  return {
    read: async () => values,
    readMany: async () => ({}),
    apply: async () => ({ applied: 0, rejected: [], committed: true }),
  };
}

/** fake 世界书端口。 */
function makeLorePort(entries: LoreEntry[]): LorePort {
  return {
    collectForRole: async () => entries,
    collectForJudge: async () => entries,
  };
}

/** fake 记忆端口。 */
function makeMemoryPort(hits: MemoryHit[]): MemoryPort {
  return {
    search: async () => hits,
  };
}

/** 取出 fake LLM 请求里的 user 段文本。 */
function userContentOf(request: LlmGenerateRequest): string {
  return request.messages.find((message) => message.role === 'user')?.content ?? '';
}

describe('上下文注入与提示词同源（阶段 4）', () => {
  it('注入 lore / memory 后块顺序为 persona → scene → lore → memory → history', async () => {
    const requests: LlmGenerateRequest[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async (request) => {
        requests.push(request);
        return { content: '我拔剑。', tokens: 10 };
      }),
      state: makeStatePort({ affinity: 5 }),
      lore: makeLorePort([{ id: 'l1', content: '世界书标记' }]),
      memory: makeMemoryPort([{ id: 'm1', content: '记忆标记', score: 0.9 }]),
      now: () => NOW,
    });

    await executor.runRoleTurn({
      session: makeTrpgSession(),
      roleId: ROLE_A,
      roundIndex: 1,
      signal: liveSignal(),
    });

    const userText = userContentOf(requests[0]);
    const order = ['设定P1', '场景标记', '世界书标记', '记忆标记', '历史标记'].map((marker) =>
      userText.indexOf(marker)
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('buildRolePromptText 与 runRoleTurn 实际送给 LLM 的 user 文本一致', async () => {
    const stateValues = { affinity: 5 };
    const lore: LoreEntry[] = [{ id: 'l1', content: '世界书标记' }];
    const memory: MemoryHit[] = [{ id: 'm1', content: '记忆标记', score: 0.9 }];
    const requests: LlmGenerateRequest[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async (request) => {
        requests.push(request);
        return { content: '好。', tokens: 1 };
      }),
      state: makeStatePort(stateValues),
      lore: makeLorePort(lore),
      memory: makeMemoryPort(memory),
      now: () => NOW,
    });
    const session = makeTrpgSession();

    await executor.runRoleTurn({ session, roleId: ROLE_A, roundIndex: 1, signal: liveSignal() });

    expect(userContentOf(requests[0])).toBe(
      buildRolePromptText({ session, roleId: ROLE_A, stateValues, lore, memory })
    );
  });
});

describe('剧本场景节流（阶段 4）', () => {
  it('第 2 轮不注入场景、第 3 轮注入', () => {
    const session = makeScriptSession(2);
    const round2 = buildRolePromptText({ session, roleId: ROLE_A });
    expect(round2).not.toContain('场景标记');

    const round3 = buildRolePromptText({
      session: { ...session, runtime: { ...session.runtime, roundIndex: 3 } },
      roleId: ROLE_A,
    });
    expect(round3).toContain('场景标记');
  });

  it('第 1 轮必注入场景', () => {
    const session = makeScriptSession(1);
    expect(buildRolePromptText({ session, roleId: ROLE_A })).toContain('场景标记');
  });
});

describe('非跑团发布（阶段 4）', () => {
  it('script 模式按顺序发布角色 speak 消息，且不产生「裁决暂缺」', async () => {
    const session = makeScriptSession(2);
    const executor = new TrpgRoundExecutor({ llm: unusedLlm(), now: () => NOW });

    const next = await executor.publish({
      session,
      roundIndex: 2,
      judge: { raw: '' },
      declarations: [
        { roleId: ROLE_A, content: ' 我要出发 ', tokens: 5 },
        { roleId: ROLE_B, content: '   ' },
        { roleId: 'role-absent', content: '略', absent: true },
        { roleId: 'role-c', content: '我也出发', tokens: 7 },
      ],
    });

    const added = next.messages.slice(session.messages.length);
    expect(added.map((message) => message.id)).toEqual(['2:speak:role-a', '2:speak:role-c']);
    expect(added.every((message) => message.kind === 'speak')).toBe(true);
    expect(added.every((message) => message.visibility === 'public')).toBe(true);
    expect(added.every((message) => message.phase === 'publication')).toBe(true);
    expect(added.map((message) => message.causationId)).toEqual([
      'round:2:role:role-a',
      'round:2:role:role-c',
    ]);
    expect(added[0].content).toBe('我要出发');
    expect(next.messages.some((message) => message.content.includes('本轮裁决暂缺'))).toBe(false);
    expect(next.runtime.phase).toBe('PUBLISHING');
    expect(next.runtime.roundIndex).toBe(2);
    expect(next.runtime.totalLlmCalls).toBe(session.runtime.totalLlmCalls + 4);
    expect(next.runtime.totalTokens).toBe(session.runtime.totalTokens + 12);
  });
});

describe('非跑团法官跳过（阶段 4）', () => {
  it('script 模式 runJudgeTurn 不调用 LLM、不发审计事件', async () => {
    const generate = vi.fn(async () => ({ content: '不应被调用' }));
    const events: AuditSinkEvent[] = [];
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(generate),
      now: () => NOW,
      onAuditEvent: (event) => events.push(event),
    });

    const result = await executor.runJudgeTurn({
      session: makeScriptSession(2),
      roundIndex: 2,
      declarations: [{ roleId: ROLE_A, content: '前进' }],
      signal: liveSignal(),
    });

    expect(result).toEqual({ raw: '', degraded: false, empty: false });
    expect(generate).not.toHaveBeenCalled();
    expect(events).toHaveLength(0);
  });
});

describe('状态读取降级（阶段 4）', () => {
  it('状态读取失败时按空状态继续且不抛异常', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const requests: LlmGenerateRequest[] = [];
    const failingState: StatePort = {
      read: async () => {
        throw new Error('磁盘不可用');
      },
      readMany: async () => ({}),
      apply: async () => ({ applied: 0, rejected: [], committed: true }),
    };
    const executor = new TrpgRoundExecutor({
      llm: makeLlm(async (request) => {
        requests.push(request);
        return { content: '继续行动', tokens: 3 };
      }),
      state: failingState,
      now: () => NOW,
    });

    const result = await executor.runRoleTurn({
      session: makeTrpgSession(),
      roleId: ROLE_A,
      roundIndex: 1,
      signal: liveSignal(),
    });

    expect(result).toEqual({ roleId: ROLE_A, content: '继续行动', tokens: 3 });
    expect(requests).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      '[ChatMode][state] 读取角色状态失败，按空状态继续:',
      ROLE_A,
      expect.any(Error)
    );
    warn.mockRestore();
  });
});

describe('剧本大纲推进（阶段 4）', () => {
  it('每 N 轮把 active 置 done、下一个 pending 置 active 并更新 currentNodeId', async () => {
    const executor = new TrpgRoundExecutor({ llm: unusedLlm(), now: () => NOW });
    const session = makeScriptSession(3);

    const { session: next } = await executor.closeRound({ session, roundIndex: 3 });
    const nodes = next.outline?.nodes ?? [];

    expect(nodes.find((node) => node.id === 'n1')?.status).toBe('done');
    expect(nodes.find((node) => node.id === 'n2')?.status).toBe('active');
    expect(nodes.find((node) => node.id === 'n3')?.status).toBe('pending');
    expect(next.outline?.currentNodeId).toBe('n2');
  });

  it('非推进轮（roundIndex 未命中间隔）大纲保持不变', async () => {
    const executor = new TrpgRoundExecutor({ llm: unusedLlm(), now: () => NOW });
    const session = makeScriptSession(2);

    const { session: next } = await executor.closeRound({ session, roundIndex: 2 });
    expect(next.outline).toEqual(session.outline);
  });
});
