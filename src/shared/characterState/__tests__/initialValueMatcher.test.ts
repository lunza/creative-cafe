/**
 * 首轮人设匹配初始值纯函数单测。
 *
 * 验证目标（Spec: optimize-dialogue-state-system-and-coordination / Task 10.4）：
 * 1. isFirstRound 首轮判定（消息数 = 0 / 有历史 / 非有限值防御）
 * 2. defaultValuesFrom 角色卡默认值映射（越界 clamp 到 [-100,100]）
 * 3. validateMatchedInitialValues 匹配偏移校验（冲突 -30~-10 / 契合 +10~+30 / 通用 0 / 越界整体回退）
 * 4. parsePersonaMatchResult 容错（合法 / markdown 围栏 / 非法 kind / 非 JSON / 空串）
 * 5. buildPersonaMatchPrompt 关键内容断言（键与默认值、偏移规则）
 */

import { describe, it, expect } from 'vitest';
import {
  isFirstRound,
  defaultValuesFrom,
  validateMatchedInitialValues,
  parsePersonaMatchResult,
  buildPersonaMatchPrompt,
  PERSONA_MATCH_OFFSET_RULES,
} from '../initialValueMatcher';
import { AFFINITY_STATE_DEF } from '../presets';
import type { CharacterStateDef } from '../types';

/** 构造自定义状态定义（恰好 20 阶段，-100 ~ +90 锚点） */
function makeDef(key: string, label: string, defaultValue: number): CharacterStateDef {
  const stages = Array.from({ length: 20 }, (_, i) => ({
    index: i + 1,
    anchorValue: -100 + i * 10,
    name: `${i + 1}阶段`,
    behavior: `阶段 ${i + 1} 的默认行为描述`,
  }));
  return { key, label, defaultValue, isBuiltin: false, stages };
}

const TRUST_DEF = makeDef('trust', '信任度', 20);

describe('isFirstRound 首轮判定（Task 10.4）', () => {
  it('消息数 0 → 首轮', () => {
    expect(isFirstRound(0)).toBe(true);
  });
  it('消息数 > 0 → 非首轮', () => {
    expect(isFirstRound(1)).toBe(false);
    expect(isFirstRound(42)).toBe(false);
  });
  it('非有限值按首轮处理（防御 IPC 异常）', () => {
    expect(isFirstRound(NaN)).toBe(true);
    expect(isFirstRound(Infinity)).toBe(true);
    expect(isFirstRound(-Infinity)).toBe(true);
  });
});

describe('defaultValuesFrom 默认初始值（Task 10.4）', () => {
  it('直接映射 defaultValue', () => {
    const values = defaultValuesFrom([AFFINITY_STATE_DEF, TRUST_DEF]);
    expect(values).toEqual({ affinity: AFFINITY_STATE_DEF.defaultValue, trust: 20 });
  });
  it('越界 defaultValue 被 clamp 到 [-100,100]', () => {
    const values = defaultValuesFrom([makeDef('x', 'X', 150), makeDef('y', 'Y', -150)]);
    expect(values).toEqual({ x: 100, y: -100 });
  });
});

