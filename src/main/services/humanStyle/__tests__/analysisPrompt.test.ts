/**
 * analysisPrompt 单测
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 4
 *
 * 覆盖：预算约束与单条边界、均匀抽样（覆盖首尾、不是只取最近的）、
 * 拒绝原因注入、输出确定性、system 的标签契约。
 */

import { describe, it, expect } from 'vitest';
import {
  HUMAN_STYLE_DEFAULT_SAMPLE_BUDGET_CHARS,
  type UserMessageSample,
} from '../../../../shared/types/humanStyle';
import { buildHumanStyleAnalysisPrompt } from '../analysisPrompt';

/** 构造 n 条内容长度可控的样本（内容带序号便于断言具体是哪几条被抽中） */
function makeSamples(count: number, contentLength = 60): UserMessageSample[] {
  return Array.from({ length: count }, (_, i) => {
    const filler = '话'.repeat(Math.max(0, contentLength - String(i).length));
    const content = `${i}${filler}`;
    return {
      id: `id${i}`,
      content,
      chatKey: 'c1::card1',
      createdAt: 1000 + i,
      collectedAt: 1000 + i,
      charCount: Array.from(content).length,
      source: 'live',
    };
  });
}

describe('buildHumanStyleAnalysisPrompt', () => {
  it('默认预算 6000 下抽入条数 > 0 且 totalChars 不超过预算', () => {
    const samples = makeSamples(200, 60);
    const prompt = buildHumanStyleAnalysisPrompt({ samples });

    expect(prompt.sampleCount).toBeGreaterThan(0);
    expect(prompt.totalChars).toBeLessThanOrEqual(HUMAN_STYLE_DEFAULT_SAMPLE_BUDGET_CHARS);
    expect(prompt.truncated).toBe(true); // 200 条 × 60 字远超 6000 预算
    expect(prompt.sampleCount).toBeLessThan(samples.length);
  });

  it('样本量小于预算时可全部拼入且不标记截断', () => {
    const samples = makeSamples(10, 30); // 合计 300 < 1000
    const prompt = buildHumanStyleAnalysisPrompt({ samples, budgetChars: 1000 });

    expect(prompt.sampleCount).toBe(10);
    expect(prompt.totalChars).toBe(300);
    expect(prompt.truncated).toBe(false);
    for (const sample of samples) {
      expect(prompt.user).toContain(sample.content);
    }
  });

  it('小预算下均匀抽样覆盖首尾样本（不是只取最近的）', () => {
    // 100 条 × 60 字；预算 300 → 恰好容纳 5 条
    const samples = makeSamples(100, 60);
    const prompt = buildHumanStyleAnalysisPrompt({ samples, budgetChars: 300 });

    expect(prompt.sampleCount).toBe(5);
    expect(prompt.totalChars).toBeLessThanOrEqual(300);
    // 首条（最旧，index 0）与末条（最新，index 99）都被抽中 → 覆盖整个样本区间
    expect(prompt.user).toContain(samples[0].content);
    expect(prompt.user).toContain(samples[99].content);
    // 展示顺序为从新到旧：第 1 行应是末尾样本
    expect(prompt.user).toContain(`[1] ${samples[99].content}`);
  });

  it('单条样本超过预算时截断该条并标记 truncated', () => {
    const longContent = '话'.repeat(500);
    const samples: UserMessageSample[] = [
      {
        id: 'only',
        content: longContent,
        chatKey: 'c1::card1',
        createdAt: 1000,
        collectedAt: 1000,
        charCount: 500,
        source: 'live',
      },
    ];
    const prompt = buildHumanStyleAnalysisPrompt({ samples, budgetChars: 100 });

    expect(prompt.sampleCount).toBe(1);
    expect(prompt.totalChars).toBe(100);
    expect(prompt.truncated).toBe(true);
  });

  it('rejectNotes 注入 <previous_rejection>，最多保留最近 3 条', () => {
    const samples = makeSamples(3, 20);
    const prompt = buildHumanStyleAnalysisPrompt({
      samples,
      rejectNotes: ['原因一', '原因二', '原因三', '原因四'],
    });

    expect(prompt.user).toContain('<previous_rejection>');
    expect(prompt.user).toContain('</previous_rejection>');
    expect(prompt.user).toContain('本次分析要避免同类问题');
    // 只保留最近 3 条
    expect(prompt.user).not.toContain('原因一');
    expect(prompt.user).toContain('原因二');
    expect(prompt.user).toContain('原因三');
    expect(prompt.user).toContain('原因四');
  });

  it('无 rejectNotes 时不出现 <previous_rejection>', () => {
    const prompt = buildHumanStyleAnalysisPrompt({ samples: makeSamples(2, 20) });
    expect(prompt.user).not.toContain('<previous_rejection>');
  });

  it('同输入两次输出完全相同（确定性）', () => {
    const samples = makeSamples(50, 40);
    const input = { samples, budgetChars: 800, rejectNotes: ['上次太书面了'] };
    expect(buildHumanStyleAnalysisPrompt(input)).toEqual(buildHumanStyleAnalysisPrompt(input));
  });

  it('system 含 <summary> / <trial> 输出契约，user 含样本统计', () => {
    const samples = makeSamples(3, 20);
    const prompt = buildHumanStyleAnalysisPrompt({ samples, budgetChars: 1000 });

    expect(prompt.system).toContain('<summary>');
    expect(prompt.system).toContain('</summary>');
    expect(prompt.system).toContain('<trial>');
    expect(prompt.system).toContain('</trial>');
    expect(prompt.system).toContain('400 字');

    expect(prompt.user).toContain('样本总数：3 条');
    expect(prompt.user).toContain('样本总字符：60 字');
    expect(prompt.user).toContain('本次抽入：3 条（60 字）');
  });
});
