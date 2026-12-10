/**
 * 示例对话画像单元测试
 *
 * [2026-10-25] Spec: optimize-example-dialogue-character-consistency / Task 1.3
 *
 * 覆盖：标准卡 / 数组卡 / 无标签卡 / 实际角色名 + 全角冒号 / 空字段 / 有效对话不足
 * 断言：画像只在证据充分时输出特征（不凭空编造）、渲染长度上限、注入副本不改原数组
 */

import { describe, it, expect } from 'vitest';
import {
  parseExampleDialogue,
  buildExampleVoiceProfile,
  renderVoiceProfileBlock,
  renderVoiceAnchorCompact,
  appendVoiceAnchorToLastUserMessage,
  classifyUserIntent,
  VOICE_PROFILE_MAX_CHARS,
  VOICE_ANCHOR_MAX_CHARS,
} from '../exampleDialogueProfile';
import { parseMesExample } from '../../promptCore';

const STANDARD_CARD = `<START>
{{user}}: 今天天气不错，出去走走吗？
{{char}}: *她抬起头，眼神淡淡地扫过来，嘴角带着一点讥诮。*
哼，你还真闲。想去就自己去，别来烦我。
<START>
{{user}}: 你到底在想什么？
{{char}}: *她沉默了片刻，垂下眼。*
……与你无关。
哼，反正你也不会懂。`;

describe('parseExampleDialogue', () => {
  it('解析标准卡（<START> + {{user}}/{{char}}）为轮次', () => {
    const turns = parseExampleDialogue(STANDARD_CARD, '阿岚', 'User');
    expect(turns).toHaveLength(2);
    expect(turns[0].user).toContain('今天天气不错');
    expect(turns[0].char).toContain('哼，你还真闲');
    expect(turns[1].user).toContain('你到底在想什么');
  });

  it('支持数组字段（多段示例）', () => {
    const turns = parseExampleDialogue(
      ['{{user}}: 你好\n{{char}}: 你好呀。', '{{user}}: 再见\n{{char}}: 嗯。'],
      '阿岚',
      'User'
    );
    expect(turns).toHaveLength(2);
    expect(turns[1].char).toBe('嗯。');
  });

  it('无标签叙述行归属角色，续行不丢内容', () => {
    const turns = parseExampleDialogue('*她笑了笑，把杯子推过来。*\n今天过得怎么样？', '阿岚');
    expect(turns).toHaveLength(1);
    expect(turns[0].char).toContain('把杯子推过来');
    expect(turns[0].char).toContain('今天过得怎么样');
    expect(turns[0].user).toBe('');
  });

  it('支持实际角色名 + 全角冒号', () => {
    const card = '老张：*挠了挠头* 这活儿不好干啊。\n阿明：怎么不好干？\n老张：*叹气* 材料涨价了。';
    const turns = parseExampleDialogue(card, '老张', '阿明');
    expect(turns).toHaveLength(2);
    expect(turns[0].char).toContain('这活儿不好干');
    expect(turns[1].user).toBe('怎么不好干？');
    expect(turns[1].char).toContain('材料涨价了');
  });

  it('空字段 / 空白字段返回空数组', () => {
    expect(parseExampleDialogue('', '阿岚')).toEqual([]);
    expect(parseExampleDialogue('   \n  ', '阿岚')).toEqual([]);
    expect(parseExampleDialogue(null, '阿岚')).toEqual([]);
    expect(parseExampleDialogue(undefined, '阿岚')).toEqual([]);
  });
});

