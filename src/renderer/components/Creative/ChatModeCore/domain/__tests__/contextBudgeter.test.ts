import { describe, it, expect } from 'vitest';
import { estimateTokens, splitRuleSections, trimToBudget, renderBlocks } from '../contextBudgeter';
import type { PromptBlock } from '../../../../../../shared/types/chatMode.types';

/** 构造测试用块：默认标题与 id 一致，role 取 system。 */
function block(id: string, content: string, priority = 0): PromptBlock {
  return { id, title: id, content, priority, role: 'system' };
}

describe('estimateTokens', () => {
  it('空串返回 0', () => {
    expect(estimateTokens('')).toBe(0);
  });

  it('纯中文按 1 字 1 token', () => {
    expect(estimateTokens('你好世界')).toBe(4);
  });

  it('纯英文按 4 字符 1 token 向上取整', () => {
    expect(estimateTokens('hello world')).toBe(3);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });

  it('中英文混合分别计数后相加', () => {
    // 「你好」2 token + 「abcd」1 token
    expect(estimateTokens('你好abcd')).toBe(3);
  });

  it('含换行时换行计入非 CJK 字符', () => {
    // 「你好」2 + 「\nworld」6 字符 → ceil(6/4) = 2
    expect(estimateTokens('你好\nworld')).toBe(4);
  });

  it('中文标点按 CJK 计数', () => {
    expect(estimateTokens('你好，世界。')).toBe(6);
  });
});

