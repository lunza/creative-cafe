/**
 * [2026-11-09] 「AI 生成跑团设定」内容保真回归。
 *
 * 用户实测反馈：生成的剧本丢了地点 / NPC / 剧情触发 / 结局条件 / 结算表等玩法骨架。
 * 根因两条：
 * ① 生成提示词只说「globalRules：全局规则」，没要求保留细节 → 模型概括改写；
 * ② 创建会话时 `config.rules` 与 `config.trpg.scenarioRules` **没有同步**
 *    → 即使生成完整，跑团执行器也读不到（scenarioRules 长度为 0）。
 */
import { describe, expect, it } from 'vitest';
import { composeTrpgScenarioRules } from '../castFactory';

/** 用户真实输入的精简版（保留会丢失的骨架：地点、NPC、触发、结局、结算表）。 */
const USER_RULES = [
  '背景：保罗与克莱尔向鬣狗帮借了 1 万美元，30 天内必须还清。',
  '规则：每天 3 个阶段，每阶段 1 个行动点。',
  '9、设施及地点：公寓、健身房、桑拿房、商店、垃圾场。',
  '10、NPC：理查德、陶德、琪琪、富兰克林、吱吱、种马、经理、诺埃尔、贝拉。',
  '松鼠/兔子夫妇将在第15天上门求助；贝拉将在第十天上门。',
  '11、30天后迎来结局，允许提前还款，禁止私自修改价格。',
  '12、每条消息后输出结构化表格：债务总额、伴侣好感度、家庭地位、怀孕概率、是否性病、NPC好感度。',
].join('\n');

describe('composeTrpgScenarioRules', () => {
  it('用户原文作为权威底稿置于最前', () => {
    const { text } = composeTrpgScenarioRules({ sourceRules: USER_RULES });
    expect(text.startsWith('【用户原始设定（权威底稿，细节以此为准）】')).toBe(true);
    expect(text).toContain('鬣狗帮');
  });

  it('骨架细节（地点/NPC/触发/结局/结算表）在合并结果中全部保留', () => {
    const { text, mergedFields } = composeTrpgScenarioRules({
      sourceRules: USER_RULES,
      scene: '破旧公寓',
      globalGoal: '30 天内还清债务',
      globalRules: '每天 3 阶段',
      boundaries: '禁止报警',
    });
    for (const keyword of [
      '公寓',
      '健身房',
      '桑拿房',
      '垃圾场',
      '理查德',
      '琪琪',
      '贝拉',
      '第15天',
      '第十天',
      '结局',
      '提前还款',
      '禁止私自修改价格',
      '债务总额',
      'NPC好感度',
    ]) {
      expect(text, `合并结果缺少「${keyword}」`).toContain(keyword);
    }

    // [2026-11-10] 合并台账：只记录真正并进全文的字段（sourceRules 不是全局设定字段）
    expect(mergedFields).toEqual(['scene', 'globalGoal', 'globalRules', 'boundaries']);
  });

  it('结构字段按 场景 → 目标 → 规则 → 边界 顺序拼接', () => {
    const { text } = composeTrpgScenarioRules({
      scene: '场景A',
      globalGoal: '目标B',
      globalRules: '规则C',
      boundaries: '边界D',
    });
    expect(text.indexOf('【场景】')).toBeLessThan(text.indexOf('【全局目标】'));
    expect(text.indexOf('【全局目标】')).toBeLessThan(text.indexOf('【游戏规则】'));
    expect(text.indexOf('【游戏规则】')).toBeLessThan(text.indexOf('【剧情边界与禁止事项】'));
  });

  it('空字段不产生空小节', () => {
    const { text } = composeTrpgScenarioRules({ scene: '只有场景' });
    expect(text).toBe('【场景】\n只有场景');
    expect(text).not.toContain('【全局目标】');
  });

  it('没有任何内容时返回空串（不产生空白规则）', () => {
    expect(composeTrpgScenarioRules({}).text).toBe('');
    expect(composeTrpgScenarioRules({ scene: '   ', globalRules: '' }).text).toBe('');
    expect(composeTrpgScenarioRules({ scene: '   ', globalRules: '' }).mergedFields).toEqual([]);
  });
});
