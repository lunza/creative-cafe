import { describe, expect, it } from 'vitest';
import { migrateV2ToV3 } from '../migrateV2ToV3';
import type { ChatSessionV3 } from '../../../../../../shared/types/chatMode.types';
import type {
  GroupChatMessage,
  GroupChatMessageVisibility,
  GroupChatRole,
  GroupChatSession,
} from '../../../../../../shared/types/groupChat.types';

/**
 * 构造样本说明：仓库 `data/` 下没有 `groupChats` 目录，`src` 与 `data` 内也搜不到真实 v2 会话 JSON，
 * 故本文件按 `src/shared/types/groupChat.types.ts` 的 `GroupChatSession` **全字段构造**样本，
 * 覆盖 config 的每一块（rules / turnPolicy / image / reading / memory / trpg）、大纲扩展字段
 * （keyEvents / branchOptions / preferredSpeakerIds / exitCriteria / autoAdvance），
 * 以及「缺可见性 / 定向 / 私密带 visibleTo / 非法可见性 / 缺 id / 缺时间戳」等消息形态。
 */

/** 构造席位（全字段，按需覆盖）。 */
function makeRole(id: string, order: number, overrides: Partial<GroupChatRole> = {}): GroupChatRole {
  return {
    id,
    characterCardId: `/cards/${id}.png`,
    characterCardName: `${id}-卡`,
    characterCardContent: `${id} 的角色卡正文`,
    personality: `${id} 的性格`,
    scenario: `${id} 的背景`,
    first_mes: `${id} 的开场白`,
    mes_example: `${id} 的示例对话`,
    system_prompt: `${id} 的系统提示`,
    creator_notes: `${id} 的创作者备注`,
    tags: ['悬疑', id],
    avatarDataUrl: `data:image/png;base64,${id}`,
    displayName: `${id} 展示名`,
    color: '#6366f1',
    enabled: true,
    order,
    params: { temperature: 0.8, top_p: 0.9, max_tokens: 1024, responseHintChars: 260 },
    stateDefs: [],
    memory: { enabled: true, templateId: 'tpl-memory', templateName: '剧情表', autoOrganize: true, organizeMode: 'async' },
    knowledgeBaseIds: ['kb-1'],
    kind: 'player',
    ...overrides,
  };
}

/** 样本类型：消息允许缺字段（故意构造「缺 id / 缺时间戳」的旧消息）。 */
type V2SessionSample = Omit<GroupChatSession, 'messages'> & {
  messages: Array<Partial<GroupChatMessage>>;
};

