/**
 * `createChatModeRuntime` 单测：法官席位补齐 / 状态落库 / 场景图策略 / 生成失败降级 / dispose。
 *
 * 全部使用 fake 端口，不访问 window / electronAPI / 真实模型。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSessionV3 } from '../../../../../../shared/types/chatMode.types';
import { createDefaultTrpgConfigV3 } from '../../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../../shared/types/groupChat.types';
import type { CharacterStateDef } from '../../../../../../shared/characterState/types';
import type { ImageGenerateRequest, ImagePort } from '../../ports/imagePort';
import type { LlmGenerateRequest, LlmGenerateResult, LlmPort } from '../../ports/llmPort';
import type { StateApplyResult, StatePort } from '../../ports/statePort';
import type { StoragePort, SessionSummaryV3 } from '../../ports/storagePort';
import { createChatModeRuntime } from '../createChatModeRuntime';
import type { ChatModeRuntimeOptions } from '../createChatModeRuntime';

const NOW = 1_700_000_000_000;
const ROLE_A = 'role-a';

/** role-a 的状态白名单（effectValidator 只接受 stateDefs 内的 key）。 */
const AFFINITY_DEF: CharacterStateDef = {
  key: 'affinity',
  label: '好感度',
  defaultValue: 0,
  isBuiltin: true,
  stages: [],
};

/** 构造席位（仅最小必需字段）。 */
function makeRole(id: string, kind: 'player' | 'judge' = 'player'): GroupChatRole {
  return {
    id,
    characterCardId: `card-${id}`,
    characterCardName: id,
    displayName: id,
    color: '#000000',
    enabled: true,
    order: 0,
    params: {},
    stateDefs: id === ROLE_A ? [AFFINITY_DEF] : [],
    memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
    knowledgeBaseIds: [],
    kind,
  };
}

/** 构造跑团会话：默认 2 名玩家（状态机要求 SETUP 前至少 2 名活跃玩家），无内置法官。 */
function makeSession(): ChatSessionV3 {
  const trpg = createDefaultTrpgConfigV3('老王');
  trpg.budget.maxRounds = 1;

  return {
    schemaVersion: 3,
    id: 'session-1',
    title: '运行时测试',
    mode: 'trpg',
    cast: [makeRole(ROLE_A), makeRole('role-b')],
    config: { trpg },
    messages: [],
    runtime: {
      status: 'idle',
      roundIndex: 0,
      phase: 'IDLE',
      totalLlmCalls: 0,
      totalTokens: 0,
    },
    createdAt: NOW,
    updatedAt: NOW,
  };
}

/** 全合法的法官裁决（同时可作为角色发言内容）。 */
function validReportJson(): string {
  return JSON.stringify({
    narration: ['甲推开门，走廊尽头传来脚步声。'],
    rulings: [
      {
        roleId: ROLE_A,
        actionId: 'act-1',
        outcome: 'success',
        summary: '成功推门',
        effects: [{ roleId: ROLE_A, key: 'affinity', delta: 3 }],
      },
    ],
    directed: [],
    hidden: [],
    nextPhase: 'next_round',
    roundBrief: '甲推开了门。',
  });
}

function makeLlm(): LlmPort {
  const generate = async (_request: LlmGenerateRequest): Promise<LlmGenerateResult> => ({
    content: validReportJson(),
    tokens: 10,
  });
  return { generate, stream: generate };
}

/** 无状态 / 无存储 / 无图像的默认覆盖，聚焦单个能力。 */
function baseOverrides(): Partial<ChatModeRuntimeOptions> {
  return {
    llm: makeLlm(),
    lore: null,
    memory: null,
    state: null,
    image: null,
    storage: null,
    autoSave: false,
    now: () => NOW,
  };
}

function makeState(): StatePort {
  return {
    read: vi.fn(async () => ({})),
    readMany: vi.fn(async () => ({})),
    apply: vi.fn(
      async (): Promise<StateApplyResult> => ({ applied: 1, rejected: [], committed: true }),
    ),
  };
}