describe('buildExampleVoiceProfile', () => {
  it('空示例返回 null（调用方零新增）', () => {
    expect(buildExampleVoiceProfile({ mesExample: '', charName: '阿岚' })).toBeNull();
    expect(buildExampleVoiceProfile({ mesExample: undefined, charName: '阿岚' })).toBeNull();
  });

  it('只有空角色内容时返回 null（有效对话不足 1 段）', () => {
    expect(buildExampleVoiceProfile({ mesExample: '{{user}}: 你好', charName: '阿岚' })).toBeNull();
  });

  it('统计句长、短句率、称呼与动作密度', () => {
    const profile = buildExampleVoiceProfile({ mesExample: STANDARD_CARD, charName: '阿岚', userName: 'User' });
    expect(profile).not.toBeNull();
    expect(profile!.turnCount).toBe(2);
    expect(profile!.avgLineChars).toBeGreaterThan(0);
    expect(profile!.actionPerLine).toBeGreaterThan(0);
    expect(profile!.addressTerms).toContain('你');
    expect(profile!.usesQuotes).toBe(false);
  });

  it('口头禅只在证据 ≥2 次时输出（单次不编造）', () => {
    const once = buildExampleVoiceProfile({
      mesExample: '{{user}}: 你好\n{{char}}: 哼，你好。',
      charName: '阿岚',
    });
    expect(once!.verbalTics).not.toContain('哼');

    const twice = buildExampleVoiceProfile({
      mesExample: '{{user}}: 你好\n{{char}}: 哼，你好。\n<START>\n{{user}}: 再见\n{{char}}: 哼，走吧。',
      charName: '阿岚',
    });
    expect(twice!.verbalTics).toContain('哼');
  });

  it('动作动词只在证据 ≥2 次时输出', () => {
    const single = buildExampleVoiceProfile({
      mesExample: '{{user}}: 你好\n{{char}}: *她抬头* 嗯。',
      charName: '阿岚',
    });
    expect(single!.actionVerbs).not.toContain('抬头');

    const doubled = buildExampleVoiceProfile({
      mesExample: '{{user}}: 你好\n{{char}}: *她抬头* 嗯。\n<START>\n{{user}}: 再见\n{{char}}: *抬头看他* 走吧。',
      charName: '阿岚',
    });
    expect(doubled!.actionVerbs).toContain('抬头');
  });

  // [2026-10-26] 用户要求「不取轮，让 AI 自由发挥，示例消息仅作参考，全部放 system」：
  // 画像块不再输出 <sample_dialogue> 摘录，示例原文只留作语言判定（rawSample）。
  it('[2026-10-26] 画像块不输出 sample_dialogue 摘录，全量示例进入 rawSample', () => {
    const multiSceneCard = [
      '情景一：回家做客',
      '{{user}}: 我回来了',
      '{{char}}: "坐吧。"',
      '情景二：海边',
      '{{user}}: 水好冷',
      '{{char}}: "下来。"',
    ].join('\n');
    const profile = buildExampleVoiceProfile({
      mesExample: multiSceneCard,
      charName: '阿岚',
      userName: 'User',
    });
    expect(profile).not.toBeNull();
    expect(renderVoiceProfileBlock(profile)).not.toContain('<sample_dialogue>');
    // rawSample 保留全部情景文本（不取样、不截断丢情景）
    expect(profile!.rawSample).toContain('我回来了');
    expect(profile!.rawSample).toContain('水好冷');
  });

  it('反应模式只在同一意图证据 ≥2 次时输出', () => {
    const profile = buildExampleVoiceProfile({ mesExample: STANDARD_CARD, charName: '阿岚' });
    expect(profile!.reactions.length).toBeGreaterThan(0);
    const question = profile!.reactions.find(r => r.intent === 'question');
    expect(question).toBeDefined();
    expect(question!.count).toBe(2);

    const single = buildExampleVoiceProfile({
      mesExample: '{{user}}: 你是谁？\n{{char}}: 与你无关。',
      charName: '阿岚',
    });
    expect(single!.reactions).toHaveLength(0);
  });
});

describe('buildExampleVoiceProfile 并入内置初始消息（first_mes）', () => {
  // [2026-10-25] 角色卡内置开场白同样是角色亲口说出的台词证据，
  // 因此「内置初始消息」与「空初始消息时自动生成开场白」两条路径共用同一套画像约束。
  const FIRST_MES = '{{char}}：*她抬眼看你，指尖在杯沿上轻轻敲了两下。*\n"来了？坐吧。这里没有别人。"';

  it('仅有内置初始消息（无示例对话）也能建画像', () => {
    const profile = buildExampleVoiceProfile({
      firstMessage: FIRST_MES,
      charName: '阿岚',
      userName: 'User',
    });
    expect(profile).not.toBeNull();
    expect(profile!.turnCount).toBe(0);
    expect(profile!.firstMessageIncluded).toBe(true);
    expect(profile!.lineCount).toBeGreaterThan(0);
    expect(profile!.usesQuotes).toBe(true);
  });

  it('内置初始消息带「角色名：」前缀时被剥离，不污染画像', () => {
    const profile = buildExampleVoiceProfile({
      firstMessage: FIRST_MES,
      charName: '阿岚',
    });
    // [2026-10-26] 原 samples 断言改为 rawSample：开场白不再作为样本投喂
    expect(profile!.rawSample).toBe('');
    expect(renderVoiceProfileBlock(profile)).not.toContain('阿岚：');
  });

  it('未传内置初始消息时 firstMessageIncluded=false（行为与改造前一致）', () => {
    const profile = buildExampleVoiceProfile({ mesExample: STANDARD_CARD, charName: '阿岚' });
    expect(profile!.firstMessageIncluded).toBe(false);
  });

  it('动作密度分母包含开场白段数（不因开场白抬高 actionPerLine）', () => {
    const profile = buildExampleVoiceProfile({
      mesExample: '{{user}}: 你好\n{{char}}: 嗯。',
      firstMessage: '*她抬眼看你* "来了。"\n\n*她把杯子推过来* "喝吧。"',
      charName: '阿岚',
    });
    // 2 处动作 / (1 轮示例 + 2 段开场白) = 0.7
    expect(profile!.actionPerLine).toBe(0.7);
  });

  it('两侧证据并存时画像头标注 mes_example+first_mes 与总证据数', () => {
    const profile = buildExampleVoiceProfile({
      mesExample: STANDARD_CARD,
      firstMessage: FIRST_MES,
      charName: '阿岚',
    });
    const block = renderVoiceProfileBlock(profile);
    expect(block).toContain('source="mes_example+first_mes"');
    expect(block).toContain('examples="2"');
    expect(block).toContain('2 轮对话示例 + 内置初始消息');
  });

  it('仅有内置初始消息时画像头标注 examples="0" 且说明来源', () => {
    const profile = buildExampleVoiceProfile({ firstMessage: FIRST_MES, charName: '阿岚' });
    const block = renderVoiceProfileBlock(profile);
    expect(block).toContain('source="mes_example+first_mes"');
    expect(block).toContain('examples="0"');
    expect(block).toContain('内置初始消息');
  });
});

