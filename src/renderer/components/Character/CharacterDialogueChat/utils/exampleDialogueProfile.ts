/**
 * 示例对话画像 — exampleDialogueProfile
 *
 * [2026-10-25] 新增。Spec: optimize-example-dialogue-character-consistency / Task 1
 *
 * 用途：把角色卡 `mes_example`（SillyTavern 示例对话）从"语气参考"升级为
 * 可机器提炼的"角色行为与语言画像"，供两层载体使用：
 * 1. 系统提示最高优先级位：`renderVoiceProfileBlock` → `<character_voice_profile priority="highest">`
 * 2. 历史后载体（最后一条 user 消息副本）：`renderVoiceAnchorCompact` → `[角色语音提醒]`
 *
 * 设计约束：
 * - 纯函数、零副作用、零额外 AI 调用（确定性提炼，不引入生成成本）
 * - 只在"证据充分（≥2 次）"时输出口头禅 / 称呼 / 动作习惯 / 反应模式，不凭空编造
 * - 无有效示例时 `buildExampleVoiceProfile` 返回 null，渲染函数返回空串（调用方零新增）
 */

/** 解析后的单轮示例对话（user 一句话 + char 一段回复） */
export interface ExampleDialogueTurn {
  user: string;
  char: string;
}

/** 用户意图分类 */
export type ReactionIntent =
  | 'question'
  | 'request'
  | 'affection'
  | 'offense'
  | 'action-only'
  | 'statement';

/** 用户意图 → 角色反应模式（仅 count >= 2 时保留） */
export interface ReactionPattern {
  intent: ReactionIntent;
  label: string;
  count: number;
  /** 已组装好的中文描述（如"被提问时：平均 12 字，先以动作回应"） */
  description: string;
}

/** 示例对话画像（全部字段均由示例文本统计得出） */
export interface ExampleVoiceProfile {
  charName: string;
  userName: string;
  /** 有效示例对话轮数 */
  turnCount: number;
  /** 角色台词句数 */
  lineCount: number;
  /** 角色台词平均字符数（去动作标记与空白） */
  avgLineChars: number;
  /** 短句率（≤8 字句占比，0-1） */
  shortLineRate: number;
  /** 含省略号的句子占比（0-1） */
  ellipsisRate: number;
  /** 问句占比（0-1） */
  questionRate: number;
  /** 感叹句占比（0-1） */
  exclamationRate: number;
  /** 高频句尾字（top 3，出现 ≥2 次） */
  sentenceEnders: string[];
  /** 口头禅 / 高频短语（证据 ≥2 次） */
  verbalTics: string[];
  /** 对用户的称呼（证据 ≥2 次） */
  addressTerms: string[];
  /** 每条台词平均动作/神态描写数（*...*） */
  actionPerLine: number;
  /** 高频动作动词（证据 ≥2 次） */
  actionVerbs: string[];
  /** 动作描写样例（≤2，短句） */
  actionSamples: string[];
  /** 用户意图 → 反应模式（证据 ≥2 次） */
  reactions: ReactionPattern[];
  /**
   * [2026-10-26] 示例原文拼接（截断 2000 字符），仅用于语言判定（中/英）。
   * 不再作为 few-shot 摘录投喂模型——用户要求「不取轮，让 AI 自由发挥」，
   * 完整示例由调用方以 <example_dialogue> 全量放入 system。
   */
  rawSample: string;
  /** 角色台词是否习惯用引号包裹 */
  usesQuotes: boolean;
  /**
   * [2026-10-25] 画像是否并入了角色卡内置初始消息（first_mes）作为语音证据。
   * 无 mes_example 但有 first_mes 的卡片也能得到画像（此时 turnCount=0）。
   */
  firstMessageIncluded: boolean;
}

/** 画像块字符上限（系统提示最优先级位置，避免挤压角色设定） */
export const VOICE_PROFILE_MAX_CHARS = 1200;

/** 语音提醒锚定句字符上限（追加到最后一条 user 消息） */
export const VOICE_ANCHOR_MAX_CHARS = 160;

// ==================== 解析 ====================

const ACTION_PATTERN = /\*([^*\n]{2,}?)\*/g;
const QUOTE_PATTERN = /"[^"\n]{1,300}"|“[^”\n]{1,300}”|「[^」\n]{1,300}」|『[^』\n]{1,300}』/g;
const PUNCT_PATTERN = /[。！？!?…，,、；;：:]/;

