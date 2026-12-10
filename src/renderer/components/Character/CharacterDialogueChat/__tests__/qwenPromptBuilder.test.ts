/**
 * [2026-10-23] Qwen-Image 2.1 自然语言提示词构建单元测试。
 *
 * Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75
 *   - Task 1 TR-1.2：引擎判定把未知/旧值归一
 *   - Task 5 TR-5.1/5.2：不同画面类型与情绪产出不同的自然语言描述
 *   - NFR-3：自然语言路径不得复用标签拼装规则（断言输出不含标签特征）
 */
import { describe, it, expect } from 'vitest';
import {
  buildQwenAssetPrompt,
  buildQwenNegativePrompt,
  buildQwenConversationScene,
  humanizeTraitTag,
  humanizeTraitTags,
  describeEmotion,
} from '../qwenPromptBuilder';
import {
  normalizeImageEngine,
  isQwenImageEngine,
  describeImageEngine,
} from '../imageEngine';

describe('imageEngine：引擎判定（Task 4 / NFR-1）', () => {
  it('识别 qwen-image-2.1 与 sdxl', () => {
    expect(normalizeImageEngine('qwen-image-2.1')).toBe('qwen-image-2.1');
    expect(normalizeImageEngine('sdxl')).toBe('sdxl');
    expect(isQwenImageEngine('qwen-image-2.1')).toBe(true);
    expect(isQwenImageEngine('sdxl')).toBe(false);
  });

  it('旧配置值（已移除的 qwen-image / qwen-image-edit）归一为 2.1，未知值归一为 sdxl', () => {
    expect(normalizeImageEngine('qwen-image')).toBe('qwen-image-2.1');
    expect(normalizeImageEngine('qwen-image-edit')).toBe('qwen-image-2.1');
    expect(normalizeImageEngine(undefined)).toBe('sdxl');
    expect(normalizeImageEngine('something-else')).toBe('sdxl');
  });

  it('展示名与引擎一一对应（NFR-4）', () => {
    expect(describeImageEngine('qwen-image-2.1')).toBe('Qwen-Image 2.1');
    expect(describeImageEngine('sdxl')).toBe('SDXL');
  });
});

describe('humanizeTraitTag：标签人类可读化', () => {
  it('丢弃人物数量与画质类标签（不进入外貌描述）', () => {
    expect(humanizeTraitTag('1girl')).toBeNull();
    expect(humanizeTraitTag('solo')).toBeNull();
    expect(humanizeTraitTag('high_quality')).toBeNull();
    expect(humanizeTraitTag('masterpiece')).toBeNull();
  });

  it('词典命中返回中文短语', () => {
    expect(humanizeTraitTag('silver_hair')).toBe('银色的长发');
    expect(humanizeTraitTag('blue_eyes')).toBe('蓝色的眼睛');
  });

  it('剥离 SDXL 权重语法与下划线', () => {
    expect(humanizeTraitTag('(white_dress:1.3)')).toBe('白色连衣裙');
    expect(humanizeTraitTag('(witch_hat:1.2)')).toBe('witch hat');
  });

  it('批量处理去重且保持顺序', () => {
    const out = humanizeTraitTags([
      { text: '1girl' },
      { text: 'silver_hair' },
      { text: 'silver_hair' },
      { text: 'high_quality' },
      { text: 'blue_eyes' },
    ]);
    expect(out).toEqual(['银色的长发', '蓝色的眼睛']);
  });
});

