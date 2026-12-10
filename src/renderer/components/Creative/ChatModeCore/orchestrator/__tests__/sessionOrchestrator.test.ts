import { describe, it, expect, vi } from 'vitest';
import type {
  ChatSessionV3,
  RoundPhase,
} from '../../../../../../shared/types/chatMode.types';
import {
  createDefaultChatRuntime,
  createDefaultTrpgConfigV3,
  DEFAULT_TRPG_BUDGET,
} from '../../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../../shared/types/groupChat.types';
import { CheckpointStore } from '../checkpoint';
import { SessionOrchestrator } from '../sessionOrchestrator';
import type {
  JudgeTurnResult,
  OrchestratorEvent,
  RoleTurnResult,
  RoundExecutor,
} from '../sessionOrchestrator';
import type { Clock } from '../watchdog';

/**
 * 手动推进的假时钟：只维护逻辑时间与待触发计时器，
 * `advance(ms)` 按到期顺序执行回调（含回调内新注册的计时器）。
 */
class FakeClock implements Clock {
  private current = 0;
  private seq = 0;
  private timers: Array<{ id: number; at: number; callback: () => void }> = [];

  now(): number {
    return this.current;
  }

  setTimeout(callback: () => void, ms: number): unknown {
    const id = ++this.seq;
    this.timers.push({ id, at: this.current + ms, callback });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.timers = this.timers.filter((timer) => timer.id !== handle);
  }

  /** 推进逻辑时间并触发所有到期回调。 */
  advance(ms: number): void {
    const target = this.current + ms;
    for (;;) {
      const due = this.timers
        .filter((timer) => timer.at <= target)
        .sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;

      this.timers = this.timers.filter((timer) => timer !== due);
      this.current = due.at;
      due.callback();
    }
    this.current = target;
  }
}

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

/** 构造一局标准的跑团会话：2 名玩家 + 1 名法官。 */
function makeSession(maxRounds = 3): ChatSessionV3 {
  return {
    schemaVersion: 3,
    id: 'session-1',
    title: '测试跑团',
    mode: 'trpg',
    cast: [makeRole('a', 0, 'player'), makeRole('b', 1, 'player'), makeRole('judge', 2, 'judge')],
    config: {
      trpg: {
        ...createDefaultTrpgConfigV3('法官'),
        judgeRoleId: 'judge',
        budget: { ...DEFAULT_TRPG_BUDGET, maxRounds },
      },
    },
    messages: [],
    runtime: createDefaultChatRuntime(),
    createdAt: 0,
    updatedAt: 0,
  };
}

interface FakeExecutorHandle {
  executor: RoundExecutor;
  calls: string[];
  publishedRounds: number[];
}

/** 记录调用顺序的 fake executor；可被用例局部覆盖。 */
function createFakeExecutor(overrides: Partial<RoundExecutor> = {}): FakeExecutorHandle {
  const calls: string[] = [];
  const publishedRounds: number[] = [];

  const base: RoundExecutor = {
    openRound: async ({ session }) => {
      calls.push('openRound');
      return { ...session, updatedAt: session.updatedAt + 1 };
    },
    runRoleTurn: async ({ roleId }) => {
      calls.push(`role:${roleId}`);
      return { roleId, content: `${roleId} 的申报` };
    },
    runJudgeTurn: async ({ roundIndex }): Promise<JudgeTurnResult> => {
      calls.push('judge');
      return { raw: `第 ${roundIndex} 轮裁决` };
    },
    publish: async ({ session, roundIndex }) => {
      calls.push('publish');
      publishedRounds.push(roundIndex);
      return { ...session, updatedAt: session.updatedAt + 1 };
    },
    closeRound: async ({ session }) => {
      calls.push('closeRound');
      return { session, ended: false };
    },
  };

  return { executor: { ...base, ...overrides }, calls, publishedRounds };
}

/** 等待若干微任务，让被调的异步链推进到下一个可观察点。 */
async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 12; index += 1) {
    await Promise.resolve();
  }
}