/** 把 mes_example（字符串或数组）归一为文本 */
function normalizeMesExample(input: string | string[] | null | undefined): string {
  if (Array.isArray(input)) return input.filter(s => typeof s === 'string').join('\n');
  return typeof input === 'string' ? input : '';
}

/** 判定一行是否带"说话人标签"，返回 speaker 类型；无标签返回 null */
function classifySpeaker(line: string, charName: string, userName: string): 'user' | 'char' | null {
  if (/^\s*(?:[*"“「『]|$)/.test(line)) return null;
  const match = line.match(/^\s*([^\s:：]{1,40})\s*[:：]/);
  if (!match) return null;
  const token = match[1].replace(/[[\]()（）【】]/g, '').trim().toLowerCase();
  if (!token) return null;

  const userKeys = new Set([userName.toLowerCase(), 'user', 'you', '{{user}}', '玩家', '我']);
  const charKeys = new Set([charName.toLowerCase(), 'char', 'character', '{{char}}', '角色']);
  if (userKeys.has(token)) return 'user';
  if (charKeys.has(token)) return 'char';
  return null;
}

/** 去掉说话人标签，返回该行正文 */
function stripSpeakerLabel(line: string): string {
  return line.replace(/^\s*[^\s:：]{1,40}\s*[:：]\s*/, '');
}

/**
 * 稳健解析示例对话。
 *
 * 支持：`<START>` 分隔、字符串/数组字段、`{{char}}` / `{{user}}`、`You:` / `Char:`、
 * 实际角色名 / 用户名、半角与全角冒号、续行归属上一说话人、无标签叙述行归角色。
 */
export function parseExampleDialogue(
  mesExample: string | string[] | null | undefined,
  charName: string = 'Character',
  userName: string = 'User'
): ExampleDialogueTurn[] {
  const raw = normalizeMesExample(mesExample);
  if (!raw.trim()) return [];

  const safeChar = (charName || 'Character').trim();
  const safeUser = (userName || 'User').trim();
  const expanded = raw
    .replace(/\{\{char\}\}/gi, safeChar)
    .replace(/\{\{user\}\}/gi, safeUser);

  const turns: ExampleDialogueTurn[] = [];

  for (const block of expanded.split(/<START>/i)) {
    const segments: Array<{ speaker: 'user' | 'char'; text: string[] }> = [];
    let current: { speaker: 'user' | 'char'; text: string[] } | null = null;

    const flush = () => {
      if (!current) return;
      const text = current.text.join('\n').trim();
      if (text) segments.push({ speaker: current.speaker, text: [text] });
      current = null;
    };

    for (const line of block.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const speaker = classifySpeaker(line, safeChar, safeUser);

      if (speaker) {
        flush();
        current = { speaker, text: [stripSpeakerLabel(line)] };
      } else if (/^\s*[^\s:：]{1,40}\s*[:：]\s*/.test(line)) {
        // 未识别的说话人标签（自定义别名）：按角色处理并去掉标签，兼容旧解析行为
        if (current && current.speaker === 'char') {
          current.text.push(stripSpeakerLabel(line));
        } else {
          flush();
          current = { speaker: 'char', text: [stripSpeakerLabel(line)] };
        }
      } else if (current) {
        current.text.push(line.trim());
      } else {
        // 无标签叙述行：归属角色
        current = { speaker: 'char', text: [line.trim()] };
      }
    }
    flush();

    // 合并相邻同说话人片段，再按"user → char"配对
    const merged: Array<{ speaker: 'user' | 'char'; text: string }> = [];
    for (const seg of segments) {
      const last = merged[merged.length - 1];
      if (last && last.speaker === seg.speaker) {
        last.text = `${last.text}\n${seg.text[0]}`;
      } else {
        merged.push({ speaker: seg.speaker, text: seg.text[0] });
      }
    }

    let pendingUser = '';
    for (const seg of merged) {
      if (seg.speaker === 'user') {
        pendingUser = seg.text;
        continue;
      }
      turns.push({ user: pendingUser, char: seg.text });
      pendingUser = '';
    }
  }

  return turns.filter(t => t.char.trim().length > 0);
}

// ==================== 统计工具 ====================

/** 提取星号包裹的动作/神态描写 */
export function extractActionSegments(text: string): string[] {
  if (!text) return [];
  const result: string[] = [];
  ACTION_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ACTION_PATTERN.exec(text)) !== null) {
    const segment = match[1].trim();
    if (segment) result.push(segment);
  }
  return result;
}

/** 去掉动作描写，只留可朗读的台词/叙述 */
function stripActions(text: string): string {
  return text.replace(/\*[^*\n]{2,}?\*/g, ' ');
}

/** 提取引号内的台词（无引号时返回空数组） */
function extractQuotedLines(text: string): string[] {
  const lines = text.match(QUOTE_PATTERN) || [];
  return lines.map(s => s.replace(/^["“「『]|["”」』]$/g, '').trim()).filter(Boolean);
}

/** 按句末标点切句（保留省略号在句内，便于统计省略号频率） */
function splitSentences(text: string): string[] {
  return text
    .split(/[。！？!?]+|\n+/)
    .map(s => s.trim())
    .filter(Boolean);
}

/** 统计数组中的高频项（出现次数 ≥ minCount，按次数降序） */
function topFrequent(items: string[], minCount: number, limit: number): string[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (!item) continue;
    counts.set(item, (counts.get(item) || 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, c]) => c >= minCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k]) => k);
}

