/**
 * [2026-11-10] 角色越权结算闸门（`roleOutputGate`）单测。
 *
 * 用例来自真实会话 `gc-1794248543615-wa0mam.json` 的 6 条 declare 结构，
 * 外加「正常叙事里出现『结算』二字不得误删」的不误伤用例。
 */
import { describe, expect, it } from 'vitest';
import { stripRoleSettlementSections } from '../roleOutputGate';

describe('stripRoleSettlementSections', () => {
  it('剥离【当前状态结算】段，保留其后的【行动申报】段（真实第 1 轮结构）', () => {
    const raw = [
      '（我睁开眼，看着天花板上渗水的黄斑。）',
      '',
      '***',
      '',
      '**【当前状态结算】**',
      '**日期：** 第1天 / 早晨',
      '**剩余债务：** 10,000 美元',
      '**保罗状态：** 健康 5 / 地位 5',
      '',
      '**【保罗的行动申报】**',
      '**行动：** 工作（1行动点）',
    ].join('\n');

    const result = stripRoleSettlementSections(raw);

    expect(result.removed).toEqual(['**【当前状态结算】**']);
    expect(result.content).toContain('【保罗的行动申报】');
    expect(result.content).toContain('工作（1行动点）');
    expect(result.content).not.toContain('当前状态结算');
    expect(result.content).not.toContain('10,000');
  });

  it('【结算表】在结尾时整段剥离，并清掉尾部 *** 分隔线（真实第 1 轮克莱尔结构）', () => {
    const raw = [
      '（我把钱塞进兜里，快步走开。）',
      '',
      '**【我的行动】**',
      '**行动：** 售卖卵子',
      '',
      '***',
      '',
      '**【结算表】**',
      '**当前资金：** 230 美元',
      '**夫妻好感度：** 80',
    ].join('\n');

    const result = stripRoleSettlementSections(raw);

    expect(result.removed).toEqual(['**【结算表】**']);
    expect(result.content).toContain('售卖卵子');
    expect(result.content).not.toContain('结算表');
    expect(result.content).not.toContain('230 美元');
    expect(result.content.trimEnd().endsWith('***')).toBe(false);
  });

  it('支持【当前状态】/【状态结算】等同族标题', () => {
    const raw = ['（沉默。）', '**【当前状态】**', '健康 5', '**【行动】**', '等待'].join('\n');
    const result = stripRoleSettlementSections(raw);
    expect(result.removed).toEqual(['**【当前状态】**']);
    expect(result.content).toContain('【行动】');
    expect(result.content).toContain('等待');
    expect(result.content).not.toContain('健康 5');
  });

  it('不误伤：正常叙事里出现「结算」二字原样保留', () => {
    const raw = '（我走到柜台前，对老板说：我们先把今天的账结算一下。）';
    const result = stripRoleSettlementSections(raw);
    expect(result.content).toBe(raw);
    expect(result.removed).toEqual([]);
  });

  it('不误伤：【我的行动申报】不会被当成结算段', () => {
    const raw = ['**【我的行动申报】**', '**行动：** 去拳击场'].join('\n');
    const result = stripRoleSettlementSections(raw);
    expect(result.content).toBe(raw);
    expect(result.removed).toEqual([]);
  });

  it('无结算段时原样返回（不产生任何改动）', () => {
    const raw = '（我推开门，走廊里空无一人。）';
    expect(stripRoleSettlementSections(raw).content).toBe(raw);
  });

  it('空内容容错', () => {
    expect(stripRoleSettlementSections('').removed).toEqual([]);
  });
});
