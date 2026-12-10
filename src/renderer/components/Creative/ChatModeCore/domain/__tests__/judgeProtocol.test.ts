/**
 * `judgeProtocol` 单测：提示词 6 段结构、解析容错六种输入、校验便捷链、路由映射与修复提示词。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 0.5
 */
import { describe, expect, it } from 'vitest';
import type { CharacterStateDef } from '../../../../../../shared/characterState/types';
import type {
  ChatMessageEnvelope,
  ChatSessionV3,
} from '../../../../../../shared/types/chatMode.types';
import { createDefaultTrpgConfigV3 } from '../../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../../shared/types/groupChat.types';
import type { JudgeReportV3 } from '../effectValidator';
import { buildJudgeView } from '../infoBroker';
import {
  buildJudgePrompt,
  buildJudgeRepairPrompt,
  parseAndValidate,
  parseJudgeReport,
  routeReport,
} from '../judgeProtocol';

const ROLE_A = 'role-a';
const ROLE_B = 'role-b';
const ROLE_JUDGE = 'role-judge';

const ROLE_NAMES: Record<string, string> = {
  [ROLE_A]: '甲',
  [ROLE_B]: '乙',
  [ROLE_JUDGE]: '主持人',
};

const ROUND_INDEX = 3;
const NOW = 1_700_000_000_000;

/** 构造最小状态定义。 */
function makeStateDef(key: string, min?: number, max?: number): CharacterStateDef {
  return { key, label: key, defaultValue: 0, isBuiltin: false, stages: [], min, max };
}

