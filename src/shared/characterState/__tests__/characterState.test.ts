/**
 * 数值驱动角色状态系统——数据层单测
 *
 * 验证目标（Spec: optimize-dialogue-state-system-and-coordination / Task 6）：
 * 1. stageIndex 阶段索引边界（-100/-91/-90/90/100，公式 clamp(floor((v+100)/10),0,19)+1）
 * 2. parseStateUpdateTag 标签解析（合法/损坏/缩写/未知 key/空标签/none）
 * 3. clampDelta 度量衡钳制（超范围/触顶/触底/正常/反向）
 * 4. 内置好感度态 20 阶段定义完整性 + resolveStateDefs 回退
 *
 * 位置：src/shared/characterState/ —— 主进程与渲染进程共用的纯数据层。
 * 约束验证：标签解析失败走安全默认（deltas=[]，状态不变）
 */

import { describe, it, expect } from 'vitest';
import { stageIndex, stageOf, clampStateValue, getScale, anchorForIndex, DEFAULT_SCALE, STATE_MIN, STATE_MAX, STAGE_COUNT } from '../stageCalc';
import type { StateScale } from '../stageCalc';
import { AFFINITY_STATE_DEF, resolveStateDefs } from '../presets';
import { parseStateUpdateTag, parseStateUpdateBody } from '../stateTagParser';
import { clampDelta } from '../deltaClamp';
import type { CharacterStateDef, StageDef } from '../types';

describe('stageIndex 阶段索引边界（Task 6.3）', () => {
  it('-100 → 阶段 1（极度憎恨锚点）', () => {
    expect(stageIndex(-100)).toBe(1);
  });
  it('-91 → 阶段 1（-90 之前仍属阶段 1）', () => {
    expect(stageIndex(-91)).toBe(1);
  });
  it('-90 → 阶段 2（憎恨锚点）', () => {
    expect(stageIndex(-90)).toBe(2);
  });
  it('-10 → 阶段 10', () => {
    expect(stageIndex(-10)).toBe(10);
  });
  it('0 → 阶段 11（中立）', () => {
    expect(stageIndex(0)).toBe(11);
  });
  it('10 → 阶段 12', () => {
    expect(stageIndex(10)).toBe(12);
  });
  it('90 → 阶段 20（挚爱锚点）', () => {
    expect(stageIndex(90)).toBe(20);
  });
  it('100 → 阶段 20（clamp 上界，不越出 20）', () => {
    expect(stageIndex(100)).toBe(20);
  });
  it('越界值先 clamp 再计算', () => {
    expect(stageIndex(-150)).toBe(1);
    expect(stageIndex(150)).toBe(20);
  });
  it('非有限数值安全处理：NaN/±Infinity 均回退 0 → 阶段 11（isFinite 守卫）', () => {
    expect(stageIndex(NaN)).toBe(11);
    expect(stageIndex(Infinity)).toBe(11);
    expect(stageIndex(-Infinity)).toBe(11);
  });
  it('clampStateValue 边界', () => {
    expect(clampStateValue(-150)).toBe(STATE_MIN);
    expect(clampStateValue(150)).toBe(STATE_MAX);
    expect(clampStateValue(42)).toBe(42);
  });
});

describe('stageOf 阶段定义查找', () => {
  it('内置好感度态 20 阶段查找正确', () => {
    expect(stageOf(-100, AFFINITY_STATE_DEF.stages)?.name).toBe('极度憎恨');
    expect(stageOf(-90, AFFINITY_STATE_DEF.stages)?.name).toBe('憎恨');
    expect(stageOf(0, AFFINITY_STATE_DEF.stages)?.name).toBe('中立');
    expect(stageOf(90, AFFINITY_STATE_DEF.stages)?.name).toBe('挚爱');
    expect(stageOf(100, AFFINITY_STATE_DEF.stages)?.name).toBe('挚爱');
  });
  it('阶段定义缺失时回退最近可用阶段', () => {
    const partial = AFFINITY_STATE_DEF.stages.slice(0, 5); // 仅阶段 1-5
    expect(stageOf(50, partial)?.name).toBe('敌意'); // 回退到最后可用阶段
    expect(stageOf(-100, partial)?.name).toBe('极度憎恨'); // 回退到首个可用阶段
  });
  it('空阶段数组返回 null', () => {
    expect(stageOf(0, [])).toBeNull();
  });
});

