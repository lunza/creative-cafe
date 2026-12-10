/**
 * [2026-11-09] 结算表渲染回归：用户要求「用表格更直观地输出结算」。
 *
 * 时间线其余消息是 `pre-wrap` 纯文本，Markdown 竖线只会原样显示；
 * 因此 `settlement` 消息必须走专用解析 + 真表格渲染。
 */
import { describe, expect, it } from 'vitest';
import { parseSettlementMarkdown } from '../TimelineView';

describe('parseSettlementMarkdown', () => {
  it('解析标题、表头与数据行（跳过分隔行）', () => {
    const content = [
      '**第 1 轮结算**',
      '',
      '| 结算项 | 当前值 | 本轮变化 | 说明 |',
      '| --- | --- | --- | --- |',
      '| 债务总额 | 10000 | 0 | 初始债务 |',
      '| 伴侣好感度 | 80 | +2 | 安慰成功 |',
    ].join('\n');

    const parsed = parseSettlementMarkdown(content);
    expect(parsed).not.toBeNull();
    expect(parsed?.title).toBe('第 1 轮结算');
    expect(parsed?.header).toEqual(['结算项', '当前值', '本轮变化', '说明']);
    expect(parsed?.rows).toEqual([
      ['债务总额', '10000', '0', '初始债务'],
      ['伴侣好感度', '80', '+2', '安慰成功'],
    ]);
  });

  it('三列无说明的表也能解析', () => {
    const content = ['| 结算项 | 当前值 | 本轮变化 |', '| --- | --- | --- |', '| 行动点 | 2 | -1 |'].join('\n');
    const parsed = parseSettlementMarkdown(content);
    expect(parsed?.header).toHaveLength(3);
    expect(parsed?.rows).toEqual([['行动点', '2', '-1']]);
  });

  it('非表格内容返回 null（由调用方回退为纯文本）', () => {
    expect(parseSettlementMarkdown('第 1 轮结算\n债务 10000')).toBeNull();
    expect(parseSettlementMarkdown('')).toBeNull();
    expect(parseSettlementMarkdown('| 只有一行 |')).toBeNull();
  });

  it('单元格含全角分隔符替换后仍能正确切分（与 escapeCell 契约一致）', () => {
    const content = ['| 项 | 值 |', '| --- | --- |', '| 债务／房租 | 9500 |'].join('\n');
    expect(parseSettlementMarkdown(content)?.rows[0]).toEqual(['债务／房租', '9500']);
  });
});
