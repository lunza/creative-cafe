/**
 * analysisParser 单测
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 4
 *
 * 覆盖：标准双标签、think 推理块剥离、缺一个标签降级、完全无标签降级、
 * summary 超 400 字截断、代码围栏剥离、客套收尾清理。
 */

import { describe, it, expect } from 'vitest';
import { parseHumanStyleAnalysis } from '../analysisParser';

describe('parseHumanStyleAnalysis', () => {
  it('标准双标签：正常解析且 fallback=false', () => {
    const result = parseHumanStyleAnalysis('<summary>说话短、爱用省略号</summary>\n<trial>今天有点困……我先去睡会儿。</trial>');
    expect(result).toEqual({
      summary: '说话短、爱用省略号',
      trial: '今天有点困……我先去睡会儿。',
      fallback: false,
    });
  });

  it('剥离 think/thinking/reasoning 推理块（大小写不敏感、跨行）', () => {
    const raw = [
      '<THINK>',
      '先看看样本……',
      '用户句尾爱用感叹号',
      '</THINK>',
      '<summary>句尾常用感叹号</summary>',
      '<trial>行吧就这样！</trial>',
    ].join('\n');
    const result = parseHumanStyleAnalysis(raw);
    expect(result.summary).toBe('句尾常用感叹号');
    expect(result.trial).toBe('行吧就这样！');
    expect(result.fallback).toBe(false);
    // 推理内容不得泄漏到结果里
    expect(result.summary).not.toContain('样本');
  });

  it('只有 summary 时 trial 补空且 fallback=true', () => {
    const result = parseHumanStyleAnalysis('<summary>只给了总结</summary>');
    expect(result.summary).toBe('只给了总结');
    expect(result.trial).toBe('');
    expect(result.fallback).toBe(true);
  });

  it('完全没有标签时整段作 summary 且 fallback=true', () => {
    const text = '这段话模型忘了加标签，但内容本身是风格分析。';
    const result = parseHumanStyleAnalysis(text);
    expect(result.summary).toBe(text);
    expect(result.trial).toBe('');
    expect(result.fallback).toBe(true);
  });

  it('summary 超过 400 字按字符截断并加省略号', () => {
    const longSummary = '字'.repeat(500);
    const result = parseHumanStyleAnalysis(`<summary>${longSummary}</summary><trial>试说一句。</trial>`);
    expect(Array.from(result.summary).length).toBe(401);
    expect(result.summary.endsWith('…')).toBe(true);
    expect(result.summary.startsWith('字'.repeat(400))).toBe(true);
  });

  it('剥离 Markdown 代码围栏', () => {
    const raw = ['```xml', '<summary>围栏里的总结</summary>', '<trial>围栏里的试说</trial>', '```'].join('\n');
    const result = parseHumanStyleAnalysis(raw);
    expect(result.summary).toBe('围栏里的总结');
    expect(result.trial).toBe('围栏里的试说');
    expect(result.summary).not.toContain('```');
    expect(result.fallback).toBe(false);
  });

  it('去掉标签内的收尾客套行「以上。」', () => {
    const result = parseHumanStyleAnalysis('<summary>句长短、口语化\n以上。</summary><trial>就这样吧。</trial>');
    expect(result.summary).toBe('句长短、口语化');
  });

  it('多个同名标签时取最后一次出现', () => {
    const raw = '<summary>草稿版</summary><summary>终稿版</summary><trial>试说。</trial>';
    expect(parseHumanStyleAnalysis(raw).summary).toBe('终稿版');
  });
});