describe('内置好感度态预置（Task 6.2）', () => {
  it('恰好 20 阶段，index 1-20 连续', () => {
    expect(AFFINITY_STATE_DEF.stages.length).toBe(STAGE_COUNT);
    AFFINITY_STATE_DEF.stages.forEach((s, i) => {
      expect(s.index).toBe(i + 1);
      expect(s.anchorValue).toBe(-100 + i * 10);
      expect(s.name.length).toBeGreaterThan(0);
      expect(s.behavior.length).toBeGreaterThan(0);
    });
  });
  it('内置标记与默认值', () => {
    expect(AFFINITY_STATE_DEF.key).toBe('affinity');
    expect(AFFINITY_STATE_DEF.isBuiltin).toBe(true);
    expect(AFFINITY_STATE_DEF.defaultValue).toBe(0);
  });
});

describe('resolveStateDefs 回退逻辑（Task 7 兼容入口）', () => {
  it('无字段/空数组 → 回退内置好感度态', () => {
    expect(resolveStateDefs(undefined)).toHaveLength(1);
    expect(resolveStateDefs(null)).toHaveLength(1);
    expect(resolveStateDefs([])).toHaveLength(1);
    expect(resolveStateDefs(undefined)[0].key).toBe('affinity');
  });
  it('显式含 affinity → 原样返回', () => {
    const defs = [AFFINITY_STATE_DEF];
    expect(resolveStateDefs(defs)).toBe(defs);
  });
  it('自定义态无 affinity → 内置态前置保留', () => {
    const custom = [{ ...AFFINITY_STATE_DEF, key: 'trust', label: '信任度', isBuiltin: false }];
    const resolved = resolveStateDefs(custom);
    expect(resolved[0].key).toBe('affinity');
    expect(resolved[1].key).toBe('trust');
  });
});

describe('resolveStateDefs 全局状态模板合并', () => {
  const makeStages = (): StageDef[] =>
    Array.from({ length: 20 }, (_, i) => ({ index: i + 1, anchorValue: -100 + i * 10, name: `阶段${i + 1}`, behavior: '测试行为' }));
  const tplDef = (key: string): CharacterStateDef => ({ key, label: key, defaultValue: 0, isBuiltin: false, stages: makeStages() });

  it('无模板/空模板 → 行为与原有一致', () => {
    expect(resolveStateDefs(undefined, undefined)).toHaveLength(1);
    expect(resolveStateDefs(undefined, null)).toHaveLength(1);
    expect(resolveStateDefs(undefined, [])).toHaveLength(1);
  });
  it('旧卡（无 character_state）→ 内置态 + 模板补齐', () => {
    const resolved = resolveStateDefs(null, [tplDef('trust')]);
    expect(resolved.map(d => d.key)).toEqual(['affinity', 'trust']);
  });
  it('角色卡自定义态 + 模板 → 模板仅补角色卡缺失的键', () => {
    const card = [AFFINITY_STATE_DEF, tplDef('fear')];
    const resolved = resolveStateDefs(card, [tplDef('trust'), tplDef('fear')]);
    expect(resolved.map(d => d.key)).toEqual(['affinity', 'fear', 'trust']);
  });
  it('同键冲突 → 角色卡定义优先，模板不覆盖', () => {
    const card = [AFFINITY_STATE_DEF, { ...tplDef('fear'), label: '卡片专属恐惧度' }];
    const resolved = resolveStateDefs(card, [tplDef('fear')]);
    const fear = resolved.find(d => d.key === 'fear');
    expect(fear?.label).toBe('卡片专属恐惧度');
    expect(resolved.filter(d => d.key === 'fear')).toHaveLength(1);
  });
  it('模板损坏项剔除（空 key / stages 不足 20 / 非数组）', () => {
    const broken: CharacterStateDef[] = [
      { ...tplDef('bad1'), key: '' },
      { ...tplDef('bad2'), stages: makeStages().slice(0, 5) },
      tplDef('good'),
      null as unknown as CharacterStateDef,
    ];
    const resolved = resolveStateDefs(null, broken);
    expect(resolved.map(d => d.key)).toEqual(['affinity', 'good']);
  });
});

