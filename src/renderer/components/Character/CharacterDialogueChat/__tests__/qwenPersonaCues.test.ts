/**
 * [2026-10-24] 角色「个性 / 气质」提取与注入的回归守护。
 *
 * 背景（两轮用户报障）：
 *  1. [2026-10-23] Lynne 角色卡写明「性格：懒散」「总是半闭着眼睛仿佛没睡醒」，
 *     但生成的表情完全没有体现 —— 性格字段从未进入提示词数据流；
 *  2. [2026-10-24] 初版提取器的关键词是照着 Lynne 挑选的（半闭/懒/慵），
 *     用户切换角色卡后完全失效，且只有表情模式注入。
 *
 * 本文件守护：
 *  1. Lynne（慵懒系）与任意角色卡（傲娇/毒舌/元气…）都能抽到线索；
 *  2. 「性格：」显式字段优先于普通描述句；
 *  3. 露骨词段级丢弃；爱好/身世类短语不做兜底；
 *  4. 输出长度 ≤ 90 字；
 *  5. 空数据返回空串，且空串时提示词不产生空壳句；
 *  6. 个性是提示词的**最后一句**，且在四种图片模式下都注入（措辞按场景不同）。
 */
import { describe, it, expect } from 'vitest';
import { extractPersonaCues, PERSONA_MAX_CHARS } from '../qwenPersonaCues';
import { buildQwenAssetPrompt } from '../qwenPromptBuilder';

describe('[2026-10-24] 从角色卡提取个性线索', () => {
  it('Lynne（慵懒系）：能提取到「懒散 / 半闭」，并压缩到 90 字以内', () => {
    const personality = '懒散、总是半闭着眼睛仿佛没睡醒';
    const description = [
      'Lynne 是一位住在森林里的兽人少女。',
      '性格：懒散而漫不经心，对大多数事情提不起兴趣。',
      '她总是半闭着眼睛仿佛没睡醒，说话慢吞吞的。',
    ].join('\n');

    const clause = extractPersonaCues(personality, description);
    expect(clause).toContain('懒');
    expect(clause).toContain('半闭');
    expect(clause.length).toBeLessThanOrEqual(PERSONA_MAX_CHARS);
  });

  it('换角色卡（傲娇 / 毒舌）同样能抽到线索', () => {
    const clause = extractPersonaCues('傲娇、毒舌，但其实很在意同伴', '');
    expect(clause).toContain('傲娇');
    expect(clause).toContain('毒舌');
  });

  it('换角色卡（元气 / 急躁）在描述正文里也能抽到', () => {
    const description = '性格：元气满满，做事积极。\n遇到麻烦时有点急躁，但从不会放弃。';
    const clause = extractPersonaCues('', description);
    expect(clause).toContain('元气');
    expect(clause).toContain('急躁');
  });

  it('换角色卡（Ceroba 表格型描述）：短性格字段兜底，且不夹带成人内容', () => {
    // 摘自 main_ceroba-ketsukane-... 的真实 personality 字段（description 是超长表格 + 成人设定）
    const personality = '清冷寡言，坚韧务实，言语犀利，贤妻良母，长姐如母';
    const clause = extractPersonaCues(personality, '');
    expect(clause).toContain('寡言');
    expect(clause.length).toBeLessThanOrEqual(PERSONA_MAX_CHARS);
  });

  it('换角色卡（Judy 英文原作卡，personality 为空）：从描述正文抽到乐观 / 独立', () => {
    const description = 'Judy Hopps极其乐观且独立，心地善良，真心希望让世界变得更美好。'
      + '在说话方面，Judy反应敏捷且自信。';
    const clause = extractPersonaCues('', description);
    expect(clause).toContain('乐观');
    expect(clause).toContain('独立');
  });

  it('「性格：」显式字段优先于普通描述句', () => {
    const description = '她喜欢在阳光下打盹。\n性格：冷淡而慵懒。\n她的眼睛总是半闭着。';
    const clause = extractPersonaCues('', description);
    // 第一条应是显式性格行（作者对性格的直接定义）
    expect(clause.split('，')[0]).toContain('冷淡而慵懒');
  });

  it('不过滤成人词：角色卡原词照常进入线索（用户 2026-10-24 要求）', () => {
    const clause = extractPersonaCues('', '性格：极度色情的眼神。\n她的眼睛总是半闭着。');
    expect(clause).toContain('色情');
    expect(clause).toContain('半闭');
  });

  it('Lynne 真实角色卡：成人词原样保留，长相词仍不进入线索', () => {
    // 摘自 main_lynne-dafad4ca_spec_v2.png 的真实字段
    const personality =
      '聪明，行事随性，极度性开放且毫无羞耻心。典型的暴露癖、气味癖与尿液痴迷。'
      + '对弟弟Genny具有强烈的侵略性和占有欲。';
    const description = [
      '性格：聪明，大大咧咧，懒散，随性，喜欢双关，让人捉摸不透，性开放态度，爱弟弟，暴露癖，气味癖，粪尿癖',
      '外观：翠绿色大眼睛，总是半闭着眼睛仿佛没睡醒的样子（其实很精神），猫一样的黑色宽鼻头',
      '爱好：咖啡杯不离手，电子游戏、摇滚乐、喝酒',
    ].join('\n');

    const clause = extractPersonaCues(personality, description);
    expect(clause).toContain('懒散');
    expect(clause).toContain('半闭');
    expect(clause.length).toBeLessThanOrEqual(PERSONA_MAX_CHARS);
    // 「外观：」行不整行收录；长相细节只在命中神态关键词时按片段进入
    expect(clause).not.toContain('翠绿色');
    expect(clause).not.toContain('黑色宽鼻头');
  });

  it('超长个性被截断到 90 字以内', () => {
    const long = '性格：'.concat('懒散地半闭着眼睛'.repeat(30));
    const clause = extractPersonaCues('', long);
    expect(clause.length).toBeLessThanOrEqual(PERSONA_MAX_CHARS);
    expect(clause.endsWith('…')).toBe(true);
  });

  it('兜底：不含关键词但确实是性格短语的 personality 原文被采用', () => {
    // 「外冷内热」不在关键词表里，但它是性格；初版会漏掉这类角色卡
    expect(extractPersonaCues('外冷内热', '')).toBe('外冷内热');
  });

  it('兜底不把爱好 / 身世当个性（避免污染画面）', () => {
    expect(extractPersonaCues(undefined, undefined)).toBe('');
    expect(extractPersonaCues('', '')).toBe('');
    expect(extractPersonaCues('喜欢做饭和打扫', '住在森林里')).toBe('');
  });
});

