/**
 * [2026-11-10] 结算表算术自检单测。
 *
 * 核心回归：真实会话第 3 轮表格 `410 / +180`，而 note 算式为 `200-15+75-50 = +210`、
 * 上一轮 230 应得 440 —— 必须报出，不能放过。
 */
import { describe, expect, it } from 'vitest';
import type { SettlementRow } from '../judgeProtocol';
import {
  checkSettlementRows,
  parseSettlementNumber,
  parseSettlementTable,
  sumSignedAmounts,
} from '../settlementCheck';

const PREVIOUS_ROUND_2 = [
  '**第 2 轮结算**',
  '',
  '| 结算项 | 当前值 | 本轮变化 | 说明 |',
  '| --- | --- | --- | --- |',
  '| 当前日期/阶段 | 第1天 / 中午 | 0 | 进入中午阶段 |',
  '| 剩余债务 | 10,000 | 0 | 尚未还款 |',
  '| 当前资金 | 230 | +30 | 保罗-50，克莱尔+80 |',
  '| 保罗-健康/地位 | 5/5 | 0 | 无波动 |',
].join('\n');

describe('parseSettlementNumber', () => {
  it('解析千分位 / 货币符号 / 正负号', () => {
    expect(parseSettlementNumber('10,000 美元')).toBe(10000);
    expect(parseSettlementNumber('+180')).toBe(180);
    expect(parseSettlementNumber('-1')).toBe(-1);
    expect(parseSettlementNumber('$75')).toBe(75);
  });

  it('复合值 / 百分比 / 日期一律返回 undefined（不参与校验）', () => {
    expect(parseSettlementNumber('5/5')).toBeUndefined();
    expect(parseSettlementNumber('50%')).toBeUndefined();
    expect(parseSettlementNumber('第1天 / 早晨')).toBeUndefined();
    expect(parseSettlementNumber('')).toBeUndefined();
  });
});

describe('sumSignedAmounts', () => {
  it('本会话第 3 轮 note 合计 +210', () => {
    expect(sumSignedAmounts('保罗: 200-15 / 克莱尔: +75 / 每日开销: -50')).toBe(210);
  });

  it('第 2 轮 note 合计 +30', () => {
    expect(sumSignedAmounts('保罗-50，克莱尔+80')).toBe(30);
  });

  it('「两人工作各得100」这类概括不判（无显式正负号）', () => {
    expect(sumSignedAmounts('两人工作各得100')).toBeUndefined();
  });

  it('「100 + 100 = 200」以等号右侧为期望值', () => {
    expect(sumSignedAmounts('两人工作 100 + 100 = 200')).toBe(200);
  });

  it('没有数字时返回 undefined', () => {
    expect(sumSignedAmounts('尚未还款')).toBeUndefined();
  });
});

describe('parseSettlementTable', () => {
  it('解析上一轮表格的项名与当前值', () => {
    const table = parseSettlementTable(PREVIOUS_ROUND_2);
    expect(table.get('当前资金')?.value).toBe(230);
    expect(table.get('剩余债务')?.value).toBe(10000);
    // 复合值行也要保留 key，只是 value 解析不出
    expect(table.get('保罗-健康/地位')?.value).toBeUndefined();
  });

  it('无表格返回空 Map（调用方据此跳过跨轮比对）', () => {
    expect(parseSettlementTable('随便一段话').size).toBe(0);
    expect(parseSettlementTable(undefined).size).toBe(0);
  });
});

describe('checkSettlementRows', () => {
  it('真实第 3 轮：资金 change +180 与 note 合计 +210 不一致 → 必须报错', () => {
    const rows: SettlementRow[] = [
      { item: '剩余债务', value: '10,000', change: '0', note: '尚未还款' },
      {
        item: '当前资金',
        value: '410',
        change: '+180',
        note: '保罗: 200-15 / 克莱尔: +75 / 每日开销: -50',
      },
    ];
    const issues = checkSettlementRows(PREVIOUS_ROUND_2, rows);
    expect(issues).toHaveLength(1);
    expect(issues[0].path).toBe('settlement.rows[1].change');
    expect(issues[0].reason).toContain('210');
  });

  it('正确累加（440 / +210）不报错', () => {
    const rows: SettlementRow[] = [
      {
        item: '当前资金',
        value: '440',
        change: '+210',
        note: '保罗: 200-15 / 克莱尔: +75 / 每日开销: -50',
      },
    ];
    expect(checkSettlementRows(PREVIOUS_ROUND_2, rows)).toEqual([]);
  });

  it('跨轮累加不一致（上一轮 230 + 180 ≠ 500）→ 报错', () => {
    const rows: SettlementRow[] = [{ item: '当前资金', value: '500', change: '0', note: '' }];
    const issues = checkSettlementRows(PREVIOUS_ROUND_2, rows);
    expect(issues.some((issue) => issue.reason.includes('500'))).toBe(true);
  });

  it('复合值行 / 日期行跳过，不误报', () => {
    const rows: SettlementRow[] = [
      { item: '当前日期/阶段', value: '第1天 / 晚上', change: '0', note: '' },
      { item: '保罗-健康/地位', value: '4/4', change: '-1/-1', note: '卖淫导致下降' },
    ];
    expect(checkSettlementRows(PREVIOUS_ROUND_2, rows)).toEqual([]);
  });

  it('没有上一轮表格时只做金额一致性判定，不误报跨轮', () => {
    const rows: SettlementRow[] = [{ item: '当前资金', value: '200', change: '+200', note: '两人工作各得100' }];
    expect(checkSettlementRows(undefined, rows)).toEqual([]);
  });

  it('空 rows 不报错', () => {
    expect(checkSettlementRows(PREVIOUS_ROUND_2, [])).toEqual([]);
    expect(checkSettlementRows(PREVIOUS_ROUND_2, undefined)).toEqual([]);
  });
});
