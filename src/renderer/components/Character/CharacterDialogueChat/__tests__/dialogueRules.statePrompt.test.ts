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
});

describe('buildStateUpdateInstruction 度量衡指令（Task 9.2）', () => {
  it('含四级度量衡（微调/中等/重大/极端）+ 标签格式 + 可调整键', () => {
    const prompt = buildStateUpdateInstruction(10, DEFS);
    expect(prompt).toContain('【状态更新规则】');
    expect(prompt).toContain('微调 ±0~2');
    expect(prompt).toContain('中等 ±3~5');
    expect(prompt).toContain('重大 ±6~10');
    expect(prompt).toContain('极端');
    expect(prompt).toContain('<<<STATE_UPDATE>>>');
    expect(prompt).toContain('<<<END_STATE_UPDATE>>>');
    expect(prompt).toContain('好感度(affinity)');
  });

  it('maxDelta 参数化：极端档硬边界随设置变化（5/15）', () => {
    expect(buildStateUpdateInstruction(5, DEFS)).toContain('单键单轮绝对不超过 5');
    expect(buildStateUpdateInstruction(15, DEFS)).toContain('单键单轮绝对不超过 15');
    expect(buildStateUpdateInstruction(15, DEFS)).toContain('重大 ±6~15');
  });

  it('defs 为空 → 空串（不注入）', () => {
    expect(buildStateUpdateInstruction(10, [])).toBe('');
  });

  it('含触顶触底同向忽略与无事件 none 约束', () => {
    const prompt = buildStateUpdateInstruction(10, DEFS);
    expect(prompt).toContain('同向调整会被忽略');
    expect(prompt).toContain('none');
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