describe('SessionOrchestrator · 单轮推进', () => {
  it('start() 按 openRound → 每个角色 → 法官 → publish → closeRound 顺序跑完一轮', async () => {
    const clock = new FakeClock();
    const { executor, calls } = createFakeExecutor();
    const events: OrchestratorEvent[] = [];
    const orchestrator = new SessionOrchestrator({
      session: makeSession(),
      executor,
      clock,
      maxRoundsPerBurst: 1,
      onEvent: (event) => events.push(event),
    });

    await orchestrator.start();

    expect(calls).toEqual(['openRound', 'role:a', 'role:b', 'judge', 'publish', 'closeRound']);
    const state = orchestrator.getState();
    expect(state.round.phase).toBe('ROUND_CLOSE');
    expect(state.round.roundIndex).toBe(1);
    expect(state.status).toBe('paused');
    expect(events.some((event) => event.type === 'budget_pause')).toBe(true);
  });

  it('每次进入阶段都保存 checkpoint，最新一份对应当前阶段', async () => {
    const clock = new FakeClock();
    const { executor } = createFakeExecutor();
    const checkpoints = new CheckpointStore<ChatSessionV3>();
    const orchestrator = new SessionOrchestrator({
      session: makeSession(),
      executor,
      clock,
      checkpoints,
      maxRoundsPerBurst: 1,
    });

    await orchestrator.start();

    expect(checkpoints.size()).toBeGreaterThan(0);
    expect(checkpoints.latest()?.phase).toBe('ROUND_CLOSE');
    expect(checkpoints.latest()?.roundIndex).toBe(1);
  });

  it('step() 严格按状态机顺序逐阶段推进（一次只做一个角色）', async () => {
    const clock = new FakeClock();
    const { executor, calls } = createFakeExecutor();
    const orchestrator = new SessionOrchestrator({ session: makeSession(), executor, clock });

    const phases: RoundPhase[] = [orchestrator.getState().round.phase];
    await orchestrator.step();
    phases.push(orchestrator.getState().round.phase);
    expect(calls).toEqual([]);

    await orchestrator.step();
    phases.push(orchestrator.getState().round.phase);
    expect(calls).toEqual(['openRound']);

    await orchestrator.step();
    phases.push(orchestrator.getState().round.phase);
    expect(calls).toEqual(['openRound', 'role:a']);

    await orchestrator.step();
    expect(calls).toEqual(['openRound', 'role:a', 'role:b']);

    await orchestrator.step();
    expect(calls).toEqual(['openRound', 'role:a', 'role:b', 'judge']);
    expect(orchestrator.getState().round.phase).toBe('ADJUDICATING');

    await orchestrator.step();
    expect(calls).toEqual(['openRound', 'role:a', 'role:b', 'judge', 'publish']);
    expect(orchestrator.getState().round.phase).toBe('PUBLISHING');

    await orchestrator.step();
    expect(calls).toEqual(['openRound', 'role:a', 'role:b', 'judge', 'publish', 'closeRound']);
    expect(orchestrator.getState().round.phase).toBe('ROUND_CLOSE');

    expect(phases).toEqual(['IDLE', 'SETUP', 'ROUND_OPEN', 'DECLARING']);
  });
});

describe('SessionOrchestrator · 预算', () => {
  it('maxRoundsPerBurst=1 时连跑 2 轮后自动 paused，并广播 budget_pause', async () => {
    const clock = new FakeClock();
    const { executor, publishedRounds } = createFakeExecutor();
    const events: OrchestratorEvent[] = [];
    const orchestrator = new SessionOrchestrator({
      session: makeSession(3),
      executor,
      clock,
      maxRoundsPerBurst: 1,
      onEvent: (event) => events.push(event),
    });

    await orchestrator.start();
    expect(orchestrator.getState().status).toBe('paused');
    expect(orchestrator.getState().roundsInBurst).toBe(1);

    await orchestrator.run();
    expect(publishedRounds).toEqual([1, 2]);
    expect(orchestrator.getState().status).toBe('paused');
    expect(orchestrator.getState().roundsInBurst).toBe(1);

    const pauses = events.filter((event) => event.type === 'budget_pause');
    expect(pauses).toHaveLength(2);
  });
});

