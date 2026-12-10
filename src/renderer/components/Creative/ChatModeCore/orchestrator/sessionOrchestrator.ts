/**
 * 会话编排主干（编排层：顺序 / 预算 / 超时 / 中断 / 重试 / 状态流转）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 1.4
 * 依据：`spec.md` 二、2.1「状态机」与 2.2「单轮数据流」、六「编排层：预算、超时、幂等」、
 * 十一「异常降级矩阵」。
 *
 * 设计约束：
 * - 不 import React / UI 组件 / electronAPI / 具体适配器，只依赖领域层、编排层组件与注入的
 *   `RoundExecutor`；
 * - 阶段推进的唯一真源是 `domain/roundStateMachine`，非法转移抛 `IllegalTransitionError`
 *   并进入 `FAILED`；
 * - 所有 await 前后比对 `epoch`，`interrupt()` / `interject()` / `dispose()` 递增 epoch 并
 *   abort 在途请求，迟到的结果一律丢弃（不写 session、不切阶段）；
 * - 业务失败（角色超时、法官超时、发布失败等）走降级，只有状态机非法转移或会话结构缺失
 *   才进入 `FAILED`（spec 十一「明确区分不可恢复与可降级」）。
 */
import type {
  ChatSessionRuntimeV3,
  ChatSessionV3,
  RoundPhase,
} from '../../../../../shared/types/chatMode.types';
import { getModeProfile } from '../domain/modeProfile';
import {
  canTransition,
  createInitialRoundState,
  isTerminalPhase,
  resume as resumeRound,
  transition,
} from '../domain/roundStateMachine';
import type { RoundState, TransitionContext } from '../domain/roundStateMachine';
import { CheckpointStore } from './checkpoint';
import { InputQueue } from './inputQueue';
import { systemClock, Watchdog } from './watchdog';
import type { Clock } from './watchdog';

import { DEFAULT_TRPG_BUDGET } from '../../../../../shared/types/chatMode.types';

/** 一次角色申报的结果 */
export interface RoleTurnResult {
  roleId: string;
  content: string;
  tokens?: number;
  /** 超时/失败被跳过 */
  absent?: boolean;
  /**
   * [2026-11-09] 缺席原因（自由文本，用于审计与排障）：
   * `aborted` = 用户中断 / 超时；`empty` = 模型返回空内容；其余为调用异常的 message。
   * 由执行器写入，编排层只透传，不参与状态机判断。
   */
  absentReason?: string;
}

/** 一次法官裁决的结果（executor 内部已完成 parse + validate） */
export interface JudgeTurnResult {
  raw: string;
  tokens?: number;
  /** 校验后是否降级（L2/L3） */
  degraded?: boolean;
  /** 无有效裁决（需按降级矩阵处理） */
  empty?: boolean;
  /**
   * [2026-11-10] 本次裁决实际消耗的 LLM 调用次数（正常 1，L1 修复重试后 2）。
   *
   * 编排层按这个数字累计 `totalLlmCalls`；缺省按 1 处理。
   * 此前修复重试的第二次调用从未被计数，一轮真实 2 次调用只记 1 次。
   */
  llmCalls?: number;
}

/**
 * 阶段执行器：把「怎么取视图、怎么组提示词、怎么调模型、怎么发布」全部下沉到实现方，
 * 编排层只负责「顺序、预算、超时、中断、重试、状态流转」。
 */
export interface RoundExecutor {
  openRound?(input: { session: ChatSessionV3; roundIndex: number; signal: AbortSignal }): Promise<ChatSessionV3>;
  runRoleTurn(input: {
    session: ChatSessionV3;
    roleId: string;
    roundIndex: number;
    signal: AbortSignal;
  }): Promise<RoleTurnResult>;
  runJudgeTurn(input: {
    session: ChatSessionV3;
    roundIndex: number;
    declarations: RoleTurnResult[];
    signal: AbortSignal;
  }): Promise<JudgeTurnResult>;
  publish(input: {
    session: ChatSessionV3;
    roundIndex: number;
    judge: JudgeTurnResult;
    declarations: RoleTurnResult[];
  }): Promise<ChatSessionV3>;
  closeRound?(input: { session: ChatSessionV3; roundIndex: number }): Promise<{ session: ChatSessionV3; ended: boolean }>;
}

/** 编排器对外状态。 */
export type OrchestratorStatus = 'idle' | 'running' | 'paused' | 'interrupted' | 'ended' | 'failed';

/** 编排器状态快照（`getState()` 返回副本，外部修改不影响内部）。 */
export interface OrchestratorState {
  status: OrchestratorStatus;
  round: ReturnType<typeof createInitialRoundState>;
  /** 每次 interrupt/dispose 递增，用于丢弃迟到结果 */
  epoch: number;
  /** 本次连跑已完成的轮数 */
  roundsInBurst: number;
  /** 本轮缺席席位 */
  absentRoleIds: string[];
  /** 最近一次错误信息 */
  lastError?: string;
}

/** 编排事件类型。 */
export type OrchestratorEventType =
  | 'phase_enter'
  | 'role_start'
  | 'role_absent'
  | 'role_disabled'
  | 'judge_start'
  | 'judge_degraded'
  | 'publish'
  | 'round_close'
  | 'budget_pause'
  | 'interrupted'
  | 'failed'
  | 'disposed';

