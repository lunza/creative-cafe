import { describe, it, expect, vi } from 'vitest';
import type {
  ChatMessageEnvelope,
  ChatSessionV3,
} from '../../../../../shared/types/chatMode.types';
import {
  createDefaultChatRuntime,
  createDefaultTrpgConfigV3,
} from '../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../shared/types/groupChat.types';
import type {
  OrchestratorState,
  OrchestratorStatus,
  SessionOrchestrator,
} from '../orchestrator/sessionOrchestrator';
import { createWorkspaceController } from '../workspaceController';

/** 构造一个席位。 */
function makeRole(id: string, order: number, kind: 'player' | 'judge'): GroupChatRole {
  return {
    id,
    characterCardId: `card-${id}`,
    characterCardName: id,
    displayName: id,
    color: '#ffffff',
    enabled: true,
    order,
    params: {},
    stateDefs: [],
    memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
    knowledgeBaseIds: [],
    kind,
  };
}

type MessageSeed = Pick<
  ChatMessageEnvelope,
  'id' | 'authorId' | 'kind' | 'visibility' | 'content'
> &
  Partial<ChatMessageEnvelope>;

/** 构造一条消息（补全必填字段）。 */
function makeMessage(seed: MessageSeed): ChatMessageEnvelope {
  return {
    sessionId: 'session-1',
    roundIndex: 1,
    phase: 'declaration',
    createdAt: 1,
    ...seed,
  };
}

/** 构造一局基础跑团会话：2 名玩家 + 1 名法官，含各可见性消息。 */
function makeSession(): ChatSessionV3 {
  return {
    schemaVersion: 3,
    id: 'session-1',
    title: '测试会话',
    mode: 'trpg',
    cast: [makeRole('a', 0, 'player'), makeRole('b', 1, 'player'), makeRole('judge', 2, 'judge')],
    config: {
      trpg: {
        ...createDefaultTrpgConfigV3('法官老王'),
        judgeRoleId: 'judge',
      },
    },
    messages: [
      makeMessage({ id: 'm-public', authorId: 'a', kind: 'speak', visibility: 'public', content: '公开一' }),
      makeMessage({ id: 'm-judge', authorId: 'b', kind: 'hidden', visibility: 'judge', content: '仅法官' }),
      makeMessage({ id: 'm-private', authorId: 'a', kind: 'speak', visibility: 'private', content: '私密一' }),
      makeMessage({
        id: 'm-directed',
        authorId: 'b',
        kind: 'directed',
        visibility: 'directed',
        visibleTo: ['a'],
        content: '定向给 a',
      }),
      makeMessage({ id: 'm-user', authorId: 'user', kind: 'speak', visibility: 'private', content: '用户私密' }),
      // [2026-11-10] 申报改为 private（作者 + 法官）后的真实形态：
      // godMode=false 也必须看见，否则整条角色申报会从时间线消失。
      makeMessage({
        id: 'm-declare-a',
        authorId: 'a',
        kind: 'declare',
        visibility: 'private',
        content: 'a 的申报',
      }),
    ],
    runtime: {
      ...createDefaultChatRuntime(),
      status: 'running',
      roundIndex: 1,
      phase: 'DECLARING',
    },
    createdAt: 0,
    updatedAt: 0,
  };
}

/** 构造编排状态。 */
function makeState(overrides: Partial<OrchestratorState> = {}): OrchestratorState {
  return {
    status: 'running',
    round: { phase: 'DECLARING', roundIndex: 1 },
    epoch: 1,
    roundsInBurst: 0,
    absentRoleIds: [],
    ...overrides,
  };
}

interface FakeOrchestratorHandle {
  orchestrator: SessionOrchestrator;
  session: ChatSessionV3;
  state: OrchestratorState;
}

