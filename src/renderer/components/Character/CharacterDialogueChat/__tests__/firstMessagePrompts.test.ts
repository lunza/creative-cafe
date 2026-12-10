/**
 * [2026-10-25] 角色卡初始消息为空时自动生成开场白的纯逻辑测试。
 *
 * 覆盖：
 *  - shouldGenerateFirstMessage：空 / 空白 / 有内容
 *  - buildFirstMessagePrompt：角色卡字段与人设字段入参、通用人设、关系基调
 *  - sanitizeGeneratedFirstMessage：思考标签 / 代码围栏 / 角色名前缀 / 占位符替换 / 空结果
 */
import { describe, it, expect } from 'vitest';
import {
  shouldGenerateFirstMessage,
  buildFirstMessagePrompt,
  sanitizeGeneratedFirstMessage,
} from '../firstMessagePrompts';

describe('shouldGenerateFirstMessage', () => {
  it('空字符串 / 未定义 / 纯空白都视为没有初始消息', () => {
    expect(shouldGenerateFirstMessage(undefined)).toBe(true);
    expect(shouldGenerateFirstMessage('')).toBe(true);
    expect(shouldGenerateFirstMessage('   \n\t ')).toBe(true);
  });

  it('有实际内容时不需要自动生成', () => {
    expect(shouldGenerateFirstMessage('你好，旅行者。')).toBe(false);
  });
});

describe('buildFirstMessagePrompt', () => {
  const character = {
    name: 'Lynne',
    description: '银发少女，经营着一家咖啡厅。',
    personality: '懒散、爱开玩笑、总是半闭着眼。',
    scenario: '深夜的咖啡厅，只剩你们两个人。',
    mesExample: '{{user}}: 你好\n{{char}}: *她抬了抬眼* "随便坐吧。"',
    tags: ['银发', '咖啡厅'],
  };

  it('角色卡内容进入提示词：示例对话全部放入 system，其余字段留在 user', () => {
    const { system, user } = buildFirstMessagePrompt({ character });
    expect(system).toContain('Lynne');
    expect(user).toContain('角色名称：Lynne');
    expect(user).toContain('银发少女，经营着一家咖啡厅。');
    expect(user).toContain('懒散、爱开玩笑、总是半闭着眼。');
    expect(user).toContain('深夜的咖啡厅，只剩你们两个人。');
    // [2026-10-26] 用户要求：示例消息仅作参考，完整示例全部放进 system
    expect(system).toContain('<example_dialogue>');
    expect(system).toContain('随便坐吧。');
    expect(user).not.toContain('示例对话');
    expect(user).toContain('银发、咖啡厅');
  });

  it('非通用人设：人设名称与设定进入提示词，并声明称呼方式', () => {
    const { user } = buildFirstMessagePrompt({
      character,
      persona: { name: '小林', description: '误入咖啡厅的上班族。' },
    });
    expect(user).toContain('人设名称：小林');
    expect(user).toContain('误入咖啡厅的上班族。');
    expect(user).toContain('请使用人设名称「小林」');
    expect(user).not.toContain('通用人设');
  });

  it('通用人设（null / isGeneric）：使用 {{user}} 语义，不编造固定身份', () => {
    const nullPersona = buildFirstMessagePrompt({ character, persona: null });
    expect(nullPersona.user).toContain('通用人设');
    expect(nullPersona.user).toContain('{{user}}');

    const genericPersona = buildFirstMessagePrompt({
      character,
      persona: { name: '通用', description: '不应出现', isGeneric: true },
    });
    expect(genericPersona.user).toContain('通用人设');
    expect(genericPersona.user).not.toContain('不应出现');
  });

  it('关系基调进入提示词：冲突 / 契合 / 中性各不相同', () => {
    const conflict = buildFirstMessagePrompt({ character, personaMatchKind: 'conflict' }).user;
    const compatible = buildFirstMessagePrompt({ character, personaMatchKind: 'compatible' }).user;
    const neutral = buildFirstMessagePrompt({ character, personaMatchKind: 'neutral' }).user;
    expect(conflict).toContain('冲突');
    expect(compatible).toContain('契合');
    expect(neutral).toContain('中性');
  });

  it('system 提示词约束「只输出消息本身」与格式要求', () => {
    const { system } = buildFirstMessagePrompt({ character });
    expect(system).toContain('只输出这条开场白本身');
    expect(system).toContain('星号');
    expect(system).toContain('双引号');
    expect(system).toContain('不要替用户说话');
  });

  // [2026-10-25] 用户实测开场白仅 150 字（贴旧下限 100 字），不符合「详细情景」诉求：
  // 篇幅上调为 400-700 字，并要求环境 / 角色状态 / 互动契机三要素。
  it('[2026-10-25] 开场白篇幅 400-700 字 + 详细情景三要素', () => {
    const { system, user } = buildFirstMessagePrompt({ character });
    expect(system).toContain('400 到 700 个汉字');
    expect(system).not.toContain('100 到 260');
    expect(system).toContain('具体的场景与环境细节');
    expect(system).toContain('角色当下的状态与正在做的事');
    expect(system).toContain('能让用户自然接话的互动契机');
    // 「第一句话」会诱导模型只写一句，改为「第一条消息」
    expect(user).toContain('第一条消息（开场白）');
    expect(user).not.toContain('第一句话');
  });

  // [2026-10-26] 同一角色连续 13 次开场白几乎逐句重合（回家开门 → 瘫沙发 → 拍拍空位 → 抱抱），
  // 因为画像样本只展示一个情景。提示词必须显式禁止复用样本场景与句式。
  it('[2026-10-26] 示例仅作参考：禁止复用示例场景/句式，情景由 AI 自由选择', () => {
    const { system } = buildFirstMessagePrompt({ character });
    expect(system).toContain('仅作为角色说话方式与行为习惯的参考');
    expect(system).toContain('听到开门声');
    expect(system).toContain('由你自由选择一个与示例不同的合理情境');
    // 不再向模型投喂 2 轮摘录（摘录会把单一情景固化成模板）
    expect(system).not.toContain('<sample_dialogue>');
  });

  // [2026-10-25] 开场白生成与对话轮次共用「示例对话画像」约束：
  // 有示例时画像块必须位于 system 最前部（primacy 位），规则 3 改为强制严格遵循；
  // 无示例时保持旧措辞、不出现画像块（行为与改造前一致）。
  it('有示例对话时注入最高优先级画像块，且位于写作规则之前', () => {
    const { system } = buildFirstMessagePrompt({ character });
    expect(system).toContain('<character_voice_profile priority="highest"');
    expect(system.indexOf('<character_voice_profile')).toBeLessThan(
      system.indexOf('必须遵守的写作规则'),
    );
    expect(system).toContain('语言与行为参考上方 <character_voice_profile>');
  });

  it('无示例对话时不注入画像块，规则 3 沿用旧措辞', () => {
    const { system } = buildFirstMessagePrompt({
      character: { name: 'Lynne', description: '银发少女。' },
    });
    expect(system).not.toContain('<character_voice_profile');
    expect(system).toContain('内容必须贴合角色卡中的身份、性格、场景与说话风格');
  });

  it('示例对话在 system 内全量注入，并标注为风格/行为参考', () => {
    const { system } = buildFirstMessagePrompt({ character });
    expect(system).toContain('<example_dialogue>');
    expect(system).toContain('仅作为角色说话方式与行为习惯的参考');
    expect(system).toContain('不要照抄其中的具体场景、情节与台词');
  });

  // [2026-10-25 修复] v2/v3 角色卡的 mes_example 是字符串数组（CharacterInfo 静态类型却声明为
  // string，运行时原样透传数组）。最初版本直接 `.trim()` → TypeError 冲出 try，
  // 导致「选完人设后既没有开场白也没有报错」。此处锁定数组入参必须正常拼接。
  it('mes_example 为字符串数组时正常拼接，不抛异常', () => {
    const { system } = buildFirstMessagePrompt({
      character: {
        name: 'Lynne',
        mesExample: ['<example>\n情景一：Genny带同学回家做客', 'Lynne: "那我什么都不说怎样？"'],
      },
    });
    // [2026-10-26] 示例已移入 system 的 <example_dialogue>
    expect(system).toContain('<example_dialogue>');
    expect(system).toContain('Genny带同学回家做客');
    expect(system).toContain('那我什么都不说怎样？');
  });

  it('字段类型异常（对象 / 数字）时降级为空，不抛异常', () => {
    expect(() => buildFirstMessagePrompt({
      character: {
        name: 'Lynne',
        // 模拟脏数据：类型声明之外的值
        description: { text: '对象' } as unknown as string,
        personality: 123 as unknown as string,
        mesExample: ['', 42 as unknown as string, '有效示例'],
      },
    })).not.toThrow();
    const { system } = buildFirstMessagePrompt({
      character: {
        name: 'Lynne',
        description: { text: '对象' } as unknown as string,
        mesExample: ['', 42 as unknown as string, '有效示例'],
      },
    });
    expect(system).toContain('有效示例');
  });
});