describe('SessionOrchestrator · 超时降级', () => {
  it('角色超时标 absent 并继续到法官', async () => {
    const clock = new FakeClock();
    let notifyRoleStarted: (() => void) | undefined;
    const roleStarted = new Promise<void>((resolve) => {
      notifyRoleStarted = resolve;
    });

    const { executor, calls } = createFakeExecutor({
      runRoleTurn: ({ roleId }) => {
        if (roleId === 'a') {
          notifyRoleStarted?.();
          // 永不 resolve：只能靠看门狗超时结束
          return new Promise<RoleTurnResult>(() => undefined);
        }
        return Promise.resolve({ roleId, content: `${roleId} 的申报` });
      },
    });

    const orchestrator = new SessionOrchestrator({
      session: makeSession(),
      executor,
      clock,
      maxRoundsPerBurst: 1,
      roleTimeoutMs: 1000,
      judgeTimeoutMs: 5000,
    });

    const running = orchestrator.start();
    await roleStarted;
    clock.advance(1000);
    await running;

    expect(orchestrator.getState().absentRoleIds).toEqual(['a']);
    expect(calls).toContain('judge');
    expect(orchestrator.getState().round.phase).toBe('ROUND_CLOSE');
  });

  it('法官超时降级为空裁决 → ADJUDICATING → PUBLISHING → ROUND_CLOSE（不得回退到 DECLARING）', async () => {
    const clock = new FakeClock();
    let notifyJudgeStarted: (() => void) | undefined;
    const judgeStarted = new Promise<void>((resolve) => {
      notifyJudgeStarted = resolve;
    });
    let publishedDeclarations: RoleTurnResult[] | undefined;

    const { executor, calls, publishedRounds } = createFakeExecutor({
      runJudgeTurn: () => {
        notifyJudgeStarted?.();
        return new Promise<JudgeTurnResult>(() => undefined);
      },
      publish: async ({ session, roundIndex, declarations }) => {
        calls.push('publish');
        publishedRounds.push(roundIndex);
        publishedDeclarations = declarations;
        return { ...session, updatedAt: session.updatedAt + 1 };
      },
    });

    const events: OrchestratorEvent[] = [];
    const orchestrator = new SessionOrchestrator({
      session: makeSession(),
      executor,
      clock,
      maxRoundsPerBurst: 1,
      roleTimeoutMs: 1000,
      judgeTimeoutMs: 2000,
      onEvent: (event) => events.push(event),
    });

    const running = orchestrator.start();
    await judgeStarted;
    clock.advance(2000);
    await running;

    // 降级空裁决交回发布阶段：本轮已收集的申报必须保留并交给 publish
    expect(orchestrator.getState().round.phase).toBe('ROUND_CLOSE');
    expect(publishedRounds).toEqual([1]);
    expect(publishedDeclarations?.map((item) => item.roleId)).toEqual(['a', 'b']);

    const degraded = events.find((event) => event.type === 'judge_degraded');
    expect(degraded?.reason).toContain('本轮裁决暂缺');

    // checklist 二4：ROUND_CLOSE → ROUND_OPEN 是唯一回边，ADJUDICATING 之后只能是 PUBLISHING
    const phases = events
      .filter((event) => event.type === 'phase_enter')
      .map((event) => event.phase);
    const adjudicatingAt = phases.indexOf('ADJUDICATING');
    expect(adjudicatingAt).toBeGreaterThanOrEqual(0);
    expect(phases.slice(adjudicatingAt)).toEqual(['ADJUDICATING', 'PUBLISHING', 'ROUND_CLOSE']);
    expect(
      phases.some((phase, index) => phase === 'DECLARING' && phases[index - 1] === 'ADJUDICATING')
    ).toBe(false);
  });
});