/** 对象字面量 fake：满足控制器实际用到的结构，不构造真实编排器。 */
function makeFakeOrchestrator(
  session: ChatSessionV3 = makeSession(),
  state: OrchestratorState = makeState(),
): FakeOrchestratorHandle {
  const fake = {
    getSession: () => session,
    getState: () => state,
    getEpoch: () => state.epoch,
    start: vi.fn(async () => undefined),
    step: vi.fn(async () => undefined),
    run: vi.fn(async () => undefined),
    pause: vi.fn(),
    resume: vi.fn(async () => undefined),
    interrupt: vi.fn(async () => undefined),
    interject: vi.fn(async () => undefined),
    dispose: vi.fn(),
  };
  return { orchestrator: fake as unknown as SessionOrchestrator, session, state };
}

describe('workspaceController · timeline', () => {
  // [2026-11-10] godMode 开关只屏蔽「法官幕后（judge）」：
  // 角色申报改为 private 后，默认视图必须仍能看到它（否则整条角色申报消失）。
  it('godMode=false 时 timeline 含 public / private / 自己的消息，仅屏蔽 judge', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({ orchestrator });
    controller.init();

    expect(controller.getSnapshot().timeline.map((item) => item.id)).toEqual([
      'm-public',
      'm-private',
      'm-user',
      'm-declare-a',
    ]);
  });

  it('godMode=true 时 timeline 含全部消息，作者名按 cast / 法官配置解析', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({ orchestrator });
    controller.init();
    controller.setGodMode(true);

    const timeline = controller.getSnapshot().timeline;
    expect(timeline.map((item) => item.id)).toEqual([
      'm-public',
      'm-judge',
      'm-private',
      'm-directed',
      'm-user',
      'm-declare-a',
    ]);
    expect(timeline.find((item) => item.id === 'm-public')?.authorName).toBe('a');
    expect(timeline.find((item) => item.id === 'm-user')?.authorName).toBe('用户');
  });
});

describe('workspaceController · cast', () => {
  it('法官席位带 isJudge 标识，非法官 status 与 absentRoleIds 对齐', () => {
    const { orchestrator } = makeFakeOrchestrator(undefined, makeState({ absentRoleIds: ['a'] }));
    const controller = createWorkspaceController({ orchestrator });
    controller.init();

    const cast = controller.getSnapshot().cast;
    const judge = cast.find((role) => role.roleId === 'judge');
    expect(judge?.isJudge).toBe(true);
    expect(judge?.status).toBe('idle');

    expect(cast.find((role) => role.roleId === 'a')?.status).toBe('absent');
    const b = cast.find((role) => role.roleId === 'b');
    expect(b?.isJudge).toBe(false);
    expect(b?.status).toBe('pending');
  });

  it('已产生申报的角色标记为 declared', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({ orchestrator });
    controller.init();

    expect(controller.getSnapshot().cast.find((role) => role.roleId === 'a')?.status).toBe(
      'declared',
    );
  });

  // [2026-11-09] 用户需求：法官是旁白角色，只负责播报/统计，不参与跑团剧情。
  // 回归：法官席位必须带独立的职责状态，且不能借用玩家的「待机/等待中/已申报」语义。
  it('法官席位带 judgeStatus（旁白语义），且不出现玩家态 idle/pending/declared', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({ orchestrator });
    controller.init();

    const judge = controller.getSnapshot().cast.find((role) => role.roleId === 'judge');
    expect(judge?.isJudge).toBe(true);
    expect(judge?.judgeStatus).toBeDefined();
    expect(['standby', 'reporting', 'observed']).toContain(judge?.judgeStatus);
  });

  it('角色席位不带 judgeStatus（职责状态只属于法官）', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({ orchestrator });
    controller.init();

    const player = controller.getSnapshot().cast.find((role) => role.roleId === 'a');
    expect(player?.judgeStatus).toBeUndefined();
  });

  it('选中法官不改变 selectedRoleId（法官没有角色视野可检视）', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({ orchestrator });
    controller.init();
    controller.selectRole('a');
    expect(controller.getSnapshot().selectedRoleId).toBe('a');

    controller.selectRole('judge');
    expect(controller.getSnapshot().selectedRoleId).toBe('a');
  });
});

