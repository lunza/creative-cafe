/**
 * 跑团轮次状态机（领域层纯函数，零副作用）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 0.2、阶段 4
 * 依据：`spec.md` 二、2.1「状态机」的转移规则表与三条不变量。
 *
 * 阶段 4 补充设计依据：法官席位与规则条数是跑团专属前置条件。为了让剧本 / 自由模式
 * 复用同一编排器，新增 `requiresJudge` 开关（缺省 true = 跑团行为完全不变）；
 * 置 false 时放宽法官 / 规则前置条件，其余转移规则与拒绝理由保持原样。
 *
 * 设计约束：
 * - 只依赖共享类型，不 import React / electronAPI / zustand / fs / path；
 * - 阶段枚举复用 `src/shared/types/chatMode.types.ts` 的 `RoundPhase`，不重复定义；
 * - 非法转移一律抛 `IllegalTransitionError`，不静默吞掉（spec 2.1「显式状态机 + 非法转移拒绝」）；
 * - 阶段单调推进，`ROUND_CLOSE → ROUND_OPEN` 是唯一回边。
 */
import type { RoundPhase } from '../../../../../shared/types/chatMode.types';

/** 状态机状态：当前阶段 + 轮次序号 + 中断前的回退目标。 */
export interface RoundState {
  /** 当前阶段 */
  phase: RoundPhase;
  /** 当前轮次序号；IDLE / SETUP 为 0，首次进入 ROUND_OPEN 变 1 */
  roundIndex: number;
  /** 进入 INTERRUPTED 前所处阶段，供 `resume()` 使用；离开中断后清空 */
  resumePhase?: RoundPhase;
}

/** 转移判定所需的业务上下文（由编排层在每次推进前组装）。 */
export interface TransitionContext {
  /** 法官席位 id（`IDLE → SETUP` 要求非空） */
  judgeRoleId?: string;
  /** 法官席位对应角色是否存在；缺省视为 true */
  judgeExists?: boolean;
  /**
   * 是否要求法官席位与规则条数；缺省 true；
   * 非跑团模式置 false 以放宽法官/规则前置条件。
   */
  requiresJudge?: boolean;
  /** 活跃玩家数（`SETUP → ROUND_OPEN` 要求 ≥ 2） */
  activePlayerCount: number;
  /** 已配置规则条数（`SETUP → ROUND_OPEN` 要求 ≥ 1） */
  ruleCount: number;
  /** 本轮场景快照是否已生成（`ROUND_OPEN → DECLARING` 要求 true） */
  sceneReady?: boolean;
  /** 是否所有活跃玩家已申报 */
  allDeclared?: boolean;
  /** 是否达到申报超时（超时视为申报收口） */
  declarationTimedOut?: boolean;
  /** 法官裁决是否通过校验（含修复重试后） */
  reportValid?: boolean;
  /** 消息是否已写入且泄漏审计通过 */
  published?: boolean;
  /** 轮次上限（`ROUND_CLOSE → ROUND_OPEN` 要求 roundIndex < maxRounds） */
  maxRounds: number;
  /** 法官是否判定本局结束（`nextPhase='ended'`） */
  endedByJudge?: boolean;
  /** 用户是否主动结束本局 */
  userEnded?: boolean;
  /**
   * 当前轮次序号。
   * `canTransition` 无 state 入参，故由调用方按需传入，缺省视为 0；
   * `transition` 会以 `state.roundIndex` 覆盖此值，保证轮次判定只有单一真源。
   */
  roundIndex?: number;
  /**
   * 中断前所处阶段。
   * `canTransition` 无 state 入参，故由调用方按需传入，缺省视为「无记录」；
   * `transition` 会以 `state.resumePhase` 覆盖此值。
   */
  resumePhase?: RoundPhase;
}

/** 转移判定结果；拒绝时必须带可直接展示给用户的中文理由。 */
export interface TransitionCheck {
  /** 是否允许转移 */
  allowed: boolean;
  /** 拒绝理由（允许时为空） */
  reason?: string;
}

