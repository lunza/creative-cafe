/**
 * 「AI 定义角色初始值」共享纯逻辑单测（[2026-10-24] 新增）。
 *
 * 覆盖：
 * 1. factoryDefaultValue 出厂默认值（对称型 0 / 绝对型满值 max）
 * 2. hasUnsetInitialValues 未配置判定（任一键仍为出厂默认即视为忘记设置）
 * 3. parseInitialValues 容错解析（围栏 / 越界钳制 / 非数字过滤 / 空串）
 * 4. buildDefineInitialValuesPrompt 关键内容（键/范围/阶段两端/严格 JSON）
 */
import { describe, it, expect } from 'vitest';
import {
  factoryDefaultValue,
  hasUnsetInitialValues,
  parseInitialValues,
  parseInitialValueResults,
  buildDefineInitialValuesPrompt,
} from '../aiInitialValues';
import type { CharacterStateDef } from '../types';

function makeDef(
  key: string,
  label: string,
  defaultValue: number,
  opts: { min?: number; max?: number; stage1?: string; stage20?: string } = {}
): CharacterStateDef {
  const min = opts.min ?? -100;
  const max = opts.max ?? 100;
  const width = (max - min) / 20;
  const stages = Array.from({ length: 20 }, (_, i) => ({
    index: i + 1,
    anchorValue: min + i * width,
    name: i === 0 ? (opts.stage1 ?? '阶段1') : i === 19 ? (opts.stage20 ?? '阶段20') : `阶段${i + 1}`,
    behavior: `阶段 ${i + 1} 的行为`,
  }));
  return { key, label, defaultValue, isBuiltin: false, stages, ...(opts.min !== undefined ? { min } : {}), ...(opts.max !== undefined ? { max } : {}) };
}

/** 复刻 Reina 卡现状：好感0/淫乱0/性经验100/理智200/受孕0 */
const REINA_DEFS: CharacterStateDef[] = [
  makeDef('affinity', '好感度', 0, { min: -100, max: 100 }),
  makeDef('lust', '淫乱值', 0, { min: -100, max: 100 }),
  makeDef('custom_2', '性经验', 100, { min: 0, max: 200 }),
  makeDef('custom_3', '理智值', 200, { min: 0, max: 200 }),
  makeDef('custom_4', '受孕程度', 0, { min: 0, max: 200 }),
];

describe('factoryDefaultValue 出厂默认值', () => {
  it('对称型（-100~100）→ 0', () => {
    expect(factoryDefaultValue(makeDef('a', 'A', 0, { min: -100, max: 100 }))).toBe(0);
  });
  it('绝对型（0~200）→ 满值 200', () => {
    expect(factoryDefaultValue(makeDef('b', 'B', 200, { min: 0, max: 200 }))).toBe(200);
  });
  it('min/max 缺失 → 按对称型 → 0', () => {
    expect(factoryDefaultValue(makeDef('c', 'C', 0))).toBe(0);
  });
});

describe('hasUnsetInitialValues 未配置判定（任一键仍为出厂默认即触发）', () => {
  it('Reina 卡（好感/淫乱/理智为出厂默认）→ true', () => {
    expect(hasUnsetInitialValues(REINA_DEFS)).toBe(true);
  });
  it('全部键都已偏离出厂默认 → false', () => {
    const configured = [
      makeDef('affinity', '好感度', -20, { min: -100, max: 100 }),
      makeDef('lust', '淫乱值', 30, { min: -100, max: 100 }),
      makeDef('custom_2', '性经验', 20, { min: 0, max: 200 }),
      makeDef('custom_3', '理智值', 150, { min: 0, max: 200 }),
      makeDef('custom_4', '受孕程度', 0, { min: 0, max: 200 }),
    ];
    // custom_4 出厂默认是 max=200，这里 0 → 已偏离；其余也都偏离 → false
    expect(hasUnsetInitialValues(configured)).toBe(false);
  });
  it('空数组 / 非数组 → false（不触发额外 AI 调用）', () => {
    expect(hasUnsetInitialValues([])).toBe(false);
    expect(hasUnsetInitialValues(null as unknown as CharacterStateDef[])).toBe(false);
  });
});