/** 构造全字段 v2 跑团会话（构造样本，见文件头说明）。 */
function makeFullV2Session(): V2SessionSample {
  return {
    schemaVersion: 2,
    id: 'session-v2',
    title: '雨夜失踪案',
    createdAt: 999,
    updatedAt: 123456,
    cast: [
      makeRole('role-a', 0),
      makeRole('role-b', 1, { color: '#06b6d4', enabled: false }),
      makeRole('judge-1', 99, { kind: 'judge', displayName: '守密人', color: '#f59e0b' }),
    ],
    config: {
      userName: '旅人',
      rules: {
        scene: '雨夜咖啡馆',
        globalGoal: '查清失踪案',
        globalRules: '不可使用枪械',
        boundaries: '禁止详细血腥描写',
        allowNarration: true,
        responseHintChars: 260,
      },
      turnPolicy: {
        maxTurnsPerBurst: 4,
        avoidSameSpeakerTwice: false,
        speakerStrategy: 'ai-director',
        autoResumeAfterUserInterject: false,
        failureLimit: 2,
        turnTimeoutMs: 45000,
      },
      image: {
        enabled: true,
        trigger: 'every-n',
        everyN: 3,
        keywords: ['雨夜', '停电'],
        width: 512,
        height: 768,
        stylePrompt: 'noir, rainy night',
        negativePrompt: 'blurry, lowres',
      },
      reading: {
        useGlobalReading: false,
        showAvatar: true,
        showSpeakerName: true,
        showStateBadges: false,
        bubbleAlign: 'center',
        autoScroll: false,
      },
      memory: {
        enabled: true,
        templateId: 'tpl-global',
        templateName: '全局剧情表',
        autoOrganize: true,
        organizeMode: 'async',
      },
      globalKnowledgeBaseIds: ['kb-global-1', 'kb-global-2'],
      trpg: {
        enabled: true,
        judgeRoleId: 'judge-1',
        judgeName: '守密人',
        judgePrompt: '保持悬疑节奏',
        defaultDeclarationVisibility: 'judge',
        userInterjectVisibility: 'judge',
        maxRoundsPerBurst: 2,
        allowWhisper: false,
        rolePermissions: {
          'role-a': { canWhisper: false, canHideAction: true, canReceiveDirected: false },
        },
      },
    },
    messages: [
      {
        id: 'm1',
        role: 'assistant',
        speakerId: 'role-a',
        speakerName: '阿岚',
        content: '晚上好。',
        timestamp: 1001,
      },
      {
        id: 'm2',
        role: 'user',
        speakerId: 'user',
        speakerName: '旅人',
        content: '我点一杯黑咖啡。',
        timestamp: 1002,
        status: 'sent',
        visibility: 'public',
        roundIndex: 1,
      },
      {
        id: 'm3',
        role: 'assistant',
        speakerId: 'judge-1',
        speakerName: '守密人',
        content: '（仅你可见）门外有人。',
        timestamp: 1003,
        visibility: 'directed',
        visibleTo: ['role-a'],
        roundIndex: 2,
        phase: 'publication',
        actionKind: 'judge',
        image: {
          assetId: 'asset-9',
          prompt: '雨夜街道',
          width: 1024,
          height: 1024,
          status: 'idle',
          createdAt: 1003,
        },
      },
      {
        // 缺 id、私密消息却带了 visibleTo（迁移时应丢弃 visibleTo）
        role: 'assistant',
        speakerId: 'role-b',
        speakerName: '白鸥',
        content: '窗外的雨更大了。',
        timestamp: 1004,
        visibility: 'private',
        visibleTo: ['role-a'],
        roundIndex: 2,
        phase: 'declaration',
        actionKind: 'declare',
      },
      {
        // 非法可见性、缺 timestamp
        id: 'm5',
        role: 'assistant',
        speakerId: 'role-a',
        speakerName: '阿岚',
        content: '我听见脚步声。',
        visibility: 'secret' as unknown as GroupChatMessageVisibility,
        phase: 'adjudication',
        actionKind: 'whisper',
      },
    ],
    outline: {
      enabled: true,
      autoAdvance: false,
      currentNodeId: 'n2',
      updatedAt: 2000,
      nodes: [
        {
          id: 'n1',
          title: '雨夜相遇',
          goal: '找到第一条线索',
          keyEvents: ['点单', '停电'],
          branchOptions: [{ id: 'b1', label: '追问店主', hint: '获取证词' }],
          preferredSpeakerIds: ['role-a'],
          exitCriteria: '玩家获得第一条线索',
          status: 'done',
        },
        {
          id: 'n2',
          title: '停电',
          goal: '确认门外来客身份',
          keyEvents: ['断电'],
          branchOptions: [],
          preferredSpeakerIds: ['role-b'],
          status: 'active',
        },
      ],
    },
    runtime: {
      status: 'paused',
      turnCount: 5,
      lastSpeakerId: 'role-a',
      error: '第 2 轮法官超时',
      consecutiveFailures: 1,
      roundIndex: 2,
      trpgPhase: 'publication',
    },
  };
}

/** 取迁移后的会话（断言非空，避免每个用例重复判空）。 */
function migratedSession(input: unknown): ChatSessionV3 {
  const { session } = migrateV2ToV3(input);
  expect(session).not.toBeNull();
  return session as ChatSessionV3;
}