/** 非法阶段转移错误：暴露来源阶段、目标阶段与中文理由，便于编排层记录与 UI 展示。 */
export class IllegalTransitionError extends Error {
  /** 转移来源阶段 */
  readonly from: RoundPhase;
  /** 转移目标阶段 */
  readonly to: RoundPhase;
  /** 拒绝理由（中文，可直接展示） */
  readonly reason: string;

  constructor(from: RoundPhase, to: RoundPhase, reason: string) {
    super(`非法阶段转移：${from} → ${to}（${reason}）`);
    this.name = 'IllegalTransitionError';
    this.from = from;
    this.to = to;
    this.reason = reason;
  }
}

/** 阶段中文标签，用于拼接可展示的理由文案。 */
const PHASE_LABELS: Record<RoundPhase, string> = {
  IDLE: '空闲',
  SETUP: '准备',
  ROUND_OPEN: '回合开始',
  DECLARING: '申报',
  ADJUDICATING: '裁决',
  PUBLISHING: '发布',
  ROUND_CLOSE: '回合结束',
  ENDED: '已结束',
  INTERRUPTED: '已中断',
  FAILED: '失败',
};

/** 构造允许结果。 */
function allow(): TransitionCheck {
  return { allowed: true };
}

/** 构造拒绝结果。 */
function deny(reason: string): TransitionCheck {
  return { allowed: false, reason };
}

/** 通用非法理由。 */
function denyUnlisted(from: RoundPhase, to: RoundPhase): TransitionCheck {
  return deny(`不允许从「${PHASE_LABELS[from]}」转移到「${PHASE_LABELS[to]}」`);
}

/** 判断是否为终态（ENDED / FAILED）。 */
export function isTerminalPhase(phase: RoundPhase): boolean {
  return phase === 'ENDED' || phase === 'FAILED';
}

/** 创建初始状态：空闲、轮次 0。 */
export function createInitialRoundState(): RoundState {
  return { phase: 'IDLE', roundIndex: 0 };
}

/**
 * 判定一次转移是否允许（纯查询，不改状态）。
 *
 * 对 `INTERRUPTED` 而言，目标必须等于 `ctx.resumePhase`；未提供记录时只允许 `FAILED`。
 */