function makeImage(result: { dataUrl?: string; error?: string } | Error): ImagePort {
  const generate = vi.fn(async (_request: ImageGenerateRequest) => {
    if (result instanceof Error) throw result;
    return result;
  });
  return { generate };
}

function makeStorage(): StoragePort & { save: ReturnType<typeof vi.fn> } {
  return {
    load: vi.fn(async () => null),
    save: vi.fn(async () => undefined),
    list: vi.fn(async (): Promise<SessionSummaryV3[]> => []),
    remove: vi.fn(async () => undefined),
  };
}

/** 让 fire-and-forget 的回调完成一轮微任务。 */
function flushAsync(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createChatModeRuntime · 法官席位', () => {
  it('trpg 且缺法官时自动补一个固定法官席位并同步 judgeRoleId（不可变更新）', () => {
    const session = makeSession();
    const runtime = createChatModeRuntime({ session, ...baseOverrides() });

    const next = runtime.orchestrator.getSession();
    expect(next).not.toBe(session);
    expect(session.cast).toHaveLength(2);
    expect(next.cast).toHaveLength(3);

    const judge = next.cast.find((role) => role.kind === 'judge');
    expect(judge?.id).toBe('judge');
    expect(judge?.displayName).toBe('老王');
    expect(judge?.enabled).toBe(true);
    expect(judge?.order).toBe(-1);
    expect(next.config.trpg?.judgeRoleId).toBe('judge');

    runtime.dispose();
  });

  it('非跑团模式不补法官席位', () => {
    const session = { ...makeSession(), mode: 'script' as const };
    const runtime = createChatModeRuntime({ session, ...baseOverrides() });

    expect(runtime.orchestrator.getSession().cast).toHaveLength(2);
    expect(runtime.orchestrator.getSession().config.trpg?.judgeRoleId).toBeUndefined();

    runtime.dispose();
  });
});

describe('createChatModeRuntime · 状态落库', () => {
  it('发布产生的 effects 通过 state.apply 落库（chatId 按会话隔离）', async () => {
    const state = makeState();
    const runtime = createChatModeRuntime({ session: makeSession(), ...baseOverrides(), state });

    await runtime.orchestrator.start();
    await flushAsync();

    const apply = state.apply as unknown as { mock: { calls: unknown[] } };
    expect(apply.mock.calls.length).toBeGreaterThanOrEqual(1);

    const first = apply.mock.calls[0] as [{ effects: Array<{ roleId: string; key: string; delta: number }>; chatIdOf: (roleId: string) => string }];
    expect(first[0].effects).toContainEqual({ roleId: ROLE_A, key: 'affinity', delta: 3 });
    expect(first[0].chatIdOf(ROLE_A)).toBe(`session-1:${ROLE_A}`);

    runtime.dispose();
  });

  it('state.apply 失败只告警，不抛给编排层', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const state = makeState();
    (state.apply as unknown as { mockImplementation: (fn: () => Promise<StateApplyResult>) => void })
      .mockImplementation(async () => {
        throw new Error('写盘失败');
      });

    const runtime = createChatModeRuntime({ session: makeSession(), ...baseOverrides(), state });
    await runtime.orchestrator.start();
    await flushAsync();

    expect(warn).toHaveBeenCalledWith('[ChatMode][state] 状态落库失败:', expect.any(Error));
    runtime.dispose();
  });
});