describe('migrateV2ToV3', () => {
  it('跑团会话：mode 推导为 trpg，扁平字段收进 budget 且零丢失', () => {
    const raw = makeFullV2Session();
    // v2 类型里没有累计量字段，按「旧结构可能携带」补上以验证继承
    const rawRuntime = raw.runtime as unknown as Record<string, unknown>;
    rawRuntime.totalLlmCalls = 12;
    rawRuntime.totalTokens = 3400;

    const result = migrateV2ToV3(raw);
    expect(result.alreadyCurrent).toBe(false);
    const session = result.session as ChatSessionV3;

    expect(session.schemaVersion).toBe(3);
    expect(session.mode).toBe('trpg');
    expect(session.id).toBe('session-v2');
    expect(session.title).toBe('雨夜失踪案');
    expect(session.createdAt).toBe(999);
    expect(session.updatedAt).toBe(123456);
    expect(session.cast).toEqual(raw.cast);

    const trpg = session.config.trpg as NonNullable<ChatSessionV3['config']['trpg']>;
    expect(trpg).toBeDefined();
    expect('enabled' in trpg).toBe(false);
    expect(trpg.judgeRoleId).toBe('judge-1');
    expect(trpg.judgeName).toBe('守密人');
    expect(trpg.judgePrompt).toBe('保持悬疑节奏');
    expect(trpg.defaultDeclarationVisibility).toBe('judge');
    expect(trpg.userInterjectVisibility).toBe('judge');
    expect(trpg.allowWhisper).toBe(false);
    expect(trpg.rolePermissions).toEqual({
      'role-a': { canWhisper: false, canHideAction: true, canReceiveDirected: false },
    });

    // 扁平字段落位：maxRoundsPerBurst → budget.maxRounds；turnPolicy.turnTimeoutMs → budget.roleTimeoutMs
    expect(trpg.budget.maxRounds).toBe(2);
    expect(trpg.budget.roleTimeoutMs).toBe(45000);
    // [2026-11-10] 旧缺省值（120000 / 4000 / 12000）归一为 0：不设总时长 / 不裁剪
    expect(trpg.budget.judgeTimeoutMs).toBe(0);
    expect(trpg.budget.roleContextTokens).toBe(0);
    expect(trpg.budget.judgeContextTokens).toBe(0);

    expect(session.runtime).toEqual({
      status: 'idle',
      roundIndex: 0,
      phase: 'IDLE',
      totalLlmCalls: 12,
      totalTokens: 3400,
    });

    // 自由模式配置也保留（便于切模式不丢参数）
    expect(session.config.free).toEqual({
      speakerStrategy: 'ai-director',
      maxTurnsPerBurst: 4,
      avoidSameSpeakerTwice: false,
    });
  });

  it('剧本会话：trpg 未启用但存在大纲 → mode=script 且大纲扩展字段原样携带', () => {
    const raw = makeFullV2Session();
    raw.config.trpg.enabled = false;

    const session = migratedSession(raw);

    expect(session.mode).toBe('script');
    expect(session.config.script).toEqual({ enabled: true, sceneInjectionEveryRounds: 1 });

    const outline = session.outline;
    expect(outline).toBeDefined();
    expect(outline?.enabled).toBe(true);
    expect(outline?.currentNodeId).toBe('n2');
    expect(outline?.updatedAt).toBe(2000);
    expect(outline?.nodes).toEqual(raw.outline.nodes);
    expect((outline as unknown as Record<string, unknown>).autoAdvance).toBe(false);
  });

  it('自由会话：trpg 未启用且无大纲 → mode=free，config.free 由 turnPolicy 推导', () => {
    const raw = makeFullV2Session();
    raw.config.trpg.enabled = false;
    delete (raw as unknown as Record<string, unknown>).outline;

    const session = migratedSession(raw);

    expect(session.mode).toBe('free');
    expect(session.outline).toBeUndefined();
    expect(session.config.free).toEqual({
      speakerStrategy: 'ai-director',
      maxTurnsPerBurst: 4,
      avoidSameSpeakerTwice: false,
    });
  });

  it('旧消息补全 roundIndex / phase / kind / visibility / createdAt / id', () => {
    const raw = makeFullV2Session();
    const { session, warnings } = migrateV2ToV3(raw);
    const messages = (session as ChatSessionV3).messages;

    expect(messages).toHaveLength(5);
    const [m1, m2, m3, m4, m5] = messages;

    // 1) 缺 roundIndex / phase / visibility / actionKind 的普通发言
    expect(m1).toMatchObject({
      id: 'm1',
      sessionId: 'session-v2',
      roundIndex: 0,
      phase: 'free',
      authorId: 'role-a',
      kind: 'speak',
      visibility: 'public',
      content: '晚上好。',
      createdAt: 1001,
    });
    expect(m1.visibleTo).toBeUndefined();
    // v2 独有字段原样保留（避免迁移丢数据）
    expect((m1 as unknown as Record<string, unknown>).speakerName).toBe('阿岚');

    // 2) 用户消息
    expect(m2.authorId).toBe('user');
    expect(m2.roundIndex).toBe(1);
    expect(m2.visibility).toBe('public');

    // 3) 法官定向裁决：kind=ruling、visibleTo 保留、图片素材转 imageRef
    expect(m3.authorId).toBe('judge-1');
    expect(m3.kind).toBe('ruling');
    expect(m3.phase).toBe('publication');
    expect(m3.roundIndex).toBe(2);
    expect(m3.visibility).toBe('directed');
    expect(m3.visibleTo).toEqual(['role-a']);
    expect(m3.imageRef).toBe('asset-9');

    // 4) 缺 id → msg:{index}；非 directed 的 visibleTo 被丢弃
    expect(m4.id).toBe('msg:3');
    expect(m4.visibility).toBe('private');
    expect(m4.visibleTo).toBeUndefined();
    expect(m4.kind).toBe('declare');
    expect(m4.phase).toBe('declaration');
    expect(m4.createdAt).toBe(1004);

    // 5) 非法 visibility → public；缺 timestamp → createdAt 0
    expect(m5.visibility).toBe('public');
    expect(m5.createdAt).toBe(0);
    expect(m5.kind).toBe('whisper');

    // 修复项进入 warnings（仅用于日志）
    expect(warnings.some((item) => item.includes('缺少 id'))).toBe(true);
    expect(warnings.some((item) => item.includes('visibility'))).toBe(true);
    expect(warnings.some((item) => item.includes('createdAt'))).toBe(true);
    expect(warnings.some((item) => item.includes('visibleTo'))).toBe(true);
  });

  it('幂等：迁移结果再迁移 alreadyCurrent=true 且内容深度相等', () => {
    const first = migratedSession(makeFullV2Session());

    const second = migrateV2ToV3(first);
    expect(second.alreadyCurrent).toBe(true);
    expect(second.warnings).toEqual([]);
    expect(second.session).toEqual(first);
    expect(second.session).not.toBe(first);

    // 模拟从磁盘重新读入（JSON 往返）后仍然是合法的 v3
    const reread = JSON.parse(JSON.stringify(first)) as unknown;
    const third = migrateV2ToV3(reread);
    expect(third.alreadyCurrent).toBe(true);
    expect(third.session).toEqual(first);
  });

  it('结构非法一律返回 null + warnings，且不抛异常', () => {
    const invalidInputs: unknown[] = [
      null,
      42,
      'session',
      [],
      { id: '', cast: [], messages: [], config: {}, runtime: {}, schemaVersion: 2 },
      { id: 'no-cast', cast: {}, messages: [] },
      { id: 'no-messages', cast: [], messages: {} },
    ];

    for (const input of invalidInputs) {
      let result: ReturnType<typeof migrateV2ToV3> | undefined;
      expect(() => {
        result = migrateV2ToV3(input);
      }).not.toThrow();
      expect(result?.session).toBeNull();
      expect(result?.alreadyCurrent).toBe(false);
      expect(result?.warnings.length).toBeGreaterThan(0);
    }
  });

  it('脏数据（非对象席位 / 非对象消息 / 非对象配置）不抛异常且只跳过脏项', () => {
    const dirty = {
      id: 'dirty',
      cast: [null, 3],
      messages: [null, 'oops', { id: 'keep', content: '仍然可用' }],
      config: { trpg: 'nope' },
      runtime: 'nope',
    };

    const result = migrateV2ToV3(dirty);
    const session = result.session as ChatSessionV3;

    expect(session.cast).toEqual([]);
    expect(session.messages).toHaveLength(1);
    expect(session.messages[0]).toMatchObject({ id: 'keep', content: '仍然可用', kind: 'speak' });
    expect(result.warnings.length).toBeGreaterThan(0);
  });
});