describe('workspaceController · declarations', () => {
  it('缺失申报的角色为 content=null / absent=true，并按 cast 顺序对齐', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({ orchestrator });
    controller.init();

    const declarations = controller.getSnapshot().declarations;
    expect(declarations.map((card) => card.roleId)).toEqual(['a', 'b']);

    const a = declarations.find((card) => card.roleId === 'a');
    expect(a?.content).toBe('a 的申报');
    expect(a?.absent).toBe(false);

    const b = declarations.find((card) => card.roleId === 'b');
    expect(b?.content).toBeNull();
    expect(b?.absent).toBe(true);
  });
});

describe('workspaceController · busy / subscribe', () => {
  // [2026-11-09] 语义变更：`start()` 是**后台跑**，命令在途期间不再长期占用 busy。
  // 旧行为（busy 一直为真到整轮结束）导致跑团开始后暂停/介入/结束全部不可点，用户实测反馈。
  it('start 后台执行：立即返回控制权，跑完后 busy=false 且订阅者被通知', async () => {
    const { orchestrator } = makeFakeOrchestrator();
    let release!: () => void;
    (orchestrator.start as unknown as { mockImplementation: (fn: () => Promise<void>) => void })
      .mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      );

    const controller = createWorkspaceController({ orchestrator });
    const listener = vi.fn();
    controller.subscribe(listener);

    const running = controller.start();
    // 命令在途：busy 很快释放，UI 不应被锁死
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(controller.getSnapshot().busy).toBe(false);
    expect(listener).toHaveBeenCalled();

    // 在途期间停止类命令仍可执行
    expect(() => controller.pause()).not.toThrow();

    release();
    await running;

    expect(controller.getSnapshot().busy).toBe(false);
    expect(listener.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('pause / interrupt / end 走短命令：执行期间 busy=true，结束后 false', async () => {
    const { orchestrator } = makeFakeOrchestrator();
    let release!: () => void;
    (orchestrator.interrupt as unknown as { mockImplementation: (fn: () => Promise<void>) => void })
      .mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      );
    const controller = createWorkspaceController({ orchestrator });

    const task = controller.interrupt();
    expect(controller.getSnapshot().busy).toBe(true);
    release();
    await task;
    expect(controller.getSnapshot().busy).toBe(false);
  });
});

describe('workspaceController · 引用稳定', () => {
  it('未发生变更时 getSnapshot 返回同一引用', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({ orchestrator });
    controller.init();

    const first = controller.getSnapshot();
    const second = controller.getSnapshot();
    expect(second).toBe(first);

    controller.refreshIsolation();
    expect(controller.getSnapshot()).toBe(first);
  });

  it('本地状态变更后返回新引用', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({ orchestrator });
    controller.init();

    const before = controller.getSnapshot();
    controller.setGodMode(true);
    expect(controller.getSnapshot()).not.toBe(before);
  });
});

describe('workspaceController · preview', () => {
  it('setPreview 回填后 updatePreview 合并 patch 且 disabled 生效', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({ orchestrator });

    controller.setPreview([
      { id: 'p1', authorId: 'judge', kind: 'narration', visibility: 'public', content: '原文' },
      { id: 'p2', authorId: 'judge', kind: 'ruling', visibility: 'public', content: '第二条' },
    ]);

    controller.updatePreview('p1', { content: '改后', disabled: true });

    const preview = controller.getSnapshot().preview;
    expect(preview?.[0]).toMatchObject({ id: 'p1', content: '改后', disabled: true });
    expect(preview?.[1]?.id).toBe('p2');
    expect(preview?.[1]?.content).toBe('第二条');
    expect(preview?.[1]?.disabled).toBeUndefined();
  });

  it('preview 为 null 时 updatePreview 不抛异常且保持 null', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({ orchestrator });

    expect(() => controller.updatePreview('p1', { content: 'x' })).not.toThrow();
    expect(controller.getSnapshot().preview).toBeNull();
  });
});

