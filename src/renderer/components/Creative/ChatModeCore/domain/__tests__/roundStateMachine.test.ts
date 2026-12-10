import { describe, it, expect } from 'vitest';
import type { RoundPhase } from '../../../../../../shared/types/chatMode.types';
import { ROUND_PHASES } from '../../../../../../shared/types/chatMode.types';
import {
  IllegalTransitionError,
  canTransition,
  createInitialRoundState,
  isTerminalPhase,
  resume,
  transition,
} from '../roundStateMachine';
import type { RoundState, TransitionContext } from '../roundStateMachine';

/** 所有条件均满足的上下文（用于验证「允许边」本身）。 */
const PERMISSIVE: TransitionContext = {
  judgeRoleId: 'judge-1',
  judgeExists: true,
  activePlayerCount: 3,
  ruleCount: 2,
  sceneReady: true,
  allDeclared: true,
  declarationTimedOut: false,
  reportValid: true,
  published: true,
  maxRounds: 3,
  roundIndex: 1,
  endedByJudge: false,
  userEnded: false,
  resumePhase: 'DECLARING',
};

/** 所有前置条件均不满足的上下文（用于验证「条件拒绝」）。 */
const BLOCKED: TransitionContext = {
  judgeRoleId: undefined,
  judgeExists: false,
  activePlayerCount: 1,
  ruleCount: 0,
  sceneReady: false,
  allDeclared: false,
  declarationTimedOut: false,
  reportValid: false,
  published: false,
  maxRounds: 3,
  roundIndex: 3,
  endedByJudge: false,
  userEnded: false,
  resumePhase: undefined,
};

/** 条件全部满足时期望允许的目标阶段（spec 2.1 转移规则表）。 */
const ALLOWED_WHEN_PERMISSIVE: Record<RoundPhase, RoundPhase[]> = {
  IDLE: ['SETUP', 'INTERRUPTED', 'FAILED'],
  SETUP: ['ROUND_OPEN', 'INTERRUPTED', 'FAILED'],
  ROUND_OPEN: ['DECLARING', 'INTERRUPTED', 'FAILED'],
  DECLARING: ['ADJUDICATING', 'INTERRUPTED', 'FAILED'],
  ADJUDICATING: ['PUBLISHING', 'INTERRUPTED', 'FAILED'],
  PUBLISHING: ['ROUND_CLOSE', 'INTERRUPTED', 'FAILED'],
  ROUND_CLOSE: ['ROUND_OPEN', 'INTERRUPTED', 'FAILED'],
  ENDED: [],
  INTERRUPTED: ['DECLARING', 'FAILED'],
  FAILED: [],
};

/** 条件全部不满足时期望允许的目标阶段：仅剩无条件边与 ROUND_CLOSE → ENDED（轮次已超限）。 */
const ALLOWED_WHEN_BLOCKED: Record<RoundPhase, RoundPhase[]> = {
  IDLE: ['INTERRUPTED', 'FAILED'],
  SETUP: ['INTERRUPTED', 'FAILED'],
  ROUND_OPEN: ['INTERRUPTED', 'FAILED'],
  DECLARING: ['INTERRUPTED', 'FAILED'],
  ADJUDICATING: ['INTERRUPTED', 'FAILED'],
  PUBLISHING: ['INTERRUPTED', 'FAILED'],
  ROUND_CLOSE: ['ENDED', 'INTERRUPTED', 'FAILED'],
  ENDED: [],
  INTERRUPTED: ['FAILED'],
  FAILED: [],
};

/** 逐对断言 100 个组合的 allowed 与期望一致，并检查拒绝理由的存在性。 */
function expectMatrix(ctx: TransitionContext, table: Record<RoundPhase, RoundPhase[]>): void {
  for (const from of ROUND_PHASES) {
    for (const to of ROUND_PHASES) {
      const expected = table[from].includes(to);
      const result = canTransition(from, to, ctx);
      expect(result.allowed, `${from} → ${to} 的 allowed 与期望不符`).toBe(expected);
      if (expected) {
        expect(result.reason, `${from} → ${to} 允许时不应携带理由`).toBeUndefined();
      } else {
        expect(result.reason, `${from} → ${to} 被拒绝时必须给出理由`).toBeTruthy();
      }
    }
  }
}