describe('migrateV2ToV3 deriveMode（v2 大纲默认对象不应误判为 script）', () => {
  function makeRaw(outline: unknown, trpgEnabled = false): Record<string, unknown> {
    return {
      schemaVersion: 2,
      id: 'session-mode',
      title: '模式判定',
      cast: [],
      messages: [],
      config: { userName: '用户', turnPolicy: {}, trpg: { enabled: trpgEnabled } },
      outline,
      runtime: {},
    };
  }

  function migratedMode(raw: Record<string, unknown>): string {
    const result = migrateV2ToV3(raw);
    expect(result.session).not.toBeNull();
    return (result.session as ChatSessionV3).mode;
  }

  it('outline={enabled:false,nodes:[]} → free', () => {
    expect(migratedMode(makeRaw({ enabled: false, nodes: [] }))).toBe('free');
  });

  it('outline={enabled:true,nodes:[]} → script', () => {
    expect(migratedMode(makeRaw({ enabled: true, nodes: [] }))).toBe('script');
  });

  it('outline={enabled:false,nodes:[1 个节点]} → script', () => {
    expect(migratedMode(makeRaw({ enabled: false, nodes: [{ id: 'n1', title: '开场' }] }))).toBe(
      'script'
    );
  });

  it('trpg.enabled=true 优先于大纲 → trpg', () => {
    expect(
      migratedMode(makeRaw({ enabled: true, nodes: [{ id: 'n1', title: '开场' }] }, true))
    ).toBe('trpg');
  });
});
