/**
 * forbiddenWordsPrompt 纯函数单元测试
 *
 * [2026-10-19] 从 pipeline/providers/__tests__/ForbiddenWordsPromptProvider.test.ts 迁出，
 * 仅保留 buildCategoryInstruction / buildForbiddenWordsPrompt 纯函数用例，
 * 删除对已删 ForbiddenWordsPromptProvider 类的用例
 * （Spec: unify-prompt-injection-and-remove-dead-pipeline）。
 */

import { describe, it, expect } from 'vitest';
import type { ForbiddenWordsConfig, ForbiddenWordCategory } from '@shared/types/forbiddenWords';
import { DEFAULT_FORBIDDEN_WORDS_CONFIG } from '@shared/types/forbiddenWords';
import { buildCategoryInstruction, buildForbiddenWordsPrompt } from '../forbiddenWordsPrompt';

function makeConfig(overrides: Partial<ForbiddenWordsConfig> = {}): ForbiddenWordsConfig {
  return { ...DEFAULT_FORBIDDEN_WORDS_CONFIG, ...overrides };
}

/** 示例类别：宗教术语 */
const religiousCategory: ForbiddenWordCategory = {
  name: 'Religious Terminology',
  description: 'Do not use words related to religion, rituals, or divinity.',
  words: ['sacrifice', 'offering', 'sacred', 'holy'],
};

/** 示例类别：极端情绪标签 */
const emotionCategory: ForbiddenWordCategory = {
  name: 'Extreme Emotion Labels',
  description: 'Do not use direct adjectives or nouns to label extreme psychological states.',
  words: ['crazy', 'fear', 'despair'],
  note: "Instead of labeling these emotions, describe the physical manifestations and behavioral reactions to convey the intensity (Show, Don't Tell).",
};

describe('buildCategoryInstruction', () => {
  it('应生成包含类别名称和描述的指令段落', () => {
    const result = buildCategoryInstruction(religiousCategory);
    expect(result).toContain('No Religious Terminology:');
    expect(result).toContain('Do not use words related to religion, rituals, or divinity.');
  });

  it('应在描述后追加禁词引导示例', () => {
    const result = buildCategoryInstruction(religiousCategory);
    expect(result).toContain('include but are not limited to:');
    expect(result).toContain('"sacrifice"');
    expect(result).toContain('"offering"');
    expect(result).toContain('"sacred"');
    expect(result).toContain('"holy"');
    expect(result).toContain('etc.');
  });

  it('有备注时应追加 Note 段落', () => {
    const result = buildCategoryInstruction(emotionCategory);
    expect(result).toContain('Note:');
    expect(result).toContain('Instead of labeling these emotions');
    expect(result).toContain("Show, Don't Tell");
  });

  it('无备注时不包含 Note 段落', () => {
    const result = buildCategoryInstruction(religiousCategory);
    expect(result).not.toContain('Note:');
  });

  it('应去重禁词并过滤空词', () => {
    const category: ForbiddenWordCategory = {
      name: 'Test',
      description: 'Test description.',
      words: ['bad', 'bad', '', '  ', 'evil'],
    };
    const result = buildCategoryInstruction(category);
    expect(result.match(/bad/g)).toHaveLength(1);
    expect(result).toContain('"evil"');
    expect(result).not.toContain('""');
  });
});

describe('buildForbiddenWordsPrompt', () => {
  it('禁用时应返回空字符串', () => {
    const config = makeConfig({ enabled: false, categories: [religiousCategory] });
    expect(buildForbiddenWordsPrompt(config)).toBe('');
  });

  it('类别为空时应返回空字符串', () => {
    const config = makeConfig({ enabled: true, categories: [] });
    expect(buildForbiddenWordsPrompt(config)).toBe('');
  });

  it('应包含标题 "Forbidden Word List (Strict Constraints):"', () => {
    const config = makeConfig({ enabled: true, categories: [religiousCategory] });
    const result = buildForbiddenWordsPrompt(config);
    expect(result).toContain('Forbidden Word List (Strict Constraints):');
  });

  it('多个类别时应以空行分隔', () => {
    const config = makeConfig({ enabled: true, categories: [religiousCategory, emotionCategory] });
    const result = buildForbiddenWordsPrompt(config);
    expect(result).toContain('etc.\n\nNo Extreme Emotion');
  });

  it('应跳过名称或描述为空的类别', () => {
    const config = makeConfig({
      enabled: true,
      categories: [
        religiousCategory,
        { name: '', description: 'desc', words: ['bad'] },
        { name: 'EmptyDesc', description: '', words: ['bad'] },
      ],
    });
    const result = buildForbiddenWordsPrompt(config);
    expect(result).toContain('Religious Terminology');
    expect(result).not.toContain('EmptyDesc');
  });

  it('应正确拼接多个类别的输出', () => {
    const config = makeConfig({ enabled: true, categories: [religiousCategory, emotionCategory] });
    const result = buildForbiddenWordsPrompt(config);
    expect(result).toContain('No Religious Terminology:');
    expect(result).toContain('No Extreme Emotion Labels:');
    expect(result).toContain('Note: Instead of labeling these emotions');
    const parts = result.split('\n\n');
    expect(parts[0]).toBe('Forbidden Word List (Strict Constraints):');
    expect(parts[1]).toContain('No Religious Terminology');
    expect(parts[2]).toContain('No Extreme Emotion Labels');
  });
});