describe('workspaceController · status 映射', () => {
  it('编排状态一一映射为工作区状态', () => {
    const statuses: OrchestratorStatus[] = [
      'idle',
      'running',
      'paused',
      'interrupted',
      'ended',
      'failed',
    ];

    for (const status of statuses) {
      const { orchestrator } = makeFakeOrchestrator(undefined, makeState({ status }));
      const controller = createWorkspaceController({ orchestrator });
      controller.init();
      expect(controller.getSnapshot().status).toBe(status);
    }
  });
});

/** 等待 fire-and-forget 的异步加载完成（一次宏任务即可覆盖 promise 链）。 */
function flushAsync(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('workspaceController · 角色状态注入', () => {
  // [2026-11-09] 状态栏改为按角色卡 `stateDefs` 投影（含值域与阶段名），
  // 因此本组用例的角色卡需要带状态定义；无定义的场景另有用例覆盖。
  const STATE_DEFS = [
    { key: 'hp', label: 'hp', defaultValue: 0, isBuiltin: false, stages: [], min: 0, max: 20 },
    { key: 'mp', label: 'mp', defaultValue: 0, isBuiltin: false, stages: [], min: 0, max: 20 },
  ];

  function orchestratorWithStateDefs() {
    const built = makeFakeOrchestrator();
    const session = built.orchestrator.getSession();
    const cast = session.cast.map((role) =>
      role.id === 'a' ? { ...role, stateDefs: STATE_DEFS as never } : role,
    );
    (built.orchestrator as unknown as { getSession: () => typeof session }).getSession = () =>
      ({ ...session, cast }) as typeof session;
    return built;
  }

  it('loadRoleStates 成功后状态值进入 cast 与 isolation 视图', async () => {
    const { orchestrator } = orchestratorWithStateDefs();
    const controller = createWorkspaceController({
      orchestrator,
      loadRoleStates: async () => ({ a: { hp: 10, mp: 3 }, b: { hp: 7 } }),
    });
    controller.init();
    await flushAsync();

    const snapshot = controller.getSnapshot();
    const castA = snapshot.cast.find((role) => role.roleId === 'a');
    expect(castA?.stateValues).toEqual([
      { key: 'hp', label: 'hp', value: 10, min: 0, max: 20 },
      { key: 'mp', label: 'mp', value: 3, min: 0, max: 20 },
    ]);
    // 角色 b 没有状态定义 → 不投影（状态栏显示「无状态定义」）
    expect(snapshot.cast.find((role) => role.roleId === 'b')?.stateValues).toEqual([]);
    expect(snapshot.isolation.views.a?.stateValues).toEqual({ hp: 10, mp: 3 });
    expect(snapshot.isolation.views.b?.stateValues).toEqual({ hp: 7 });
    // 法官席位不进入隔离检查器视图
    expect(snapshot.isolation.views.judge).toBeUndefined();
  });

  it('角色卡无状态定义时状态栏为空数组（不伪造状态）', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({
      orchestrator,
      loadRoleStates: async () => ({ a: { hp: 10 } }),
    });
    controller.init();

    expect(
      controller.getSnapshot().cast.find((role) => role.roleId === 'a')?.stateValues,
    ).toEqual([]);
  });

  it('未注入 loadRoleStates 时 stateValues 为空数组', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({ orchestrator });
    controller.init();

    expect(controller.getSnapshot().cast.every((role) => role.stateValues.length === 0)).toBe(true);
    expect(controller.getSnapshot().isolation.views.a?.stateValues).toEqual({});
  });

  it('loadRoleStates 失败时保持旧缓存且不影响快照', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { orchestrator } = orchestratorWithStateDefs();
    let shouldFail = false;
    const controller = createWorkspaceController({
      orchestrator,
      loadRoleStates: async () => {
        if (shouldFail) throw new Error('状态读取失败');
        return { a: { hp: 4 } };
      },
    });

    controller.init();
    await flushAsync();
    expect(controller.getSnapshot().cast.find((role) => role.roleId === 'a')?.stateValues).toEqual([
      { key: 'hp', label: 'hp', value: 4, min: 0, max: 20 },
      { key: 'mp', label: 'mp', value: 0, min: 0, max: 20 },
    ]);

    shouldFail = true;
    expect(() => controller.refreshIsolation()).not.toThrow();
    await flushAsync();

    // 旧缓存保留，快照仍然可用
    expect(controller.getSnapshot().cast.find((role) => role.roleId === 'a')?.stateValues).toEqual([
      { key: 'hp', label: 'hp', value: 4, min: 0, max: 20 },
      { key: 'mp', label: 'mp', value: 0, min: 0, max: 20 },
    ]);
    expect(warn).toHaveBeenCalledWith(
      '[ChatMode][controller] 读取角色状态失败:',
      expect.any(Error),
    );
    warn.mockRestore();
  });
});

