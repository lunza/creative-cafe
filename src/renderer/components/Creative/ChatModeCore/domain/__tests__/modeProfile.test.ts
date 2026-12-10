import { describe, it, expect } from 'vitest';
import type {
  ChatMode,
  ChatSessionV3,
  MessageVisibility,
  PromptBlock,
  RoundPhase,
} from '../../../../../../shared/types/chatMode.types';
import { getModeProfile, planTurn } from '../modeProfile';

type CastRole = ChatSessionV3['cast'][number];
type Message = ChatSessionV3['messages'][number];

/** 构造席位：默认启用、玩家类型，按需覆盖。 */
function makeRole(id: string, order: number, overrides: Partial<CastRole> = {}): CastRole {
  return {
    id,
    characterCardId: `${id}-card`,
    characterCardName: `${id}-卡`,
    displayName: `${id}展示名`,
    color: '#ffffff',
    enabled: true,
    order,
    params: {},
    stateDefs: [],
    memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
    knowledgeBaseIds: [],
    ...overrides,
  };
}

/** 构造法官席位。 */
function makeJudge(id = 'judge-role'): CastRole {
  return makeRole(id, 99, { kind: 'judge', displayName: '法官' });
}

/** 构造消息。 */
function makeMessage(authorId: string, content: string, overrides: Partial<Message> = {}): Message {
  return {
    id: `m-${authorId}-${content}`,
    sessionId: 's1',
    roundIndex: 1,
    phase: 'free',
    authorId,
    kind: 'speak',
    visibility: 'public',
    content,
    createdAt: 0,
    ...overrides,
  };
}

/** 构造会话。 */
function makeSession(options: {
  mode: ChatMode;
  cast: CastRole[];
  config?: ChatSessionV3['config'];
  messages?: Message[];
  outline?: ChatSessionV3['outline'];
}): ChatSessionV3 {
  const session: ChatSessionV3 = {
    schemaVersion: 3,
    id: 's1',
    title: '测试会话',
    mode: options.mode,
    cast: options.cast,
    config: options.config ?? {},
    messages: options.messages ?? [],
    runtime: { status: 'idle', roundIndex: 0, phase: 'IDLE', totalLlmCalls: 0, totalTokens: 0 },
    createdAt: 0,
    updatedAt: 0,
  };
  if (options.outline) session.outline = options.outline;
  return session;
}

/** 两块玩家 + 一个法官的跑团会话。 */
function trpgSession(overrides: { messages?: Message[] } = {}): ChatSessionV3 {
  return makeSession({
    mode: 'trpg',
    cast: [makeRole('p1', 0), makeJudge(), makeRole('p2', 1)],
    messages: overrides.messages,
  });
}

describe('getModeProfile', () => {
  it('三模式的 id / requiresJudge / phases 正确', () => {
    expect(getModeProfile('trpg').id).toBe('trpg');
    expect(getModeProfile('trpg').requiresJudge).toBe(true);
    expect(getModeProfile('script').requiresJudge).toBe(false);
    expect(getModeProfile('free').requiresJudge).toBe(false);

    const trpgPhases: readonly RoundPhase[] = [
      'IDLE',
      'SETUP',
      'ROUND_OPEN',
      'DECLARING',
      'ADJUDICATING',
      'PUBLISHING',
      'ROUND_CLOSE',
      'ENDED',
      'INTERRUPTED',
      'FAILED',
    ];
    expect(getModeProfile('trpg').phases).toEqual(trpgPhases);
    expect(getModeProfile('script').phases).toEqual([
      'IDLE',
      'ROUND_OPEN',
      'ROUND_CLOSE',
      'ENDED',
      'INTERRUPTED',
      'FAILED',
    ]);
    expect(getModeProfile('free').phases).toEqual(getModeProfile('script').phases);
  });

  it('未知模式抛错而非静默降级为 free', () => {
    expect(() => getModeProfile('bogus' as ChatMode)).toThrow(/未知的会话模式/);
  });
});