describe('trimToBudget', () => {
  it('预算充足时全部保留且顺序不变', () => {
    const blocks = [block('a', '甲'.repeat(10), 1), block('b', '乙'.repeat(10), 3), block('c', '丙'.repeat(10), 2)];
    const result = trimToBudget(blocks, { budgetTokens: 1000 });

    expect(result.blocks.map((b) => b.id)).toEqual(['a', 'b', 'c']);
    expect(result.droppedIds).toEqual([]);
    expect(result.estimatedTokens).toBe(30);
    expect(result.overflow).toBe(false);
  });

  it('超预算时按优先级从低到高裁剪', () => {
    const blocks = [block('a', '甲'.repeat(10), 1), block('b', '乙'.repeat(10), 3), block('c', '丙'.repeat(10), 2)];
    const result = trimToBudget(blocks, { budgetTokens: 20 });

    // 保留 b(prio 3) 与 c(prio 2)，输出仍按传入顺序
    expect(result.blocks.map((b) => b.id)).toEqual(['b', 'c']);
    expect(result.droppedIds).toEqual(['a']);
    expect(result.estimatedTokens).toBe(20);
    expect(result.overflow).toBe(false);
  });

  it('pinned 块即使超预算也保留并置 overflow', () => {
    const blocks = [block('system', '设'.repeat(20), 0), block('history', '历'.repeat(5), 9)];
    const result = trimToBudget(blocks, { budgetTokens: 10, pinnedIds: ['system'] });

    expect(result.blocks.map((b) => b.id)).toEqual(['system']);
    expect(result.droppedIds).toEqual(['history']);
    expect(result.estimatedTokens).toBe(20);
    expect(result.overflow).toBe(true);
  });

  it('pinned 块未超预算时正常填充其余块', () => {
    const blocks = [block('system', '设'.repeat(4), 0), block('scene', '景'.repeat(4), 2), block('lore', '书'.repeat(20), 1)];
    const result = trimToBudget(blocks, { budgetTokens: 10, pinnedIds: ['system'] });

    expect(result.blocks.map((b) => b.id)).toEqual(['system', 'scene']);
    expect(result.droppedIds).toEqual(['lore']);
    expect(result.estimatedTokens).toBe(8);
    expect(result.overflow).toBe(false);
  });

  it('pinnedIds 中的 id 不存在时不报错', () => {
    const result = trimToBudget([block('a', '甲', 1)], { budgetTokens: 10, pinnedIds: ['ghost'] });

    expect(result.blocks.map((b) => b.id)).toEqual(['a']);
    expect(result.droppedIds).toEqual([]);
  });

  it('同优先级时后出现的块先被裁', () => {
    const blocks = [block('first', '甲'.repeat(10), 1), block('second', '乙'.repeat(10), 1)];
    const result = trimToBudget(blocks, { budgetTokens: 10 });

    expect(result.blocks.map((b) => b.id)).toEqual(['first']);
    expect(result.droppedIds).toEqual(['second']);
  });

  it('放不下的大块被跳过，继续尝试后续小块', () => {
    const blocks = [block('big', '大'.repeat(20), 5), block('small', '小'.repeat(5), 1)];
    const result = trimToBudget(blocks, { budgetTokens: 10 });

    expect(result.blocks.map((b) => b.id)).toEqual(['small']);
    expect(result.droppedIds).toEqual(['big']);
  });

  it('[2026-11-10] 预算为 0 表示「不裁剪」：原样返回所有块', () => {
    const blocks = [block('system', '设'.repeat(3), 0), block('a', '甲', 5)];
    const result = trimToBudget(blocks, { budgetTokens: 0, pinnedIds: ['system'] });

    expect(result.blocks.map((b) => b.id)).toEqual(['system', 'a']);
    expect(result.droppedIds).toEqual([]);
    expect(result.compressedIds).toEqual([]);
    expect(result.overflow).toBe(false);
    expect(result.trimmed).toBe(false);
  });

  it('[2026-11-10] 预算为负 / 未传预算同样不裁剪且不抛异常', () => {
    const blocks = [block('system', '设'.repeat(3), 0), block('a', '甲'.repeat(50), 5)];
    for (const options of [{ budgetTokens: -10 }, {}]) {
      const result = trimToBudget(blocks, options);

      expect(result.blocks.map((b) => b.id)).toEqual(['system', 'a']);
      expect(result.droppedIds).toEqual([]);
      expect(result.overflow).toBe(false);
    }
  });

  it('[2026-11-10] 多节文本超预算时按节保留标题并节选正文（不整块丢弃）', () => {
    const rules = [
      '【设定】\n' + '设'.repeat(200),
      '【规则】\n' + '规'.repeat(200),
      '【边界】\n' + '边'.repeat(200),
      '【结算】\n' + '结'.repeat(200),
    ].join('\n\n');
    const blocks = [block('rules', rules, 5)];
    const result = trimToBudget(blocks, { budgetTokens: 260 });

    // 整块不丢，改为按节节选
    expect(result.droppedIds).toEqual([]);
    expect(result.compressedIds).toEqual(['rules']);
    expect(result.trimmed).toBe(true);
    expect(result.affectedSections).toBeGreaterThan(0);

    const content = result.blocks[0].content;
    for (const title of ['【设定】', '【规则】', '【边界】', '【结算】']) {
      expect(content).toContain(title);
    }
    expect(content).toContain('…（本节已节选）');
    // 允许节选标记带来的少量溢出，但不能失控
    expect(estimateTokens(content)).toBeLessThanOrEqual(260 * 1.2);
  });

  it('[2026-11-10] 节数超过上限时合并最短的相邻节', () => {
    const text = Array.from(
      { length: 60 },
      (_, index) => `【节${index}】\n正文${index}`,
    ).join('\n\n');
    expect(splitRuleSections(text).length).toBe(40);
  });

  it('空数组返回空结果', () => {
    const result = trimToBudget([], { budgetTokens: 100 });

    expect(result.blocks).toEqual([]);
    expect(result.droppedIds).toEqual([]);
    expect(result.estimatedTokens).toBe(0);
    expect(result.overflow).toBe(false);
  });
});

describe('renderBlocks', () => {
  it('块间以空行分隔', () => {
    expect(renderBlocks([block('a', '第一段'), block('b', '第二段')])).toBe('第一段\n\n第二段');
  });

  it('保持传入顺序拼接', () => {
    const text = renderBlocks([block('a', 'A'), block('b', 'B'), block('c', 'C')]);
    expect(text).toBe('A\n\nB\n\nC');
    expect(text.indexOf('A')).toBeLessThan(text.indexOf('B'));
    expect(text.indexOf('B')).toBeLessThan(text.indexOf('C'));
  });

  it('空数组返回空串', () => {
    expect(renderBlocks([])).toBe('');
  });
});
