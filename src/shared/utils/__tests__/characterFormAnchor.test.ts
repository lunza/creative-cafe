/**
 * [2026-10-24] 角色形态 / 画风锚点纯函数单测
 *
 * Spec: fix-qwen-nonhuman-face-and-style-drift
 *
 * 覆盖的是「AI 返回值容错」与「提示词文案生成」这两处最容易静默出错的地方：
 *  - 解析失败必须返回 null（让上层降级），而不是产出半截对象；
 *  - 人类角色绝不能注入形态句（否则会误伤所有普通角色）；
 *  - 画风句必须包含**分析出的实际画法**，不能退回写死的通用套话。
 */
import { describe, it, expect } from 'vitest';
import {
  parseFormAnchor,
  parseStyleAnchor,
  buildFormAnchorClause,
  buildStyleClause,
  mergeAnchorsIntoPrompt,
} from '../characterFormAnchor';

describe('parseFormAnchor', () => {
  it('解析嵌套 form 对象（分析 + 画风同一次返回）', () => {
    const anchor = parseFormAnchor(JSON.stringify({
      form: { nonHuman: true, species: '犬科兽人', anchors: ['兽耳', '细长吻部'] },
      style: { styleName: '赛璐璐' },
    }));
    expect(anchor).toEqual({ nonHuman: true, species: '犬科兽人', anchors: ['兽耳', '细长吻部'] });
  });

  it('兼容只有形态字段的旧结构，以及 "true" 字符串', () => {
    const anchor = parseFormAnchor('```json\n{"nonHuman":"true","species":"猫科兽人","anchors":["猫耳"]}\n```');
    expect(anchor?.nonHuman).toBe(true);
    expect(anchor?.species).toBe('猫科兽人');
  });

  it('人类角色正常返回 nonHuman=false', () => {
    expect(parseFormAnchor('{"form":{"nonHuman":false,"species":"","anchors":[]}}'))
      .toEqual({ nonHuman: false, species: '', anchors: [] });
  });

  it('非人类但没有任何结构信息 → 视为无效（避免注入空话）', () => {
    expect(parseFormAnchor('{"form":{"nonHuman":true,"species":"","anchors":[]}}')).toBeNull();
  });

  it('无法解析 / 缺 nonHuman → null', () => {
    expect(parseFormAnchor('抱歉，我无法分析')).toBeNull();
    expect(parseFormAnchor('{"form":{"species":"犬科"}}')).toBeNull();
  });

  it('锚点去重、截断、条数上限', () => {
    const long = '超长结构描述'.repeat(20);
    const anchor = parseFormAnchor(JSON.stringify({
      form: { nonHuman: true, species: '兽人', anchors: ['兽耳', '兽耳', long, ...Array(10).fill('尾巴')] },
    }));
    expect(anchor?.anchors[0]).toBe('兽耳');
    expect(anchor?.anchors.filter((a) => a === '兽耳')).toHaveLength(1);
    expect(anchor!.anchors[1]!.length).toBeLessThanOrEqual(41);
    expect(anchor!.anchors.length).toBeLessThanOrEqual(8);
  });
});

describe('parseStyleAnchor', () => {
  it('两项以上有效字段即接受', () => {
    const style = parseStyleAnchor(JSON.stringify({
      style: {
        styleName: '日系赛璐璐动漫插画',
        linework: '细而清晰的深色线稿，轮廓闭合',
        coloring: '',
        shading: '',
        eyesAndHair: '',
        palette: '',
      },
    }));
    expect(style?.styleName).toBe('日系赛璐璐动漫插画');
    expect(style?.linework).toContain('线稿');
  });

  it('只有一个字段 / 没有 style 对象 → null（回退通用画风句）', () => {
    expect(parseStyleAnchor('{"style":{"styleName":"赛璐璐"}}')).toBeNull();
    expect(parseStyleAnchor('{"form":{"nonHuman":false}}')).toBeNull();
    expect(parseStyleAnchor('not json')).toBeNull();
  });

  // [2026-10-24] 背景处理字段：用户实测生成图背景明度与参考图相反，必须能解析出来
  it('解析 background 字段并计入有效字段数', () => {
    const style = parseStyleAnchor(JSON.stringify({
      style: {
        styleName: '厚涂半写实',
        background: '深灰紫色纯色背景，无虚化、无环境光',
      },
    }));
    expect(style?.background).toBe('深灰紫色纯色背景，无虚化、无环境光');
  });
});