/** 编排事件（供 UI / 日志消费）。 */
export interface OrchestratorEvent {
  type: OrchestratorEventType;
  roundIndex: number;
  phase: RoundPhase;
  roleId?: string;
  reason?: string;
  at: number;
}

/** 构造选项。 */
export interface SessionOrchestratorOptions {
  session: ChatSessionV3;
  executor: RoundExecutor;
  clock?: Clock;
  checkpoints?: CheckpointStore<ChatSessionV3>;
  /** 一次自动推进最多跑多少轮；缺省取 session.config.trpg?.budget.maxRounds ?? DEFAULT_TRPG_BUDGET.maxRounds */
  maxRoundsPerBurst?: number;
  /** 角色**总时长**超时；`0` = 不设总时长。缺省取 budget.roleTimeoutMs ?? DEFAULT_TRPG_BUDGET.roleTimeoutMs */
  roleTimeoutMs?: number;
  /** 法官**总时长**超时；`0` = 不设总时长。缺省取 budget.judgeTimeoutMs ?? DEFAULT_TRPG_BUDGET.judgeTimeoutMs */
  judgeTimeoutMs?: number;
  onSessionChange?: (session: ChatSessionV3) => void;
  onStateChange?: (state: OrchestratorState) => void;
  onEvent?: (event: OrchestratorEvent) => void;
  /** 时钟毫秒；缺省 Date.now */
  now?: () => number;
  /**
   * 构造时若上次运行态为 `running`（说明上次异常退出），是否自动从检查点恢复。
   * 缺省 true；置 false 时由调用方显式调用 `restoreFromCheckpoint()`。
   */
  restoreOnCrash?: boolean;
}

/** 单次带超时调用的结果。 */
type TimedOutcome<T> = { timedOut: true } | { timedOut: false; value: T };

/** 超时哨兵（`unique symbol` 保证与业务结果不会撞值）。 */
const TIMEOUT: unique symbol = Symbol('session-orchestrator-timeout');

/**
 * 角色连续失败阈值。
 *
 * 依据 spec 十一「异常降级矩阵」第 2 条：某角色连续 3 次超时 / 调用失败即禁用该席位，
 * 避免后续每轮都为同一角色空等一个完整超时；禁用信息随 `session.runtime.disabledRoleIds`
 * 持久化，成功申报则清零计数。
 */
export const MAX_CONSECUTIVE_ROLE_FAILURES = 3;

/** 编排状态 → 会话运行时状态（`ChatSessionRuntimeV3.status`）。 */
const RUNTIME_STATUS: Record<OrchestratorStatus, ChatSessionRuntimeV3['status']> = {
  idle: 'idle',
  running: 'running',
  paused: 'paused',
  interrupted: 'waiting_user',
  ended: 'idle',
  failed: 'error',
};

/** 把未知异常转成可展示的中文/原始文案。 */
function toMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error);
}

/**
 * 会话编排器：跑团回合流程的唯一驱动者。
 *
 * 用法：
 * ```ts
 * const orchestrator = new SessionOrchestrator({ session, executor });
 * await orchestrator.start();  // 自动推进一轮（受预算约束）
 * ```
 *
 * 阶段推进顺序严格遵循 `roundStateMachine`：
 * `IDLE → SETUP → ROUND_OPEN → DECLARING（逐角色）→ ADJUDICATING → PUBLISHING → ROUND_CLOSE`。
 */
export class SessionOrchestrator {
  private readonly executor: RoundExecutor;
  private readonly checkpoints: CheckpointStore<ChatSessionV3>;
  private readonly watchdog: Watchdog;
  private readonly inputQueue = new InputQueue();
  private readonly maxRoundsPerBurst: number;
  private readonly roleTimeoutMs: number;
  private readonly judgeTimeoutMs: number;
  private readonly now: () => number;
  private readonly restoreOnCrash: boolean;
  private readonly onSessionChange?: (session: ChatSessionV3) => void;
  private readonly onStateChange?: (state: OrchestratorState) => void;
  private readonly onEvent?: (event: OrchestratorEvent) => void;

  private session: ChatSessionV3;
  private status: OrchestratorStatus = 'idle';
  private round: RoundState = createInitialRoundState();
  private epoch = 0;
  private roundsInBurst = 0;
  /**
   * [2026-11-10] 最近一次「为什么停下」。
   *
   * 只在因单次连跑上限暂停时写 `burst_limit:<N>`；重新运行 / 用户暂停 / 结束都会清空。
   * 会话 JSON 里因此能区分「本局跑完了」与「只是被连跑上限挡住了」。
   */
  private stopReason: string | undefined;
  private readonly absentRoleIds = new Set<string>();
  /** 角色连续失败计数（成功申报即清零） */
  private readonly roleFailures = new Map<string, number>();
  private lastError: string | undefined;
  private controller: AbortController | undefined;
  private disposed = false;
  private busy = false;
  private lastCheckpointId: string | undefined;
  private interjectSeq = 0;

