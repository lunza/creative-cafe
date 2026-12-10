/**
 * [2026-10-23] 回归守护：Qwen 模式下外观不得写进提示词，物种由参考图决定。
 *
 * 演进背景（三轮）：
 *  1. 裸体声明写「解剖结构完整呈现」→ 该措辞在 Qwen 语义里指向人体，
 *     把兽人毛皮洗成人类皮肤（头兽人身）。
 *  2. 从特征里推断物种（`inferSpeciesCoat`）再声明毛皮 → 缓解症状，但方向不对：
 *     角色卡文字与角色卡图片**不一定一致**，靠文字推断物种本身就是赌。
 *  3. 【当前】用户实测结论：**不携带角色特征的提示词更好**。
 *     外观完全交给参考图，提示词只声明「以参考图为准」，不再描述任何外观细节。
 *
 * 本文件守护第 3 版的契约，防止有人再把外观塞回提示词。
 */
import { describe, it, expect } from 'vitest';
import { buildQwenAssetPrompt, groupQwenTraits } from '../qwenPromptBuilder';

/** 一组覆盖所有分类的特征（用字典内词汇，便于断言中文翻译） */
const ALL_TRAITS = [
  { text: 'furry', categoryId: 'basic' },
  { text: 'golden_hair', categoryId: 'head' },
  { text: 'athletic', categoryId: 'body' },
  { text: 'black_dress', categoryId: 'top' },
  { text: 'skirt', categoryId: 'bottom' },
  { text: 'lace_bra', categoryId: 'underwear' },
  { text: 'glasses', categoryId: 'accessories' },
  { text: 'standing', categoryId: 'pose' },
  { text: 'forest', categoryId: 'background' },
];

describe('[2026-10-23] Qwen 模式：外观一律交给参考图', () => {
  it('identityFromReference=true → 声明以参考图为准，且不含任何外观描述', () => {
    const p = buildQwenAssetPrompt('illustration', {
      characterName: 'Lynne', traits: ALL_TRAITS, identityFromReference: true,
      appearanceDescription: '红棕色毛发的兽人女性，金色短发',
    });
    // 必须有身份来源声明
    expect(p).toContain('以参考图片中的角色为准');
    // 【核心】外观细节一条都不能出现
    expect(p).not.toContain('兽人形态');
    expect(p).not.toContain('金色的头发');
    expect(p).not.toContain('红棕色毛发的兽人女性');
    expect(p).not.toContain('健壮');
  });

  it('衣物与饰品仍然进入提示词（可穿戴的东西不受参考图影响）', () => {
    const p = buildQwenAssetPrompt('illustration', {
      traits: ALL_TRAITS, identityFromReference: true,
    });
    expect(p).toContain('角色身上穿着与佩戴的物品包括');
    expect(p).toContain('黑色连衣裙');
    // 未知词（字典未覆盖）按原样透传，不静默丢弃
    expect(p).toContain('glasses');
  });

  it('动作与背景由用户决定 → 进入提示词', () => {
    const p = buildQwenAssetPrompt('illustration', {
      traits: ALL_TRAITS, identityFromReference: true,
    });
    expect(p).toContain('角色的动作与姿态是');
    expect(p).toContain('背景是：');
  });

  it('identityFromReference=false（无参考图）→ 退回外观描述，不能什么都不写', () => {
    const p = buildQwenAssetPrompt('illustration', {
      characterName: 'Lynne', traits: ALL_TRAITS, identityFromReference: false,
    });
    expect(p).not.toContain('以参考图片中的角色为准');
    // 无参考图时必须描述外观，否则等于随机画一个人
    expect(p).toContain('兽人形态');
  });

  it('裸体时过滤衣物但保留饰品', () => {
    const p = buildQwenAssetPrompt('illustration', {
      traits: ALL_TRAITS, identityFromReference: true, nude: true,
    });
    expect(p).not.toContain('黑色连衣裙');
    expect(p).not.toContain('裙子');
    expect(p).not.toContain('lace_bra');
    // 饰品在裸体图中保留
    expect(p).toContain('glasses');
  });

  it('裸体声明不再出现「解剖结构」，且明确物种以参考图为准', () => {
    const p = buildQwenAssetPrompt('illustration', {
      traits: ALL_TRAITS, identityFromReference: true, nude: true,
    });
    expect(p).not.toContain('解剖结构');
    expect(p).toContain('不要改成人类皮肤');
    expect(p).toContain('以参考图为准');
  });

  it('三视图忽略用户的动作与背景（必须中性站姿 + 纯白背景）', () => {
    const p = buildQwenAssetPrompt('three-view', { traits: ALL_TRAITS }, 'front');
    expect(p).not.toContain('角色的动作与姿态是');
    expect(p).toContain('纯白色');
  });

  it('表情模式由情绪驱动，不使用用户的「人物表情」特征', () => {
    const p = buildQwenAssetPrompt('expression', {
      traits: [{ text: 'smiling', categoryId: 'expression' }],
      emotionKey: 'admiration',
      identityFromReference: true,
    });
    expect(p).toContain('仰慕');
    // 用户的 expression 分类特征不该再重复注入
    expect(p).not.toContain('角色的神情是');
  });

  it('非表情模式下用户手填的「人物表情」会被采用', () => {
    const p = buildQwenAssetPrompt('illustration', {
      traits: [{ text: 'smiling', categoryId: 'expression' }],
      identityFromReference: true,
      includeEmotion: false,
    });
    expect(p).toContain('角色的神情是');
  });
});