describe('buildQwenAssetPrompt：外观描述优先于标签（AC-10）', () => {
  const desc = '她是一位身材高挑的兽人女性，金色长发束成高马尾，翠绿的眼睛很亮。';

  it('有外观描述时，描述原文进入提示词', () => {
    const p = buildQwenAssetPrompt('illustration', {
      appearanceDescription: desc,
      traits: [{ text: 'golden_hair' }],
    });
    expect(p).toContain('身材高挑的兽人女性');
    expect(p).toContain('金色长发束成高马尾');
  });

  it('描述已覆盖的标签不再重复罗列', () => {
    // golden_hair 会被翻译成「金色的头发」，描述里写的是「金色长发」，核心词不同故会补充；
    // 这里用一个描述完全覆盖的短语验证「不重复」分支
    const p = buildQwenAssetPrompt('illustration', {
      appearanceDescription: '她有着银色的长发。',
      traits: [{ text: 'silver_hair' }],
    });
    expect(p).toContain('她有着银色的长发');
    expect(p).not.toContain('此外，角色还有以下特征');
  });

  it('描述未覆盖的标签作为补充追加，不丢失信息', () => {
    const p = buildQwenAssetPrompt('illustration', {
      appearanceDescription: '她有着银色的长发。',
      traits: [{ text: 'white_dress' }],
    });
    expect(p).toContain('她有着银色的长发');
    expect(p).toContain('此外，角色还有以下特征');
    expect(p).toContain('白色连衣裙');
  });

  it('没有描述时退回标签拼接（向后兼容）', () => {
    const p = buildQwenAssetPrompt('illustration', { traits: [{ text: 'silver_hair' }] });
    expect(p).toContain('银色的长发');
    expect(p).not.toContain('此外，角色还有以下特征');
  });

  it('描述句末自动补句号', () => {
    const p = buildQwenAssetPrompt('general', { appearanceDescription: '一位穿黑袍的法师' });
    expect(p).toContain('一位穿黑袍的法师。');
  });

  it('描述比逐条翻译更连贯：不再出现「外貌特征包括」罗列句', () => {
    const p = buildQwenAssetPrompt('illustration', {
      appearanceDescription: desc,
      traits: [{ text: 'golden_hair' }, { text: 'tall' }],
    });
    expect(p).not.toContain('角色的外貌特征包括');
  });
});

describe('[2026-10-23] 表情场景必须显式约束景别（修复「全身坐姿照 + 模糊」）', () => {
  const traits = [
    { text: 'furry' }, { text: 'anthro' }, { text: 'female' }, { text: 'golden_hair' },
    { text: 'tall' }, { text: 'athletic' }, { text: 'green_eyes' },
  ];

  const exprPrompt = () =>
    buildQwenAssetPrompt('expression', {
      characterName: 'Lynne',
      traits,
      emotionKey: 'admiration',
      includeEmotion: true,
    });

  // [2026-10-23 第四次调整] 用户实测「画风不符 + 手部影响过大」后改为**头肩/胸像**：
  // 面部是画面的唯一重点。仍必须锁住「不许全身 / 不许照搬参考图构图」。
  // [2026-10-24] 用户再纠正：不许写死「不要出现手部/双手不要入镜」——
  // 上半身出现手臂与手是自然的，写死只会给手部加注意力（提到即加权）。
  it('提示词要求头肩/胸像景别，且面部是唯一重点、不写死手部禁令', () => {
    const p = exprPrompt();
    expect(p).toContain('头肩');
    expect(p).toContain('面部');
    expect(p).toContain('头部');
    expect(p).not.toContain('双手不要入镜');
    expect(p).not.toContain('不要出现手部');
  });

  // [2026-10-23 第四次调整] 删除全部手部动作：手部动作会抢走面部细节预算、
  // 甚至遮挡面部，且参考图（全身照）中的手部没有可复现的细节。
  // [2026-10-25] 用户要求：符号不再按情绪写死，统一为「适合某表情的符号，如没有可以不添加」。
  it('提示词不再包含任何手部动作，符号提示统一为通用句式', () => {
    const p = exprPrompt();
    expect(p).not.toContain('双手的动作是');
    expect(p).not.toContain('双手在胸前轻轻交握');
    expect(p).toContain('如没有可以不添加');
    // 逐情绪写死的符号文案必须消失（旧版钦佩专属）
    expect(p).not.toContain('两三颗闪亮的小星形光点与一道柔和光线');
    // 通用列举必须消失（那是早期跑偏的根源）
    expect(p).not.toContain('例如托腮');
    expect(p).not.toContain('怒气符号');
  });

  it('[2026-10-25] 表情名称进入符号提示：适合「钦佩」表情的符号', () => {
    const p = buildQwenAssetPrompt('expression', { emotionKey: 'admiration', emotionLabel: '钦佩' });
    expect(p).toContain('适合「钦佩」表情的符号，如没有可以不添加');
    expect(p).not.toContain('星形光点');
  });

  it('提示词显式排除全身/坐姿/照搬原图构图（否则模型会延续参考图的全身坐姿）', () => {
    const p = exprPrompt();
    expect(p).toContain('不要画成全身像');
    expect(p).toContain('不要出现坐姿或站姿的完整身体');
    expect(p).toContain('不要照搬原图的构图');
  });

  it('表情场景不得复用 general 的场景插画措辞', () => {
    const p = exprPrompt();
    // general 的 intent 是「一张带有角色互动的场景插画」，对表情图是完全错误的语义
    expect(p).not.toContain('场景插画');
    expect(p).not.toContain('构图完整');
  });

  // [2026-10-25] 用户纠正：一般图像不得继承表情图的「半身景别 / 面部是重点」约束。
  it('general 场景不限制景别与表情重点，未给出描述时由 AI 自行设计', () => {
    const p = buildQwenAssetPrompt('general', { characterName: 'X', traits: [] });
    expect(p).not.toContain('半身景别');
    expect(p).not.toContain('面部表情是画面的重点');
    expect(p).toContain('全身、半身或特写均可');
    expect(p).toContain('自行设计');
  });

  it('立绘/三视图的全身景别保持不变（AC-8 回归）', () => {
    const ill = buildQwenAssetPrompt('illustration', { characterName: 'X', traits: [] });
    expect(ill).toContain('全身景别');
    const tv = buildQwenAssetPrompt('three-view', { characterName: 'X', traits: [] }, 'front');
    expect(tv).toContain('全身景别');
  });
});