describe('buildTurnPlan：调用数与顺序', () => {
  it('trpg = 活跃角色数 + 1，法官恒在最后', () => {
    const plan = planTurn('trpg', { session: trpgSession(), roundIndex: 3 });

    expect(plan.roundIndex).toBe(3);
    expect(plan.calls).toHaveLength(3);
    expect(plan.calls.map((call) => call.kind)).toEqual(['role', 'role', 'judge']);
    expect(plan.calls.map((call) => call.roleId)).toEqual(['p1', 'p2', undefined]);
    expect(plan.calls.map((call) => call.order)).toEqual([0, 1, 2]);
    expect(plan.calls[2].id).toBe('round:3:judge');
  });

  it('trpg 缺席角色不计入调用', () => {
    const plan = planTurn('trpg', {
      session: trpgSession(),
      roundIndex: 1,
      absentRoleIds: ['p2'],
    });

    expect(plan.calls).toHaveLength(2);
    expect(plan.calls.map((call) => call.id)).toEqual(['round:1:role:p1', 'round:1:judge']);
    expect(plan.calls[1].order).toBe(1);
  });

  it('trpg 跳过停用角色与法官席位', () => {
    const session = makeSession({
      mode: 'trpg',
      cast: [makeRole('p1', 0), makeRole('p2', 1, { enabled: false }), makeJudge()],
    });
    const plan = planTurn('trpg', { session, roundIndex: 2 });

    expect(plan.calls.map((call) => call.id)).toEqual(['round:2:role:p1', 'round:2:judge']);
  });

  it('script = 角色数，不追加法官', () => {
    const session = makeSession({
      mode: 'script',
      cast: [makeRole('p1', 0), makeRole('p2', 1), makeJudge()],
    });
    const plan = planTurn('script', { session, roundIndex: 4 });

    expect(plan.calls).toHaveLength(2);
    expect(plan.calls.every((call) => call.kind === 'role')).toBe(true);
    expect(plan.calls.map((call) => call.id)).toEqual(['round:4:role:p1', 'round:4:role:p2']);
  });

  it('free（heuristic）= 1 个调用', () => {
    const session = makeSession({
      mode: 'free',
      cast: [makeRole('p1', 0), makeRole('p2', 1)],
    });
    const plan = planTurn('free', { session, roundIndex: 5 });

    expect(plan.calls).toHaveLength(1);
    expect(plan.calls[0].roleId).toBe('p1');
    expect(plan.calls[0].id).toBe('round:5:role:p1');
  });

  it('free（heuristic）默认排除上一轮最后发言者', () => {
    const session = makeSession({
      mode: 'free',
      cast: [makeRole('p1', 0), makeRole('p2', 1)],
      messages: [makeMessage('p1', '我先说')],
    });
    const plan = planTurn('free', { session, roundIndex: 5 });

    expect(plan.calls[0].roleId).toBe('p2');
  });

  it('free 在 avoidSameSpeakerTwice=false 时不排除上一轮发言者', () => {
    const session = makeSession({
      mode: 'free',
      cast: [makeRole('p1', 0), makeRole('p2', 1)],
      config: { free: { speakerStrategy: 'heuristic', maxTurnsPerBurst: 3, avoidSameSpeakerTwice: false } },
      messages: [makeMessage('p1', '我先说')],
    });
    const plan = planTurn('free', { session, roundIndex: 5 });

    expect(plan.calls[0].roleId).toBe('p1');
  });

  it('free（ai-director）只生成 1 个占位调用', () => {
    const session = makeSession({
      mode: 'free',
      cast: [makeRole('p2', 1), makeRole('p1', 0)],
      config: { free: { speakerStrategy: 'ai-director', maxTurnsPerBurst: 3, avoidSameSpeakerTwice: true } },
    });
    const plan = planTurn('free', { session, roundIndex: 7 });

    expect(plan.calls).toHaveLength(1);
    expect(plan.calls[0]).toEqual({
      id: 'free:7:director-pick',
      kind: 'role',
      roleId: 'p1',
      order: 0,
    });
  });

  it('无可用角色时返回空调用清单', () => {
    const session = makeSession({ mode: 'trpg', cast: [makeJudge()] });
    expect(planTurn('trpg', { session, roundIndex: 1 }).calls.map((call) => call.kind)).toEqual(['judge']);
    expect(planTurn('script', { session, roundIndex: 1 }).calls).toEqual([]);
    expect(planTurn('free', { session, roundIndex: 1 }).calls).toEqual([]);
  });

  it('调用 id 是幂等键：同输入两次结果深度相等', () => {
    const trpg = trpgSession();
    expect(planTurn('trpg', { session: trpg, roundIndex: 2 })).toEqual(
      planTurn('trpg', { session: trpg, roundIndex: 2 })
    );

    const free = makeSession({ mode: 'free', cast: [makeRole('p1', 0), makeRole('p2', 1)] });
    expect(planTurn('free', { session: free, roundIndex: 2 })).toEqual(
      planTurn('free', { session: free, roundIndex: 2 })
    );
  });
});