  /** 本轮角色执行顺序（由 `ModeProfile.buildTurnPlan` 决定） */
  private roleIds: string[] = [];
  /** 申报游标：等于 `roleIds.length` 即视为本轮申报收口 */
  private declarationCursor = 0;
  /** 本轮已收集的申报（缺席席位不计入） */
  private declarations: RoleTurnResult[] = [];
  /** 法官裁决结果 */
  private judgeResult: JudgeTurnResult | undefined;
  /** 裁决是否通过校验（进入 PUBLISHING 的前提） */
  private reportValid = false;
  /** 本轮消息是否已发布（进入 ROUND_CLOSE 的前提） */
  private published = false;
  /** 已执行过 publish 的轮次（幂等键） */
  private readonly publishedRounds = new Set<number>();
  /**
   * [2026-11-09] 本轮已由编排层累计的 LLM 调用数 / token。
   *
   * [2026-11-10] 改为**唯一计数真源**：`recordLlmCall` 不再直接写 `session.runtime`，
   * 只在发布后用「发布前基数 + 本计数」一次性写回。旧写法两头都写，
   * 导致 `correctRuntimeCounters` 把同一轮调用加了两遍（实测 3 轮 10 次请求被记成 18）。
   */
  private pendingLlmCalls = 0;
  /** [2026-11-10] 本轮累计 token（引擎未上报时为 0） */
  private pendingLlmTokens = 0;
  /** 本轮 closeRound 是否已执行 */
  private roundClosed = false;
  /** 场景快照是否就绪（进入 DECLARING 的前提） */
  private sceneReady = false;
  /** 法官是否判定本局结束 */
  private endedByJudge = false;

  constructor(options: SessionOrchestratorOptions) {
    const clock = options.clock ?? systemClock;
    this.session = options.session;
    this.executor = options.executor;
    this.now = options.now ?? (() => clock.now());
    this.watchdog = new Watchdog({ clock });
    this.checkpoints = options.checkpoints ?? new CheckpointStore<ChatSessionV3>({ now: this.now });
    // [2026-11-10] 魔法数字收敛：缺省值统一来自 `DEFAULT_TRPG_BUDGET`（唯一真源）
    this.maxRoundsPerBurst =
      options.maxRoundsPerBurst ??
      options.session.config.trpg?.budget.maxRounds ??
      DEFAULT_TRPG_BUDGET.maxRounds;
    this.roleTimeoutMs =
      options.roleTimeoutMs ??
      options.session.config.trpg?.budget.roleTimeoutMs ??
      DEFAULT_TRPG_BUDGET.roleTimeoutMs;
    this.judgeTimeoutMs =
      options.judgeTimeoutMs ??
      options.session.config.trpg?.budget.judgeTimeoutMs ??
      DEFAULT_TRPG_BUDGET.judgeTimeoutMs;
    this.onSessionChange = options.onSessionChange;
    this.onStateChange = options.onStateChange;
    this.onEvent = options.onEvent;
    this.restoreOnCrash = options.restoreOnCrash ?? true;

    // 上次异常退出（运行态仍为 running）时尝试从最近检查点恢复；无可恢复检查点则保持 idle。
    if (this.restoreOnCrash && options.session.runtime?.status === 'running') {
      this.restoreFromCheckpoint();
    }
  }

  /** 当前状态快照（深拷贝到基本值，避免外部改写内部状态）。 */
  getState(): OrchestratorState {
    return {
      status: this.status,
      round: { ...this.round },
      epoch: this.epoch,
      roundsInBurst: this.roundsInBurst,
      absentRoleIds: Array.from(this.absentRoleIds),
      lastError: this.lastError,
    };
  }

  /** 当前会话（编排层对 session 的写入只通过整体替换，绝不原地修改）。 */
  getSession(): ChatSessionV3 {
    return this.session;
  }

  /** 当前 epoch（每次中断/释放递增）。 */
  getEpoch(): number {
    return this.epoch;
  }

  /**
   * 幂等输入队列（`interject` 入队的用户介入会出现在这里）。
   *
   * 契约未要求该访问器，但「入队 1 条」需要可观测，故以只读方式暴露。
   */
  getInputQueue(): InputQueue {
    return this.inputQueue;
  }

  /**
   * 崩溃恢复：取最近一份阶段检查点，恢复 `session` 与 `round`。
   *
   * 恢复后编排状态置为 `interrupted`（`commit()` 会同步 `session.runtime.status = 'waiting_user'`），
   * 由调用方决定何时 `resume()` 继续，避免恢复即自动重跑造成二次写入。
   * 无可恢复检查点（存储为空或快照 epoch 与当前不一致）时返回 false，且不改任何状态。
   */
  restoreFromCheckpoint(): boolean {
    if (this.disposed) return false;

    const latest = this.checkpoints.latest();
    if (!latest) return false;

    // 走 CheckpointStore 既有恢复 API：epoch 严格相等，过期快照不予恢复
    const checkpoint = this.checkpoints.restore(latest.id, this.epoch);
    if (!checkpoint) return false;

    this.round = { phase: checkpoint.phase, roundIndex: checkpoint.roundIndex };
    this.session = checkpoint.snapshot;
    this.status = 'interrupted';
    this.lastCheckpointId = checkpoint.id;

    this.commit();
    this.emit('interrupted', {
      reason: `从检查点恢复：第 ${checkpoint.roundIndex} 轮「${checkpoint.phase}」`,
    });
    return true;
  }

  /** IDLE→SETUP→ROUND_OPEN，然后按模式跑一轮；返回后状态可能为 running/paused/ended/failed */
  async start(): Promise<void> {
    if (this.disposed) return;
    if (this.status !== 'idle' || this.round.phase !== 'IDLE') return;
    this.stopReason = undefined;

    const epoch = this.epoch;
    try {
      this.enterPhase('SETUP');
      this.enterPhase('ROUND_OPEN');
      await this.runOpenRound(epoch);
    } catch (error) {
      if (this.isStale(epoch)) return;
      this.fail(error);
      return;
    }
    if (this.isStale(epoch)) return;

    this.status = 'running';
    this.commit();
    await this.runBurst();
  }

