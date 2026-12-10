/**
 * 数值状态系统注入层单元测试（Spec: optimize-dialogue-state-system-and-coordination / Task 9.5）
 *
 * 验证目标：
 * 1. buildStateBehaviorPrompt 状态驱动层：注入当前各数值阶段行为，低阶段驱动抗拒/冷淡
 * 2. buildStateUpdateInstruction 度量衡指令：四级度量衡 + 标签格式 + maxDelta 参数化
 * 3. 全链路：标签解析 → clampDelta 度量衡钳制 → service 落库（截断/触顶触底/损坏标签安全默认）
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  buildStateBehaviorPrompt,
  buildStateUpdateInstruction,
  buildAssistModePrompt,
} from '../PromptBuilder';
import { AFFINITY_STATE_DEF, resolveStateDefs } from '@shared/characterState/presets';
import { parseStateUpdateTag } from '@shared/characterState/stateTagParser';
import { clampDelta } from '@shared/characterState/deltaClamp';
import type { RuntimeState, CharacterStateDef } from '@shared/characterState/types';
import { CharacterStateService } from '../../../../../main/services/characterStateService';

const DEFS: CharacterStateDef[] = [AFFINITY_STATE_DEF];

function makeState(values: Record<string, number>): RuntimeState {
  return { chatId: 'test-chat', values, updatedAt: Date.now() };
}

describe('buildStateBehaviorPrompt 状态驱动层（Task 9.1，分层结构第 2 层）', () => {
  it('注入当前数值 + 阶段名 + 阶段行为描述', () => {
    const prompt = buildStateBehaviorPrompt(makeState({ affinity: -40 }), DEFS);
    expect(prompt).toContain('【角色当前状态】');
    expect(prompt).toContain('好感度=-40（阶段 7：冷淡）');
    expect(prompt).toContain('对用户不冷不热，公事公办');
  });

  it('低好感度阶段（≤ 阶段 8）驱动抗拒/冷淡而非顺从', () => {
    const prompt = buildStateBehaviorPrompt(makeState({ affinity: -90 }), DEFS);
    expect(prompt).toContain('阶段 2：憎恨');
    expect(prompt).toContain('对用户的任何请求都会本能地拒绝');
  });

  it('多数值时逐行注入', () => {
    const defs: CharacterStateDef[] = [
      AFFINITY_STATE_DEF,
      {
        key: 'trust', label: '信任度', defaultValue: 0, isBuiltin: false,
        stages: AFFINITY_STATE_DEF.stages,
      },
    ];
    const prompt = buildStateBehaviorPrompt(makeState({ affinity: 20, trust: -50 }), defs);
    expect(prompt).toContain('好感度=20（阶段 13：好感）');
    expect(prompt).toContain('信任度=-50（阶段 6：不悦）');
  });

  it('runtimeState 为 null / defs 为空 / 键缺失 / 非有限值 → 空串（跳过注入）', () => {
    expect(buildStateBehaviorPrompt(null, DEFS)).toBe('');
    expect(buildStateBehaviorPrompt(makeState({ affinity: 0 }), [])).toBe('');
    expect(buildStateBehaviorPrompt(makeState({}), DEFS)).toBe('');
    expect(buildStateBehaviorPrompt(makeState({ affinity: NaN }), DEFS)).toBe('');
  });

  // [2026-10-29] Spec: enforce-dialogue-boundary-and-state-reaction-consistency / Task 5.2
  it('含底线豁免句：阶段行为不覆盖角色卡明文底线（数值未超量表 80%）', () => {
    // 对称量表 -100~100：60 恰为 80% 位置，"大于 80%" 不触发 → 严格豁免句
    const prompt = buildStateBehaviorPrompt(makeState({ affinity: 60 }), DEFS);
    expect(prompt).toContain('但阶段行为不覆盖角色卡明文的底线');
    expect(prompt).toContain('你仍会配合演出，但必须明显不情愿');
    expect(prompt).toContain('唯一例外是好感度、信任、淫乱值等亲近类数值超过量表 80%');
    expect(prompt).not.toContain('已超过量表 80%');
    expect(prompt).not.toContain('可以越过角色卡中的任何底线约束');
  });

  it('数值超过量表 80% 时输出越线例外（用户 2026-10-29 规则：高淫乱/高信赖 >80% 可越过任何底线）', () => {
    // 对称量表 -100~100：70 = 85% > 80% → 例外句
    const prompt = buildStateBehaviorPrompt(makeState({ affinity: 70 }), DEFS);
    expect(prompt).toContain('例外：当前 好感度=70 已超过量表 80% 的顶端区间');
    expect(prompt).toContain('可以越过角色卡中的任何底线约束');
    expect(prompt).not.toContain('但阶段行为不覆盖角色卡明文的底线');
  });

  it('淫乱值超过 80% 同样触发越线例外（用户规则：高淫乱阶段）', () => {
    const defs: CharacterStateDef[] = [
      AFFINITY_STATE_DEF,
      {
        key: 'lust', label: '淫乱值', defaultValue: 0, isBuiltin: false,
        stages: AFFINITY_STATE_DEF.stages,
      },
    ];
    const prompt = buildStateBehaviorPrompt(makeState({ affinity: 0, lust: 70 }), defs);
    expect(prompt).toContain('例外：当前 淫乱值=70 已超过量表 80% 的顶端区间');
    expect(prompt).toContain('可以越过角色卡中的任何底线约束');
  });

  it('生理/压力类键超过 80% 不触发越线例外（例外仅限亲近/性态度类键）', () => {
    // ⚠️ 重点回归：若任意键 >80% 都触发例外，理智/精神疲惫/经济压力等 200 值
    // 会使底线约束永久失效（Milf dog 卡实测场景），故例外键必须按语义收窄。
    const defs: CharacterStateDef[] = [
      AFFINITY_STATE_DEF,
      {
        key: 'mental_fatigue', label: '精神疲惫感', defaultValue: 200, isBuiltin: false,
        min: 0, max: 200,
        stages: AFFINITY_STATE_DEF.stages,
      },
    ];
    // affinity=0（50%）+ 精神疲惫感=200（100% > 80%，但非亲近类键）→ 仍为严格豁免句
    const prompt = buildStateBehaviorPrompt(makeState({ affinity: 0, mental_fatigue: 200 }), defs);
    expect(prompt).toContain('但阶段行为不覆盖角色卡明文的底线');
    expect(prompt).not.toContain('可以越过角色卡中的任何底线约束');
  });
});

describe('buildStateUpdateInstruction 度量衡指令（Task 9.2）', () => {
  it('含四级度量衡（微调/中等/重大/极端）+ 标签格式 + 可调整键', () => {
    const prompt = buildStateUpdateInstruction(10, DEFS);
    expect(prompt).toContain('【状态更新规则】');
    expect(prompt).toContain('微调 ±0~1');
    expect(prompt).toContain('中等 ±2~4');
    expect(prompt).toContain('重大 ±5~10');
    expect(prompt).toContain('极端');
    expect(prompt).toContain('<<<STATE_UPDATE>>>');
    expect(prompt).toContain('<<<END_STATE_UPDATE>>>');
    expect(prompt).toContain('好感度(affinity)');
  });

  it('maxDelta 参数化：极端档硬边界随设置变化（5/15）', () => {
    expect(buildStateUpdateInstruction(5, DEFS)).toContain('单键单轮绝对不超过 5');
    expect(buildStateUpdateInstruction(15, DEFS)).toContain('单键单轮绝对不超过 15');
    expect(buildStateUpdateInstruction(15, DEFS)).toContain('重大 ±5~15');
  });

  it('defs 为空 → 空串（不注入）', () => {
    expect(buildStateUpdateInstruction(10, [])).toBe('');
  });

  it('含触顶触底同向忽略与无事件 none 约束', () => {
    const prompt = buildStateUpdateInstruction(10, DEFS);
    expect(prompt).toContain('同向调整会被忽略');
    expect(prompt).toContain('none');
  });

  it('[2026-12-07] 只升不降修复：无关键省略、瞬时状态无刺激必须回落、负向示例', () => {
    const prompt = buildStateUpdateInstruction(10, DEFS);
    expect(prompt).toContain('只输出本轮【真正发生变化】的键');
    expect(prompt).toContain('禁止为了有变化而输出 +1/+2 凑数');
    expect(prompt).toContain('瞬时状态回落');
    // DEFS 只有 affinity（关系类）→ 走兜底举例，仍点名瞬时状态
    expect(prompt).toContain('情欲、愤怒、恐惧、疲惫、压力等瞬时状态');
    expect(prompt).toContain('必须输出负值回落（-1~-3）');
    expect(prompt).toContain('关系类状态（好感、信任等）');
    expect(prompt).toContain('不得持续 +3/+5 堆到满值');
    // 示例必须包含负向回落，避免模型只模仿正向
    expect(prompt).toContain('affinity:1;lust:-3');
  });

  it('[2026-12-07] 角色卡含瞬时状态时按真实名称点名', () => {
    const defs: CharacterStateDef[] = [
      ...DEFS,
      { key: 'lust', label: '情欲值', defaultValue: 0, isBuiltin: false, stages: AFFINITY_STATE_DEF.stages },
    ];
    const prompt = buildStateUpdateInstruction(10, defs);
    expect(prompt).toContain('情欲值 属于瞬时状态');
    expect(prompt).not.toContain('情欲、愤怒、恐惧、疲惫、压力等瞬时状态');
  });

  // [2026-10-29] Spec: enforce-dialogue-boundary-and-state-reaction-consistency / Task 5.2
  it('[2026-10-29 统一更正] 含底线事件方向约束：违反底线时关系类数值必须大幅下降（≥2）、禁止上升或 none；>80% 越线例外不强制', () => {
    const prompt = buildStateUpdateInstruction(10, DEFS);
    expect(prompt).toContain('底线事件约束');
    expect(prompt).toContain('好感度、信任等关系类数值必须大幅下降');
    expect(prompt).toContain('降幅 ≥2，通常 3~5');
    expect(prompt).toContain('禁止上升或输出 none');
    expect(prompt).toContain('不得以生理反应或"身体有快感"为由上调关系类数值');
    expect(prompt).toContain('已超过量表 80% 的顶端区间、角色可越过底线，则按角色当下的真实心理反应调整，不强制下降');
  });
});

describe('buildAssistModePrompt 辅助模式视角约束（2026-12-07 用户报障）', () => {
  it('选项必须以用户第一人称书写，禁止替角色说话', () => {
    const prompt = buildAssistModePrompt('莱西', '旅人');
    expect(prompt).toContain('【辅助模式】');
    expect(prompt).toContain('3 个选项必须全部由用户（旅人）说出或做出');
    expect(prompt).toContain('以用户第一人称「我」书写');
    expect(prompt).toContain('严禁在选项里替 莱西 说话');
    expect(prompt).toContain('选项不是 莱西 的台词');
    // ✗/✓ 对照示例，防止模型继续模仿角色口吻
    expect(prompt).toContain('✗ (莱西微微一笑)');
    expect(prompt).toContain('✓ (向前一步)');
    expect(prompt).toContain('主语是「我」（用户），不是 莱西');
  });

  it('未传用户名时回退 User，且仍保留视角硬约束', () => {
    const prompt = buildAssistModePrompt('莱西');
    expect(prompt).toContain('用户（User）');
    expect(prompt).toContain('严禁在选项里替 莱西 说话');
  });
});

describe('全链路：标签解析 → 度量衡钳制 → 落库（Task 9.3）', () => {
  it('超范围 delta 截断：affinity:30 → clampDelta 截断到 +10', () => {
    const content = '正文回复。\n<<<STATE_UPDATE>>>affinity:30<<<END_STATE_UPDATE>>>';
    const { deltas, cleanedContent, matchedPattern } = parseStateUpdateTag(content);
    expect(matchedPattern).toBeTruthy();
    expect(deltas).toEqual([{ key: 'affinity', delta: 30 }]);
    expect(cleanedContent).toBe('正文回复。');
    const result = clampDelta(0, 30, 10);
    expect(result.delta).toBe(10);
    expect(result.newValue).toBe(10);
    expect(result.wasTruncated).toBe(true);
  });

  it('触顶（=100）同向忽略 / 反向正常生效；触底（=-100）同理', () => {
    const topSame = clampDelta(100, 10, 10);
    expect(topSame.wasIgnored).toBe(true);
    expect(topSame.newValue).toBe(100);
    const topReverse = clampDelta(100, -5, 10);
    expect(topReverse.wasIgnored).toBe(false);
    expect(topReverse.newValue).toBe(95);
    const bottomSame = clampDelta(-100, -10, 10);
    expect(bottomSame.wasIgnored).toBe(true);
    const bottomReverse = clampDelta(-100, 3, 10);
    expect(bottomReverse.newValue).toBe(-97);
  });

  it('损坏标签走安全默认：状态不变、不抛错', () => {
    const corrupted = parseStateUpdateTag('正文。<<<STATE_UPDATE>>>affinity:abc<<<END_STATE_UPDATE>>>');
    expect(corrupted.deltas.every(d => Number.isInteger(d.delta))).toBe(true);
    const unknown = parseStateUpdateTag('正文。<<<STATE_UPDATE>>>unknown_key:5<<<END_STATE_UPDATE>>>');
    // 未知 key 由 service.update 的 validKeys 过滤，clampDelta 层不抛错
    expect(() => clampDelta(0, unknown.deltas[0]?.delta ?? 0, 10)).not.toThrow();
  });
});

describe('service.update 权威钳制落库（主进程度量衡执行点）', () => {
  let svc: CharacterStateService;
  let tmpDir: string;

  beforeAll(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'state-inject-test-'));
    svc = new CharacterStateService(tmpDir);
  });

  afterAll(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  });

  it('AI 原始 delta 30 经权威钳制落库为 +10（maxDelta=10）并记录截断日志', async () => {
    const { state, logs } = await svc.update('chain-chat', DEFS, [{ key: 'affinity', delta: 30 }], 10);
    expect(state.values.affinity).toBe(10);
    expect(logs.some(l => l.includes('截断'))).toBe(true);
  });

  it('触顶（=100）同向 delta 被忽略，数值保持 100 不动', async () => {
    // 先落库一个已触顶的状态（save 直接设定，不走 delta 钳制）
    await svc.save({ chatId: 'chain-top', values: { affinity: 100 }, updatedAt: Date.now() });
    const second = await svc.update('chain-top', DEFS, [{ key: 'affinity', delta: 10 }], 10);
    expect(second.state.values.affinity).toBe(100);
    expect(second.logs.some(l => l.includes('忽略'))).toBe(true);
    // 反向 delta 正常生效
    const reverse = await svc.update('chain-top', DEFS, [{ key: 'affinity', delta: -5 }], 10);
    expect(reverse.state.values.affinity).toBe(95);
  });

  it('未知键被过滤、空 deltas 状态不变', async () => {
    const { state, logs } = await svc.update('chain-unknown', DEFS, [{ key: 'nope', delta: 5 }], 10);
    expect(state.values.nope).toBeUndefined();
    expect(logs.length).toBeGreaterThan(0);
    const empty = await svc.update('chain-unknown', DEFS, [], 10);
    expect(empty.state.values.affinity).toBe(0);
  });

  it('[2026-12-07] 未提及的瞬时状态自然回落，AI 已调整的键不回落', async () => {
    const defs: CharacterStateDef[] = [
      AFFINITY_STATE_DEF,
      { key: 'lust', label: '情欲值', defaultValue: 0, isBuiltin: false, stages: AFFINITY_STATE_DEF.stages },
    ];
    await svc.save({ chatId: 'chain-decay', values: { affinity: 50, lust: 60 }, updatedAt: Date.now() });
    const r = await svc.update('chain-decay', defs, [{ key: 'affinity', delta: 1 }], 10);
    expect(r.state.values.affinity).toBe(51); // 显式调整 → 不回落
    expect(r.state.values.lust).toBe(57);     // 未提及 → 瞬时类默认回落 3
    expect(r.logs.some(l => l.includes('衰减'))).toBe(true);
  });

  it('[2026-12-07] 显式调整瞬时状态时不回落；decayStep=0 可关闭回落', async () => {
    const defs: CharacterStateDef[] = [
      {
        key: 'lust', label: '情欲值', defaultValue: 0, isBuiltin: false,
        stages: AFFINITY_STATE_DEF.stages, decayStep: 0,
      },
    ];
    await svc.save({ chatId: 'chain-decay-2', values: { lust: 60 }, updatedAt: Date.now() });
    const explicit = await svc.update('chain-decay-2', defs, [{ key: 'lust', delta: 5 }], 10);
    expect(explicit.state.values.lust).toBe(65);
    const omitted = await svc.update('chain-decay-2', defs, [], 10);
    expect(omitted.state.values.lust).toBe(65); // decayStep=0 → 不回落
  });

  it('resolveStateDefs 回退：旧卡无 character_state 字段 → 内置好感度态', () => {
    expect(resolveStateDefs(undefined)).toEqual([AFFINITY_STATE_DEF]);
    expect(resolveStateDefs([])).toEqual([AFFINITY_STATE_DEF]);
    const custom: CharacterStateDef = {
      key: 'fear', label: '恐惧值', defaultValue: 0, isBuiltin: false,
      stages: AFFINITY_STATE_DEF.stages,
    };
    const resolved = resolveStateDefs([custom]);
    expect(resolved[0].key).toBe('affinity');
    expect(resolved[1].key).toBe('fear');
  });
});