describe('[2026-10-23] groupQwenTraits 分组', () => {
  it('外观类被分到 appearance 组（供无参考图时兜底），而非衣物组', () => {
    const g = groupQwenTraits(ALL_TRAITS);
    expect(g.appearance.length).toBeGreaterThan(0);
    expect(g.clothing.join()).not.toContain('兽人');
    expect(g.appearance.join()).toContain('兽人');
  });

  it('nude=true → clothing 组为空，accessories 保留', () => {
    const g = groupQwenTraits(ALL_TRAITS, true);
    expect(g.clothing).toEqual([]);
    expect(g.accessories.length).toBe(1);
  });

  it('pose / background 各自成组', () => {
    const g = groupQwenTraits(ALL_TRAITS);
    expect(g.pose).toHaveLength(1);
    expect(g.background).toHaveLength(1);
  });

  it('未知/缺失分类归入外观组兜底（不静默丢弃），空 text 被忽略', () => {
    const g = groupQwenTraits([
      { text: '', categoryId: 'top' },
      { text: 'mystery', categoryId: 'no_such_category' },
      { text: 'no category' },
    ]);
    // 未知分类不能丢：否则不带 categoryId 的调用方（如对话模式）会「外观凭空消失」
    expect(g.appearance).toEqual(['mystery', 'no category']);
    expect(g.clothing).toEqual([]);
    expect(g.accessories).toEqual([]);
  });

  it('【关键回归】不带 categoryId 的特征在无参考图时仍会描述外观（对话模式兼容）', () => {
    const p = buildQwenAssetPrompt('general', {
      characterName: '艾琳',
      traits: [{ text: 'silver_hair' }, { text: 'blue_eyes' }],
      identityFromReference: false,
    });
    expect(p).toContain('银色的长发');
    expect(p).toContain('蓝色的眼睛');
  });

  it('不带 categoryId 的特征在有参考图时被忽略（不进提示词，避免与参考图打架）', () => {
    const p = buildQwenAssetPrompt('general', {
      characterName: '艾琳',
      traits: [{ text: 'silver_hair' }, { text: 'blue_eyes' }],
      identityFromReference: true,
    });
    expect(p).not.toContain('银色的长发');
    expect(p).toContain('以参考图片中的角色为准');
  });
});