  /** 推进「恰好一个阶段」；供 UI 单步按钮 */
  async step(): Promise<void> {
    if (this.disposed) return;
    this.stopReason = undefined;
    if (this.status === 'idle' && this.round.phase === 'IDLE') {
      // 手动起跑：不改预算计数，只把状态从空闲切到运行中
      this.status = 'running';
    }
    await this.stepInternal();
  }

  /** 自动推进直到预算耗尽 / 结束 / 被暂停或中断 */
  async run(): Promise<void> {
    if (this.disposed) return;
    this.stopReason = undefined;
    if (isTerminalPhase(this.round.phase)) return;
    if (this.status === 'interrupted') return;

    if (this.round.phase === 'IDLE') {
      await this.start();
      return;
    }

    // 每次显式 run 视为一次新的连跑 burst，重置计数，避免预算暂停后无法继续
    this.roundsInBurst = 0;
    this.status = 'running';
    this.commit();
    await this.runBurst();
  }

  /** 暂停自动推进（在途阶段完成后再停，不丢弃已完成的工作）。 */
  pause(): void {
    if (this.disposed) return;
    if (this.status !== 'running') return;
    this.status = 'paused';
    // [2026-11-10] 用户手动暂停：清掉「撞连跑上限」的原因，避免两者混淆
    this.stopReason = undefined;
    this.commit();
  }

  /**
   * 从中断恢复到中断前阶段。
   *
   * 只做「恢复」，不自动继续跑——调用方按需再 `run()` 或 `step()`，便于 UI 决定何时续跑。
   */
  async resume(): Promise<void> {
    if (this.disposed) return;
    if (this.status !== 'interrupted') return;
    this.stopReason = undefined;

    try {
      this.round = resumeRound(this.round);
    } catch (error) {
      this.fail(error);
      return;
    }

    this.controller = new AbortController();
    this.watchdog.disarmAll();
    this.status = 'paused';
    this.saveCheckpoint();
    this.commit();
    this.emit('phase_enter', { reason: '从中断恢复' });
  }

  /** 中断当前在途调用；回到 INTERRUPTED，可 resume */
  async interrupt(reason?: string): Promise<void> {
    if (this.disposed) return;
    if (this.status === 'interrupted') return;
    if (this.round.phase === 'INTERRUPTED') return;
    if (isTerminalPhase(this.round.phase)) return;

    this.abortInFlight();
    try {
      this.round = transition(this.round, 'INTERRUPTED', this.buildContext());
    } catch (error) {
      this.fail(error);
      return;
    }

    this.status = 'interrupted';
    // [2026-11-10] 用户中断不是「撞连跑上限」，清掉暂停原因避免误读
    this.stopReason = undefined;
    this.saveCheckpoint();
    this.commit();
    this.emit('interrupted', { reason: reason ?? '用户中断' });
  }

  /** 用户介入：入队 + 中断当前流；visibility 缺省取 trpg.userInterjectVisibility ?? 'public' */
  async interject(content: string, visibility?: 'public' | 'judge'): Promise<void> {
    if (this.disposed) return;
    if (isTerminalPhase(this.round.phase)) return;

    const resolvedVisibility =
      visibility ?? this.session.config.trpg?.userInterjectVisibility ?? 'public';

    this.interjectSeq += 1;
    this.inputQueue.enqueue({
      operationId: `user-interject:${this.round.roundIndex}:${this.epoch}:${this.interjectSeq}`,
      kind: 'user',
      payload: { content, visibility: resolvedVisibility },
      roundIndex: this.round.roundIndex,
      createdAt: this.now(),
    });

    this.abortInFlight();

    if (this.status === 'running' && this.round.phase !== 'INTERRUPTED') {
      try {
        this.round = transition(this.round, 'INTERRUPTED', this.buildContext());
      } catch (error) {
        this.fail(error);
        return;
      }
      this.status = 'interrupted';
      this.saveCheckpoint();
      this.commit();
      this.emit('interrupted', { reason: '用户介入' });
      return;
    }

    this.commit();
  }

  /** 释放：取消全部计时器、作废在途结果、不再触发任何回调 */
  dispose(): void {
    if (this.disposed) return;

    const roundIndex = this.round.roundIndex;
    this.epoch += 1;
    this.controller?.abort();
    this.controller = undefined;
    this.watchdog.disarmAll();
    this.status = 'ended';
    this.round = { phase: 'ENDED', roundIndex };
    this.disposed = true;

    // 唯一一次「释放」通知：此后所有回调被静默，故直接调用而非走 emit。
    this.onEvent?.({ type: 'disposed', roundIndex, phase: 'ENDED', at: this.now() });
  }

  // ==================== 内部：阶段推进 ====================