describe('resolveVisibility', () => {
  it('trpg 申报默认「私密」：作者本人 + 法官可见（不是 judge，否则作者自己也看不到）', () => {
    const session = trpgSession();
    expect(
      getModeProfile('trpg').resolveVisibility({ authorId: 'p1', phase: 'declaration', isDeclaration: true }, session)
    ).toBe('private');
  });

  it('trpg 配置为 public 时申报公开', () => {
    const session = trpgSession();
    session.config.trpg = {
      judgeName: '法官',
      judgePrompt: '',
      defaultDeclarationVisibility: 'public',
      userInterjectVisibility: 'public',
      allowWhisper: true,
      budget: {
        maxRounds: 3,
        roleTimeoutMs: 60000,
        judgeTimeoutMs: 120000,
        roleContextTokens: 4000,
        judgeContextTokens: 12000,
      },
      rolePermissions: {},
    };
    expect(
      getModeProfile('trpg').resolveVisibility({ authorId: 'p1', phase: 'declaration', isDeclaration: true }, session)
    ).toBe('public');
  });

  it('trpg 非申报一律 public', () => {
    const visibility: MessageVisibility = getModeProfile('trpg').resolveVisibility(
      { authorId: 'user', phase: 'free' },
      trpgSession()
    );
    expect(visibility).toBe('public');
  });

  it('script / free 恒 public（含申报与 system 作者）', () => {
    const script = makeSession({ mode: 'script', cast: [makeRole('p1', 0)] });
    const free = makeSession({ mode: 'free', cast: [makeRole('p1', 0)] });

    for (const mode of ['script', 'free'] as const) {
      const session = mode === 'script' ? script : free;
      expect(
        getModeProfile(mode).resolveVisibility(
          { authorId: 'p1', phase: 'declaration', isDeclaration: true },
          session
        )
      ).toBe('public');
      expect(getModeProfile(mode).resolveVisibility({ authorId: 'system', phase: 'free' }, session)).toBe('public');
    }
  });
});

