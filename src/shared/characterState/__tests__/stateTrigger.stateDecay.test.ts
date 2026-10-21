/**
 * 跨阶段世界书触发 + 状态衰减纯函数单元测试。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 12.5
 */
import { describe, it, expect } from 'vitest';
import { triggeredWorldBookPaths, buildTriggeredWorldBookPrompt } from '../stateTrigger';
import { applyStateDecay, DEFAULT_DECAY } from '../stateDecay';
import type { CharacterStateDef, StageDef } from '../types';

/** 生成恰好 20 项的阶段骨架（index 1-20，anchorValue -100 ~ +90） */
const makeStages = (): StageDef[] =>
  Array.from({ length: 20 }, (_, i) => ({
    index: i + 1,
    anchorValue: -100 + i * 10,
    name: `阶段${i + 1}`,
    behavior: '测试行为描述',
  }));

const def = (key: string, worldBookPaths?: string[]): CharacterStateDef => ({
  key,
  label: key,
  defaultValue: 0,
  isBuiltin: true,
  stages: makeStages(),
  worldBookPaths,
});

describe('triggeredWorldBookPaths', () => {
  it('跨阶段时返回配置的世界书路径', () => {
    const defs = [def('affinity', ['wb/affinity.txt'])];
    // -50 属阶段 5（floor(50/10)=5），-40 属阶段 6 → 跨阶段（边界恰为 10 的倍数）
    expect(triggeredWorldBookPaths(defs, { affinity: -50 }, { affinity: -40 })).toEqual(['wb/affinity.txt']);
  });

  it('同阶段内微调不触发', () => {
    const defs = [def('affinity', ['wb/affinity.txt'])];
    // -50 与 -45 均属阶段 5
    expect(triggeredWorldBookPaths(defs, { affinity: -50 }, { affinity: -45 })).toEqual([]);
  });

  it('未配置 worldBookPaths 的键不触发', () => {
    const defs = [def('affinity')];
    expect(triggeredWorldBookPaths(defs, { affinity: -50 }, { affinity: 80 })).toEqual([]);
  });

  it('worldBookPaths 为空数组不触发', () => {
    const defs = [def('affinity', [])];
    expect(triggeredWorldBookPaths(defs, { affinity: -50 }, { affinity: 80 })).toEqual([]);
  });

  it('多键跨阶段时路径去重', () => {
    const defs = [def('affinity', ['wb/a.txt', 'wb/b.txt']), def('trust', ['wb/b.txt', 'wb/c.txt'])];
    expect(
      triggeredWorldBookPaths(
        defs,
        { affinity: 0, trust: -10 },
        { affinity: 15, trust: 5 },
      ),
    ).toEqual(['wb/a.txt', 'wb/b.txt', 'wb/c.txt']);
  });

  it('非有限数值（NaN/Infinity）跳过', () => {
    const defs = [def('affinity', ['wb/affinity.txt'])];
    expect(triggeredWorldBookPaths(defs, { affinity: NaN }, { affinity: 0 })).toEqual([]);
    expect(triggeredWorldBookPaths(defs, { affinity: 0 }, { affinity: Infinity })).toEqual([]);
  });

  it('defs 为空或 null 时返回空数组', () => {
    expect(triggeredWorldBookPaths([], {}, { affinity: 50 })).toEqual([]);
  });
});