describe('createInitialRoundState / isTerminalPhase', () => {
  it('初始状态为空闲且轮次为 0', () => {
    expect(createInitialRoundState()).toEqual({ phase: 'IDLE', roundIndex: 0 });
  });

  it('只有 ENDED / FAILED 是终态', () => {
    const terminal = ROUND_PHASES.filter(isTerminalPhase);
    expect(terminal).toEqual(['ENDED', 'FAILED']);
  });

  it('阶段枚举共 10 个，覆盖完整转移矩阵', () => {
    expect(ROUND_PHASES).toHaveLength(10);
    expect(ROUND_PHASES.length * ROUND_PHASES.length).toBe(100);
  });
});

describe('10×10 转移矩阵 · 全部条件满足', () => {
  it('允许边与 spec 2.1 转移规则表完全一致', () => {
    expectMatrix(PERMISSIVE, ALLOWED_WHEN_PERMISSIVE);
  });
});

describe('10×10 转移矩阵 · 全部条件不满足', () => {
  it('仅无条件边（INTERRUPTED / FAILED / 轮次超限结束）允许', () => {
    expectMatrix(BLOCKED, ALLOWED_WHEN_BLOCKED);
  });
});

describe('拒绝理由（可直接展示给用户）', () => {
  const cases: Array<{
    from: RoundPhase;
    to: RoundPhase;
    ctx: TransitionContext;
    reason: string;
  }> = [
    { from: 'IDLE', to: 'SETUP', ctx: { ...PERMISSIVE, judgeRoleId: undefined }, reason: '法官席位未配置' },
    { from: 'IDLE', to: 'SETUP', ctx: { ...PERMISSIVE, judgeExists: false }, reason: '法官角色不存在' },
    { from: 'SETUP', to: 'ROUND_OPEN', ctx: { ...PERMISSIVE, activePlayerCount: 1 }, reason: '需要至少 2 名活跃玩家' },
    { from: 'SETUP', to: 'ROUND_OPEN', ctx: { ...PERMISSIVE, ruleCount: 0 }, reason: '至少需要 1 条规则' },
    { from: 'ROUND_OPEN', to: 'DECLARING', ctx: { ...PERMISSIVE, sceneReady: false }, reason: '场景快照尚未生成' },
    {
      from: 'DECLARING',
      to: 'ADJUDICATING',
      ctx: { ...PERMISSIVE, allDeclared: false, declarationTimedOut: false },
      reason: '尚有关键玩家未申报，且未达到申报超时',
    },
    { from: 'ADJUDICATING', to: 'PUBLISHING', ctx: { ...PERMISSIVE, reportValid: false }, reason: '裁决未通过校验，禁止空裁决直通发布' },
    { from: 'PUBLISHING', to: 'ROUND_CLOSE', ctx: { ...PERMISSIVE, published: false }, reason: '消息尚未写入或泄漏审计未通过' },
    { from: 'ROUND_CLOSE', to: 'ROUND_OPEN', ctx: { ...PERMISSIVE, endedByJudge: true }, reason: '法官已判定本局结束，无法开启新一轮' },
    { from: 'ROUND_CLOSE', to: 'ROUND_OPEN', ctx: { ...PERMISSIVE, userEnded: true }, reason: '用户已结束本局，无法开启新一轮' },
    { from: 'ROUND_CLOSE', to: 'ROUND_OPEN', ctx: { ...PERMISSIVE, roundIndex: 3 }, reason: '已达到最大轮次上限（3 轮）' },
    {
      from: 'ROUND_CLOSE',
      to: 'ENDED',
      ctx: { ...PERMISSIVE, endedByJudge: false, userEnded: false, roundIndex: 1 },
      reason: '未达到结束条件（需法官判定结束、用户结束或轮次达到上限）',
    },
    { from: 'IDLE', to: 'ROUND_OPEN', ctx: PERMISSIVE, reason: '不允许从「空闲」转移到「回合开始」' },
  ];

  for (const item of cases) {
    it(`${item.from} → ${item.to}：${item.reason}`, () => {
      const check = canTransition(item.from, item.to, item.ctx);
      expect(check.allowed).toBe(false);
      expect(check.reason).toBe(item.reason);
      const state: RoundState = { phase: item.from, roundIndex: item.ctx.roundIndex ?? 0 };
      expect(() => transition(state, item.to, item.ctx)).toThrow(IllegalTransitionError);
    });
  }
});