describe('buildRoleContext', () => {
  const visibleMessages = [makeMessage('p2', '我推门而入'), makeMessage('user', '你看到什么？')];

  it('trpg 含 persona / scene / history 三块', () => {
    const blocks = getModeProfile('trpg').buildRoleContext({
      session: trpgSession(),
      roleId: 'p1',
      visibleMessages,
    });

    expect(blocks.map((block) => block.id)).toEqual(['persona', 'scene', 'history']);
    expect(blocks[0].content).toContain('p1展示名');
    expect(blocks[2].content).toContain('p2展示名：我推门而入');
    expect(blocks[2].content).toContain('用户：你看到什么？');
  });

  it('persona 携带角色卡设定字段', () => {
    const session = makeSession({
      mode: 'trpg',
      cast: [makeRole('p1', 0, { system_prompt: '你是侦探', personality: '冷静', scenario: '雨夜' }), makeJudge()],
    });
    const persona = getModeProfile('trpg').buildRoleContext({ session, roleId: 'p1', visibleMessages: [] })[0];

    expect(persona.content).toContain('你是侦探');
    expect(persona.content).toContain('冷静');
    expect(persona.content).toContain('雨夜');
  });

  it('sceneHint 替换 scene 块内容', () => {
    const blocks = getModeProfile('trpg').buildRoleContext({
      session: trpgSession(),
      roleId: 'p1',
      visibleMessages: [],
      sceneHint: '古老图书馆，午夜',
    });
    const scene = blocks.find((block) => block.id === 'scene');

    expect(scene?.content).toBe('古老图书馆，午夜');
  });

  it('script 有 sceneHint 时含 outline，无则不含', () => {
    const session = makeSession({ mode: 'script', cast: [makeRole('p1', 0)] });

    const withHint = getModeProfile('script').buildRoleContext({
      session,
      roleId: 'p1',
      visibleMessages: [],
      sceneHint: '第一章：闯入城堡',
    });
    expect(withHint.map((block) => block.id)).toEqual(['persona', 'outline', 'scene', 'history']);

    const withoutHint = getModeProfile('script').buildRoleContext({
      session,
      roleId: 'p1',
      visibleMessages: [],
    });
    expect(withoutHint.map((block) => block.id)).toEqual(['persona', 'scene', 'history']);
  });

  it('free 只有 persona 与 history，不含 outline / scene', () => {
    const session = makeSession({ mode: 'free', cast: [makeRole('p1', 0)] });
    const blocks = getModeProfile('free').buildRoleContext({
      session,
      roleId: 'p1',
      visibleMessages,
      sceneHint: '这段提示在自由模式应被忽略',
    });

    expect(blocks.map((block) => block.id)).toEqual(['persona', 'history']);
  });

  it('每块 id / title / priority / role 合法且优先级递减', () => {
    const session = makeSession({ mode: 'script', cast: [makeRole('p1', 0)] });
    const blocks = getModeProfile('script').buildRoleContext({
      session,
      roleId: 'p1',
      visibleMessages,
      sceneHint: '目标：找到钥匙',
    });

    for (const block of blocks) {
      expect(block.id.trim()).not.toBe('');
      expect(block.title.trim()).not.toBe('');
      expect(['system', 'user', 'assistant']).toContain(block.role);
      expect(Number.isFinite(block.priority)).toBe(true);
    }
    expect(blocks[0].priority).toBe(100);
    expect(blocks[1].priority).toBe(95);
    expect(blocks[2].priority).toBe(90);
    expect(blocks[3].priority).toBe(50);
  });

  it('角色不存在时仍返回合法块而非抛错', () => {
    const blocks: PromptBlock[] = getModeProfile('trpg').buildRoleContext({
      session: trpgSession(),
      roleId: 'ghost',
      visibleMessages: [],
    });

    expect(blocks.map((block) => block.id)).toEqual(['persona', 'scene', 'history']);
    expect(blocks[0].content).toContain('ghost');
  });
});

describe('buildRoleContext · extraBlocks 注入位置（阶段 4）', () => {
  const extraBlocks: PromptBlock[] = [
    { id: 'lore', title: '世界书', content: '世界书内容', priority: 70, role: 'system' },
    { id: 'memory', title: '相关记忆', content: '记忆内容', priority: 60, role: 'system' },
  ];

  it('trpg：extraBlocks 位于 scene 之后、history 之前', () => {
    const blocks = getModeProfile('trpg').buildRoleContext({
      session: trpgSession(),
      roleId: 'p1',
      visibleMessages: [],
      extraBlocks,
    });

    expect(blocks.map((block) => block.id)).toEqual([
      'persona',
      'scene',
      'lore',
      'memory',
      'history',
    ]);
  });

  it('script：extraBlocks 位于 scene 之后、history 之前', () => {
    const session = makeSession({ mode: 'script', cast: [makeRole('p1', 0)] });
    const blocks = getModeProfile('script').buildRoleContext({
      session,
      roleId: 'p1',
      visibleMessages: [],
      sceneHint: '第一章：闯入城堡',
      extraBlocks,
    });

    expect(blocks.map((block) => block.id)).toEqual([
      'persona',
      'outline',
      'scene',
      'lore',
      'memory',
      'history',
    ]);
  });

  it('free：extraBlocks 位于 persona 之后、history 之前', () => {
    const session = makeSession({ mode: 'free', cast: [makeRole('p1', 0)] });
    const blocks = getModeProfile('free').buildRoleContext({
      session,
      roleId: 'p1',
      visibleMessages: [],
      extraBlocks,
    });

    expect(blocks.map((block) => block.id)).toEqual(['persona', 'lore', 'memory', 'history']);
  });
});