  /** 自动推进主循环：预算检查放在 while 条件内（而非循环体末尾）。 */
  private async runBurst(): Promise<void> {
    while (this.canContinueBurst()) {
      await this.stepInternal();
    }

    if (this.disposed) return;
    if (
      this.status === 'running' &&
      this.roundsInBurst >= this.maxRoundsPerBurst &&
      !isTerminalPhase(this.round.phase)
    ) {
      this.status = 'paused';
      // [2026-11-10] 写清「为什么停」：单次连跑上限，不是本局结束
      this.stopReason = `burst_limit:${this.maxRoundsPerBurst}`;
      this.commit();
      this.emit('budget_pause', {
        reason: `已达单次自动推进上限（${this.maxRoundsPerBurst} 轮）`,
      });
    }
  }

  /** 预算条件：状态在跑且本次连跑轮数未触顶。 */
  private canContinueBurst(): boolean {
    return !this.disposed && this.status === 'running' && this.roundsInBurst < this.maxRoundsPerBurst;
  }

  /** 执行一次阶段推进，并统一做 epoch 守卫与状态广播。 */
  private async stepInternal(): Promise<void> {
    if (this.disposed || this.busy) return;
    if (this.status === 'interrupted' || isTerminalPhase(this.round.phase)) return;

    this.busy = true;
    const epoch = this.epoch;
    try {
      await this.dispatchStep(epoch);
      if (!this.isStale(epoch)) this.commit();
    } catch (error) {
      if (!this.isStale(epoch)) this.fail(error);
    } finally {
      this.busy = false;
    }
  }

  /**
   * 单步分派：每个分支只推进一个阶段（或一个角色的申报）。
   *
   * 进入阶段时先保存 checkpoint，再执行该阶段的动作；从中断恢复时按「阶段内未完成的工作」
   * 重新执行，因此 `sceneReady` / `reportValid` / `published` / `roundClosed` 都作为恢复判据。
   */
  private async dispatchStep(epoch: number): Promise<void> {
    switch (this.round.phase) {
      case 'IDLE':
        this.enterPhase('SETUP');
        return;

      case 'SETUP':
        this.enterPhase('ROUND_OPEN');
        await this.runOpenRound(epoch);
        return;

      case 'ROUND_OPEN':
        if (!this.sceneReady) {
          await this.runOpenRound(epoch);
          return;
        }
        this.enterPhase('DECLARING');
        await this.runNextDeclaration(epoch);
        return;

      case 'DECLARING':
        if (this.declarationCursor < this.roleIds.length) {
          await this.runNextDeclaration(epoch);
          return;
        }
        this.enterPhase('ADJUDICATING');
        await this.runJudge(epoch);
        return;

      case 'ADJUDICATING':
        if (!this.reportValid) {
          await this.runJudge(epoch);
          return;
        }
        this.enterPhase('PUBLISHING');
        await this.runPublish(epoch);
        return;

      case 'PUBLISHING':
        if (!this.published) {
          await this.runPublish(epoch);
          return;
        }
        this.enterPhase('ROUND_CLOSE');
        await this.runCloseRound(epoch);
        return;

      case 'ROUND_CLOSE':
        if (!this.roundClosed) {
          await this.runCloseRound(epoch);
          return;
        }
        this.leaveRoundClose();
        return;

      case 'ENDED':
      case 'FAILED':
      case 'INTERRUPTED':
        return;
    }
  }

  /** 执行一次状态机转移，并保存阶段 checkpoint。 */
  private enterPhase(to: RoundPhase): void {
    this.round = transition(this.round, to, this.buildContext());
    this.saveCheckpoint();
    this.emit('phase_enter');
  }

  /** ROUND_CLOSE 之后：能开下一轮就开，否则结束本局。 */
  private leaveRoundClose(): void {
    const canOpenNext = canTransition('ROUND_CLOSE', 'ROUND_OPEN', this.buildContext()).allowed;
    if (canOpenNext) {
      // 新回合从零开始：清空上一轮的申报 / 缺席 / 阶段内完成标记，避免沿用旧状态跳过开场
      this.resetRoundScratch();
      this.enterPhase('ROUND_OPEN');
      return;
    }
    // [2026-11-10] 本局真正结束：清掉「撞连跑上限」的暂停原因
    this.stopReason = undefined;
    this.enterPhase('ENDED');
    this.status = 'ended';
  }

  // ==================== 内部：阶段动作 ====================

  /** ROUND_OPEN：重置本轮草稿并生成场景播报；播报失败降级为「无场景快照」继续。 */
  private async runOpenRound(epoch: number): Promise<void> {
    const roundIndex = this.round.roundIndex;
    this.resetRoundScratch();
    this.roleIds = this.resolveRoleIds(roundIndex);

    if (!this.executor.openRound) {
      this.sceneReady = true;
      return;
    }

    try {
      const next = await this.executor.openRound({
        session: this.session,
        roundIndex,
        signal: this.ensureController().signal,
      });
      if (this.isStale(epoch)) return;
      this.session = next;
    } catch (error) {
      if (this.isStale(epoch)) return;
      // 开场播报属于可选环节：失败只记录，不阻塞本轮申报
      this.lastError = toMessage(error);
    }

    this.sceneReady = true;
  }