describe('buildTriggeredWorldBookPrompt', () => {
  it('无条目时返回空串', () => {
    expect(buildTriggeredWorldBookPrompt({})).toBe('');
    expect(buildTriggeredWorldBookPrompt(null as unknown as Record<string, never>)).toBe('');
  });

  it('生成含条目名与内容的注入文本', () => {
    const text = buildTriggeredWorldBookPrompt({
      'wb/a.txt': [{ name: '背叛往事', content: '她曾在雨夜转身离开。' }],
    });
    expect(text).toContain('【角色状态跨阶段触发的世界书】');
    expect(text).toContain('### 背叛往事');
    expect(text).toContain('她曾在雨夜转身离开。');
  });

  it('条目上限截断（默认 3 条）', () => {
    const entries = [
      { name: 'e1', content: 'c1' },
      { name: 'e2', content: 'c2' },
      { name: 'e3', content: 'c3' },
      { name: 'e4', content: 'c4' },
    ];
    const text = buildTriggeredWorldBookPrompt({ 'wb/a.txt': entries });
    expect(text).toContain('e1');
    expect(text).toContain('e2');
    expect(text).toContain('e3');
    expect(text).not.toContain('e4');
  });

  it('超长条目内容截断至 600 字并追加省略号', () => {
    const long = '字'.repeat(700);
    const text = buildTriggeredWorldBookPrompt({ 'wb/a.txt': [{ name: 'n', content: long }] });
    expect(text).toContain('字'.repeat(600) + '…');
    expect(text).not.toContain('字'.repeat(601));
  });

  it('空内容条目被跳过', () => {
    expect(buildTriggeredWorldBookPrompt({ 'wb/a.txt': [{ name: 'x', content: '   ' }] })).toBe('');
  });
});

describe('applyStateDecay', () => {
  const defs = [{ key: 'affinity', defaultValue: 0 }];

  it('DEFAULT_DECAY 默认关闭、步长 2', () => {
    expect(DEFAULT_DECAY).toEqual({ enabled: false, step: 2 });
  });

  it('关闭时原样返回且无衰减键', () => {
    const r = applyStateDecay({ affinity: 30 }, defs, { enabled: false, step: 2 });
    expect(r.values).toEqual({ affinity: 30 });
    expect(r.decayedKeys).toEqual([]);
  });

  it('config 为 null/undefined 时原样返回', () => {
    expect(applyStateDecay({ affinity: 30 }, defs, null).values).toEqual({ affinity: 30 });
    expect(applyStateDecay({ affinity: 30 }, defs, undefined).values).toEqual({ affinity: 30 });
  });

  it('开启后向默认值回归一个步长', () => {
    const r = applyStateDecay({ affinity: 30 }, defs, { enabled: true, step: 2 });
    expect(r.values).toEqual({ affinity: 28 });
    expect(r.decayedKeys).toEqual(['affinity']);
  });

  it('负方向数值同样回归', () => {
    const r = applyStateDecay({ affinity: -30 }, defs, { enabled: true, step: 2 });
    expect(r.values).toEqual({ affinity: -28 });
  });

  it('偏离不足一个步长时一步到位默认值', () => {
    const r = applyStateDecay({ affinity: 1 }, defs, { enabled: true, step: 2 });
    expect(r.values).toEqual({ affinity: 0 });
    expect(r.decayedKeys).toEqual(['affinity']);
  });

  it('已处于默认值的键不衰减', () => {
    const r = applyStateDecay({ affinity: 0 }, defs, { enabled: true, step: 2 });
    expect(r.values).toEqual({ affinity: 0 });
    expect(r.decayedKeys).toEqual([]);
  });

  it('边界值衰减不越界（100 → 98，-100 → -98）', () => {
    expect(applyStateDecay({ affinity: 100 }, defs, { enabled: true, step: 2 }).values).toEqual({ affinity: 98 });
    expect(applyStateDecay({ affinity: -100 }, defs, { enabled: true, step: 2 }).values).toEqual({ affinity: -98 });
  });

  it('步长为 0 时不衰减', () => {
    const r = applyStateDecay({ affinity: 30 }, defs, { enabled: true, step: 0 });
    expect(r.values).toEqual({ affinity: 30 });
    expect(r.decayedKeys).toEqual([]);
  });

  it('非有限数值键被跳过', () => {
    const r = applyStateDecay({ affinity: NaN }, defs, { enabled: true, step: 2 });
    expect(r.values).toEqual({ affinity: NaN });
    expect(r.decayedKeys).toEqual([]);
  });
});