describe('IllegalTransitionError', () => {
  it('抛出时暴露 from / to / reason', () => {
    let caught: unknown;
    try {
      transition({ phase: 'IDLE', roundIndex: 0 }, 'ROUND_OPEN', PERMISSIVE);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(IllegalTransitionError);
    const error = caught as IllegalTransitionError;
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('IllegalTransitionError');
    expect(error.from).toBe('IDLE');
    expect(error.to).toBe('ROUND_OPEN');
    expect(error.reason).toBe('不允许从「空闲」转移到「回合开始」');
    expect(error.message).toContain('IDLE → ROUND_OPEN');
  });

  it('条件不满足时 reason 为具体业务理由', () => {
    let caught: unknown;
    try {
      transition({ phase: 'SETUP', roundIndex: 0 }, 'ROUND_OPEN', { ...PERMISSIVE, activePlayerCount: 1 });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(IllegalTransitionError);
    expect((caught as IllegalTransitionError).reason).toBe('需要至少 2 名活跃玩家');
  });
});

describe('终态不可再转移', () => {
  for (const terminal of ['ENDED', 'FAILED'] as RoundPhase[]) {
    it(`${terminal} 对任意目标均拒绝（含自身）`, () => {
      for (const to of ROUND_PHASES) {
        expect(canTransition(terminal, to, PERMISSIVE).allowed).toBe(false);
        expect(() => transition({ phase: terminal, roundIndex: 2 }, to, PERMISSIVE)).toThrow(IllegalTransitionError);
      }
    });
  }
});

describe('INTERRUPTED 与 resume', () => {
  it('进入中断时记录 resumePhase 且轮次不变', () => {
    const interrupted = transition({ phase: 'DECLARING', roundIndex: 2 }, 'INTERRUPTED', PERMISSIVE);
    expect(interrupted).toEqual({ phase: 'INTERRUPTED', roundIndex: 2, resumePhase: 'DECLARING' });
  });

  it('只允许回到记录的中断前阶段，其余目标一律拒绝', () => {
    const interrupted: RoundState = { phase: 'INTERRUPTED', roundIndex: 2, resumePhase: 'DECLARING' };
    for (const to of ROUND_PHASES) {
      const expected = to === 'DECLARING' || to === 'FAILED';
      expect(canTransition(interrupted.phase, to, { ...PERMISSIVE, resumePhase: interrupted.resumePhase }).allowed, to).toBe(expected);
    }
    let caught: unknown;
    try {
      transition(interrupted, 'ROUND_OPEN', PERMISSIVE);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(IllegalTransitionError);
    expect((caught as IllegalTransitionError).from).toBe('INTERRUPTED');
    expect((caught as IllegalTransitionError).to).toBe('ROUND_OPEN');
    expect((caught as IllegalTransitionError).reason).toBe('中断恢复只能回到中断前的阶段「申报」');
  });

  it('resume() 回到中断前阶段、轮次不变且清空 resumePhase', () => {
    const interrupted: RoundState = { phase: 'INTERRUPTED', roundIndex: 2, resumePhase: 'DECLARING' };
    expect(resume(interrupted)).toEqual({ phase: 'DECLARING', roundIndex: 2 });
  });

  it('非中断状态调用 resume() 抛 IllegalTransitionError', () => {
    expect(() => resume({ phase: 'ROUND_OPEN', roundIndex: 1 })).toThrow(IllegalTransitionError);
    let caught: unknown;
    try {
      resume({ phase: 'ROUND_OPEN', roundIndex: 1 });
    } catch (err) {
      caught = err;
    }
    expect((caught as IllegalTransitionError).reason).toBe('仅中断状态可恢复');
  });

  it('中断状态缺少 resumePhase 记录时不可恢复', () => {
    expect(canTransition('INTERRUPTED', 'DECLARING', BLOCKED).allowed).toBe(false);
    expect(canTransition('INTERRUPTED', 'DECLARING', BLOCKED).reason).toBe('缺少中断前阶段记录，无法恢复');
    expect(() => resume({ phase: 'INTERRUPTED', roundIndex: 1 })).toThrow(IllegalTransitionError);
  });
});

describe('roundIndex 语义', () => {
  it('SETUP → ROUND_OPEN 首次进入变 1', () => {
    const setup: RoundState = { phase: 'SETUP', roundIndex: 0 };
    expect(transition(setup, 'ROUND_OPEN', PERMISSIVE)).toEqual({ phase: 'ROUND_OPEN', roundIndex: 1 });
  });

  it('ROUND_CLOSE → ROUND_OPEN 轮次自增', () => {
    const close: RoundState = { phase: 'ROUND_CLOSE', roundIndex: 1 };
    expect(transition(close, 'ROUND_OPEN', PERMISSIVE)).toEqual({ phase: 'ROUND_OPEN', roundIndex: 2 });
  });

  it('其余转移轮次不变（含由中断恢复到 ROUND_OPEN）', () => {
    expect(transition({ phase: 'ROUND_OPEN', roundIndex: 2 }, 'DECLARING', PERMISSIVE).roundIndex).toBe(2);
    expect(transition({ phase: 'PUBLISHING', roundIndex: 2 }, 'ROUND_CLOSE', PERMISSIVE).roundIndex).toBe(2);
    expect(transition({ phase: 'ROUND_CLOSE', roundIndex: 2 }, 'ENDED', { ...PERMISSIVE, endedByJudge: true }).roundIndex).toBe(2);
    const interruptedRoundOpen: RoundState = { phase: 'INTERRUPTED', roundIndex: 2, resumePhase: 'ROUND_OPEN' };
    expect(transition(interruptedRoundOpen, 'ROUND_OPEN', PERMISSIVE)).toEqual({ phase: 'ROUND_OPEN', roundIndex: 2 });
  });
});

describe('ROUND_CLOSE → ROUND_OPEN 是唯一回边', () => {
  it('线性阶段序列中不允许任何其它回退', () => {
    const linear: RoundPhase[] = ['IDLE', 'SETUP', 'ROUND_OPEN', 'DECLARING', 'ADJUDICATING', 'PUBLISHING', 'ROUND_CLOSE'];
    const backward: string[] = [];
    for (const from of linear) {
      for (const to of linear) {
        if (linear.indexOf(to) < linear.indexOf(from) && canTransition(from, to, PERMISSIVE).allowed) {
          backward.push(`${from} → ${to}`);
        }
      }
    }
    expect(backward).toEqual(['ROUND_CLOSE → ROUND_OPEN']);
  });

  it('ROUND_CLOSE → ROUND_OPEN 需同时满足轮次未超限且未触发结束', () => {
    const close: RoundState = { phase: 'ROUND_CLOSE', roundIndex: 1 };
    expect(transition(close, 'ROUND_OPEN', PERMISSIVE)).toEqual({ phase: 'ROUND_OPEN', roundIndex: 2 });
    expect(() => transition({ phase: 'ROUND_CLOSE', roundIndex: 3 }, 'ROUND_OPEN', PERMISSIVE)).toThrow(IllegalTransitionError);
    expect(() => transition(close, 'ROUND_OPEN', { ...PERMISSIVE, endedByJudge: true })).toThrow(IllegalTransitionError);
    expect(() => transition(close, 'ROUND_OPEN', { ...PERMISSIVE, userEnded: true })).toThrow(IllegalTransitionError);
  });

  it('ROUND_CLOSE → ENDED 三个结束触发条件任一成立即允许', () => {
    const close: RoundState = { phase: 'ROUND_CLOSE', roundIndex: 1 };
    expect(transition(close, 'ENDED', { ...PERMISSIVE, endedByJudge: true }).phase).toBe('ENDED');
    expect(transition(close, 'ENDED', { ...PERMISSIVE, userEnded: true }).phase).toBe('ENDED');
    expect(transition({ phase: 'ROUND_CLOSE', roundIndex: 3 }, 'ENDED', PERMISSIVE).phase).toBe('ENDED');
    expect(canTransition('ROUND_CLOSE', 'ENDED', PERMISSIVE).allowed).toBe(false);
  });
});

describe('requiresJudge=false（非跑团模式，阶段 4）', () => {
  /** 无判官、无规则、仅 1 名活跃玩家的非跑团上下文。 */
  const NON_TRPG: TransitionContext = {
    ...BLOCKED,
    requiresJudge: false,
    activePlayerCount: 1,
    ruleCount: 0,
  };

  it('无判官可从 IDLE 经 SETUP 开到 ROUND_OPEN', () => {
    expect(canTransition('IDLE', 'SETUP', NON_TRPG).allowed).toBe(true);
    const setup = transition({ phase: 'IDLE', roundIndex: 0 }, 'SETUP', NON_TRPG);
    expect(setup.phase).toBe('SETUP');

    expect(canTransition('SETUP', 'ROUND_OPEN', NON_TRPG).allowed).toBe(true);
    const open = transition(setup, 'ROUND_OPEN', NON_TRPG);
    expect(open).toEqual({ phase: 'ROUND_OPEN', roundIndex: 1 });
  });

  it('1 名活跃玩家且无规则即可开局', () => {
    const check = canTransition('SETUP', 'ROUND_OPEN', {
      ...NON_TRPG,
      activePlayerCount: 1,
      ruleCount: 0,
    });
    expect(check.allowed).toBe(true);

    const none = canTransition('SETUP', 'ROUND_OPEN', {
      ...NON_TRPG,
      activePlayerCount: 0,
      ruleCount: 0,
    });
    expect(none.allowed).toBe(false);
    expect(none.reason).toBe('需要至少 1 名活跃玩家');
  });

  it('跑团模式（requiresJudge 缺省 / true）拒绝理由不变', () => {
    const noJudge = canTransition('IDLE', 'SETUP', { ...PERMISSIVE, judgeRoleId: undefined });
    expect(noJudge.allowed).toBe(false);
    expect(noJudge.reason).toBe('法官席位未配置');

    const judgeMissing = canTransition('IDLE', 'SETUP', { ...PERMISSIVE, judgeExists: false });
    expect(judgeMissing.allowed).toBe(false);
    expect(judgeMissing.reason).toBe('法官角色不存在');

    const tooFewPlayers = canTransition('SETUP', 'ROUND_OPEN', {
      ...PERMISSIVE,
      activePlayerCount: 1,
    });
    expect(tooFewPlayers.allowed).toBe(false);
    expect(tooFewPlayers.reason).toBe('需要至少 2 名活跃玩家');

    const noRules = canTransition('SETUP', 'ROUND_OPEN', {
      ...PERMISSIVE,
      ruleCount: 0,
    });
    expect(noRules.allowed).toBe(false);
    expect(noRules.reason).toBe('至少需要 1 条规则');
  });

  it('requiresJudge=false 不影响其它阶段的前置校验', () => {
    const blocked = canTransition('ROUND_OPEN', 'DECLARING', { ...NON_TRPG, sceneReady: false });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe('场景快照尚未生成');
  });
});