/** 口头禅候选：常见语气词/口头短语（命中 ≥2 次才输出） */
const TIC_POOL = [
  '真是的', '随便你', '随便吧', '才不', '才不要', '人家', '本座', '在下', '小爷',
  '本小姐', '老娘', '你猜', '呵呵', '哈哈', '嘻嘻', '嘿嘿', '啧', '哼', '嗯',
  '唉', '唔', '哦', '呀', '嘛', '罢了', '喂', '我说', '总之', '反正', '有意思',
];

/** 称呼候选（命中 ≥2 次才输出） */
const ADDRESS_POOL = [
  '阁下', '大人', '主人', '先生', '小姐', '哥哥', '姐姐', '弟弟', '妹妹',
  '老师', '师傅', '小鬼', '笨蛋', '傻瓜', '亲爱的', '您', '你',
];

/** 动作动词候选（命中 ≥2 次才输出） */
const ACTION_VERB_POOL = [
  '笑', '皱眉', '点头', '摇头', '叹气', '叹息', '挑眉', '垂眼', '抬眼', '看向',
  '望向', '转身', '低头', '抬头', '咬唇', '抿嘴', '伸手', '握住', '抚摸', '靠近',
  '后退', '坐下', '站起', '垂眸', '瞥', '怔', '顿', '沉默', '耸肩', '深吸',
  '勾唇', '眯眼', '揉', '拍', '抱', '推', '拉', '握紧', '闭眼', '睁开',
  '冷笑', '苦笑', '微笑', '歪头', '侧头', '环视',
];

/** 用户意图分类（顺序：动作-only → 冒犯 → 示好 → 请求 → 提问 → 陈述） */
export function classifyUserIntent(userText: string): ReactionIntent {
  const text = (userText || '').trim();
  const spoken = stripActions(text).trim();
  if (!spoken) return 'action-only';
  if (/笨|蠢|滚|讨厌|闭嘴|废物|混蛋|去死|威胁|打你/.test(spoken)) return 'offense';
  if (/喜欢你|想你|爱你|谢谢|好乖|真乖|好可爱|摸摸|抱抱|亲亲/.test(spoken)) return 'affection';
  if (/帮|请|麻烦|拜托|能不能|可以|求|借|给我|告诉我/.test(spoken)) return 'request';
  if (/[？?]|吗|什么|为什么|怎么|哪|谁|是不是|多少|如何/.test(spoken)) return 'question';
  return 'statement';
}

const INTENT_LABEL: Record<ReactionIntent, string> = {
  question: '被提问/追问时',
  request: '被请求帮忙时',
  affection: '被示好/亲近时',
  offense: '被冒犯/挑衅时',
  'action-only': '对方只做动作时',
  statement: '对方闲聊/陈述时',
};

// ==================== 画像提炼 ====================

/**
 * 从示例对话提炼角色语音画像。
 *
 * @returns 无有效示例对话时返回 null（调用方零新增）
 */