describe('sanitizeGeneratedFirstMessage', () => {
  it('剥离思考标签与整体 code fence', () => {
    const raw = '<think>先想想怎么写。</think>\n```\n*她抬眼看你* "你终于来了。"\n```';
    expect(sanitizeGeneratedFirstMessage(raw, { characterName: 'Lynne' }))
      .toBe('*她抬眼看你* "你终于来了。"');
  });

  it('剥离模型自行添加的角色名前缀', () => {
    expect(sanitizeGeneratedFirstMessage('Lynne：*她抬眼看你* "你来了。"', { characterName: 'Lynne' }))
      .toBe('*她抬眼看你* "你来了。"');
    expect(sanitizeGeneratedFirstMessage('{{char}}: *她抬眼看你* "你来了。"', { characterName: 'Lynne' }))
      .toBe('*她抬眼看你* "你来了。"');
    expect(sanitizeGeneratedFirstMessage('assistant: *她抬眼看你* "你来了。"'))
      .toBe('*她抬眼看你* "你来了。"');
  });

  it('替换 {{char}} / {{user}} 占位符', () => {
    const raw = '*{{char}}看向{{user}}* "欢迎光临，{{user}}。"';
    expect(sanitizeGeneratedFirstMessage(raw, { characterName: 'Lynne', userName: '小林' }))
      .toBe('*Lynne看向小林* "欢迎光临，小林。"');
  });

  it('没有用户人设名时保留 {{user}}（交给对话渲染层替换）', () => {
    expect(sanitizeGeneratedFirstMessage('*她看向{{user}}*', { characterName: 'Lynne' }))
      .toBe('*她看向{{user}}*');
  });

  it('压缩多余空行并 trim', () => {
    expect(sanitizeGeneratedFirstMessage('\n\n*她抬眼看你*\n\n\n\n"你来了。"\n\n'))
      .toBe('*她抬眼看你*\n\n"你来了。"');
  });

  it('空内容 / 仅思考标签 / 单字符返回空串（调用方不应写入消息）', () => {
    expect(sanitizeGeneratedFirstMessage('')).toBe('');
    expect(sanitizeGeneratedFirstMessage('<think>只有思考</think>')).toBe('');
    expect(sanitizeGeneratedFirstMessage('。')).toBe('');
  });
});