describe('createChatModeRuntime · 场景图', () => {
  it('imagePolicy=always 时 publish 后自动出图并回写时间线', async () => {
    const image = makeImage({ dataUrl: 'data:image/png;base64,IMG' });
    const runtime = createChatModeRuntime({
      session: makeSession(),
      ...baseOverrides(),
      image,
      imagePolicy: 'always',
    });

    await runtime.orchestrator.start();

    await vi.waitFor(() => {
      expect(image.generate).toHaveBeenCalled();
    });
    await flushAsync();

    const session = runtime.orchestrator.getSession();
    const narration = [...session.messages]
      .reverse()
      .find((message) => message.kind === 'narration' && message.visibility === 'public');
    expect(narration).toBeDefined();

    const timelineItem = runtime.controller
      .getSnapshot()
      .timeline.find((item) => item.id === narration?.id);
    expect(timelineItem?.imageUrl).toBe('data:image/png;base64,IMG');

    runtime.dispose();
  });

  it('imagePolicy=never 时不触发出图', async () => {
    const image = makeImage({ dataUrl: 'data:image/png;base64,IMG' });
    const runtime = createChatModeRuntime({
      session: makeSession(),
      ...baseOverrides(),
      image,
      imagePolicy: 'never',
    });

    await runtime.orchestrator.start();
    await flushAsync();

    expect(image.generate).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it('生成失败返回 { success:false, error } 且不抛异常', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const session = makeSession();
    session.messages = [
      {
        id: 'm-narration',
        sessionId: session.id,
        roundIndex: 1,
        phase: 'publication',
        authorId: 'judge',
        kind: 'narration',
        visibility: 'public',
        content: '雨夜的街道空无一人。',
        createdAt: NOW,
      },
    ];

    const runtime = createChatModeRuntime({
      session,
      ...baseOverrides(),
      image: makeImage({ error: 'SD 未启动' }),
    });

    const result = await runtime.generateSceneImage();
    expect(result).toEqual({ success: false, error: 'SD 未启动', messageId: 'm-narration' });
    expect(warn).toHaveBeenCalledWith('[ChatMode][image] 场景图生成失败:', 'SD 未启动');

    runtime.dispose();
  });

  it('图像端口抛错时转为 error 结果', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const session = makeSession();
    session.messages = [
      {
        id: 'm-narration',
        sessionId: session.id,
        roundIndex: 1,
        phase: 'publication',
        authorId: 'judge',
        kind: 'narration',
        visibility: 'public',
        content: '雨夜的街道空无一人。',
        createdAt: NOW,
      },
    ];

    const runtime = createChatModeRuntime({
      session,
      ...baseOverrides(),
      image: makeImage(new Error('连接被拒绝')),
    });

    await expect(runtime.generateSceneImage()).resolves.toEqual({
      success: false,
      error: '连接被拒绝',
      messageId: 'm-narration',
    });

    runtime.dispose();
  });
});

describe('createChatModeRuntime · 法官链路接线', () => {
  const JUDGE_MARKER = '你是跑团主持人';

  function isJudgeRequest(request: LlmGenerateRequest): boolean {
    return request.messages.some((message) => message.content.includes(JUDGE_MARKER));
  }

  it('一轮两次法官尝试写入 session.runtime.judgeAttempts（首次失败 → L1 修复成功）', async () => {
    const requests: LlmGenerateRequest[] = [];
    const storage = makeStorage();
    let judgeCalls = 0;
    const generate = async (request: LlmGenerateRequest): Promise<LlmGenerateResult> => {
      requests.push(request);
      if (isJudgeRequest(request)) {
        judgeCalls += 1;
        return { content: judgeCalls === 1 ? '我无法裁决。' : validReportJson(), tokens: 4 };
      }
      return { content: '我推门进去。', tokens: 2 };
    };

    const runtime = createChatModeRuntime({
      session: makeSession(),
      ...baseOverrides(),
      llm: { generate, stream: generate },
      storage,
      autoSave: true,
    });

    await runtime.orchestrator.start();
    await flushAsync();

    const attempts = runtime.orchestrator.getSession().runtime.judgeAttempts ?? [];
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toMatchObject({ roundIndex: 1, attempt: 1, ok: false, degraded: true });
    expect(attempts[0].errorCodes?.length ?? 0).toBeGreaterThan(0);
    expect(attempts[1]).toMatchObject({ roundIndex: 1, attempt: 2, ok: true, degraded: false });

    // dispose 触发 flush：落库快照同样携带尝试记录（onSessionChange → pending-write）
    runtime.dispose();
    const saved = storage.save.mock.calls.at(-1)?.[0] as ChatSessionV3 | undefined;
    expect(saved?.runtime.judgeAttempts).toHaveLength(2);
  });

  it('隔离检查器的 promptText 与本次真实 LLM 请求完全一致', async () => {
    const requests: LlmGenerateRequest[] = [];
    const generate = async (request: LlmGenerateRequest): Promise<LlmGenerateResult> => {
      requests.push(request);
      return { content: isJudgeRequest(request) ? validReportJson() : '我推门进去。', tokens: 2 };
    };

    const runtime = createChatModeRuntime({
      session: makeSession(),
      ...baseOverrides(),
      llm: { generate, stream: generate },
    });

    await runtime.orchestrator.start();
    await flushAsync();

    const firstRoleRequest = requests.find((request) => !isJudgeRequest(request));
    const realPrompt = firstRoleRequest?.messages.find((message) => message.role === 'user')?.content;
    expect(realPrompt).toBeTruthy();

    const snapshot = runtime.controller.getSnapshot();
    expect(snapshot.isolation.views[ROLE_A]?.promptText).toBe(realPrompt);

    runtime.dispose();
  });

  it('happy path 后 controller 快照 preview 非空且条目与路由结果一致', async () => {
    const runtime = createChatModeRuntime({ session: makeSession(), ...baseOverrides() });

    await runtime.orchestrator.start();
    await flushAsync();

    const preview = runtime.controller.getSnapshot().preview;
    expect(preview).not.toBeNull();
    // 默认裁决：1 narration + 1 ruling + 1 brief
    expect(preview?.map((item) => item.kind)).toEqual(['narration', 'ruling', 'brief']);

    runtime.dispose();
  });
});