describe('[2026-10-24] 个性在提示词中的位置与覆盖范围', () => {
  const persona = '懒散、总是半闭着眼睛仿佛没睡醒';

  it('表情提示词以个性结尾（近因效应），但气质只定浓度、不得压平情绪', () => {
    const p = buildQwenAssetPrompt('expression', {
      characterName: 'Lynne',
      traits: [],
      emotionKey: 'embarrassment',
      includeEmotion: true,
      personaClause: persona,
    });
    expect(p).toContain('角色的神态基调始终是');
    expect(p).toContain(persona);
    // [2026-10-24] 用户实测 31 张表情「几乎是同一张脸」后改写：
    // 旧句「不要夸张地睁大眼睛、不要做出与这一基调不符的表情」已删除。
    expect(p).not.toContain('不要夸张地睁大眼睛');
    expect(p).toContain('不得削平当前情绪必须有的面部动作');
    expect(p.endsWith('不要因为气质慵懒就把所有情绪都画成同一种半闭眼、闭着嘴的神态。')).toBe(true);
  });

  it('个性位于用户补充描述之后（真正压轴）', () => {
    const p = buildQwenAssetPrompt('expression', {
      characterName: 'Lynne',
      traits: [],
      emotionKey: 'joy',
      includeEmotion: true,
      extraDescription: '手里拿着一杯咖啡',
      personaClause: persona,
    });
    expect(p.indexOf(persona)).toBeGreaterThan(p.indexOf('手里拿着一杯咖啡'));
  });

  it('立绘 / 一般图像同样注入个性（换角色卡自动生效）', () => {
    for (const mode of ['illustration', 'general'] as const) {
      const p = buildQwenAssetPrompt(mode, {
        characterName: 'Lynne',
        traits: [],
        includeEmotion: false,
        personaClause: persona,
      });
      expect(p).toContain(persona);
      expect(p).toContain('整体气质始终是');
    }
  });

  it('三视图注入个性，但要求面部表情保持中性（避免污染后续参考）', () => {
    const p = buildQwenAssetPrompt('three-view', {
      characterName: 'Lynne',
      traits: [],
      includeEmotion: false,
      personaClause: persona,
    });
    expect(p).toContain(persona);
    expect(p).toContain('三视图中的面部表情保持平静中性');
  });

  it('个性为空时不产生空壳句（四种模式一致）', () => {
    for (const mode of ['expression', 'illustration', 'general', 'three-view'] as const) {
      const p = buildQwenAssetPrompt(mode, {
        characterName: 'Lynne',
        traits: [],
        emotionKey: 'joy',
        includeEmotion: mode === 'expression',
        personaClause: '',
      });
      expect(p).not.toContain('神态基调');
      expect(p).not.toContain('整体气质始终是');
    }
  });
});