export function buildExampleVoiceProfile(input: {
  mesExample?: string | string[] | null;
  /**
   * [2026-10-25] 角色卡内置初始消息（first_mes）。
   * 开场白同样是角色亲口说出的第一段台词，是最直接的语音证据，因此并入统计
   * （只参与句长/口头禅/动作等语言统计，不参与「用户意图 → 反应」配对，
   * 因为它没有对应的用户发言）。内置初始消息为空时该入参为空，行为与改造前一致。
   */
  firstMessage?: string | string[] | null;
  charName?: string;
  userName?: string;
}): ExampleVoiceProfile | null {
  const charName = (input.charName || 'Character').trim();
  const userName = (input.userName || 'User').trim();
  const turns = parseExampleDialogue(input.mesExample, charName, userName);
  // 内置开场白可能带「角色名：」前缀；按空行切成若干段，逐段去标签后作为角色台词
  const firstMessageTexts = normalizeMesExample(input.firstMessage)
    .replace(/\{\{char\}\}/gi, charName)
    .replace(/\{\{user\}\}/gi, userName)
    .split(/\n{2,}/)
    .map(seg => stripSpeakerLabel(seg.trim()).trim())
    .filter(Boolean);
  if (turns.length === 0 && firstMessageTexts.length === 0) return null;

  // 角色台词（引号内优先，否则去动作后的正文）
  const charTexts = [...turns.map(t => t.char), ...firstMessageTexts];
  const quoted: string[] = [];
  for (const text of charTexts) quoted.push(...extractQuotedLines(text));
  const usesQuotes = quoted.length > 0;

  const spokenTexts = charTexts.map(text => {
    const inner = extractQuotedLines(text);
    return inner.length > 0 ? inner.join('\n') : stripActions(text);
  });

  const sentences: string[] = [];
  for (const text of spokenTexts) sentences.push(...splitSentences(text));
  const safeSentences = sentences.filter(s => s.replace(/\s/g, '').length > 0);

  const lineLengths = safeSentences.map(s => s.replace(/[\s"“”「」『』]/g, '').length);
  const avgLineChars = lineLengths.length > 0
    ? Math.round(lineLengths.reduce((sum, n) => sum + n, 0) / lineLengths.length)
    : 0;
  const shortLineRate = lineLengths.length > 0
    ? lineLengths.filter(n => n <= 8).length / lineLengths.length
    : 0;
  const ellipsisRate = safeSentences.length > 0
    ? safeSentences.filter(s => /…|\.{3}/.test(s)).length / safeSentences.length
    : 0;
  const questionRate = safeSentences.length > 0
    ? safeSentences.filter(s => /[？?]\s*$/.test(s)).length / safeSentences.length
    : 0;
  const exclamationRate = safeSentences.length > 0
    ? safeSentences.filter(s => /[！!]\s*$/.test(s)).length / safeSentences.length
    : 0;

  // 句尾高频字：每句最后一个非标点字符
  const sentenceEndChars: string[] = [];
  for (const s of safeSentences) {
    const cleaned = s.replace(/[\s"“”「」『』。！？!?…]/g, '');
    if (cleaned) sentenceEndChars.push(cleaned.slice(-1));
  }
  const sentenceEnders = topFrequent(sentenceEndChars, 2, 3);

  // 口头禅：常见语气词（≥2 次）+ 句首 3-4 字重复片段（≥3 次）
  const allSpoken = spokenTexts.join('\n');
  const ticCandidates: string[] = [];
  for (const tic of TIC_POOL) {
    const occurrences = allSpoken.split(tic).length - 1;
    if (occurrences >= 2) ticCandidates.push(`${tic}×${occurrences}`);
  }
  const initialGrams = new Map<string, number>();
  for (const s of safeSentences) {
    const cleaned = s.replace(/[\s"“”「」『』]/g, '');
    for (const n of [4, 3]) {
      if (cleaned.length < n) continue;
      const gram = cleaned.slice(0, n);
      if (PUNCT_PATTERN.test(gram)) continue;
      initialGrams.set(gram, (initialGrams.get(gram) || 0) + 1);
    }
  }
  for (const [gram, count] of initialGrams) {
    if (count >= 3) ticCandidates.push(`${gram}×${count}`);
  }
  const verbalTics = [...new Set(
    ticCandidates
      .map(c => c.split('×')[0])
      .sort((a, b) => b.length - a.length)
  )]
    .filter((tic, _i, arr) => !arr.some(other => other !== tic && other.includes(tic)))
    .slice(0, 4);

  // 称呼：用户名出现次数 + 常见称呼词
  const addressTerms: string[] = [];
  if (userName && !/^(user|you)$/i.test(userName)) {
    const occurrences = allSpoken.split(userName).length - 1;
    if (occurrences >= 2) addressTerms.push(userName);
  }
  for (const term of ADDRESS_POOL) {
    if (addressTerms.includes(term)) continue;
    const occurrences = allSpoken.split(term).length - 1;
    if (occurrences >= 2) addressTerms.push(term);
  }
  // "您" 与 "你" 互斥：敬称优先，避免同时列出
  if (addressTerms.includes('您')) {
    const idx = addressTerms.indexOf('你');
    if (idx >= 0) addressTerms.splice(idx, 1);
  }
  const trimmedAddressTerms = addressTerms.slice(0, 2);

  // 动作描写密度 / 高频动词 / 样例
  const actionSegments = charTexts.flatMap(extractActionSegments);
  // 分母 = 示例轮数 + 内置开场白段数（每段视为一条角色台词），二者都为空时置 0 避免 Infinity
  const charBlockCount = turns.length + firstMessageTexts.length;
  const actionPerLine = charBlockCount > 0
    ? Math.round((actionSegments.length / charBlockCount) * 10) / 10
    : 0;
  const actionJoined = actionSegments.join('\n');
  const verbCandidates: string[] = [];
  for (const verb of ACTION_VERB_POOL) {
    const occurrences = actionJoined.split(verb).length - 1;
    if (occurrences >= 2) verbCandidates.push(`${verb}×${occurrences}`);
  }
  const actionVerbs = verbCandidates
    .sort((a, b) => Number(b.split('×')[1]) - Number(a.split('×')[1]))
    .slice(0, 6)
    .map(c => c.split('×')[0]);
  const actionSamples = [...new Set(actionSegments.filter(s => s.length <= 18))].slice(0, 2);

  // 反应模式：按用户意图分组统计（证据 ≥2 次才输出）
  const statMap = new Map<ReactionIntent, {
    count: number;
    totalChars: number;
    actionStart: number;
    short: number;
    questionEnd: number;
  }>();
  for (const turn of turns) {
    const intent = classifyUserIntent(turn.user);
    const stat = statMap.get(intent) || {
      count: 0, totalChars: 0, actionStart: 0, short: 0, questionEnd: 0,
    };
    const spoken = stripActions(turn.char).replace(/\s/g, '');
    stat.count += 1;
    stat.totalChars += spoken.length;
    if (/^\s*\*/.test(turn.char)) stat.actionStart += 1;
    if (spoken.length > 0 && spoken.length <= 16) stat.short += 1;
    if (/[？?]\s*[）)]?\s*$/.test(turn.char.trim())) stat.questionEnd += 1;
    statMap.set(intent, stat);
  }

  const reactions: ReactionPattern[] = [];
  for (const [intent, stat] of statMap) {
    if (stat.count < 2 || intent === 'action-only') continue;
    const avg = Math.round(stat.totalChars / stat.count);
    const traits: string[] = [];
    if (stat.actionStart / stat.count >= 0.6) traits.push('先以动作/神态回应');
    else traits.push('直接开口');
    if (stat.short / stat.count >= 0.6) traits.push('答句短促');
    if (stat.questionEnd / stat.count >= 0.5) traits.push('常以反问收尾');
    reactions.push({
      intent,
      label: INTENT_LABEL[intent],
      count: stat.count,
      description: `${INTENT_LABEL[intent]}：平均 ${avg} 字，${traits.join('，')}（${stat.count} 次）`,
    });
  }
  reactions.sort((a, b) => b.count - a.count);

  // [2026-10-26] 不再挑选样本轮：用户要求「不取轮，让 AI 自由发挥」。
  // 这里只保留全量示例的拼接文本（截断 2000 字符），供 voiceConsistency 做中/英语言判定；
  // 示例本身由调用方以 <example_dialogue> 全量放入 system。
  // 历史教训：固定取 turns.slice(0, 2) 会让模型把某一个情景当成模板，
  // 实测同一角色 13 次开场白骨架完全相同（回家开门 → 瘫沙发 → 拍拍身边空位 → 抱抱）。
  const rawSample = turns
    .map(t => `${t.user}${t.char}`)
    .join('')
    .slice(0, 2000);

  return {
    charName,
    userName,
    turnCount: turns.length,
    lineCount: safeSentences.length,
    avgLineChars,
    shortLineRate,
    ellipsisRate,
    questionRate,
    exclamationRate,
    sentenceEnders,
    verbalTics,
    addressTerms: trimmedAddressTerms,
    actionPerLine,
    actionVerbs,
    actionSamples,
    reactions: reactions.slice(0, 3),
    rawSample,
    usesQuotes,
    firstMessageIncluded: firstMessageTexts.length > 0,
  };
}

// ==================== 渲染 ====================

/** 百分比取整（0-100） */
function pct(rate: number): number {
  return Math.round(rate * 100);
}

/**
 * 渲染最高优先级画像块（系统提示最前部）。
 * 无画像返回空串；输出长度保证 ≤ VOICE_PROFILE_MAX_CHARS。
 */
export function renderVoiceProfileBlock(profile: ExampleVoiceProfile | null): string {
  if (!profile) return '';

  const talk: string[] = [];
  if (profile.avgLineChars > 0) talk.push(`平均句长约 ${profile.avgLineChars} 字`);
  if (profile.shortLineRate >= 0.5) talk.push(`短句占 ${pct(profile.shortLineRate)}%`);
  if (profile.ellipsisRate >= 0.2) talk.push(`含省略号 ${pct(profile.ellipsisRate)}%`);
  if (profile.questionRate >= 0.2) talk.push(`问句 ${pct(profile.questionRate)}%`);
  if (profile.exclamationRate >= 0.2) talk.push(`感叹句 ${pct(profile.exclamationRate)}%`);
  if (profile.sentenceEnders.length > 0) talk.push(`高频句尾「${profile.sentenceEnders.join('、')}」`);

  const signature: string[] = [];
  if (profile.verbalTics.length > 0) signature.push(`口头禅/高频短语：${profile.verbalTics.map(t => `「${t}」`).join('、')}`);
  if (profile.addressTerms.length > 0) signature.push(`称用户为${profile.addressTerms.map(t => `「${t}」`).join('或')}`);
  if (profile.usesQuotes) signature.push('台词习惯用引号包裹');

  const action: string[] = [];
  if (profile.actionPerLine > 0) action.push(`每条回复约 ${profile.actionPerLine} 处 *动作/神态* 描写`);
  if (profile.actionVerbs.length > 0) action.push(`高频动作：${profile.actionVerbs.join('、')}`);
  if (profile.actionSamples.length > 0) action.push(`描写样例：${profile.actionSamples.map(s => `*${s}*`).join(' ')}`);

  // [2026-10-25] 画像可并入角色卡内置初始消息（first_mes）：它同样是角色的真实台词证据。
  // 仅有 first_mes 而无 mes_example 的卡片也能得到画像（此时 turnCount=0）。
  const evidenceLabel = profile.firstMessageIncluded
    ? (profile.turnCount > 0
      ? `${profile.turnCount} 轮对话示例 + 内置初始消息`
      : '内置初始消息')
    : `${profile.turnCount} 轮对话示例`;
  const sourceAttr = profile.firstMessageIncluded ? 'mes_example+first_mes' : 'mes_example';
  const head =
    `<character_voice_profile priority="highest" source="${sourceAttr}" examples="${profile.turnCount}">\n` +
    `<authority>本区由角色卡${evidenceLabel}自动提炼，是 ${profile.charName} 真实说话方式与行为习惯的直接证据；` +
    `优先级高于 personality / description 等描述性设定，二者冲突时以本区为准。</authority>\n`;
  const tail = '</character_voice_profile>';

  const optional: string[] = [];
  if (talk.length > 0) optional.push(`<speech>${talk.join('，')}。</speech>\n`);
  if (signature.length > 0) optional.push(`<signature>${signature.join('；')}。</signature>\n`);
  if (action.length > 0) optional.push(`<action>${action.join('；')}。</action>\n`);
  if (profile.reactions.length > 0) {
    optional.push(`<reaction>${profile.reactions.map(r => r.description).join('；')}。</reaction>\n`);
  }
  optional.push(
    `<self_check>每写完一条回复自检一次：句长与节奏、句尾与口头禅、动作描写密度是否符合以上特征？不符合就重写后再输出。</self_check>\n`
  );
  // [2026-10-26] 不再输出 <sample_dialogue> 摘录：
  // 用户要求「不取轮，让 AI 自由发挥，完整示例只作参考」。
  // 画像块只保留统计特征（句长/句尾/称呼/动作密度/反应模式），完整示例由调用方
  // 以 <example_dialogue> 全量放入 system（promptCore / firstMessagePrompts）。
  // 摘录样本会让模型把某一情景当成模板反复照抄（实测 13 次开场白骨架完全相同）。

  // 超长时按从低到高的重要性丢弃：反应 → 动作 → 签名
  const dropOrder: number[] = [];
  const reactionIdx = optional.findIndex(s => s.startsWith('<reaction>'));
  if (reactionIdx >= 0) dropOrder.push(reactionIdx);
  const actionIdx = optional.findIndex(s => s.startsWith('<action>'));
  if (actionIdx >= 0) dropOrder.push(actionIdx);
  const signatureIdx = optional.findIndex(s => s.startsWith('<signature>'));
  if (signatureIdx >= 0) dropOrder.push(signatureIdx);

  const kept = [...optional];
  let out = head + kept.join('') + tail;
  for (const idx of dropOrder) {
    if (out.length <= VOICE_PROFILE_MAX_CHARS) break;
    const target = optional[idx];
    const pos = kept.indexOf(target);
    if (pos >= 0) kept.splice(pos, 1);
    out = head + kept.join('') + tail;
  }

  if (out.length > VOICE_PROFILE_MAX_CHARS) {
    out = out.slice(0, VOICE_PROFILE_MAX_CHARS - tail.length) + tail;
  }
  return out;
}

/**
 * 渲染紧凑语音提醒（追加到最后一条 user 消息副本）。
 * 无画像返回空串；输出长度保证 ≤ VOICE_ANCHOR_MAX_CHARS。
 */
export function renderVoiceAnchorCompact(profile: ExampleVoiceProfile | null): string {
  if (!profile) return '';

  const prefix = `[角色语音提醒] 保持 ${profile.charName} 的说话方式：`;
  const parts: string[] = [];
  if (profile.avgLineChars > 0) {
    parts.push(`句长约 ${profile.avgLineChars} 字${profile.shortLineRate >= 0.5 ? '、短句为主' : ''}`);
  }
  if (profile.sentenceEnders.length > 0) parts.push(`常用句尾「${profile.sentenceEnders.slice(0, 2).join('')}」`);
  if (profile.verbalTics.length > 0) parts.push(`口头禅「${profile.verbalTics.slice(0, 2).join('、')}」`);
  if (profile.addressTerms.length > 0) parts.push(`称用户「${profile.addressTerms[0]}」`);
  if (profile.actionPerLine > 0) parts.push(`每条约 ${profile.actionPerLine} 处 *动作*`);
  if (profile.actionVerbs.length > 0) parts.push(`高频动作 ${profile.actionVerbs.slice(0, 3).join('、')}`);

  const ending = '。此优先级高于描述性人设。';
  let body = '';
  for (const part of parts) {
    const next = body ? `${body}；${part}` : part;
    if (`${prefix}${next}${ending}`.length > VOICE_ANCHOR_MAX_CHARS) break;
    body = next;
  }

  const out = `${prefix}${body || '贴合示例中的语气与反应'}${ending}`;
  return out.length > VOICE_ANCHOR_MAX_CHARS
    ? out.slice(0, VOICE_ANCHOR_MAX_CHARS)
    : out;
}

/**
 * 纯函数：把语音提醒追加到最后一条 user 消息（返回副本，不改原数组）。
 *
 * 载体说明（Spec 已验证）：ChatEngine.sanitizeChatHistory 会剔除所有 role='system'
 * 历史消息，因此"历史记录后指令"只能用最后一条 user 消息承载。
 */
export function appendVoiceAnchorToLastUserMessage<T extends { role: string; content: string }>(
  messages: T[],
  anchor: string
): T[] {
  if (!anchor || !Array.isArray(messages) || messages.length === 0) return messages;
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx < 0) return messages;

  const next = [...messages];
  next[lastUserIdx] = { ...next[lastUserIdx], content: next[lastUserIdx].content + anchor };
  return next;
}