/** 构造席位（测试只需最小字段集）。 */
function makeRole(
  id: string,
  options: {
    kind?: 'player' | 'judge';
    enabled?: boolean;
    stateDefs?: CharacterStateDef[];
  } = {},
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
    stateDefs: options.stateDefs ?? [makeStateDef('affinity', -100, 100)],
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

/** 构造 v3 会话：甲、乙两名玩家 + 法官，乙本轮无申报。 */
function makeSession(): ChatSessionV3 {
  const trpg = createDefaultTrpgConfigV3('主持人');
  trpg.judgeRoleId = ROLE_JUDGE;

  return {
    schemaVersion: 3,
    id: 'session-1',
    title: '测试会话',
    mode: 'trpg',
    cast: [makeRole(ROLE_A), makeRole(ROLE_B), makeRole(ROLE_JUDGE, { kind: 'judge' })],
    config: { trpg },
    messages: [makeMessage('decl-a', ROLE_A, { content: '我拔剑冲向门口' })],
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

/** 一份全合法的 v3 法官裁决对象。 */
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

describe('buildJudgePrompt', () => {
  it('固定 6 个块 id、顺序与优先级，且仅 declarations 为 user', () => {
    const view = buildJudgeView(makeSession(), {
      stateValues: { [ROLE_A]: { affinity: 3 } },
      stateSummaries: { [ROLE_A]: '好感 3' },
    });
    const blocks = buildJudgePrompt(view, {
      roundBrief: '上一轮：甲在门口观望。',
      rules: { scene: '雨夜古堡', globalGoal: '找到线人', globalRules: '', boundaries: '不得出现血腥' },
    });

    expect(blocks.map((item) => item.id)).toEqual([
      'judge_identity',
      'global_scene',
      'participants',
      'declarations',
      'hard_limits',
      'output_contract',
    ]);
    expect(blocks.map((item) => item.priority)).toEqual([100, 95, 90, 85, 80, 75]);
    expect(blocks.filter((item) => item.role === 'user').map((item) => item.id)).toEqual([
      'declarations',
    ]);
    expect(blocks.filter((item) => item.role === 'system')).toHaveLength(5);
  });

  it('声明段显式标注缺失申报，并包含角色名与 roleId', () => {
    const view = buildJudgeView(makeSession(), {
      stateSummaries: { [ROLE_A]: '好感 3' },
    });
    const blocks = buildJudgePrompt(view);
    const declarations = blocks.find((item) => item.id === 'declarations');
    const participants = blocks.find((item) => item.id === 'participants');

    expect(declarations?.content).toContain('甲（role-a）');
    expect(declarations?.content).toContain('我拔剑冲向门口');
    expect(declarations?.content).toContain('乙（role-b）');
    expect(declarations?.content).toContain('（本轮无申报）');

    // [2026-11-09] 用户需求：法官是旁白角色，只播报与统计，不参与跑团剧情。
    // 回归：身份段与硬上限段必须写死这两条边界，防止后续重构把约束删掉。
    const identity = blocks.find((item) => item.id === 'judge_identity');
    expect(identity?.content).toContain('旁白播报与结算统计');
    expect(identity?.content).toContain('不参与跑团剧情本身');
    expect(identity?.content).toContain('不得替角色决定下一步做什么');

    const hardLimits = blocks.find((item) => item.id === 'hard_limits');
    expect(hardLimits?.content).toContain('禁止替角色写台词或心理活动');

    expect(participants?.content).toContain('甲（role-a）');
    expect(participants?.content).toContain('好感');
  });

  it('硬上限段包含逐字 id 要求、条数上限与反例', () => {
    const view = buildJudgeView(makeSession());
    const hardLimits = buildJudgePrompt(view).find((item) => item.id === 'hard_limits');

    expect(hardLimits?.content).toContain('roleId 必须逐字');
    expect(hardLimits?.content).toContain('effects');
    expect(hardLimits?.content).toContain('不超过 5 条');
    expect(hardLimits?.content).toContain('narration 不超过 2 条');
    expect(hardLimits?.content).toContain('120 字');
    expect(hardLimits?.content).toContain("roleId: '神秘人'");
  });

  it('输出契约段给出完整 JSON 字段并要求只输出 JSON', () => {
    const view = buildJudgeView(makeSession());
    const contract = buildJudgePrompt(view).find((item) => item.id === 'output_contract');

    expect(contract?.content).toContain('"narration"');
    expect(contract?.content).toContain('"rulings"');
    expect(contract?.content).toContain('"directed"');
    expect(contract?.content).toContain('"hidden"');
    expect(contract?.content).toContain('"nextPhase"');
    expect(contract?.content).toContain('"roundBrief"');
    expect(contract?.content).toContain('只输出 JSON');
  });

  it('judgePrompt 为空时使用默认身份，非空时注入自定义规则与法官名', () => {
    const view = buildJudgeView(makeSession());
    const defaultIdentity = buildJudgePrompt(view).find((item) => item.id === 'judge_identity');
    expect(defaultIdentity?.content).toContain('你是本轮跑团的主持人与裁决者');

    const customIdentity = buildJudgePrompt(view, {
      judgeName: '老王',
      judgePrompt: '保持黑暗童话基调',
    }).find((item) => item.id === 'judge_identity');
    expect(customIdentity?.content).toContain('老王');
    expect(customIdentity?.content).toContain('保持黑暗童话基调');
  });

  it('[2026-11-10] 上一轮结算回灌为 settlement_baseline 块（在场景之前、角色之后）', () => {
    const view = buildJudgeView(makeSession());
    const blocks = buildJudgePrompt(view, { previousSettlement: '| 债务 | 9000 | -1000 |' });

    const ids = blocks.map((item) => item.id);
    expect(ids).toContain('settlement_baseline');
    const baselineIndex = ids.indexOf('settlement_baseline');
    // priority 96：位于 scenario_rules(97) 之后、global_scene(95) 之前
    expect(baselineIndex).toBeGreaterThan(ids.indexOf('judge_identity'));
    expect(baselineIndex).toBeLessThan(ids.indexOf('global_scene'));
    expect(blocks.find((item) => item.id === 'settlement_baseline')?.content).toContain('9000');
  });

  it('未传上一轮结算时不产生 settlement_baseline 块（保持 6 段结构）', () => {
    const view = buildJudgeView(makeSession());
    const ids = buildJudgePrompt(view).map((item) => item.id);
    expect(ids).not.toContain('settlement_baseline');
  });

  it('narrationCharLimit 可覆盖默认 120 字上限', () => {
    const view = buildJudgeView(makeSession());
    const hardLimits = buildJudgePrompt(view, { narrationCharLimit: 80 }).find(
      (item) => item.id === 'hard_limits',
    );
    expect(hardLimits?.content).toContain('80 字');
  });
});

describe('parseJudgeReport', () => {
  it('① 纯合法 JSON：degraded=false 且字段完整', () => {
    const parsed = parseJudgeReport(JSON.stringify(validReport()));

    expect(parsed.degraded).toBe(false);
    expect(parsed.error).toBeUndefined();
    expect(parsed.json).toMatchObject({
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
    });
  });

  it('② ```json 围栏：可剥离并解析', () => {
    const parsed = parseJudgeReport('```json\n' + JSON.stringify(validReport()) + '\n```');

    expect(parsed.degraded).toBe(false);
    expect(parsed.json).toMatchObject({ narration: ['甲推开门，走廊尽头传来脚步声。'] });
  });

  it('③ JSON 前后带解释文字：截取首尾大括号', () => {
    const parsed = parseJudgeReport(
      `好的，裁决如下：\n${JSON.stringify(validReport())}\n以上，请查收。`,
    );

    expect(parsed.degraded).toBe(false);
    expect(parsed.json).toMatchObject({ roundBrief: '甲推开了门。' });
  });

  it('④ 完全非 JSON：degraded=true 且 json 为 undefined，不抛异常', () => {
    const parsed = parseJudgeReport('抱歉我无法完成这个请求。');

    expect(parsed.degraded).toBe(true);
    expect(parsed.json).toBeUndefined();
    expect(parsed.error).toBeTruthy();
  });

  it('⑤ 空对象 {}：degraded=false 且归一化为 v3 空结构', () => {
    const parsed = parseJudgeReport('{}');

    expect(parsed.degraded).toBe(false);
    expect(parsed.json).toEqual({
      narration: [],
      rulings: [],
      directed: [],
      hidden: [],
      // [2026-11-09] 新增结算表字段：缺省归一化成空数组
      settlement: [],
      nextPhase: 'next_round',
      roundBrief: '',
    });
  });

  it('⑥ 旧字段别名全部归一化为 v3 字段名', () => {
    const parsed = parseJudgeReport(
      JSON.stringify({
        publicNarration: ['旧旁白'],
        hiddenNotes: ['旧幕后笔记'],
        directedMessages: [{ to: [ROLE_B], content: '只给乙看' }],
        actions: [
          {
            roleId: ROLE_A,
            action: '旧行动描述',
            success: false,
            stateChanges: [{ key: 'affinity', delta: -2 }],
          },
        ],
        next_phase: 'ended',
        round_brief: '旧摘要',
      }),
    );

    expect(parsed.degraded).toBe(false);
    expect(parsed.json).toMatchObject({
      narration: ['旧旁白'],
      hidden: ['旧幕后笔记'],
      directed: [{ to: [ROLE_B], content: '只给乙看' }],
      rulings: [
        {
          roleId: ROLE_A,
          summary: '旧行动描述',
          outcome: 'failure',
          effects: [{ key: 'affinity', delta: -2 }],
        },
      ],
      nextPhase: 'ended',
      roundBrief: '旧摘要',
    });
  });
});

describe('parseAndValidate', () => {
  it('合法输入得到 accepted=true 且无降级', () => {
    const result = parseAndValidate(JSON.stringify(validReport()), makeSession(), {
      stateValues: { [ROLE_A]: { affinity: 10 } },
    });

    expect(result.parsed.degraded).toBe(false);
    expect(result.validation.accepted).toBe(true);
    expect(result.validation.degradedLevel).toBe('none');
    expect(result.validation.rejected).toHaveLength(0);
  });

  it('非法 roleId 得到 partial 且 rejected 非空', () => {
    const raw = JSON.stringify({
      narration: ['旁白仍然可用'],
      rulings: [
        {
          roleId: 'ghost',
          outcome: 'success',
          summary: '幽灵行动',
          effects: [{ key: 'affinity', delta: 1 }],
        },
      ],
      directed: [],
      hidden: [],
      nextPhase: 'next_round',
      roundBrief: '',
    });
    const result = parseAndValidate(raw, makeSession());

    expect(result.validation.accepted).toBe(true);
    expect(result.validation.degradedLevel).toBe('partial');
    expect(result.validation.rejected.length).toBeGreaterThan(0);
    expect(result.validation.rejected[0].path).toContain('rulings[0].roleId');
  });

  it('完全无法解析时 validation 走 full 降级', () => {
    const result = parseAndValidate('抱歉我无法完成', makeSession());

    expect(result.parsed.degraded).toBe(true);
    expect(result.validation.accepted).toBe(false);
    expect(result.validation.degradedLevel).toBe('full');
  });
});

describe('routeReport', () => {
  /** 覆盖 narration / directed（含无目标降级）/ hidden / rulings / brief 的裁决。 */
  function makeReport(): JudgeReportV3 {
    return {
      narration: ['甲推开门', '走廊尽头传来脚步声'],
      rulings: [
        {
          roleId: ROLE_A,
          outcome: 'success',
          summary: '成功推门',
          effects: [{ roleId: ROLE_A, key: 'affinity', delta: 3 }],
        },
        {
          roleId: ROLE_B,
          outcome: 'failure',
          summary: '被门挡住',
          effects: [
            { roleId: ROLE_B, key: 'affinity', delta: -2 },
            { roleId: ROLE_B, key: 'hp', delta: -1 },
          ],
        },
      ],
      directed: [
        { to: [ROLE_B], content: '只给乙看的低语' },
        { to: ['ghost'], content: '无法送达的信息' },
      ],
      hidden: ['门后藏着线人'],
      nextPhase: 'next_round',
      roundBrief: '本轮摘要',
    };
  }

  it('消息数量、确定性 id、可见性、phase 与 kind 全部正确', () => {
    const plan = routeReport(makeReport(), makeSession(), {
      now: NOW,
      causationId: 'judge-call-1',
    });

    // 2 narration + 2 directed 位 + 1 hidden + 2 ruling + 1 brief
    expect(plan.messages.map((item) => item.id)).toEqual([
      `${ROUND_INDEX}:narration:0`,
      `${ROUND_INDEX}:narration:1`,
      `${ROUND_INDEX}:directed:0`,
      `${ROUND_INDEX}:directed:1`,
      `${ROUND_INDEX}:hidden:0`,
      `${ROUND_INDEX}:ruling:0`,
      `${ROUND_INDEX}:ruling:1`,
      `${ROUND_INDEX}:brief`,
    ]);

    const directedSent = plan.messages.find((item) => item.id === `${ROUND_INDEX}:directed:0`);
    expect(directedSent).toMatchObject({
      kind: 'directed',
      visibility: 'directed',
      visibleTo: [ROLE_B],
      phase: 'publication',
      authorId: 'judge',
      content: '只给乙看的低语',
    });

    const hidden = plan.messages.find((item) => item.id === `${ROUND_INDEX}:hidden:0`);
    expect(hidden).toMatchObject({
      kind: 'hidden',
      visibility: 'judge',
      phase: 'adjudication',
      content: '门后藏着线人',
    });

    const ruling = plan.messages.find((item) => item.id === `${ROUND_INDEX}:ruling:0`);
    expect(ruling).toMatchObject({
      kind: 'ruling',
      visibility: 'public',
      phase: 'adjudication',
      content: '甲：成功推门（success）',
    });

    const brief = plan.messages.find((item) => item.id === `${ROUND_INDEX}:brief`);
    expect(brief).toMatchObject({
      kind: 'brief',
      visibility: 'public',
      phase: 'publication',
      content: '本轮摘要',
    });

    for (const message of plan.messages) {
      expect(message.sessionId).toBe('session-1');
      expect(message.createdAt).toBe(NOW);
      expect(message.causationId).toBe('judge-call-1');
      expect(message.roundIndex).toBe(ROUND_INDEX);
    }
  });

  it('directed 无合法目标时降级为公开旁白，不留 directed 记录', () => {
    const plan = routeReport(makeReport(), makeSession(), { now: NOW });
    const degraded = plan.messages.find((item) => item.id === `${ROUND_INDEX}:directed:1`);

    expect(degraded).toMatchObject({
      kind: 'narration',
      visibility: 'public',
      phase: 'publication',
      content: '（公开）无法送达的信息',
    });
    expect(degraded?.visibleTo).toBeUndefined();
    expect(plan.messages.filter((item) => item.kind === 'directed')).toHaveLength(1);
  });

  it('effects 为全部 rulings 的平铺结果', () => {
    const plan = routeReport(makeReport(), makeSession(), { now: NOW });

    expect(plan.effects).toEqual([
      { roleId: ROLE_A, key: 'affinity', delta: 3 },
      { roleId: ROLE_B, key: 'affinity', delta: -2 },
      { roleId: ROLE_B, key: 'hp', delta: -1 },
    ]);
    expect(plan.roundBrief).toBe('本轮摘要');
    expect(plan.nextPhase).toBe('next_round');
  });

  it('now 注入生效：相同输入两次结果深度相等', () => {
    const first = routeReport(makeReport(), makeSession(), {
      now: NOW,
      causationId: 'judge-call-1',
    });
    const second = routeReport(makeReport(), makeSession(), {
      now: NOW,
      causationId: 'judge-call-1',
    });

    expect(first).toEqual(second);
  });

  it('roundIndex 可由 options 覆盖，缺省取 runtime.roundIndex', () => {
    const overridden = routeReport(makeReport(), makeSession(), { roundIndex: 7, now: NOW });
    expect(overridden.messages[0].id).toBe('7:narration:0');

    const fromRuntime = routeReport(makeReport(), makeSession(), { now: NOW });
    expect(fromRuntime.messages[0].id).toBe(`${ROUND_INDEX}:narration:0`);
  });
});

describe('buildJudgeRepairPrompt', () => {
  it('包含被拒 path / reason 与「只输出修正后的 JSON」', () => {
    const prompt = buildJudgeRepairPrompt('{"narration":[]}', [
      { path: 'rulings[0].roleId', reason: '角色不存在或未启用，整条裁决已丢弃' },
      { path: 'narration[0]', reason: '旁白条目不是字符串，已丢弃' },
    ]);

    expect(prompt).toContain('rulings[0].roleId');
    expect(prompt).toContain('角色不存在或未启用，整条裁决已丢弃');
    expect(prompt).toContain('narration[0]');
    expect(prompt).toContain('只输出修正后的 JSON');
  });
});