  /** DECLARING：执行一个角色的申报；超时/失败标 absent 后继续。 */
  private async runNextDeclaration(epoch: number): Promise<void> {
    const roleId = this.roleIds[this.declarationCursor];
    if (!roleId) return;

    const roundIndex = this.round.roundIndex;
    this.emit('role_start', { roleId });

    let outcome: TimedOutcome<RoleTurnResult>;
    try {
      outcome = await this.withTimeout(`role:${roleId}`, this.roleTimeoutMs, (signal) =>
        this.executor.runRoleTurn({ session: this.session, roleId, roundIndex, signal })
      );
    } catch (error) {
      if (this.isStale(epoch)) return;
      this.declarationCursor += 1;
      this.registerRoleFailure(roleId);
      this.markAbsent(roleId, `调用失败：${toMessage(error)}`);
      return;
    }

    if (this.isStale(epoch)) return;
    this.declarationCursor += 1;

    if (outcome.timedOut) {
      this.registerRoleFailure(roleId);
      this.markAbsent(roleId, '超时未响应（已跳过）');
      return;
    }

    const result = outcome.value;
    if (result.absent === true) {
      this.markAbsent(roleId, '执行器标记缺席');
      return;
    }
    // 成功申报即清零连续失败计数
    this.roleFailures.delete(roleId);
    this.declarations.push(result);
    this.recordLlmCall(result.tokens ?? 0);
  }

  /**
   * [2026-11-09] 累计本会话的真实 LLM 调用次数与 token。
   *
   * 背景：此前 `totalLlmCalls` 只在 `publish` 的降级分支 +1，实际一轮「2 角色 + 1 法官」
   * 跑完 3 轮仍显示 3（用户实测会话 `runtime.totalLlmCalls=3`），统计完全失真。
   *
   * [2026-11-10] 只累加 `pending*`（不再改 `session.runtime`），
   * 由 `correctRuntimeCounters` 在发布后统一写回；否则同一轮会被加两遍。
   *
   * @param tokens 本次调用上报的 token（引擎未上报时传 0）
   * @param calls 本次实际调用次数（法官 L1 修复重试为 2）
   */
  private recordLlmCall(tokens: number, calls = 1): void {
    const count = Number.isFinite(calls) && calls > 0 ? Math.floor(calls) : 1;
    this.pendingLlmCalls += count;
    this.pendingLlmTokens += Number.isFinite(tokens) && tokens > 0 ? tokens : 0;
  }

  /**
   * [2026-11-09] 用编排层累计值校正发布后的 runtime 计数。
   *
   * 只修正 `totalLlmCalls` / `totalTokens` 两个统计字段，其他字段（阶段、judgeAttempts、
   * 消息等）原样保留，避免把执行器的业务产物改坏。
   */
  private correctRuntimeCounters(
    published: ChatSessionV3,
    callsBefore: number,
    tokensBefore: number,
  ): ChatSessionV3 {
    const runtime = published.runtime ?? ({} as ChatSessionV3['runtime']);
    return {
      ...published,
      runtime: {
        ...runtime,
        totalLlmCalls: callsBefore + this.pendingLlmCalls,
        totalTokens: tokensBefore + this.pendingLlmTokens,
      },
    };
  }

  /** ADJUDICATING：一次法官裁决；超时/失败降级为空裁决交回发布阶段（保留申报）。 */
  private async runJudge(epoch: number): Promise<void> {
    const roundIndex = this.round.roundIndex;
    this.judgeResult = undefined;
    this.reportValid = false;
    this.emit('judge_start');

    let outcome: TimedOutcome<JudgeTurnResult>;
    try {
      outcome = await this.withTimeout('judge', this.judgeTimeoutMs, (signal) =>
        this.executor.runJudgeTurn({
          session: this.session,
          roundIndex,
          declarations: [...this.declarations],
          signal,
        })
      );
    } catch (error) {
      if (this.isStale(epoch)) return;
      this.degradeJudge(error);
      return;
    }

    if (this.isStale(epoch)) return;
    if (outcome.timedOut) {
      this.degradeJudge(new Error('法官调用超时'));
      return;
    }

    this.judgeResult = outcome.value;
    this.reportValid = true;
    // [2026-11-10] 按真实调用次数累计（L1 修复重试 = 2 次）
    this.recordLlmCall(outcome.value.tokens ?? 0, outcome.value.llmCalls ?? 1);
    if (outcome.value.degraded === true || outcome.value.empty === true) {
      this.emit('judge_degraded', {
        reason:
          outcome.value.empty === true ? '法官未产出有效裁决（降级为公开旁白）' : '法官裁决降级',
      });
    }
  }

  /** PUBLISHING：同一轮只调用一次 `executor.publish`。 */
  private async runPublish(epoch: number): Promise<void> {
    const roundIndex = this.round.roundIndex;

    if (this.publishedRounds.has(roundIndex)) {
      this.published = true;
      return;
    }

    const judge = this.judgeResult;
    if (!judge) {
      this.degradeJudge(new Error('缺少可发布的裁决'));
      return;
    }

    // [2026-11-09] 发布前基数：执行器 publish 会用 session.runtime 重新计数并可能重复累加，
    // 故先记下真实累计值，发布后再校正回「真实值」。
    const callsBeforePublish = this.session.runtime.totalLlmCalls ?? 0;
    const tokensBeforePublish = this.session.runtime.totalTokens ?? 0;

    try {
      const next = await this.executor.publish({
        session: this.session,
        roundIndex,
        judge,
        declarations: [...this.declarations],
      });
      if (this.isStale(epoch)) return;
      this.session = this.correctRuntimeCounters(next, callsBeforePublish, tokensBeforePublish);
      this.publishedRounds.add(roundIndex);
      this.published = true;
      this.emit('publish');
    } catch (error) {
      if (this.isStale(epoch)) return;
      this.lastError = toMessage(error);
      this.published = false;
      // 发布失败属可降级业务失败：停住，保留阶段等待重试（不进入 FAILED）
      this.status = 'paused';
      this.emit('failed', { reason: `发布失败：${this.lastError}` });
    }
  }

