/**
 * 剧情时间点识别单测（[2026-12-06] 叙事记忆时间锚点）
 *
 * 目的：保证注入文本里的「当前剧情时间」不会因历史 lite 数据缺少 when 而恒为未知。
 */
import { describe, it, expect } from 'vitest';
import { inferStoryTimeFromText } from '../narrativeTime';

describe('inferStoryTimeFromText', () => {
  it('识别开头的时间词', () => {
    expect(inferStoryTimeFromText('深夜，她在厨房倒了一杯水')).toBe('深夜');
    expect(inferStoryTimeFromText('清晨，雨停了')).toBe('清晨');
    expect(inferStoryTimeFromText('雨夜，莱西在仓库把钥匙交给了尼克')).toBe('雨夜');
  });

  it('相对日期与时段相邻时合并', () => {
    expect(inferStoryTimeFromText('第二天清晨，两人在码头碰面')).toBe('第二天清晨');
    expect(inferStoryTimeFromText('三天后的午后，她回到公寓')).toBe('午后');
  });

  it('开头没有时间词时取最后一次出现（更接近当前时间）', () => {
    expect(inferStoryTimeFromText('她想起早上的事，现在已经是深夜')).toBe('深夜');
  });

  it('开头窗口内的时间词优先', () => {
    expect(inferStoryTimeFromText('那天清晨她醒来，傍晚才出门')).toBe('清晨');
  });

  it('没有时间词或空输入返回 undefined', () => {
    expect(inferStoryTimeFromText('两人在码头碰面')).toBeUndefined();
    expect(inferStoryTimeFromText('')).toBeUndefined();
    expect(inferStoryTimeFromText('   ')).toBeUndefined();
  });
});