describe('[2026-10-23] 标签不得原样泄漏进中文句子', () => {
  it('基础/体型/发色标签全部翻译为中文', () => {
    const p = buildQwenAssetPrompt('expression', {
      traits: [
        { text: 'furry' }, { text: 'anthro' }, { text: 'female' },
        { text: 'golden_hair' }, { text: 'tall' }, { text: 'athletic' },
      ],
      emotionKey: 'admiration',
    });
    // 具体泄漏过的几个词，一个都不能再出现在提示词里
    expect(p).not.toContain('anthro');
    expect(p).not.toContain('golden hair');
    expect(p).not.toContain('golden_hair');
    expect(p).not.toContain('female');
    expect(p).not.toContain(' tall');
    expect(p).not.toContain('athletic');
    // 且必须出现中文译法
    expect(p).toContain('兽人');
    expect(p).toContain('女性');
    expect(p).toContain('金色的头发');
    expect(p).toContain('身材高挑');
    expect(p).toContain('体格健壮');
  });

  it('带空格的标签写法也能命中词典（golden hair → 金色的头发）', () => {
    const p = buildQwenAssetPrompt('illustration', { traits: [{ text: 'golden hair' }] });
    expect(p).toContain('金色的头发');
    expect(p).not.toContain('golden hair');
  });

  it('同义标签组只保留一个短语（furry + anthro 不再产出「兽人形态、拟人化的兽人」）', () => {
    const p = buildQwenAssetPrompt('illustration', {
      traits: [{ text: 'furry' }, { text: 'anthro' }],
    });
    expect(p).toContain('兽人');
    // anthro 的中文译法不应同时出现（同义重复）
    expect(p).not.toContain('拟人化的兽人');
  });
});

describe('[2026-10-23] 情绪句语病修复', () => {
  it('不再出现「角色的带着…」这种病句', () => {
    const p = buildQwenAssetPrompt('expression', { emotionKey: 'admiration' });
    expect(p).not.toContain('角色的带着');
    expect(p).toContain('带着仰慕的神情');
  });

  it('以「神情」开头的情绪也不再拼出「角色的神情…」的双重物主', () => {
    const p = buildQwenAssetPrompt('expression', { emotionKey: 'neutral' });
    expect(p).not.toContain('角色的神情');
    expect(p).toContain('神情平静从容');
  });
});