describe('数值范围两类化（对称型 / 绝对型）', () => {
  const ABS: StateScale = { min: 0, max: 200, width: 10 };

  it('getScale：合法 min/max → 计算 width；缺失/非法 → 回退对称型', () => {
    expect(getScale({ min: 0, max: 200 })).toEqual(ABS);
    expect(getScale(undefined)).toBe(DEFAULT_SCALE);
    expect(getScale({})).toBe(DEFAULT_SCALE);
    expect(getScale({ min: 50, max: 50 })).toBe(DEFAULT_SCALE); // max<=min 非法
    expect(getScale({ min: -100, max: 100 })).toEqual(DEFAULT_SCALE);
  });

  it('绝对型 stageIndex：0→1，10→2，190→20，200→20（clamp）', () => {
    expect(stageIndex(0, ABS)).toBe(1);
    expect(stageIndex(10, ABS)).toBe(2);
    expect(stageIndex(99, ABS)).toBe(10);
    expect(stageIndex(190, ABS)).toBe(20);
    expect(stageIndex(200, ABS)).toBe(20);
  });

  it('绝对型 stageIndex 越界：负值→1，超 200→20', () => {
    expect(stageIndex(-50, ABS)).toBe(1);
    expect(stageIndex(999, ABS)).toBe(20);
  });

  it('绝对型 anchorForIndex：阶段 1=0，阶段 11=100，阶段 20=190', () => {
    expect(anchorForIndex(1, ABS)).toBe(0);
    expect(anchorForIndex(11, ABS)).toBe(100);
    expect(anchorForIndex(20, ABS)).toBe(190);
  });

  it('绝对型 clampStateValue：250→200，-5→0，100 不变', () => {
    expect(clampStateValue(250, ABS)).toBe(200);
    expect(clampStateValue(-5, ABS)).toBe(0);
    expect(clampStateValue(100, ABS)).toBe(100);
  });

  it('对称型行为与改造前完全一致（缺省 scale）', () => {
    expect(stageIndex(-100)).toBe(1);
    expect(stageIndex(100)).toBe(20);
    expect(clampStateValue(150)).toBe(100);
    expect(anchorForIndex(12)).toBe(10);
  });

  it('绝对型 clampDelta 触顶（200+正）/ 触底（0-负）同向忽略', () => {
    const ceil = clampDelta(200, 5, 10, ABS);
    expect(ceil).toMatchObject({ delta: 0, newValue: 200, wasIgnored: true });
    const floor = clampDelta(0, -5, 10, ABS);
    expect(floor).toMatchObject({ delta: 0, newValue: 0, wasIgnored: true });
  });

  it('绝对型 clampDelta 正常增减与截断', () => {
    expect(clampDelta(100, 5, 10, ABS).newValue).toBe(105);
    expect(clampDelta(100, -5, 10, ABS).newValue).toBe(95);
    expect(clampDelta(190, 100, 10, ABS)).toMatchObject({ newValue: 200, wasTruncated: true });
  });

  it('绝对型 stageOf：取对应阶段定义', () => {
    const absStages: StageDef[] = Array.from({ length: 20 }, (_, i) => ({
      index: i + 1, anchorValue: i * 10, name: `A${i + 1}`, behavior: 'b',
    }));
    expect(stageOf(0, absStages, ABS)?.name).toBe('A1');
    expect(stageOf(195, absStages, ABS)?.name).toBe('A20');
  });
});

