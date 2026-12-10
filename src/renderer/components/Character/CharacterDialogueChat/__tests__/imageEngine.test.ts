/**
 * [2026-11-13] 图片引擎判定单一真源（四值）单元测试。
 *
 * Spec: integrate-minimax-h3-and-anima-image-models / Task 1（SubTask 1.4）
 *   - normalizeImageEngine 扩展识别 'anima' / 'minimax-h3'，旧值归一规则逐字不变
 *   - isNaturalLanguageEngine 真值表（qwen-image-2.1 ∪ minimax-h3）
 *   - isQwenImageEngine 保留原语义（仍只对 qwen-image-2.1 为 true）
 *   - describeImageEngine / describeImageEngineParadigm 覆盖四值
 *
 * 注：既有 qwenPromptBuilder.test.ts 已覆盖两值时代的归一断言，本文件为四值扩展的专项用例。
 */
import { describe, it, expect } from 'vitest';
import {
  normalizeImageEngine,
  isQwenImageEngine,
  isNaturalLanguageEngine,
  describeImageEngine,
  describeImageEngineParadigm,
} from '../imageEngine';

describe('[2026-11-13] normalizeImageEngine：新四值识别', () => {
  it('anima / minimax-h3 直接识别为自身', () => {
    expect(normalizeImageEngine('anima')).toBe('anima');
    expect(normalizeImageEngine('minimax-h3')).toBe('minimax-h3');
  });

  it('旧值归一行为逐字不变（Qwen 系 → 2.1，其余 → sdxl）', () => {
    expect(normalizeImageEngine('qwen-image-2.1')).toBe('qwen-image-2.1');
    expect(normalizeImageEngine('qwen-image')).toBe('qwen-image-2.1');
    expect(normalizeImageEngine('qwen-image-edit')).toBe('qwen-image-2.1');
    expect(normalizeImageEngine('sdxl')).toBe('sdxl');
    expect(normalizeImageEngine('flux2')).toBe('sdxl');
    expect(normalizeImageEngine(undefined)).toBe('sdxl');
    expect(normalizeImageEngine(null)).toBe('sdxl');
    expect(normalizeImageEngine('')).toBe('sdxl');
    expect(normalizeImageEngine('something-else')).toBe('sdxl');
  });
});

describe('[2026-11-13] isNaturalLanguageEngine：自然语言范式判定真值表', () => {
  it('qwen-image-2.1 与 minimax-h3 为 true（含旧 qwen 值归一后）', () => {
    expect(isNaturalLanguageEngine('qwen-image-2.1')).toBe(true);
    expect(isNaturalLanguageEngine('minimax-h3')).toBe(true);
    expect(isNaturalLanguageEngine('qwen-image')).toBe(true);
    expect(isNaturalLanguageEngine('qwen-image-edit')).toBe(true);
  });

  it('sdxl / anima 与未知值（回退 sdxl）为 false', () => {
    expect(isNaturalLanguageEngine('sdxl')).toBe(false);
    expect(isNaturalLanguageEngine('anima')).toBe(false);
    expect(isNaturalLanguageEngine(undefined)).toBe(false);
    expect(isNaturalLanguageEngine('flux2')).toBe(false);
  });
});

describe('[2026-11-13] isQwenImageEngine：原语义保持不变', () => {
  it('仍只对 qwen 系为 true，anima / minimax-h3 为 false', () => {
    expect(isQwenImageEngine('qwen-image-2.1')).toBe(true);
    expect(isQwenImageEngine('qwen-image')).toBe(true);
    expect(isQwenImageEngine('anima')).toBe(false);
    expect(isQwenImageEngine('minimax-h3')).toBe(false);
    expect(isQwenImageEngine('sdxl')).toBe(false);
  });
});

describe('[2026-11-13] 展示名与范式说明覆盖四值', () => {
  it('describeImageEngine 与引擎一一对应（NFR-4）', () => {
    expect(describeImageEngine('sdxl')).toBe('SDXL');
    expect(describeImageEngine('qwen-image-2.1')).toBe('Qwen-Image 2.1');
    expect(describeImageEngine('anima')).toBe('Anima');
    expect(describeImageEngine('minimax-h3')).toBe('MiniMax-H3-Image');
    // 未知值回退 sdxl 展示名（保守行为，与归一规则一致）
    expect(describeImageEngine(undefined)).toBe('SDXL');
  });

  it('describeImageEngineParadigm：anima 归标签组、minimax-h3 归自然语言组', () => {
    expect(describeImageEngineParadigm('sdxl')).toBe('标签（tag）控制');
    expect(describeImageEngineParadigm('anima')).toBe('标签（tag）控制');
    expect(describeImageEngineParadigm('qwen-image-2.1')).toBe('自然语言描述');
    expect(describeImageEngineParadigm('minimax-h3')).toBe('自然语言描述');
  });
});