describe('SessionOrchestrator · 中断与恢复', () => {
  it('interrupt() 后迟到结果被丢弃，resume() 回到中断前阶段', async () => {
    const clock = new FakeClock();
    let notifyRoleStarted: (() => void) | undefined;
    const roleStarted = new Promise<void>((resolve) => {
      notifyRoleStarted = resolve;
    });
    let resolveRole: ((result: RoleTurnResult) => void) | undefined;
    let attempts = 0;

    const { executor, calls } = createFakeExecutor({
      runRoleTurn: ({ roleId }) => {
        calls.push(`role:${roleId}`);
        attempts += 1;
        if (attempts === 1) {
          notifyRoleStarted?.();
          return new Promise<RoleTurnResult>((resolve) => {
            resolveRole = resolve;
          });
        }
        return Promise.resolve({ roleId, content: '恢复后的申报' });
      },
    });

    const orchestrator = new SessionOrchestrator({
      session: makeSession(),
      executor,
      clock,
      maxRoundsPerBurst: 3,
    });

    const running = orchestrator.start();
    await roleStarted;

    await orchestrator.interrupt('测试中断');
    expect(orchestrator.getState().status).toBe('interrupted');
    expect(orchestrator.getState().round.phase).toBe('INTERRUPTED');

    const sessionAfterInterrupt = orchestrator.getSession();
    resolveRole?.({ roleId: 'a', content: '迟到的申报' });
    await running;

    // 迟到结果不得推进阶段、不得写入 session
    expect(orchestrator.getState().round.phase).toBe('INTERRUPTED');
    expect(orchestrator.getSession()).toEqual(sessionAfterInterrupt);

    await orchestrator.resume();
    expect(orchestrator.getState().round.phase).toBe('DECLARING');
    expect(orchestrator.getState().status).toBe('paused');

    // 迟到结果被丢弃时游标未前进：恢复后再 step 会重新执行同一个角色
    await orchestrator.step();
    expect(calls.filter((call) => call === 'role:a')).toHaveLength(2);
    expect(orchestrator.getState().round.phase).toBe('DECLARING');
  });

  it('interject() 入队 1 条并 abort 当前流', async () => {
    const clock = new FakeClock();
    let notifyRoleStarted: (() => void) | undefined;
    const roleStarted = new Promise<void>((resolve) => {
      notifyRoleStarted = resolve;
    });
    let capturedSignal: AbortSignal | undefined;

    const { executor } = createFakeExecutor({
      runRoleTurn: ({ signal }) => {
        capturedSignal = signal;
        notifyRoleStarted?.();
        return new Promise<RoleTurnResult>(() => undefined);
      },
    });

    const orchestrator = new SessionOrchestrator({ session: makeSession(), executor, clock });
    void orchestrator.start();
    await roleStarted;
    await flushMicrotasks();

    await orchestrator.interject('我要插手', 'judge');

    expect(orchestrator.getInputQueue().size()).toBe(1);
    expect(capturedSignal?.aborted).toBe(true);
    expect(orchestrator.getState().status).toBe('interrupted');

    // 清场：避免悬挂的假调用影响后续用例
    orchestrator.dispose();
  });
});

describe('SessionOrchestrator · 关闭与幂等', () => {
  it('dispose() 后 step() 不产生任何 executor 调用与回调', async () => {
    const clock = new FakeClock();
    const { executor, calls } = createFakeExecutor();
    const onEvent = vi.fn();
    const onStateChange = vi.fn();
    const orchestrator = new SessionOrchestrator({
      session: makeSession(),
      executor,
      clock,
      maxRoundsPerBurst: 1,
      onEvent,
      onStateChange,
    });

    await orchestrator.start();
    const callsBeforeDispose = calls.length;

    orchestrator.dispose();
    expect(orchestrator.getState().status).toBe('ended');
    expect(orchestrator.getState().round.phase).toBe('ENDED');

    onEvent.mockClear();
    onStateChange.mockClear();

    await orchestrator.step();
    await orchestrator.run();
    await orchestrator.interrupt();
    await orchestrator.resume();
    await orchestrator.interject('无效介入');

    expect(calls.length).toBe(callsBeforeDispose);
    expect(onEvent).not.toHaveBeenCalled();
    expect(onStateChange).not.toHaveBeenCalled();
  });

  it('同一轮只调用一次 publish（跨 3 轮各 1 次，无重复）', async () => {
    const clock = new FakeClock();
    const { executor, publishedRounds } = createFakeExecutor();
    const orchestrator = new SessionOrchestrator({
      session: makeSession(3),
      executor,
      clock,
      maxRoundsPerBurst: 1,
    });

    await orchestrator.start();
    await orchestrator.run();
    await orchestrator.run();
    expect(publishedRounds).toEqual([1, 2, 3]);

    // 收尾：ROUND_CLOSE → ENDED，期间不得再发布同一轮
    await orchestrator.step();
    expect(orchestrator.getState().round.phase).toBe('ENDED');
    expect(orchestrator.getState().status).toBe('ended');
    expect(publishedRounds).toEqual([1, 2, 3]);
  });
});

