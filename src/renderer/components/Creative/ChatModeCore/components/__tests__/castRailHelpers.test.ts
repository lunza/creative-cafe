import { describe, it, expect } from 'vitest';
import { getJudgeStatusLabel, getSeatStatusLabel, getStatePercent, JUDGE_ROLE_TOOLTIP } from '../CastRail';
import type { CastJudgeStatus, CastSeatStatus, CastStateValue } from '../CastRail';

/** 中文断言：命中常用汉字区间。 */
const CJK = /[\u4e00-\u9fa5]/;

describe('getSeatStatusLabel', () => {
  it('六种席位状态均返回中文标签', () => {
    const expected: Array<[CastSeatStatus, string]> = [
      ['idle', '待机'],
      ['pending', '等待中'],
      ['declared', '已申报'],
      ['absent', '本轮未响应'],
      ['disabled', '已禁用'],
      ['failed', '连续失败已停用'],
    ];

    expected.forEach(([status, label]) => {
      expect(getSeatStatusLabel(status)).toBe(label);
      expect(getSeatStatusLabel(status)).toMatch(CJK);
    });
  });
});

// [2026-11-09] 用户需求：法官是旁白角色，只播报/统计，不参与剧情。
// 回归：法官徽标文案不得复用玩家的「待机 / 等待中 / 已申报」语义。
describe('getJudgeStatusLabel', () => {
  const PLAYER_WORDS = ['待机', '等待中', '已申报'];

  it('三种法官职责状态均返回中文标签，且不含玩家语义', () => {
    const statuses: CastJudgeStatus[] = ['standby', 'reporting', 'observed'];
    statuses.forEach((status) => {
      const label = getJudgeStatusLabel(status);
      expect(label).toMatch(CJK);
      PLAYER_WORDS.forEach((word) => expect(label).not.toContain(word));
    });
  });

  it('缺省按 standby 展示，不抛异常', () => {
    expect(getJudgeStatusLabel(undefined)).toBe(getJudgeStatusLabel('standby'));
  });

  it('职责 Tooltip 明确写出「不参与跑团剧情」', () => {
    expect(JUDGE_ROLE_TOOLTIP).toContain('不参与跑团剧情');
  });
});

describe('getStatePercent', () => {
  it('仅传 value 时按 0-100 缺省区间计算', () => {
    expect(getStatePercent({ key: 'hp', label: 'HP', value: 42 })).toBe(42);
    expect(getStatePercent({ key: 'hp', label: 'HP', value: 0 })).toBe(0);
    expect(getStatePercent({ key: 'hp', label: 'HP', value: 100 })).toBe(100);
  });

  it('按 min/max 区间换算', () => {
    const value: CastStateValue = { key: 'favor', label: '好感', value: 30, min: 0, max: 200 };
    expect(getStatePercent(value)).toBe(15);
  });

  it('min === max 时返回 0，不产生除零', () => {
    expect(getStatePercent({ key: 'x', label: '锁定', value: 5, min: 5, max: 5 })).toBe(0);
  });

  it('超出区间时夹紧到 0 / 100', () => {
    expect(getStatePercent({ key: 'hp', label: 'HP', value: -20, min: 0, max: 100 })).toBe(0);
    expect(getStatePercent({ key: 'hp', label: 'HP', value: 180, min: 0, max: 100 })).toBe(100);
  });
});
