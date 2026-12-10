import { describe, it, expect } from 'vitest';
import type { RoundPhase } from '../../../../../../shared/types/chatMode.types';
import { getMessageBadge, getPhaseLabel, shouldShowRoundDivider } from '../TimelineView';
import type { TimelineMessageItem } from '../TimelineView';

/** 中文断言：命中常用汉字区间。 */
const CJK = /[\u4e00-\u9fa5]/;

type BadgeInput = Pick<TimelineMessageItem, 'kind' | 'visibility' | 'visibleTo'>;

/** 构造徽标输入：默认公开普通发言。 */
function makeBadgeInput(overrides: Partial<BadgeInput> = {}): BadgeInput {
  return { kind: 'speak', visibility: 'public', visibleTo: undefined, ...overrides };
}

describe('getMessageBadge', () => {
  it('公开普通发言不显示徽标', () => {
    expect(getMessageBadge(makeBadgeInput())).toBeNull();
    expect(getMessageBadge(makeBadgeInput({ kind: 'narration' }))).toBeNull();
  });

  it('申报显示蓝色徽标', () => {
    const badge = getMessageBadge(makeBadgeInput({ kind: 'declare' }));
    expect(badge).toEqual({ text: '申报', color: 'blue' });
  });

  it('裁决显示金色徽标', () => {
    const badge = getMessageBadge(makeBadgeInput({ kind: 'ruling' }));
    expect(badge).not.toBeNull();
    expect(badge?.text).toBe('裁决');
    expect(badge?.color).toBeTruthy();
  });

  it('定向显示紫色徽标并带上目标角色', () => {
    const badge = getMessageBadge(
      makeBadgeInput({ kind: 'directed', visibility: 'directed', visibleTo: ['alpha', 'beta'] })
    );
    expect(badge?.text).toBe('定向 → alpha、beta');
    expect(badge?.color).toBe('purple');
  });

  it('定向无合法目标时仍给出可读文案', () => {
    const badge = getMessageBadge(makeBadgeInput({ kind: 'directed', visibility: 'directed' }));
    expect(badge?.text).toContain('定向');
    expect(badge?.color).toBe('purple');
  });

  it('私密显示灰色徽标', () => {
    const badge = getMessageBadge(makeBadgeInput({ visibility: 'private' }));
    expect(badge).toEqual({ text: '私密', color: 'default' });
  });

  it('仅法官显示琥珀色徽标', () => {
    const badge = getMessageBadge(makeBadgeInput({ visibility: 'judge' }));
    expect(badge?.text).toBe('仅法官');
    expect(badge?.color).toBeTruthy();
  });

  it('隐藏与本轮摘要均有徽标', () => {
    const hidden = getMessageBadge(makeBadgeInput({ kind: 'hidden' }));
    expect(hidden?.text).toBe('隐藏');
    expect(hidden?.color).toBeTruthy();

    const brief = getMessageBadge(makeBadgeInput({ kind: 'brief' }));
    expect(brief?.text).toBe('本轮摘要');
    expect(brief?.color).toBeTruthy();
  });
});

describe('shouldShowRoundDivider', () => {
  it('空数组返回 false', () => {
    expect(shouldShowRoundDivider([], 0)).toBe(false);
  });

  it('首条消息插入分隔条', () => {
    expect(shouldShowRoundDivider([{ roundIndex: 1 }], 0)).toBe(true);
  });

  it('同一轮内不重复插入', () => {
    const messages = [{ roundIndex: 1 }, { roundIndex: 1 }, { roundIndex: 1 }];
    expect(shouldShowRoundDivider(messages, 1)).toBe(false);
    expect(shouldShowRoundDivider(messages, 2)).toBe(false);
  });

  it('轮次变化时插入分隔条', () => {
    const messages = [{ roundIndex: 1 }, { roundIndex: 1 }, { roundIndex: 2 }];
    expect(shouldShowRoundDivider(messages, 2)).toBe(true);
  });

  it('越界索引安全返回 false', () => {
    expect(shouldShowRoundDivider([{ roundIndex: 1 }], -1)).toBe(false);
    expect(shouldShowRoundDivider([{ roundIndex: 1 }], 5)).toBe(false);
  });
});

describe('getPhaseLabel', () => {
  const ROUND_PHASES_FOR_TEST: RoundPhase[] = [
    'IDLE',
    'SETUP',
    'ROUND_OPEN',
    'DECLARING',
    'ADJUDICATING',
    'PUBLISHING',
    'ROUND_CLOSE',
    'ENDED',
    'INTERRUPTED',
    'FAILED',
  ];

  it('10 个运行时阶段都有中文名，且不返回原始英文', () => {
    ROUND_PHASES_FOR_TEST.forEach((phase) => {
      const label = getPhaseLabel(phase);
      expect(label).toMatch(CJK);
      expect(label).not.toBe(phase);
    });
  });

  it('消息阶段同样有中文名', () => {
    (['declaration', 'adjudication', 'publication', 'free'] as const).forEach((phase) => {
      const label = getPhaseLabel(phase);
      expect(label).toMatch(CJK);
      expect(label).not.toBe(phase);
    });
  });

  it('未知阶段回落为中文', () => {
    expect(getPhaseLabel('SOMETHING_ELSE')).toMatch(CJK);
  });
});
