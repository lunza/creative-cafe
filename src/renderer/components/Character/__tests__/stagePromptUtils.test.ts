import { describe, expect, it } from 'vitest';
import {
  buildStageCustomInstructionSection,
  STAGE_CUSTOM_INSTRUCTION_LIMIT,
} from '../stagePromptUtils';

/**
 * [2026-12-02] 锁定 20 阶段自定义引导指令的注入规则：
 * 空指令不得改变提示词；非空指令以最高优先级出现在末尾，且不得压过输出格式要求。
 */
describe('buildStageCustomInstructionSection', () => {
  it('未填写时不产生任何段落', () => {
    expect(buildStageCustomInstructionSection()).toBe('');
    expect(buildStageCustomInstructionSection('')).toBe('');
    expect(buildStageCustomInstructionSection('   \n  ')).toBe('');
  });

  it('非空指令以最高优先级段落在末尾出现', () => {
    const section = buildStageCustomInstructionSection('多写身体反应；不要心理独白');
    expect(section).toContain('【用户自定义引导指令（最高优先级）】');
    expect(section).toContain('多写身体反应；不要心理独白');
    expect(section.trim().startsWith('【用户自定义引导指令')).toBe(true);
  });

  it('明确要求不得破坏输出格式，冲突时以本指令为准', () => {
    const section = buildStageCustomInstructionSection('语气更口语');
    expect(section).toContain('严格 JSON 数组');
    expect(section).toContain('恰好 20 个元素');
    expect(section).toContain('以本指令为准');
  });

  it('前后空白被裁剪', () => {
    const section = buildStageCustomInstructionSection('  要短句  ');
    expect(section).toContain('\n要短句\n');
  });

  it('超长指令按上限截断', () => {
    const long = '啊'.repeat(STAGE_CUSTOM_INSTRUCTION_LIMIT + 30);
    const section = buildStageCustomInstructionSection(long);
    expect(section).toContain('啊'.repeat(STAGE_CUSTOM_INSTRUCTION_LIMIT));
    expect(section).not.toContain('啊'.repeat(STAGE_CUSTOM_INSTRUCTION_LIMIT + 1));
  });
});