describe('SessionOrchestrator · 崩溃恢复（checkpoint）', () => {
  it('restoreFromCheckpoint() 从最近检查点恢复 phase / roundIndex 并置为 interrupted', () => {
    const clock = new FakeClock();
    const { executor } = createFakeExecutor();
    const checkpoints = new CheckpointStore<ChatSessionV3>();
    const session = makeSession();
    checkpoints.save({ roundIndex: 2, phase: 'DECLARING', epoch: 0, snapshot: session });

    const events: OrchestratorEvent[] = [];
    const orchestrator = new SessionOrchestrator({
      session,
      executor,
      clock,
      checkpoints,
      restoreOnCrash: false,
      onEvent: (event) => events.push(event),
    });

    expect(orchestrator.restoreFromCheckpoint()).toBe(true);

    const state = orchestrator.getState();
    expect(state.status).toBe('interrupted');
    expect(state.round.phase).toBe('DECLARING');
    expect(state.round.roundIndex).toBe(2);

    // 会话运行时同步为 waiting_user，供 UI 展示「等待用户决定是否继续」
    expect(orchestrator.getSession().runtime.status).toBe('waiting_user');
    expect(orchestrator.getSession().runtime.phase).toBe('DECLARING');
    expect(orchestrator.getSession().runtime.roundIndex).toBe(2);

    const interrupted = events.find((event) => event.type === 'interrupted');
    expect(interrupted?.reason).toContain('从检查点恢复');
  });

  it('构造时若上次运行态为 running（异常退出）则自动从检查点恢复', () => {
    const clock = new FakeClock();
    const { executor } = createFakeExecutor();
    const checkpoints = new CheckpointStore<ChatSessionV3>();
    const crashed: ChatSessionV3 = {
      ...makeSession(),
      runtime: { ...createDefaultChatRuntime(), status: 'running' },
    };
    checkpoints.save({ roundIndex: 3, phase: 'ADJUDICATING', epoch: 0, snapshot: crashed });

    const events: OrchestratorEvent[] = [];
    const orchestrator = new SessionOrchestrator({
      session: crashed,
      executor,
      clock,
      checkpoints,
      onEvent: (event) => events.push(event),
    });

    const state = orchestrator.getState();
    expect(state.status).toBe('interrupted');
    expect(state.round.phase).toBe('ADJUDICATING');
    expect(state.round.roundIndex).toBe(3);
    expect(orchestrator.getSession().runtime.status).toBe('waiting_user');
    expect(events.some((event) => event.type === 'interrupted')).toBe(true);
  });

  it('无可恢复检查点时返回 false，且保持 idle 不改任何状态', () => {
    const clock = new FakeClock();
    const { executor } = createFakeExecutor();
    const session = makeSession();
    const orchestrator = new SessionOrchestrator({
      session,
      executor,
      clock,
      restoreOnCrash: false,
    });

    expect(orchestrator.restoreFromCheckpoint()).toBe(false);
    expect(orchestrator.getState().status).toBe('idle');
    expect(orchestrator.getState().round.phase).toBe('IDLE');
    expect(orchestrator.getSession()).toBe(session);
  });
});

describe('SessionOrchestrator · 角色连续失败禁用（checklist 十一 降级矩阵）', () => {
  it('同一角色连续 3 轮超时后写入 disabledRoleIds、广播 role_disabled，且第 4 轮不再调用', async () => {
    const clock = new FakeClock();
    const waiters: Array<() => void> = [];
    let roleACalls = 0;

    const { executor, calls } = createFakeExecutor({
      runRoleTurn: ({ roleId }) => {
        calls.push(`role:${roleId}`);
        if (roleId === 'a') {
          roleACalls += 1;
          waiters.shift()?.();
          // 永不 resolve：只能靠看门狗超时结束
          return new Promise<RoleTurnResult>(() => undefined);
        }
        return Promise.resolve({ roleId, content: `${roleId} 的申报` });
      },
    });

    const events: OrchestratorEvent[] = [];
    const orchestrator = new SessionOrchestrator({
      session: makeSession(5),
      executor,
      clock,
      maxRoundsPerBurst: 4,
      roleTimeoutMs: 1000,
      judgeTimeoutMs: 5000,
      onEvent: (event) => events.push(event),
    });

    const running = orchestrator.start();
    for (let round = 1; round <= 3; round += 1) {
      await new Promise<void>((resolve) => waiters.push(resolve));
      clock.advance(1000);
    }
    await running;

    expect(roleACalls).toBe(3);
    expect(orchestrator.getSession().runtime.disabledRoleIds).toEqual(['a']);
    expect(
      events.filter((event) => event.type === 'role_disabled').map((event) => event.roleId)
    ).toEqual(['a']);

    // 4 轮都开了场，但角色 a 只被调用 3 次：第 4 轮已被过滤
    expect(calls.filter((call) => call === 'openRound')).toHaveLength(4);
    expect(calls.filter((call) => call === 'role:a')).toHaveLength(3);
    expect(orchestrator.getState().round.roundIndex).toBe(4);
  });
});