describe('parseInitialValues 容错解析', () => {
  it('合法 JSON 对象 → 取整并钳制进各范围', () => {
    const defs = [makeDef('affinity', '好感度', 0, { min: -100, max: 100 }), makeDef('sanity', '理智值', 200, { min: 0, max: 200 })];
    const parsed = parseInitialValues('{"affinity":-20.6,"sanity":260}', defs);
    expect(parsed).toEqual({ affinity: -21, sanity: 200 });
  });
  it('markdown 围栏包裹 → 仍可解析', () => {
    const defs = [makeDef('affinity', '好感度', 0)];
    expect(parseInitialValues('```json\n{"affinity":-20}\n```', defs)).toEqual({ affinity: -20 });
  });
  it('未知键 / 非数字值被过滤；全无效 → null', () => {
    const defs = [makeDef('affinity', '好感度', 0)];
    expect(parseInitialValues('{"affinity":10,"unknown":5}', defs)).toEqual({ affinity: 10 });
    expect(parseInitialValues('{"affinity":"高"}', defs)).toBeNull();
  });
  it('数组 / 空串 / 坏 JSON → null', () => {
    const defs = [makeDef('affinity', '好感度', 0)];
    expect(parseInitialValues('[1,2]', defs)).toBeNull();
    expect(parseInitialValues('', defs)).toBeNull();
    expect(parseInitialValues('{broken', defs)).toBeNull();
  });
});

describe('parseInitialValueResults 带理由解析（[2026-10-29] 面板展示 AI 定义原因）', () => {
  const defs = [makeDef('affinity', '好感度', 0, { min: -100, max: 100 }), makeDef('sanity', '理智值', 200, { min: 0, max: 200 })];

  it('对象形态 {value, reason} → 同时解析出初始值与理由（越界钳制）', () => {
    const parsed = parseInitialValueResults(
      '{"affinity":{"value":-20.6,"reason":"她刚搬来，对陌生邻居保持警惕"},"sanity":{"value":260,"reason":" 刚熬过一夜，还剩些理智 "}}',
      defs
    );
    expect(parsed?.values).toEqual({ affinity: -21, sanity: 200 });
    expect(parsed?.reasons).toEqual({
      affinity: '她刚搬来，对陌生邻居保持警惕',
      sanity: '刚熬过一夜，还剩些理智',
    });
  });

  it('纯数字形态（旧提示词/弱模型）→ 仍可解析，理由为空', () => {
    const parsed = parseInitialValueResults('{"affinity":-20,"sanity":150}', defs);
    expect(parsed?.values).toEqual({ affinity: -20, sanity: 150 });
    expect(parsed?.reasons).toEqual({});
  });

  it('混合形态 / 缺 reason / 空 reason → 只保留有效理由', () => {
    const parsed = parseInitialValueResults(
      '{"affinity":{"value":30},"sanity":{"value":100,"reason":"   "}}',
      defs
    );
    expect(parsed?.values).toEqual({ affinity: 30, sanity: 100 });
    expect(parsed?.reasons).toEqual({});
  });

  it('未知键 / 非法 value / 坏 JSON → null', () => {
    expect(parseInitialValueResults('{"unknown":{"value":5,"reason":"x"}}', defs)).toBeNull();
    expect(parseInitialValueResults('{"affinity":{"reason":"没给数值"}}', defs)).toBeNull();
    expect(parseInitialValueResults('{broken', defs)).toBeNull();
  });
});

describe('buildDefineInitialValuesPrompt 关键内容', () => {
  it('包含角色卡内容、各键名/范围/阶段两端与严格 JSON 要求', () => {
    const { system, user } = buildDefineInitialValuesPrompt('角色名称：Reina', [
      makeDef('custom_3', '理智值', 200, { min: 0, max: 200, stage1: '意识崩坏', stage20: '超然冷漠' }),
    ]);
    expect(system).toContain('严格 JSON');
    expect(system).toContain('不要一律给 0 或中间值');
    expect(user).toContain('角色名称：Reina');
    expect(user).toContain('custom_3（理智值）');
    expect(user).toContain('范围 0~200');
    expect(user).toContain('意识崩坏');
    expect(user).toContain('超然冷漠');
  });

  // [2026-10-29] 输出格式改为「初始值 + 定义理由」，理由用于面板展示
  it('要求每个状态给出 value + reason（对象形态）', () => {
    const { system } = buildDefineInitialValuesPrompt('角色名称：Reina', [
      makeDef('affinity', '好感度', 0, { min: -100, max: 100 }),
    ]);
    expect(system).toContain('"reason"');
    expect(system).toContain('一句话说明为什么该角色此刻是这个数值');
  });
});