describe('[2026-10-23] 立绘裸体声明（修复「下体没有生成」）', () => {
  it('默认立绘不声明裸露', () => {
    const p = buildQwenAssetPrompt('illustration', { characterName: 'Lynne', traits: [] });
    expect(p).not.toContain('未穿任何衣物');
    expect(p).not.toContain('全身裸露');
  });

  it('nude=true 时显式声明全身裸露且身体结构完整呈现', () => {
    const p = buildQwenAssetPrompt('illustration', {
      characterName: 'Lynne', traits: [], nude: true,
    });
    expect(p).toContain('未穿任何衣物');
    expect(p).toContain('全身裸露');
    // 关键：只写「没穿衣服」不够，必须显式要求下体/胸部清晰完整呈现
    // [2026-10-23] 措辞由「解剖结构完整」改为「清晰完整地呈现」：
    // 原措辞里的「解剖结构」在 Qwen 语义里强烈指向人体，曾把兽人毛皮洗成人类皮肤。
    expect(p).toContain('下体');
    expect(p).toContain('胸部');
    expect(p).toContain('清晰完整地呈现');
    // 显式禁止遮挡与衣物
    expect(p).toContain('不要用头发、手部、阴影或遮挡物盖住身体');
    expect(p).toContain('不要添加衣物');
  });

  it('三视图 nude 变体与立绘复用同一套裸露措辞（避免两处漂移）', () => {
    const ill = buildQwenAssetPrompt('illustration', { traits: [], nude: true });
    const tv = buildQwenAssetPrompt('three-view', { traits: [] }, 'front-nude');
    expect(ill).toContain('清晰完整地呈现');
    expect(tv).toContain('清晰完整地呈现');
    expect(ill).toContain('不要添加衣物');
    expect(tv).toContain('不要添加衣物');
    // [2026-10-23] 两者都必须声明「物种以参考图为准」，
    // 否则裸体声明里的身体描述会按人类先验覆盖参考图的物种（曾把兽人毛皮洗成人类皮肤）
    expect(ill).toContain('以参考图为准');
    expect(tv).toContain('以参考图为准');
    expect(ill).toContain('不要改成人类皮肤');
    expect(tv).toContain('不要改成人类皮肤');
  });

  it('三视图非裸体槽位不带裸露声明（回归）', () => {
    const p = buildQwenAssetPrompt('three-view', { traits: [] }, 'front');
    expect(p).not.toContain('未穿任何衣物');
  });

  it('【关键】expression / general 场景忽略 nude，不会带出裸露声明', () => {
    const expr = buildQwenAssetPrompt('expression', { traits: [], emotionKey: 'joy', nude: true });
    expect(expr).not.toContain('未穿任何衣物');
    expect(expr).not.toContain('下体');
    const gen = buildQwenAssetPrompt('general', { traits: [], nude: true });
    expect(gen).not.toContain('未穿任何衣物');
  });

  it('裸露声明紧跟外貌描述、位于构图之前（身体状态属于主体描述，不该混进景别句）', () => {
    const p = buildQwenAssetPrompt('illustration', {
      characterName: 'Lynne',
      traits: [{ text: 'golden_hair' }],
      nude: true,
    });
    const appearanceIdx = p.indexOf('金色的头发');
    const nudeIdx = p.indexOf('未穿任何衣物');
    const framingIdx = p.indexOf('全身景别');
    expect(appearanceIdx).toBeGreaterThan(-1);
    expect(framingIdx).toBeGreaterThan(-1);
    // 外貌 → 裸露声明 → 构图/背景 的叙述顺序
    expect(nudeIdx).toBeGreaterThan(appearanceIdx);
    expect(framingIdx).toBeGreaterThan(nudeIdx);
  });
});

describe('buildQwenAssetPrompt：自然语言描述', () => {
  it('立绘：输出完整句子且不含标签式逗号串', () => {
    const p = buildQwenAssetPrompt('illustration', {
      characterName: '艾琳',
      traits: [{ text: 'silver_hair' }, { text: 'blue_eyes' }, { text: '1girl' }],
    });
    expect(p).toContain('角色立绘');
    expect(p).toContain('艾琳');
    expect(p).toContain('银色的长发');
    expect(p).toContain('蓝色的眼睛');
    // NFR-3：不应出现标签残留
    expect(p).not.toContain('1girl');
    expect(p).not.toContain('silver_hair');
    expect(p).not.toContain('{traits}');
    // 自然语言：以句号成句
    expect(p).toMatch(/。$/);
  });

  it('不同画面类型产出不同描述（TR-5.2）', () => {
    const a = buildQwenAssetPrompt('illustration', {});
    const b = buildQwenAssetPrompt('three-view', {}, 'side');
    const c = buildQwenAssetPrompt('general', {});
    expect(a).not.toBe(b);
    expect(b).toContain('从侧面观看');
    expect(c).toContain('场景插画');
  });

  it('三视图背景视角与裸体变体都写进描述', () => {
    const nude = buildQwenAssetPrompt('three-view', {}, 'back-nude');
    expect(nude).toContain('从背面观看');
    expect(nude).toContain('未穿任何衣物');
    const clothed = buildQwenAssetPrompt('three-view', {}, 'back');
    expect(clothed).not.toContain('未穿任何衣物');
  });

  it('情绪写入神态句，且不同情绪产出的描述不同（TR-5.1）', () => {
    const joy = buildQwenAssetPrompt('general', { emotionKey: 'joy' });
    const sadness = buildQwenAssetPrompt('general', { emotionKey: 'sadness' });
    expect(joy).toContain('笑容灿烂');
    expect(sadness).toContain('神情悲伤');
    expect(joy).not.toBe(sadness);
  });

  it('includeEmotion=false 时不写神态', () => {
    const p = buildQwenAssetPrompt('illustration', { emotionKey: 'joy', includeEmotion: false });
    expect(p).not.toContain('笑容灿烂');
  });

  it('用户补充描述原样追加在末尾', () => {
    const p = buildQwenAssetPrompt('general', { extraDescription: '雨夜的街口，霓虹灯倒映在积水中' });
    expect(p.endsWith('雨夜的街口，霓虹灯倒映在积水中。')).toBe(true);
  });

  it('未知情绪用自定义标签兜底', () => {
    expect(describeEmotion('custom_abc', '得意')).toBe('得意的神情');
  });
});