describe('CEO 决策护栏：超时语义（ms <= 0 = 不设总时长）', () => {
  it('roleTimeoutMs = 0 时全程不 abort，角色申报照原样计入（不被误判为超时缺席）', async () => {
    const clock = new FakeClock();
    let releaseRole: ((value: RoleTurnResult) => void) | undefined;
    let roleSignal: AbortSignal | undefined;
    let notifyStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });

    const { executor, calls } = createFakeExecutor({
      runRoleTurn: ({ roleId, signal }) => {
        if (roleId !== 'a') return Promise.resolve({ roleId, content: `${roleId} 的申报` });
        calls.push('role:a');
        roleSignal = signal;
        notifyStarted?.();
        return new Promise<RoleTurnResult>((resolve) => {
          releaseRole = resolve;
        });
      },
    });

    const orchestrator = new SessionOrchestrator({
      session: makeSession(),
      executor,
      clock,
      maxRoundsPerBurst: 1,
      roleTimeoutMs: 0, // CEO 决策：0 = 不设总时长
      judgeTimeoutMs: 0,
    });

    const running = orchestrator.start();
    await started;
    // 推进 10 分钟：旧实现（总时长 60s/120s）在这种场景下必然 abort
    clock.advance(10 * 60 * 1000);
    await flushMicrotasks();

    expect(roleSignal?.aborted).toBe(false);

    releaseRole?.({ roleId: 'a', content: 'a 的申报' });
    await running;

    expect(orchestrator.getState().absentRoleIds).toEqual([]);
    expect(calls).toContain('judge');
    expect(orchestrator.getState().round.phase).toBe('ROUND_CLOSE');
  });

  it('对照：withTimeout(ms > 0) 到点 abort 并返回 timedOut，ms = 0 永不布防', async () => {
    const clock = new FakeClock();
    const { executor } = createFakeExecutor({});
    const orchestrator = new SessionOrchestrator({ session: makeSession(), executor, clock });
    const invoke = (ms: number, task: (signal: AbortSignal) => Promise<string>) =>
      (
        orchestrator as unknown as {
          withTimeout: (
            key: string,
            ms: number,
            task: (signal: AbortSignal) => Promise<string>,
          ) => Promise<{ timedOut: boolean; value?: string }>;
        }
      ).withTimeout('probe', ms, task);

    // ms = 0：不布防，时钟推进 1 小时也不 abort，任务自己的结果原样返回
    let abortedOnZero = false;
    let releaseZero: ((value: string) => void) | undefined;
    const zeroTask = invoke(
      0,
      (signal) =>
        new Promise<string>((resolve) => {
          signal.addEventListener('abort', () => {
            abortedOnZero = true;
          });
          releaseZero = resolve;
        }),
    );
    clock.advance(3_600_000);
    expect(abortedOnZero).toBe(false);
    releaseZero?.('ok');
    await expect(zeroTask).resolves.toEqual({ timedOut: false, value: 'ok' });

    // ms > 0：到点 abort 并把 timedOut 交回调用方（与上面形成对照）
    let abortedOnPositive = false;
    const positiveTask = invoke(
      1000,
      (signal) =>
        new Promise<string>(() => {
          signal.addEventListener('abort', () => {
            abortedOnPositive = true;
          });
        }),
    );
    clock.advance(1000);
    await expect(positiveTask).resolves.toEqual({ timedOut: true });
    expect(abortedOnPositive).toBe(true);
  });
});

