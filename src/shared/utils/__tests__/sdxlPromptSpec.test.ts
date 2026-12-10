/**
 * [2026-10-30] SDXL 角色特征提示词锁定规范单测
 *
 * Spec: implement-sdxl-character-consistency-pipeline / Task 4.4
 *
 * 重点覆盖「静默出错也不报」的几处：
 *  - 分桶顺序错误会让身份词沉到 prompt 尾部（底模先验把脸画歪）；
 *  - 权重钳制边界写错会与 IP-Adapter 叠加导致过饱和；
 *  - `{traits}` 占位符删除后残留逗号会污染整条 prompt。
 */
import { describe, it, expect } from 'vitest';
import {
  SDXL_NEGATIVE_BASELINE,
  applyConsistencyToPrompt,
  buildConsistencyTraitTags,
  classifyTrait,
  orderTraitsForConsistency,
  resolveTraitWeightCap,
  type ConsistencyTraitInput,
} from '../sdxlPromptSpec';

describe('classifyTrait', () => {
  it('识别中英文身份词（含兽人 / 数量词）', () => {
    expect(classifyTrait('dog girl')).toBe('identity');
    expect(classifyTrait('兽人')).toBe('identity');
    expect(classifyTrait('1girl, solo')).toBe('identity');
  });

  it('识别面部 / 瞳色词', () => {
    expect(classifyTrait('blue eyes')).toBe('face');
    expect(classifyTrait('瞳色')).toBe('face');
    expect(classifyTrait('细长吻部')).toBe('face');
  });

  it('识别发型 / 兽耳', () => {
    expect(classifyTrait('silver hair')).toBe('hair');
    expect(classifyTrait('兽耳')).toBe('hair');
  });

  it('识别服饰 / 体态 / 表情 / 镜头 / 质量词', () => {
    expect(classifyTrait('白色裙子')).toBe('outfit');
    expect(classifyTrait('school uniform')).toBe('outfit');
    expect(classifyTrait('尾巴')).toBe('body');
    expect(classifyTrait('tail')).toBe('body');
    expect(classifyTrait('smile')).toBe('expression');
    expect(classifyTrait('皱眉')).toBe('expression');
    expect(classifyTrait('full body')).toBe('camera');
    expect(classifyTrait('from above')).toBe('camera');
    expect(classifyTrait('masterpiece')).toBe('quality');
  });

  it('无法识别时默认 identity（身份词优先在前）', () => {
    expect(classifyTrait('mysterious aura')).toBe('identity');
    expect(classifyTrait('   ')).toBe('identity');
  });
});

describe('orderTraitsForConsistency', () => {
  const input: ConsistencyTraitInput[] = [
    { text: 'best quality' },
    { text: 'smile', weight: 1.2 },
    { text: 'dog girl' },
    { text: 'blue eyes', weight: 1.3 },
    { text: 'Blue Eyes', weight: 0.8 },
    { text: 'silver hair' },
    { text: 'white shirt' },
    { text: 'black skirt' },
  ];

  it('按 identity→face→hair→outfit→…→quality 稳定排序，同桶保持输入顺序', () => {
    const ordered = orderTraitsForConsistency(input);
    expect(ordered.map((t) => t.text)).toEqual([
      'dog girl',
      'blue eyes',
      'silver hair',
      'white shirt',
      'black skirt',
      'smile',
      'best quality',
    ]);
  });

  it('大小写不敏感去重并保留首个权重；不修改原数组', () => {
    const ordered = orderTraitsForConsistency(input);
    const faceTrait = ordered.find((t) => t.text === 'blue eyes');
    expect(faceTrait?.weight).toBe(1.3);
    expect(ordered.some((t) => t.text === 'Blue Eyes')).toBe(false);

    // 原数组零改动
    expect(input).toHaveLength(8);
    expect(input[0].text).toBe('best quality');
    expect(input).toContainEqual({ text: 'Blue Eyes', weight: 0.8 });
  });
});

describe('resolveTraitWeightCap', () => {
  it('IPA 生效 → 1.3', () => {
    expect(resolveTraitWeightCap({ ipAdapterActive: true })).toBe(1.3);
    expect(resolveTraitWeightCap({ ipAdapterActive: true, ipAdapterWeight: 0.5 })).toBe(1.3);
  });

  it('IPA 失效（降级路径）→ 1.5', () => {
    expect(resolveTraitWeightCap({ ipAdapterActive: false })).toBe(1.5);
  });
});