/**
 * [2026-10-24] 表情名称回归守护（用户严厉批评的失误）。
 *
 * 用户原话：「你在生成角色表情的提示词里没有添加表情的名称，你都不把生成什么表情
 * 告诉 AI 模型，AI 模型怎么能生成正确呢？」
 * 根因：`describeEmotion` 命中 EMOTION_ZH_PHRASE 时把 label 整个丢弃，
 * 提示词里只剩「带着仰慕的神情，眼神发亮」这类描写，模型没被告知要画哪个表情。
 */
describe('[2026-10-24] 表情名称必须进入提示词', () => {
  it('预置情绪：显式写出中文表情名称，且保留神态描写', () => {
    const p = buildQwenAssetPrompt('expression', { emotionKey: 'admiration', emotionLabel: '钦佩' });
    expect(p).toContain('表情是「钦佩」');
    // 名称与描写必须共存：只有名称 → 没细节；只有描写 → 没指令
    expect(p).toContain('带着仰慕的神情');
  });

  it('自定义情绪：名称同样出现在提示词里（未收录词条走「{名称}的神情」）', () => {
    const p = buildQwenAssetPrompt('expression', { emotionKey: 'custom_abc', emotionLabel: '得意' });
    expect(p).toContain('得意的神情');
  });

  it('describeEmotion：命中词典时不再丢弃 label', () => {
    expect(describeEmotion('admiration', '钦佩')).toBe(
      '表情是「钦佩」，带着仰慕的神情，眼睛睁大、眼里闪着亮光，眉毛微微上扬，嘴唇微张、嘴角上扬',
    );
    // 未命中词典的兜底行为保持不变
    expect(describeEmotion('custom_abc', '得意')).toBe('得意的神情');
  });
});

describe('buildQwenNegativePrompt：自然语言否定句', () => {
  it('默认输出完整否定句而非标签串', () => {
    const n = buildQwenNegativePrompt();
    expect(n).toContain('不要出现');
    expect(n).toMatch(/。$/);
  });

  it('三视图额外的结构约束被追加', () => {
    const n = buildQwenNegativePrompt('同一个角色的其它角度');
    expect(n).toContain('同一个角色的其它角度');
  });

  it('用户自定义负面描述优先，但仍保留结构约束', () => {
    const n = buildQwenNegativePrompt('多视角', '不要出现血腥画面');
    expect(n.startsWith('不要出现血腥画面')).toBe(true);
    expect(n).toContain('多视角');
  });
});

describe('buildQwenConversationScene：对话情境', () => {
  it('优先使用 LLM 改写结果', () => {
    const s = buildQwenConversationScene({
      conversationContext: '原始对话',
      characterName: '艾琳',
      rewrittenScene: '她靠在窗边，午后阳光从左侧照进来。',
    });
    expect(s).toBe('她靠在窗边，午后阳光从左侧照进来。');
  });

  it('无改写时降级为对话摘录', () => {
    const s = buildQwenConversationScene({ conversationContext: '用户：你在做什么？', characterName: '艾琳' });
    expect(s).toContain('这一幕的情境是');
    expect(s).toContain('你在做什么');
  });

  it('超长上下文按尾部截断', () => {
    const long = 'a'.repeat(600) + 'TAIL';
    const s = buildQwenConversationScene({ conversationContext: long, characterName: '艾琳' }, 100);
    expect(s.length).toBeLessThan(200);
    expect(s).toContain('TAIL');
  });

  it('空上下文返回空串', () => {
    expect(buildQwenConversationScene({ conversationContext: '', characterName: '艾琳' })).toBe('');
  });
});