export function canTransition(from: RoundPhase, to: RoundPhase, ctx: TransitionContext): TransitionCheck {
  // 终态锁死：ENDED / FAILED 不得再转移（含自身 → 自身）
  if (isTerminalPhase(from)) {
    return deny(`终态阶段「${PHASE_LABELS[from]}」不可再转移`);
  }

  // 任意非终态 → FAILED（不可恢复错误的唯一出口）
  if (to === 'FAILED') {
    return allow();
  }

  // 任意非终态 → INTERRUPTED
  if (to === 'INTERRUPTED') {
    if (from === 'INTERRUPTED') {
      return deny('当前已处于中断状态，不可重复中断');
    }
    return allow();
  }

  // INTERRUPTED → 只允许回到中断前记录的那个阶段
  if (from === 'INTERRUPTED') {
    if (!ctx.resumePhase) {
      return deny('缺少中断前阶段记录，无法恢复');
    }
    if (to !== ctx.resumePhase) {
      return deny(`中断恢复只能回到中断前的阶段「${PHASE_LABELS[ctx.resumePhase]}」`);
    }
    return allow();
  }

  const roundIndex = ctx.roundIndex ?? 0;

  switch (from) {
    case 'IDLE': {
      if (to !== 'SETUP') {
        return denyUnlisted(from, to);
      }
      // 非跑团模式没有法官概念，跳过席位校验（缺省 true 时行为不变）
      if (ctx.requiresJudge !== false) {
        if (!ctx.judgeRoleId) {
          return deny('法官席位未配置');
        }
        if (ctx.judgeExists === false) {
          return deny('法官角色不存在');
        }
      }
      return allow();
    }

    case 'SETUP': {
      if (to !== 'ROUND_OPEN') {
        return denyUnlisted(from, to);
      }
      if (ctx.requiresJudge === false) {
        // 剧本 / 自由模式：1 名活跃玩家即可开局，且不要求规则清单
        if (ctx.activePlayerCount < 1) {
          return deny('需要至少 1 名活跃玩家');
        }
        return allow();
      }
      if (ctx.activePlayerCount < 2) {
        return deny('需要至少 2 名活跃玩家');
      }
      if (ctx.ruleCount < 1) {
        return deny('至少需要 1 条规则');
      }
      return allow();
    }

    case 'ROUND_OPEN': {
      if (to !== 'DECLARING') {
        return denyUnlisted(from, to);
      }
      if (ctx.sceneReady !== true) {
        return deny('场景快照尚未生成');
      }
      return allow();
    }

    case 'DECLARING': {
      if (to !== 'ADJUDICATING') {
        return denyUnlisted(from, to);
      }
      if (ctx.allDeclared !== true && ctx.declarationTimedOut !== true) {
        return deny('尚有关键玩家未申报，且未达到申报超时');
      }
      return allow();
    }

    case 'ADJUDICATING': {
      if (to !== 'PUBLISHING') {
        return denyUnlisted(from, to);
      }
      if (ctx.reportValid !== true) {
        return deny('裁决未通过校验，禁止空裁决直通发布');
      }
      return allow();
    }

    case 'PUBLISHING': {
      if (to !== 'ROUND_CLOSE') {
        return denyUnlisted(from, to);
      }
      if (ctx.published !== true) {
        return deny('消息尚未写入或泄漏审计未通过');
      }
      return allow();
    }

    case 'ROUND_CLOSE': {
      if (to === 'ROUND_OPEN') {
        if (ctx.endedByJudge === true) {
          return deny('法官已判定本局结束，无法开启新一轮');
        }
        if (ctx.userEnded === true) {
          return deny('用户已结束本局，无法开启新一轮');
        }
        if (roundIndex >= ctx.maxRounds) {
          return deny(`已达到最大轮次上限（${ctx.maxRounds} 轮）`);
        }
        return allow();
      }
      if (to === 'ENDED') {
        if (ctx.endedByJudge === true || ctx.userEnded === true || roundIndex >= ctx.maxRounds) {
          return allow();
        }
        return deny('未达到结束条件（需法官判定结束、用户结束或轮次达到上限）');
      }
      return denyUnlisted(from, to);
    }

    // ENDED / FAILED 已在函数开头处理，此处仅用于穷尽 switch 分支
    case 'ENDED':
    case 'FAILED':
      return denyUnlisted(from, to);
  }
}

/**
 * 执行一次转移：允许则返回新状态，非法则抛 `IllegalTransitionError`。
 *
 * 语义细节：
 * - 从 SETUP 或 ROUND_CLOSE 进入 ROUND_OPEN 时 `roundIndex + 1`；其余转移轮次不变
 *   （含由 INTERRUPTED 恢复到 ROUND_OPEN：恢复不是新一轮）；
 * - 进入 INTERRUPTED 时记录 `resumePhase`；离开 INTERRUPTED 时 `resumePhase` 被清空。
 */
export function transition(state: RoundState, to: RoundPhase, ctx: TransitionContext): RoundState {
  const check = canTransition(state.phase, to, {
    ...ctx,
    roundIndex: state.roundIndex,
    resumePhase: state.resumePhase,
  });
  if (!check.allowed) {
    throw new IllegalTransitionError(state.phase, to, check.reason ?? '非法阶段转移');
  }

  const next: RoundState = { phase: to, roundIndex: state.roundIndex };

  if (to === 'ROUND_OPEN' && (state.phase === 'SETUP' || state.phase === 'ROUND_CLOSE')) {
    next.roundIndex = state.roundIndex + 1;
  }

  if (to === 'INTERRUPTED') {
    next.resumePhase = state.phase;
  }

  return next;
}

/**
 * 从 INTERRUPTED 恢复到中断前记录的那个阶段。
 *
 * 非中断状态、或中断状态缺少 `resumePhase` 记录时抛 `IllegalTransitionError`。
 */
export function resume(state: RoundState): RoundState {
  if (state.phase !== 'INTERRUPTED') {
    throw new IllegalTransitionError(state.phase, state.phase, '仅中断状态可恢复');
  }
  if (!state.resumePhase) {
    throw new IllegalTransitionError('INTERRUPTED', 'INTERRUPTED', '缺少中断前阶段记录，无法恢复');
  }
  return { phase: state.resumePhase, roundIndex: state.roundIndex };
}