describe('parseStateUpdateTag 标签解析（Task 6.4）', () => {
  it('合法标签：单键', () => {
    const r = parseStateUpdateTag('正文内容\n\n<<<STATE_UPDATE>>>affinity:3<<<END_STATE_UPDATE>>>');
    expect(r.deltas).toEqual([{ key: 'affinity', delta: 3 }]);
    expect(r.cleanedContent).toBe('正文内容');
    expect(r.matchedPattern).toBe('state-tag-full');
  });
  it('合法标签：多键分号分隔', () => {
    const r = parseStateUpdateTag('x <<<STATE_UPDATE>>>affinity:3;trust:-2<<<END_STATE_UPDATE>>>');
    expect(r.deltas).toEqual([
      { key: 'affinity', delta: 3 },
      { key: 'trust', delta: -2 },
    ]);
  });
  it('none → 空增量（无变化）', () => {
    const r = parseStateUpdateTag('x <<<STATE_UPDATE>>>none<<<END_STATE_UPDATE>>>');
    expect(r.deltas).toEqual([]);
    expect(r.cleanedContent).toBe('x');
  });
  it('空标签体 → 空增量', () => {
    const r = parseStateUpdateTag('x <<<STATE_UPDATE>>><<<END_STATE_UPDATE>>>');
    expect(r.deltas).toEqual([]);
  });
  it('结束标记缩写（END_STATE）→ 容错匹配', () => {
    const r = parseStateUpdateTag('x <<<STATE_UPDATE>>>affinity:5<<<END_STATE>>>');
    expect(r.deltas).toEqual([{ key: 'affinity', delta: 5 }]);
    expect(r.matchedPattern).toBe('state-tag-end-abbreviated');
  });
  it('结束标记残缺（<>_ 包围）→ 容错匹配', () => {
    const r = parseStateUpdateTag('x <<<STATE_UPDATE>>>affinity:5<>END_STATE_UPDATE<>');
    expect(r.deltas).toEqual([{ key: 'affinity', delta: 5 }]);
    expect(r.matchedPattern).toBe('state-tag-end-malformed');
  });
  it('未闭合标签（截断）→ 匹配到末尾', () => {
    const r = parseStateUpdateTag('x <<<STATE_UPDATE>>>affinity:5');
    expect(r.deltas).toEqual([{ key: 'affinity', delta: 5 }]);
    expect(r.matchedPattern).toBe('state-tag-unclosed');
    expect(r.cleanedContent).toBe('x');
  });
  it('非法项（无冒号/非数值）跳过不崩溃；合法键全量保留（未知键过滤属下游职责）', () => {
    const r = parseStateUpdateTag('<<<STATE_UPDATE>>>unknown_key:3;bad entry;affinity:2<<<END_STATE_UPDATE>>>');
    // "bad entry" 无冒号 → 跳过；unknown_key 是合法键格式 → 保留（Task 9 应用时按角色卡键名过滤）
    expect(r.deltas).toEqual([
      { key: 'unknown_key', delta: 3 },
      { key: 'affinity', delta: 2 },
    ]);
  });
  it('无标签 → 原样返回，deltas 空（安全默认）', () => {
    const content = '普通回复，无任何标签';
    const r = parseStateUpdateTag(content);
    expect(r.deltas).toEqual([]);
    expect(r.cleanedContent).toBe(content);
    expect(r.matchedPattern).toBeNull();
  });
  it('空内容 → 安全默认', () => {
    const r = parseStateUpdateTag('');
    expect(r.deltas).toEqual([]);
    expect(r.cleanedContent).toBe('');
  });
  it('不吞表情标签（边界）', () => {
    const content = '正文 <<<EXPRESSION>>>joy<<<END_EXPRESSION>>>';
    const r = parseStateUpdateTag(content);
    expect(r.deltas).toEqual([]);
    expect(r.cleanedContent).toBe(content);
  });
  it('小数 delta 支持', () => {
    const r = parseStateUpdateBody('affinity:2.5');
    expect(r).toEqual([{ key: 'affinity', delta: 2.5 }]);
  });
  it('中文分号/逗号分隔容错', () => {
    const r = parseStateUpdateBody('affinity：3，trust：-2');
    expect(r).toEqual([
      { key: 'affinity', delta: 3 },
      { key: 'trust', delta: -2 },
    ]);
  });
});

describe('clampDelta 度量衡钳制（Task 6.5）', () => {
  it('正常范围：原样生效', () => {
    const r = clampDelta(0, 5, 10);
    expect(r).toMatchObject({ delta: 5, newValue: 5, wasTruncated: false, wasIgnored: false });
  });
  it('超范围正 delta：截断到 +maxDelta', () => {
    const r = clampDelta(0, 50, 10);
    expect(r).toMatchObject({ delta: 10, newValue: 10, wasTruncated: true, wasIgnored: false });
  });
  it('超范围负 delta：截断到 -maxDelta', () => {
    const r = clampDelta(0, -50, 10);
    expect(r).toMatchObject({ delta: -10, newValue: -10, wasTruncated: true, wasIgnored: false });
  });
  it('maxDelta=5 配置生效', () => {
    const r = clampDelta(0, 8, 5);
    expect(r).toMatchObject({ delta: 5, newValue: 5, wasTruncated: true });
  });
  it('触顶（100 + 正 delta）：同向忽略', () => {
    const r = clampDelta(100, 5, 10);
    expect(r).toMatchObject({ delta: 0, newValue: 100, wasIgnored: true });
  });
  it('触底（-100 + 负 delta）：同向忽略', () => {
    const r = clampDelta(-100, -5, 10);
    expect(r).toMatchObject({ delta: 0, newValue: -100, wasIgnored: true });
  });
  it('触顶时反向 delta 正常生效', () => {
    const r = clampDelta(100, -5, 10);
    expect(r).toMatchObject({ delta: -5, newValue: 95, wasIgnored: false });
  });
  it('触底时反向 delta 正常生效', () => {
    const r = clampDelta(-100, 5, 10);
    expect(r).toMatchObject({ delta: 5, newValue: -95, wasIgnored: false });
  });
  it('应用后越界：clamp 到边界', () => {
    const r = clampDelta(98, 10, 20);
    expect(r.newValue).toBe(100);
  });
  it('delta=0：无变动', () => {
    const r = clampDelta(30, 0, 10);
    expect(r).toMatchObject({ delta: 0, newValue: 30, wasTruncated: false, wasIgnored: false });
  });
  it('maxDelta 非法值回退默认 10', () => {
    const r = clampDelta(0, 15, 0);
    expect(r).toMatchObject({ delta: 10, wasTruncated: true });
  });
});