describe('buildConsistencyTraitTags', () => {
  it('核心特征无权重时默认 1.15，质量词保持裸词', () => {
    expect(
      buildConsistencyTraitTags(
        [{ text: 'dog girl' }, { text: 'masterpiece' }],
        { ipAdapterActive: true }
      )
    ).toBe('(dog girl:1.15), masterpiece');
  });

  it('显式 1.0 不加括号', () => {
    expect(
      buildConsistencyTraitTags([{ text: 'clothes', weight: 1 }], {
        ipAdapterActive: true,
      })
    ).toBe('clothes');
  });

  it('显式权重超上限时钳到 cap（1.3 / 1.5）', () => {
    expect(
      buildConsistencyTraitTags([{ text: 'dog girl', weight: 1.4 }], {
        ipAdapterActive: true,
      })
    ).toBe('(dog girl:1.3)');
    expect(
      buildConsistencyTraitTags([{ text: 'dog girl', weight: 1.4 }], {
        ipAdapterActive: false,
      })
    ).toBe('(dog girl:1.4)');
  });

  it('显式权重低于下限时钳到 0.1', () => {
    expect(
      buildConsistencyTraitTags([{ text: 'smile', weight: 0.05 }], {
        ipAdapterActive: true,
      })
    ).toBe('(smile:0.1)');
  });

  it('权重保留两位小数且冒号两侧无空格', () => {
    const tag = buildConsistencyTraitTags([{ text: 'dog girl', weight: 1.25 }], {
      ipAdapterActive: false,
    });
    expect(tag).toBe('(dog girl:1.25)');
    expect(tag).not.toContain(' : ');
  });

  it('非核心桶无权重时不加权', () => {
    expect(
      buildConsistencyTraitTags([{ text: 'from above' }], { ipAdapterActive: true })
    ).toBe('from above');
  });

  it('文本已含括号时原样保留、不二次包裹', () => {
    expect(
      buildConsistencyTraitTags([{ text: 'white fur (fluffy)' }], {
        ipAdapterActive: true,
      })
    ).toBe('white fur (fluffy)');
  });
});

describe('applyConsistencyToPrompt', () => {
  const opts = { ipAdapterActive: true };

  it('含 {traits} → 原位替换', () => {
    const result = applyConsistencyToPrompt(
      'masterpiece, {traits}, best quality',
      [{ text: 'dog girl' }, { text: 'blue eyes' }],
      opts
    );
    expect(result).toBe(
      'masterpiece, (dog girl:1.15), (blue eyes:1.15), best quality'
    );
  });

  it('不含 {traits} → 从开头前插，prompt 其余内容逐字不变', () => {
    const prompt = 'cinematic lighting, solo';
    const result = applyConsistencyToPrompt(prompt, [{ text: 'dog girl' }], opts);
    expect(result).toBe('(dog girl:1.15), cinematic lighting, solo');
    expect(result.endsWith(prompt)).toBe(true);
  });

  it('空 traits + 占位符 → 删占位符并清理多余逗号', () => {
    expect(
      applyConsistencyToPrompt('masterpiece, {traits}, best quality', [], opts)
    ).toBe('masterpiece, best quality');
    expect(applyConsistencyToPrompt('{traits}, best quality', [], opts)).toBe(
      'best quality'
    );
  });

  it('空 traits 且无占位符 → prompt 原样返回', () => {
    const prompt = 'cinematic lighting, solo';
    expect(applyConsistencyToPrompt(prompt, [], opts)).toBe(prompt);
  });
});

describe('SDXL_NEGATIVE_BASELINE', () => {
  it('覆盖低质量 / 畸形 / 多人物 / 文字水印，且逗号分隔项无空值', () => {
    const items = SDXL_NEGATIVE_BASELINE.split(',').map((s) => s.trim());
    expect(SDXL_NEGATIVE_BASELINE).toContain('lowres');
    expect(SDXL_NEGATIVE_BASELINE).toContain('bad anatomy');
    expect(SDXL_NEGATIVE_BASELINE).toContain('watermark');
    expect(SDXL_NEGATIVE_BASELINE).toContain('multiple girls');
    expect(SDXL_NEGATIVE_BASELINE).toContain('多人物');
    expect(items.every((item) => item.length > 0)).toBe(true);
  });
});