describe('buildFormAnchorClause', () => {
  it('人类角色不注入', () => {
    expect(buildFormAnchorClause({ nonHuman: false, species: '', anchors: [] })).toBe('');
    expect(buildFormAnchorClause(null)).toBe('');
  });

  it('非人类角色包含物种与结构，并保留「配色交给参考图」的边界', () => {
    const clause = buildFormAnchorClause({
      nonHuman: true,
      species: '犬科兽人',
      anchors: ['兽耳', '细长吻部', '黑色鼻头'],
    });
    expect(clause).toContain('犬科兽人');
    expect(clause).toContain('细长吻部');
    expect(clause).toContain('不要画成人类的面孔');
    expect(clause).toContain('以参考图片中的角色为准');
  });

  it('没有 species 但有结构也能生成', () => {
    const clause = buildFormAnchorClause({ nonHuman: true, species: '', anchors: ['兽耳'] });
    expect(clause).toContain('不是普通人类');
    expect(clause).toContain('兽耳');
  });
});

describe('buildStyleClause', () => {
  it('按分析出的实际画法生成，不回退写死的通用套话', () => {
    const clause = buildStyleClause({
      styleName: '赛璐璐平涂',
      linework: '中粗深棕线稿',
      coloring: '平涂，硬边色块',
      shading: '单层硬边阴影，无光泽高光',
      eyesAndHair: '瞳孔内硬边高光，头发按大发束分组',
      palette: '偏冷，饱和度中等',
      // [2026-10-24] 背景处理必须进提示词，否则模型自由选择明度（用户实测背景亮暗相反）
      background: '深灰紫色纯色背景，无虚化、无环境光',
    });
    expect(clause).toContain('赛璐璐平涂');
    expect(clause).toContain('中粗深棕线稿');
    expect(clause).toContain('单层硬边阴影');
    expect(clause).toContain('背景处理：深灰紫色纯色背景');
    expect(clause).not.toContain('相同的勾线方式与线条粗细');
  });

  it('有效片段不足两项 → 空串（调用方回退通用画风句）', () => {
    expect(buildStyleClause({ styleName: '赛璐璐', linework: '', coloring: '', shading: '', eyesAndHair: '', palette: '' })).toBe('');
    expect(buildStyleClause(null)).toBe('');
  });
});

describe('mergeAnchorsIntoPrompt（融合失败的降级拼接）', () => {
  it('把锚点追加在原画面描述之后，原文不丢', () => {
    const merged = mergeAnchorsIntoPrompt('一位女性站在窗边', '这个角色是犬科兽人。', '画风：赛璐璐平涂。');
    expect(merged.startsWith('一位女性站在窗边')).toBe(true);
    expect(merged).toContain('犬科兽人');
    expect(merged).toContain('赛璐璐平涂');
  });

  it('已包含的片段不重复追加（幂等）', () => {
    const base = '画面。\n这个角色是犬科兽人。';
    expect(mergeAnchorsIntoPrompt(base, '这个角色是犬科兽人。', '')).toBe(base);
  });

  it('空锚点原样返回，空描述时只返回锚点', () => {
    expect(mergeAnchorsIntoPrompt('画面', '', '')).toBe('画面');
    expect(mergeAnchorsIntoPrompt('', '形态句。', '')).toBe('形态句。');
  });
});