describe('parseMesExample 兼容层', () => {
  it('保持 { user, char }[] 返回结构与 You: 识别', () => {
    const parsed = parseMesExample('You: 你好\nName: 你好呀');
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toEqual({ user: '你好', char: '你好呀' });
  });
});

describe('classifyUserIntent', () => {
  it('区分提问 / 请求 / 示好 / 冒犯 / 动作-only', () => {
    expect(classifyUserIntent('你为什么要走？')).toBe('question');
    expect(classifyUserIntent('能帮我个忙吗')).toBe('request');
    expect(classifyUserIntent('谢谢你，好可爱')).toBe('affection');
    expect(classifyUserIntent('你这个蠢货')).toBe('offense');
    expect(classifyUserIntent('*轻轻推开门*')).toBe('action-only');
    expect(classifyUserIntent('今天天气不错')).toBe('statement');
  });
});

describe('渲染长度上限', () => {
  it('画像块 ≤ 1200 字符，锚定句 ≤ 160 字符', () => {
    const longCard = Array.from({ length: 8 }, (_, i) =>
      `<START>\n{{user}}: 第${i}次提问，你到底想说什么？\n{{char}}: *她抬起头，眼神淡淡地扫过来，嘴角带着一点讥诮。* 哼，你还真闲。……与你无关，反正你也不会懂。`
    ).join('\n');
    const profile = buildExampleVoiceProfile({ mesExample: longCard, charName: '阿岚' });
    expect(profile).not.toBeNull();

    const block = renderVoiceProfileBlock(profile);
    expect(block.length).toBeLessThanOrEqual(VOICE_PROFILE_MAX_CHARS);
    expect(block.startsWith('<character_voice_profile priority="highest"')).toBe(true);
    expect(block.trimEnd().endsWith('</character_voice_profile>')).toBe(true);

    const anchor = renderVoiceAnchorCompact(profile);
    expect(anchor.length).toBeLessThanOrEqual(VOICE_ANCHOR_MAX_CHARS);
    expect(anchor.startsWith('[角色语音提醒]')).toBe(true);
  });

  it('空画像渲染为空串', () => {
    expect(renderVoiceProfileBlock(null)).toBe('');
    expect(renderVoiceAnchorCompact(null)).toBe('');
  });
});

describe('appendVoiceAnchorToLastUserMessage', () => {
  it('追加到最后一条 user 消息，且不修改原数组', () => {
    const messages = [
      { role: 'user', content: '第一句' },
      { role: 'assistant', content: '回复' },
      { role: 'user', content: '最后一句' },
      { role: 'system', content: '会被剔除' },
    ];
    const result = appendVoiceAnchorToLastUserMessage(messages, '[角色语音提醒] 保持语气。');

    expect(result[2].content).toBe('最后一句[角色语音提醒] 保持语气。');
    expect(messages[2].content).toBe('最后一句');
    expect(result).not.toBe(messages);
  });

  it('空锚定或无 user 消息时原样返回', () => {
    const messages = [{ role: 'assistant', content: '只有助手' }];
    expect(appendVoiceAnchorToLastUserMessage(messages, '')).toBe(messages);
    expect(appendVoiceAnchorToLastUserMessage(messages, '[角色语音提醒] x')).toBe(messages);
  });
});