// [2026-11-10] P1-08 计数：3 轮「2 角色 + 1 法官」= 9 次；法官 L1 修复重试要按 2 次计。
// 修前实测同一份数据被记成 18（每轮加两遍）。
describe('P1-08 LLM 调用计数', () => {
  it('3 轮 × (2 角色 + 1 法官) = 9，不是 18', async () => {
    const clock = new FakeClock();
    const { executor } = createFakeExecutor();
    const orchestrator = new SessionOrchestrator({
      session: makeSession(3),
      executor,
      clock,
      maxRoundsPerBurst: 10,
    });

    await orchestrator.start();

    expect(orchestrator.getSession().runtime.totalLlmCalls).toBe(9);
  });

  it('法官 L1 修复重试按 llmCalls 计 2 次（单轮 2 角色 + 2 = 4）', async () => {
    const clock = new FakeClock();
    const { executor } = createFakeExecutor({
      runJudgeTurn: async (): Promise<JudgeTurnResult> => ({ raw: '裁决', llmCalls: 2 }),
    });
    const orchestrator = new SessionOrchestrator({
      session: makeSession(1),
      executor,
      clock,
      maxRoundsPerBurst: 10,
    });

    await orchestrator.start();

    expect(orchestrator.getSession().runtime.totalLlmCalls).toBe(4);
  });

  it('角色缺席不计调用次数', async () => {
    const clock = new FakeClock();
    const { executor } = createFakeExecutor({
      runRoleTurn: async ({ roleId }): Promise<RoleTurnResult> =>
        roleId === 'a' ? { roleId, content: '申报' } : { roleId, content: '', absent: true },
    });
    const orchestrator = new SessionOrchestrator({
      session: makeSession(1),
      executor,
      clock,
      maxRoundsPerBurst: 10,
    });

    await orchestrator.start();

    expect(orchestrator.getSession().runtime.totalLlmCalls).toBe(2);
  });

  it('复刻真实会话：3 轮各 2 角色 + 法官，第 3 轮法官重试一次 → 10（不是 18）', async () => {
    const clock = new FakeClock();
    let judgeCalls = 0;
    const { executor } = createFakeExecutor({
      runJudgeTurn: async (): Promise<JudgeTurnResult> => {
        judgeCalls += 1;
        // 前两轮 1 次，第三轮走 L1 修复重试 = 2 次
        return { raw: '裁决', llmCalls: judgeCalls >= 3 ? 2 : 1 };
      },
    });
    const orchestrator = new SessionOrchestrator({
      session: makeSession(3),
      executor,
      clock,
      maxRoundsPerBurst: 10,
    });

    await orchestrator.start();

    // 2 角色 ×3 轮 = 6，法官 1+1+2 = 4 → 10
    expect(orchestrator.getSession().runtime.totalLlmCalls).toBe(10);
  });
});

// [2026-11-10] P1-11：因单次连跑上限暂停时写 stopReason，与「本局结束」「用户暂停」区分开。
describe('P1-11 stopReason', () => {
  it('撞单次连跑上限 → paused + stopReason=burst_limit:N', async () => {
    const clock = new FakeClock();
    const { executor } = createFakeExecutor();
    const orchestrator = new SessionOrchestrator({
      session: makeSession(5),
      executor,
      clock,
      maxRoundsPerBurst: 1,
    });

    await orchestrator.start();

    const session = orchestrator.getSession();
    expect(session.runtime.status).toBe('paused');
    expect(session.runtime.phase).toBe('ROUND_CLOSE');
    expect(session.runtime.stopReason).toBe('burst_limit:1');
  });

  it('本局真正结束（ENDED）时不留 stopReason', async () => {
    const clock = new FakeClock();
    const { executor } = createFakeExecutor();
    const orchestrator = new SessionOrchestrator({
      session: makeSession(1),
      executor,
      clock,
      maxRoundsPerBurst: 10,
    });

    await orchestrator.start();

    const session = orchestrator.getSession();
    expect(session.runtime.phase).toBe('ENDED');
    expect(session.runtime.stopReason).toBeUndefined();
  });

  it('用户中断会清掉 stopReason', async () => {
    const clock = new FakeClock();
    const { executor } = createFakeExecutor();
    const orchestrator = new SessionOrchestrator({
      session: makeSession(5),
      executor,
      clock,
      maxRoundsPerBurst: 1,
    });

    await orchestrator.start();
    expect(orchestrator.getSession().runtime.stopReason).toBe('burst_limit:1');

    await orchestrator.interrupt('用户点停止');
    expect(orchestrator.getSession().runtime.stopReason).toBeUndefined();
  });
});