  /** ROUND_CLOSE：生成本轮收尾并累计连跑轮数。 */
  private async runCloseRound(epoch: number): Promise<void> {
    const roundIndex = this.round.roundIndex;

    if (this.executor.closeRound) {
      try {
        const result = await this.executor.closeRound({ session: this.session, roundIndex });
        if (this.isStale(epoch)) return;
        this.session = result.session;
        this.endedByJudge = result.ended;
      } catch (error) {
        if (this.isStale(epoch)) return;
        this.lastError = toMessage(error);
        this.endedByJudge = false;
      }
    }

    this.roundClosed = true;
    this.roundsInBurst += 1;
    this.emit('round_close');
  }

  // ==================== 内部：降级与失败 ====================

  /**
   * 法官降级：构造空裁决交回 PUBLISHING，保留本轮已收集的申报。
   *
   * 状态机唯一合法的前进路径是 `ADJUDICATING → PUBLISHING`（`ROUND_CLOSE → ROUND_OPEN`
   * 是唯一回边），因此这里绝不直接改写 `phase`，也不制造 `ADJUDICATING → DECLARING` 回边；
   * 空裁决由 executor 走 L3 文案「本轮裁决暂缺，申报已保留。」。
   */
  private degradeJudge(error: unknown): void {
    const message = toMessage(error);
    this.lastError = message;

    // 降级裁决：raw 为空 + degraded/empty 标记，publish 阶段据此写 L3 公开旁白
    this.judgeResult = { raw: '', degraded: true, empty: true };
    this.reportValid = true;

    this.emit('judge_degraded', { reason: `本轮裁决暂缺：${message}` });

    // 仅当仍处于裁决阶段才推进；PUBLISHING 内补齐裁决时不得重复转移
    if (this.round.phase === 'ADJUDICATING') {
      this.enterPhase('PUBLISHING');
    }

    this.saveCheckpoint();
    this.commit();
  }

  /** 不可恢复错误：进入 FAILED（仅状态机非法转移或会话结构缺失）。 */
  private fail(error: unknown): void {
    if (this.disposed) return;

    const message = toMessage(error);
    this.lastError = message;

    if (!isTerminalPhase(this.round.phase)) {
      try {
        this.round = transition(this.round, 'FAILED', this.buildContext());
        this.saveCheckpoint();
      } catch {
        // 转移本身失败时保留原阶段，但仍把编排状态置为 failed
      }
    }

    this.status = 'failed';
    this.commit();
    this.emit('failed', { reason: message });
  }

  // ==================== 内部：工具 ====================

  /** 重置本轮草稿（进入新回合时调用）。 */
  private resetRoundScratch(): void {
    this.declarations = [];
    this.absentRoleIds.clear();
    this.declarationCursor = 0;
    this.judgeResult = undefined;
    this.reportValid = false;
    this.published = false;
    this.roundClosed = false;
    this.sceneReady = false;
    this.endedByJudge = false;
    this.roleIds = [];
    // [2026-11-09] 调用计数按轮归零（统计字段本身在 runtime 上跨轮累计）
    this.pendingLlmCalls = 0;
    this.pendingLlmTokens = 0;
  }

  /** 由模式 profile 决定本轮角色执行顺序（跑团 = 全部活跃玩家）。 */
  private resolveRoleIds(roundIndex: number): string[] {
    const plan = getModeProfile(this.session.mode).buildTurnPlan({
      session: this.session,
      roundIndex,
      absentRoleIds: [],
    });
    // 连续失败达到阈值的角色不再进入调用计划（spec 十一 降级矩阵第 2 条）
    const disabledRoleIds = new Set(this.session.runtime?.disabledRoleIds ?? []);
    const roleIds: string[] = [];
    for (const call of plan.calls) {
      if (call.kind === 'role' && call.roleId && !disabledRoleIds.has(call.roleId)) {
        roleIds.push(call.roleId);
      }
    }
    return roleIds;
  }

  /** 组装状态机转移上下文（唯一由编排层负责的事实来源）。 */
  private buildContext(): TransitionContext {
    const trpg = this.session.config.trpg;
    const judgeRole = this.session.cast.find((role) => role.kind === 'judge');
    const judgeRoleId = trpg?.judgeRoleId ?? judgeRole?.id;

    return {
      judgeRoleId,
      judgeExists: judgeRoleId ? this.session.cast.some((role) => role.id === judgeRoleId) : false,
      // 阶段 4：非跑团模式放宽法官 / 规则前置条件，使同一编排器可驱动 script / free
      requiresJudge: getModeProfile(this.session.mode).requiresJudge,
      activePlayerCount: this.session.cast.filter(
        (role) => role.enabled && role.kind !== 'judge'
      ).length,
      // v3 schema 尚未单独建模「规则清单」：存在 TrpgConfigV3 即视为已完成规则配置。
      ruleCount: trpg ? 1 : 0,
      sceneReady: this.sceneReady,
      allDeclared: this.declarationCursor >= this.roleIds.length,
      declarationTimedOut: false,
      reportValid: this.reportValid,
      published: this.published,
      maxRounds: trpg?.budget.maxRounds ?? Number.POSITIVE_INFINITY,
      endedByJudge: this.endedByJudge,
      userEnded: false,
      roundIndex: this.round.roundIndex,
      resumePhase: this.round.resumePhase,
    };
  }

