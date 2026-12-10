/**
 * [2026-10-23] 画风锁回归守护。
 *
 * 用户实测问题：「在 qwen 图片生成模式下需要添加提示词：严格遵循参考图的线条和画风。
 * 目前生成图片的特征是正确的，但是画风和参考图不一样。」
 *
 * 根因：原提示词只声明了「外观特征以参考图为准」，句尾那句「不要改变外观风格」
 * 指的是**角色长相**，模型不会把它理解为「照抄绘画技法」。
 * Qwen-Image 2.1 基座写实偏置很强，没有显式画风指令时会用写实渲染重画一遍。
 *
 * 修复分两处：正向 `STYLE_FROM_REFERENCE_STATE`（技法维度 + 同作品锚点 + 否掉写实）
 * 与负向 `QWEN_STYLE_NEGATIVE_CLAUSE`（排除写实摄影/三维/塑料质感）。
 *
 * 本文件守护：
 *  1. 有参考图时，正向必须包含画风锁，且覆盖线条/上色/阴影/色彩等**技法维度**；
 *  2. 没有参考图时**不得**出现画风锁（无参考图时这句话没有意义，还会干扰自由生成）；
 *  3. 负向画风锁幂等（重复调用不叠句）、用户自定义负面词时也不丢。
 */
import { describe, it, expect } from 'vitest';
import {
  buildQwenAssetPrompt,
  buildQwenNegativePrompt,
  applyQwenStyleGuard,
  QWEN_STYLE_NEGATIVE_CLAUSE,
} from '../qwenPromptBuilder';

describe('[2026-10-23] 画风锁：正向提示词', () => {
  it('有参考图时包含画风锁，且要求线条/上色/阴影/色彩一致', () => {
    const p = buildQwenAssetPrompt('expression', {
      characterName: 'Lynne',
      traits: [],
      emotionKey: 'joy',
      identityFromReference: true,
    });
    expect(p).toContain('画面风格必须严格遵循参考图');
    expect(p).toContain('线条');
    expect(p).toContain('上色技法');
    expect(p).toContain('阴影与高光');
    expect(p).toContain('色彩倾向与饱和度');
  });

  it('画风锁给出「同一部作品、同一位画师」这类强锚点，并显式否掉写实分支', () => {
    const p = buildQwenAssetPrompt('expression', {
      characterName: 'Lynne',
      traits: [],
      emotionKey: 'joy',
      identityFromReference: true,
    });
    expect(p).toContain('同一部作品');
    expect(p).toContain('同一位画师');
    expect(p).toContain('不要把它重新演绎成写实照片质感');
    expect(p).toContain('三维渲染');
  });

  it('没有参考图时不得出现画风锁（无锚点可依，会干扰自由生成）', () => {
    const p = buildQwenAssetPrompt('expression', {
      characterName: 'Lynne',
      traits: [{ text: 'golden_hair' }],
      emotionKey: 'joy',
      identityFromReference: false,
    });
    expect(p).not.toContain('画面风格必须严格遵循参考图');
  });

  it('四种素材模式都带画风锁（有参考图时）', () => {
    for (const mode of ['illustration', 'general', 'three-view', 'expression'] as const) {
      const p = buildQwenAssetPrompt(mode, {
        characterName: 'Lynne',
        traits: [],
        emotionKey: 'joy',
        identityFromReference: true,
      });
      expect(p).toContain('画面风格必须严格遵循参考图');
    }
  });
});

describe('[2026-10-23] 画风锁：负向提示词', () => {
  it('styleFromReference=true 时追加排除写实/三维的句子', () => {
    const neg = buildQwenNegativePrompt(undefined, undefined, true);
    expect(neg).toContain(QWEN_STYLE_NEGATIVE_CLAUSE);
    expect(neg).toContain('写实摄影质感');
  });

  it('styleFromReference 缺省时不追加（兼容旧调用）', () => {
    const neg = buildQwenNegativePrompt(undefined, undefined);
    expect(neg).not.toContain('写实摄影质感');
  });

  it('用户自定义负面词优先，但画风锁不能丢', () => {
    const neg = buildQwenNegativePrompt(undefined, '我的自定义负面', true);
    expect(neg).toContain('我的自定义负面');
    expect(neg).toContain(QWEN_STYLE_NEGATIVE_CLAUSE);
  });

  it('applyQwenStyleGuard 幂等：已包含就不重复追加', () => {
    const once = applyQwenStyleGuard('基础负面词。');
    const twice = applyQwenStyleGuard(once);
    expect(twice).toBe(once);
    expect(twice.split('写实摄影质感').length - 1).toBe(1);
  });

  it('applyQwenStyleGuard 对空输入直接返回画风锁', () => {
    expect(applyQwenStyleGuard('')).toBe(QWEN_STYLE_NEGATIVE_CLAUSE);
    expect(applyQwenStyleGuard(undefined)).toBe(QWEN_STYLE_NEGATIVE_CLAUSE);
  });
});