describe('validateMatchedInitialValues 匹配偏移校验（Task 10.4）', () => {
  it('kind=neutral → 直接角色卡默认值（忽略 aiValues）', () => {
    const result = validateMatchedInitialValues([TRUST_DEF], 'neutral', { trust: -50 });
    expect(result).toEqual({ trust: 20 });
  });

  it('aiValues 缺失 → 角色卡默认值', () => {
    const result = validateMatchedInitialValues([TRUST_DEF], 'conflict', undefined);
    expect(result).toEqual({ trust: 20 });
    expect(validateMatchedInitialValues([TRUST_DEF], 'compatible', null)).toEqual({ trust: 20 });
  });

  it('conflict 偏移 -10 ~ -30 内 → 采纳 AI 值', () => {
    // 默认 20：-10 → 10，-30 → -10
    expect(validateMatchedInitialValues([TRUST_DEF], 'conflict', { trust: 10 })).toEqual({ trust: 10 });
    expect(validateMatchedInitialValues([TRUST_DEF], 'conflict', { trust: -10 })).toEqual({ trust: -10 });
    // -15 → 5 在范围内
    expect(validateMatchedInitialValues([TRUST_DEF], 'conflict', { trust: 5 })).toEqual({ trust: 5 });
  });

  it('conflict 偏移越界（-5 或 -35）→ 整体回退默认值', () => {
    expect(validateMatchedInitialValues([TRUST_DEF], 'conflict', { trust: 15 })).toEqual({ trust: 20 });
    expect(validateMatchedInitialValues([TRUST_DEF], 'conflict', { trust: -15 })).toEqual({ trust: 20 });
  });

  it('compatible 偏移 +10 ~ +30 内 → 采纳；越界回退', () => {
    // 默认 20：+10 → 30，+30 → 50
    expect(validateMatchedInitialValues([TRUST_DEF], 'compatible', { trust: 30 })).toEqual({ trust: 30 });
    expect(validateMatchedInitialValues([TRUST_DEF], 'compatible', { trust: 50 })).toEqual({ trust: 50 });
    // +5 → 25 偏移不足；+35 → 55 偏移过大
    expect(validateMatchedInitialValues([TRUST_DEF], 'compatible', { trust: 25 })).toEqual({ trust: 20 });
    expect(validateMatchedInitialValues([TRUST_DEF], 'compatible', { trust: 55 })).toEqual({ trust: 20 });
  });

  it('多数值：任一键越界 → 整体回退（不部分采纳）', () => {
    const defs = [makeDef('affinity', '好感度', 0), TRUST_DEF];
    // affinity 偏移 +20 合法，trust 偏移 0 非法（conflict 需 -10~-30）→ 全部回退
    const result = validateMatchedInitialValues(defs, 'conflict', { affinity: -20, trust: 20 });
    expect(result).toEqual({ affinity: 0, trust: 20 });
    // 全部合法 → 采纳
    expect(validateMatchedInitialValues(defs, 'conflict', { affinity: -20, trust: 10 }))
      .toEqual({ affinity: -20, trust: 10 });
  });

  it('越界绝对值先 clamp 再算偏移', () => {
    // 默认 20，AI 输出 205 → clamp 100 → 偏移 +80 越界 → 回退
    expect(validateMatchedInitialValues([TRUST_DEF], 'compatible', { trust: 205 })).toEqual({ trust: 20 });
    // AI 输出 -999 → clamp -100 → 偏移 -120 越界 → 回退
    expect(validateMatchedInitialValues([TRUST_DEF], 'conflict', { trust: -999 })).toEqual({ trust: 20 });
  });

  it('偏移范围常量符合 Spec 固定值', () => {
    expect(PERSONA_MATCH_OFFSET_RULES.conflict).toEqual({ min: -30, max: -10 });
    expect(PERSONA_MATCH_OFFSET_RULES.compatible).toEqual({ min: 10, max: 30 });
    expect(PERSONA_MATCH_OFFSET_RULES.neutral).toEqual({ min: 0, max: 0 });
  });
});

// [2026-10-24 修复] 绝对型数值边界回归：默认值已顶在 min/max 的键不可移动，
// 旧实现会因此整体回退，导致「选了人设但数值毫无变化」。
function makeBoundedDef(key: string, label: string, defaultValue: number, min: number, max: number): CharacterStateDef {
  const width = (max - min) / 20;
  const stages = Array.from({ length: 20 }, (_, i) => ({
    index: i + 1,
    anchorValue: min + i * width,
    name: `${i + 1}阶段`,
    behavior: `阶段 ${i + 1} 的默认行为描述`,
  }));
  return { key, label, defaultValue, isBuiltin: false, min, max, stages } as CharacterStateDef;
}