  /** 进入阶段时保存 checkpoint（供崩溃恢复）。 */
  private saveCheckpoint(): void {
    const checkpoint = this.checkpoints.save({
      roundIndex: this.round.roundIndex,
      phase: this.round.phase,
      epoch: this.epoch,
      snapshot: this.session,
    });
    this.lastCheckpointId = checkpoint.id;
  }

  /** 标记角色缺席并广播。 */
  private markAbsent(roleId: string, reason: string): void {
    this.absentRoleIds.add(roleId);
    this.emit('role_absent', { roleId, reason });
  }

  /**
   * 记录一次角色失败（超时 / 调用异常）。
   *
   * 连续失败达到 `MAX_CONSECUTIVE_ROLE_FAILURES` 时把角色写入
   * `session.runtime.disabledRoleIds`（复制 session → 复制 runtime → 去重追加），
   * 并广播 `role_disabled`；后续轮次的调用计划据此过滤该角色。
   */
  private registerRoleFailure(roleId: string): void {
    const failures = (this.roleFailures.get(roleId) ?? 0) + 1;
    this.roleFailures.set(roleId, failures);
    if (failures < MAX_CONSECUTIVE_ROLE_FAILURES) return;

    const runtime = this.session.runtime;
    const disabledRoleIds = runtime.disabledRoleIds ?? [];
    if (disabledRoleIds.includes(roleId)) return;

    this.session = {
      ...this.session,
      runtime: { ...runtime, disabledRoleIds: [...disabledRoleIds, roleId] },
    };
    this.emit('role_disabled', {
      roleId,
      reason: `连续 ${failures} 次超时或调用失败，已禁用该角色`,
    });
  }

  /**
   * 带超时的调用：超时先 abort 在途请求，再返回 `timedOut`（迟到结果由 epoch 守卫丢弃）。
   *
   * [2026-11-10] `ms <= 0` = **不设总时长**（用户要求「只要流式还在响应就一直等」）。
   * 此时不布防 watchdog，直接把结果等到底：活性兜底交给主进程的流式空闲超时，
   * 而不是在渲染层按总时长掐断正在出字的流。
   */
  private async withTimeout<T>(
    key: string,
    ms: number,
    task: (signal: AbortSignal) => Promise<T>
  ): Promise<TimedOutcome<T>> {
    const controller = this.ensureController();
    if (!(typeof ms === 'number' && Number.isFinite(ms) && ms > 0)) {
      const value = await task(controller.signal);
      return { timedOut: false, value };
    }

    let resolveTimeout: () => void = () => undefined;
    const timeoutPromise = new Promise<typeof TIMEOUT>((resolve) => {
      resolveTimeout = () => resolve(TIMEOUT);
    });

    this.watchdog.arm(key, ms, () => {
      controller.abort();
      resolveTimeout();
    });

    try {
      const work = task(controller.signal);
      // 超时后仍可能迟到 rejection：提前挂空 catch，避免 unhandledRejection
      void work.catch(() => undefined);
      const raced = await Promise.race([work, timeoutPromise]);
      if (raced === TIMEOUT) return { timedOut: true };
      return { timedOut: false, value: raced as T };
    } finally {
      this.watchdog.disarm(key);
    }
  }

  /** 取得可用的 AbortController（已 abort 的则新建）。 */
  private ensureController(): AbortController {
    if (!this.controller || this.controller.signal.aborted) {
      this.controller = new AbortController();
    }
    return this.controller;
  }

  /** 作废在途请求并清空计时器（不改变阶段，由调用方决定流转）。 */
  private abortInFlight(): void {
    this.epoch += 1;
    this.controller?.abort();
    this.controller = undefined;
    this.watchdog.disarmAll();
  }

  /** epoch 守卫：中断/释放后，旧调用的结果一律视为过期。 */
  private isStale(epoch: number): boolean {
    return this.disposed || epoch !== this.epoch;
  }

  /** 把内部状态同步进 `session.runtime` 并广播。 */
  private commit(): void {
    if (this.disposed) return;

    const runtime: ChatSessionRuntimeV3 = {
      ...this.session.runtime,
      status: RUNTIME_STATUS[this.status],
      roundIndex: this.round.roundIndex,
      phase: this.round.phase,
    };
    if (this.lastCheckpointId) runtime.checkpointId = this.lastCheckpointId;
    // [2026-11-10] stopReason 只在「因连跑上限暂停」时存在；恢复/结束/失败一律清掉，
    // 避免旧原因残留让用户以为又撞上限了。
    if (this.stopReason) runtime.stopReason = this.stopReason;
    else delete runtime.stopReason;

    this.session = { ...this.session, runtime };
    this.onSessionChange?.(this.session);
    this.onStateChange?.(this.getState());
  }

  /** 广播事件（释放后静默）。 */
  private emit(type: OrchestratorEventType, extra: { roleId?: string; reason?: string } = {}): void {
    if (this.disposed) return;
    this.onEvent?.({
      type,
      roundIndex: this.round.roundIndex,
      phase: this.round.phase,
      roleId: extra.roleId,
      reason: extra.reason,
      at: this.now(),
    });
  }
}
