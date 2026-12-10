import { describe, expect, it } from 'vitest';
import {
  buildStateRecommendPrompts,
  splitGuidanceItems,
  STATE_RECOMMEND_GUIDANCE_LIMIT,
} from '../stateRecommendPrompts';

/**
 * [2026-11-30] 锁定「AI 分析角色推荐状态」的用户引导注入规则。
 * 关键约束：
 * 1. 空引导不得改变原提示词；
 * 2. 分号（; / ；）分隔的每一段 = 一个独立状态，必须逐项各出一条推荐；
 * 3. 逗号/顿号不是分隔符（出现在一句话内部时不能被拆开）。
 */
describe('splitGuidanceItems', () => {
  it('半角/全角分号都作为分隔符', () => {
    expect(splitGuidanceItems('战斗压力;羞耻心；理智值')).toEqual(['战斗压力', '羞耻心', '理智值']);
  });

  it('忽略空段与前后空白，并按首次出现顺序去重', () => {
    expect(splitGuidanceItems(' 战斗压力 ;; 羞耻心；； 战斗压力 ')).toEqual(['战斗压力', '羞耻心']);
  });

  it('顿号/逗号不拆分（一句话内部的顿号保留）', () => {
    expect(splitGuidanceItems('战斗压力、羞耻心')).toEqual(['战斗压力、羞耻心']);
    expect(splitGuidanceItems('战斗压力（面对丈夫质疑时），要更强')).toEqual(['战斗压力（面对丈夫质疑时），要更强']);
  });

  it('空白输入返回空数组', () => {
    expect(splitGuidanceItems('   ')).toEqual([]);
    expect(splitGuidanceItems(undefined)).toEqual([]);
  });
});

describe('buildStateRecommendPrompts', () => {
  const base = {
    characterCardContext: '姓名：莱西\n描述：慵懒的犬娘',
    existingKeys: ['trust', 'hunger'],
    globalKeys: ['corruption'],
  };

  it('未提供引导时不出现引导段（与原行为一致）', () => {
    const { system, user } = buildStateRecommendPrompts(base);
    expect(system).not.toContain('用户引导');
    expect(system).toContain('你是角色扮演平台的角色数值状态设计师');
    expect(system).toContain('只输出严格 JSON 数组');
    expect(user).toContain('已有状态（本卡 + 全局模板，勿重复推荐）：affinity、trust、hunger、corruption');
    expect(user).toContain('角色卡内容：\n姓名：莱西');
  });

  it('空白引导等同于未提供', () => {
    const { system } = buildStateRecommendPrompts({ ...base, guidance: '   \n  ' });
    expect(system).not.toContain('用户引导');
  });

  it('分号分隔的每一项都编号，并要求各自独立成一条推荐', () => {
    const { system } = buildStateRecommendPrompts({ ...base, guidance: '战斗压力；羞耻心' });
    expect(system).toContain('【用户引导（最高优先级）】');
    expect(system).toContain('1. 战斗压力');
    expect(system).toContain('2. 羞耻心');
    expect(system).toContain('每一项代表一个独立状态');
    expect(system).toContain('不得把多项合并成一条');
    // 原有输出格式要求不能被引导覆盖掉
    expect(system).toContain('只输出严格 JSON 数组');
  });

  it('单条引导也按 1 编号', () => {
    const { system } = buildStateRecommendPrompts({ ...base, guidance: '  要饥饿度  ' });
    const section = system.slice(system.indexOf('【用户引导'));
    expect(section).toContain('1. 要饥饿度');
    expect(section).not.toContain('2. ');
  });

  it('空段被忽略，不会产生空编号项', () => {
    const { system } = buildStateRecommendPrompts({ ...base, guidance: '战斗压力;;；羞耻心' });
    const section = system.slice(system.indexOf('【用户引导'));
    expect(section).toContain('1. 战斗压力');
    expect(section).toContain('2. 羞耻心');
    expect(section).not.toContain('3. ');
  });

  it('超长引导按上限截断', () => {
    const long = '啊'.repeat(STATE_RECOMMEND_GUIDANCE_LIMIT + 50);
    const { system } = buildStateRecommendPrompts({ ...base, guidance: long });
    expect(system).toContain('啊'.repeat(STATE_RECOMMEND_GUIDANCE_LIMIT));
    expect(system).not.toContain('啊'.repeat(STATE_RECOMMEND_GUIDANCE_LIMIT + 1));
  });

  it('无全局模板键时不会出现多余顿号', () => {
    const { user } = buildStateRecommendPrompts({
      characterCardContext: 'x',
      existingKeys: ['trust'],
      globalKeys: [],
    });
    expect(user).toContain('：affinity、trust');
    expect(user).not.toContain('、\n');
  });
});