describe('validateMatchedInitialValues 不可移动键（[2026-10-24] 边界回归）', () => {
  // 复刻真实角色卡（Reina）：理智值已顶上限、受孕程度已顶下限
  const SANITY_DEF = makeBoundedDef('custom_3', '理智值', 200, 0, 200);
  const CONCEPTION_DEF = makeBoundedDef('custom_4', '受孕程度', 0, 0, 200);
  const AFFINITY_DEF = makeBoundedDef('affinity', '好感度', 0, -100, 100);

  it('compatible：默认值已在上限的键保留默认值，其他键正常偏移', () => {
    const result = validateMatchedInitialValues(
      [AFFINITY_DEF, SANITY_DEF], 'compatible', { affinity: 20, custom_3: 200 }
    );
    expect(result).toEqual({ affinity: 20, custom_3: 200 });
  });

  it('conflict：默认值已在下限的键保留默认值，其他键正常偏移', () => {
    const result = validateMatchedInitialValues(
      [AFFINITY_DEF, CONCEPTION_DEF], 'conflict', { affinity: -20, custom_4: 0 }
    );
    expect(result).toEqual({ affinity: -20, custom_4: 0 });
  });

  it('不可移动键即使 AI 给出离谱值也不触发整体回退（该键被跳过）', () => {
    const result = validateMatchedInitialValues(
      [AFFINITY_DEF, SANITY_DEF], 'compatible', { affinity: 20, custom_3: 150 }
    );
    expect(result).toEqual({ affinity: 20, custom_3: 200 });
  });

  it('可移动键越界时仍整体回退（即使存在不可移动键）', () => {
    const result = validateMatchedInitialValues(
      [AFFINITY_DEF, SANITY_DEF], 'compatible', { affinity: 5, custom_3: 200 }
    );
    expect(result).toEqual({ affinity: 0, custom_3: 200 });
  });

  it('部分可移动键：clamp 到剩余余量后偏移落在规则内 → 采纳', () => {
    // 默认 190 / 上限 200 → compatible 只能到 200（偏移 +10，恰在规则下界）
    const NEAR_MAX_DEF = makeBoundedDef('energy', '精力', 190, 0, 200);
    expect(validateMatchedInitialValues([NEAR_MAX_DEF], 'compatible', { energy: 205 }))
      .toEqual({ energy: 200 });
  });

  it('绝对型数值的常规偏移仍按原规则校验', () => {
    const EXP_DEF = makeBoundedDef('custom_2', '性经验', 100, 0, 200);
    expect(validateMatchedInitialValues([EXP_DEF], 'conflict', { custom_2: 80 })).toEqual({ custom_2: 80 });
    expect(validateMatchedInitialValues([EXP_DEF], 'compatible', { custom_2: 125 })).toEqual({ custom_2: 125 });
    expect(validateMatchedInitialValues([EXP_DEF], 'compatible', { custom_2: 100 })).toEqual({ custom_2: 100 });
  });
});

describe('parsePersonaMatchResult 容错解析（Task 10.4）', () => {
  it('合法严格 JSON → 解析成功', () => {
    const result = parsePersonaMatchResult('{"kind":"conflict","values":{"affinity":40,"trust":10}}');
    expect(result).toEqual({ kind: 'conflict', values: { affinity: 40, trust: 10 } });
  });

  it('markdown 围栏包裹 → 剥离后解析成功', () => {
    const result = parsePersonaMatchResult('```json\n{"kind":"compatible","values":{"trust":40}}\n```');
    expect(result).toEqual({ kind: 'compatible', values: { trust: 40 } });
  });

  it('围栏外加解释文字 → 定位首个 { 解析', () => {
    const result = parsePersonaMatchResult('判定结果如下：\n{"kind":"neutral"}\n以上。');
    expect(result).toEqual({ kind: 'neutral' });
  });

  it('kind 非法 → null', () => {
    expect(parsePersonaMatchResult('{"kind":"hostile","values":{"trust":10}}')).toBeNull();
    expect(parsePersonaMatchResult('{"values":{"trust":10}}')).toBeNull();
  });

  it('非 JSON / 空串 → null', () => {
    expect(parsePersonaMatchResult('')).toBeNull();
    expect(parsePersonaMatchResult('完全不是 JSON 的文本')).toBeNull();
    expect(parsePersonaMatchResult('{broken json')).toBeNull();
  });

  it('values 中非数字值被过滤；过滤后为空 → 无 values 字段', () => {
    const result = parsePersonaMatchResult('{"kind":"conflict","values":{"trust":"高","affinity":15}}');
    expect(result).toEqual({ kind: 'conflict', values: { affinity: 15 } });
    expect(parsePersonaMatchResult('{"kind":"conflict","values":{"trust":"高"}}')).toEqual({ kind: 'conflict' });
  });

  it('values 为数组 → 忽略（不报错）', () => {
    expect(parsePersonaMatchResult('{"kind":"conflict","values":[10,20]}')).toEqual({ kind: 'conflict' });
  });
});

describe('buildPersonaMatchPrompt 关键内容（Task 10.4）', () => {
  it('包含角色名/人设名/键与默认值/偏移规则/严格 JSON 要求', () => {
    const prompt = buildPersonaMatchPrompt(
      '林晚', '冷面剑客，重情义，厌恶欺软怕硬之人', '江无咎', '江湖恶棍，惯用诡计',
      [AFFINITY_STATE_DEF, TRUST_DEF]
    );
    expect(prompt).toContain('林晚');
    expect(prompt).toContain('江无咎');
    expect(prompt).toContain('affinity');
    expect(prompt).toContain('trust');
    expect(prompt).toContain('信任度');
    expect(prompt).toContain('默认 20');
    expect(prompt).toContain('-30 ~ -10');
    expect(prompt).toContain('+10 ~ +30');
    expect(prompt).toContain('"kind"');
    expect(prompt).toContain('严格 JSON');
  });
});