describe('createChatModeRuntime · pending-write 重试', () => {
  it('前两次写失败第三次成功：共调用 3 次并在成功后清空 pending', async () => {
    vi.useFakeTimers();
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const storage = makeStorage();
    storage.save
      .mockRejectedValueOnce(new Error('磁盘忙'))
      .mockRejectedValueOnce(new Error('磁盘忙'))
      .mockResolvedValueOnce(undefined);

    const runtime = createChatModeRuntime({
      session: makeSession(),
      ...baseOverrides(),
      storage,
      autoSave: true,
    });

    await runtime.orchestrator.interrupt('测试中断');
    await vi.advanceTimersByTimeAsync(800);
    expect(storage.save).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(storage.save).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(2000);
    expect(storage.save).toHaveBeenCalledTimes(3);

    expect(warn).toHaveBeenCalledWith(
      '[ChatMode][storage] 写入失败，进入 pending-write（第 1 次重试）',
      expect.any(Error),
    );
    expect(info).toHaveBeenCalledWith('[ChatMode][storage] pending-write 重试成功');

    // pending 已清空：dispose 与后续计时器都不应再触发写入
    runtime.dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(storage.save).toHaveBeenCalledTimes(3);

    vi.useRealTimers();
  });

  it('dispose 时仍 pending 会再尝试一次，且不再排期重试', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const storage = makeStorage();
    storage.save.mockRejectedValue(new Error('磁盘忙'));

    const runtime = createChatModeRuntime({
      session: makeSession(),
      ...baseOverrides(),
      storage,
      autoSave: true,
    });

    await runtime.orchestrator.interrupt('测试中断');
    await vi.advanceTimersByTimeAsync(800);
    expect(storage.save).toHaveBeenCalledTimes(1);

    runtime.dispose();
    expect(storage.save).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(10000);
    expect(storage.save).toHaveBeenCalledTimes(2);

    vi.useRealTimers();
  });
});

describe('createChatModeRuntime · dispose', () => {
  it('dispose 幂等：立即 flush 一次保存，之后不再排期保存', async () => {
    vi.useFakeTimers();
    const storage = makeStorage();
    const runtime = createChatModeRuntime({
      session: makeSession(),
      ...baseOverrides(),
      storage,
      autoSave: true,
    });

    // 触发一次会话变更（commit → onSessionChange → scheduleSave）
    await runtime.orchestrator.interrupt('测试中断');
    expect(storage.save).not.toHaveBeenCalled();

    runtime.dispose();
    expect(storage.save).toHaveBeenCalledTimes(1);
    expect(storage.save.mock.calls[0]?.[0]).toBe(runtime.orchestrator.getSession());

    runtime.dispose();
    expect(storage.save).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(2000);
    expect(storage.save).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
  });
});