describe('workspaceController · promptText', () => {
  it('注入 buildPromptText 时按角色填充同源文本', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({
      orchestrator,
      buildPromptText: ({ roleId, stateValues }) =>
        `${roleId}|${Object.keys(stateValues).sort().join(',')}`,
    });
    controller.init();

    expect(controller.getSnapshot().isolation.views.a?.promptText).toBe('a|');
    expect(controller.getSnapshot().isolation.views.b?.promptText).toBe('b|');
  });

  it('未注入 buildPromptText 时省略该字段', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({ orchestrator });
    controller.init();

    const viewA = controller.getSnapshot().isolation.views.a;
    expect(viewA).toBeDefined();
    expect(viewA && 'promptText' in viewA).toBe(false);
  });

  it('setPromptTexts 回填真实注入文本并触发快照更新', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({
      orchestrator,
      buildPromptText: ({ roleId }) => `preview:${roleId}`,
    });
    controller.init();

    const before = controller.getSnapshot();
    expect(before.isolation.views.a?.promptText).toBe('preview:a');

    controller.setPromptTexts({ a: 'real:a' });

    const after = controller.getSnapshot();
    expect(after).not.toBe(before);
    expect(after.isolation.views.a?.promptText).toBe('real:a');
    // 未回传的角色继续回退预览拼装
    expect(after.isolation.views.b?.promptText).toBe('preview:b');

    // 相同内容不产生新快照
    controller.setPromptTexts({ a: 'real:a' });
    expect(controller.getSnapshot()).toBe(after);
  });
});

describe('workspaceController · 配图', () => {
  it('setImages 覆盖 imageUrl，未覆盖的消息回退 imageRef', () => {
    const session = makeSession();
    session.messages[0] = { ...session.messages[0], imageRef: 'asset-1' };
    const { orchestrator } = makeFakeOrchestrator(session);
    const controller = createWorkspaceController({ orchestrator });
    controller.init();

    const before = controller.getSnapshot();
    expect(before.timeline.find((item) => item.id === 'm-public')?.imageUrl).toBe('asset-1');

    controller.setImages({ 'm-public': 'data:image/png;base64,AAA' });

    const after = controller.getSnapshot();
    expect(after).not.toBe(before);
    expect(after.timeline.find((item) => item.id === 'm-public')?.imageUrl).toBe(
      'data:image/png;base64,AAA',
    );
  });
});

describe('workspaceController · 外部审计事件', () => {
  it('appendAudit 与外部事件源合并、按 id 去重并按时间降序', () => {
    const { orchestrator } = makeFakeOrchestrator();
    const controller = createWorkspaceController({
      orchestrator,
      auditEvents: () => [{ id: 'source-1', type: 'judge_attempt', at: 20 }],
    });

    controller.appendAudit({ id: 'manual-1', type: 'judge_attempt', at: 30 });
    controller.appendAudit({ id: 'manual-1', type: 'judge_attempt', at: 30 });
    controller.appendAudit({ id: 'manual-2', type: 'degraded', at: 10 });

    const events = controller.getSnapshot().isolation.auditEvents;
    expect(events.map((event) => event.id)).toEqual(['manual-1', 'source-1', 'manual-2']);
    expect(events.filter((event) => event.id === 'manual-1')).toHaveLength(1);
  });
});
