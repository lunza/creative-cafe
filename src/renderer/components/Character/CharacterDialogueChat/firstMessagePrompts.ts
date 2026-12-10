/**
 * [2026-10-25] 角色卡「初始消息为空」时的自动开场白提示词构建与结果清洗。
 *
 * 需求：用户第一次进入某个角色卡、并在首轮人设选择弹窗中选定人设后，
 * 若角色卡没有 first_mes（初始消息），则由 AI 基于「角色卡 + 用户人设」设计一条开场白。
 *
 * 设计要点：
 *  1. 纯函数（不 import AI / 网络 / store），便于单测锁定契约；
 *  2. 提示词强制「只输出消息本身」，避免模型附带说明、标题、markdown 代码块；
 *  3. 输出清洗单独成函数：模型常见的「角色名：」「{{char}}：」前缀、思考标签、
 *     代码围栏都要剥掉，否则会原样显示在对话气泡里。
 *
 * 注意：人设选择弹窗对「通用人设」传的是 null（不是 isGeneric 对象），
 * 因此这里同时把 null 与 isGeneric=true 视为同一种「通用人设」语义。
 */

import { stripThinkingTags } from './utils/messageProcessor';
// [2026-10-25] 语音画像同样适用于开场白生成：示例对话是语言与行为的直接证据，
// 优先级高于描述性设定（与对话轮次的系统提示保持同一条优先级链）。
import {
  buildExampleVoiceProfile,
  parseExampleDialogue,
  renderVoiceProfileBlock,
} from './utils/exampleDialogueProfile';

/** 角色卡中与开场白相关的字段（全部可选，按存在性拼入提示词） */
export interface FirstMessageCharacterContext {
  name?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  /**
   * [2026-10-25 修复] 角色卡的 mes_example 在 v2/v3 卡里是 **字符串数组**，
   * 但 CharacterInfo 的静态类型声明为 string，运行时却原样透传数组。
   * 这里显式接受两种形态，避免 `.trim()` 在数组上抛 TypeError。
   */
  mesExample?: string | string[];
  systemPrompt?: string;
  creatorNotes?: string;
  tags?: string[];
}

/**
 * [2026-10-25 修复] 把角色卡字段安全转成文本。
 *
 * 踩坑（v1.15.0 首版失效的真正根因）：`buildFirstMessagePrompt` 直接用 `c.mesExample?.trim()`，
 * 而 Lynne 这类卡片的 `mes_example` 是 `string[]`（SillyTavern v2/v3 规范），
 * `.trim` 不存在 → TypeError。该异常发生在 `aiGenerateFirstMessage` 的 try 之外，
 * 一路冲出 `handleFirstRoundPersonaSelected`（只有 finally，无 catch），
 * 表现为「选了人设、弹窗关闭、既没有开场白也没有任何报错」。
 */
function toText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    return value
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join('\n\n')
      .trim();
  }
  return '';
}

/** 用户人设的最小结构（避免本模块依赖 UI 层的 UserPersona 完整类型） */
export interface FirstMessagePersonaContext {
  name?: string;
  description?: string;
  isGeneric?: boolean;
}

export type FirstMessageMatchKind = 'neutral' | 'compatible' | 'conflict';

export interface BuildFirstMessagePromptOptions {
  character: FirstMessageCharacterContext;
  /** null / undefined / isGeneric=true 均按通用人设处理 */
  persona?: FirstMessagePersonaContext | null;
  /**
   * 首轮人设匹配得到的关系基调（可选）。
   * 有值时让开场白的初始态度与状态数值保持一致，避免「数值是冲突但开场很热情」。
   */
  personaMatchKind?: FirstMessageMatchKind;
}

const GENERIC_PERSONA_HINT =
  '用户使用的是通用人设：用户身份以角色卡中关于 {{user}} 的设定为准；'
  + '角色卡没有写明时可按场景自由发挥，但不得与角色卡的世界观与人物关系冲突。';

const MATCH_KIND_HINT: Readonly<Record<FirstMessageMatchKind, string>> = {
  compatible: '本次开局的关系基调是「契合」：角色对用户抱有亲近、信任或好感，开场白应自然流露出这种态度。',
  conflict: '本次开局的关系基调是「冲突」：角色对用户抱有戒备、疏离或不满，开场白应体现这种张力，但仍会开口与用户互动。',
  neutral: '本次开局的关系基调是「中性」：角色按角色卡中的默认态度对待用户。',
};

/** 角色是否处于「没有初始消息」的状态（仅空白字符也算空） */
export function shouldGenerateFirstMessage(firstMes?: string): boolean {
  return !(firstMes || '').trim();
}

/**
 * 构建「AI 生成开场白」的 system / user 消息。
 *
 * 提示词刻意与角色卡编辑页的 first_mes 生成规则对齐（动作 * *、台词双引号）。
 * [2026-10-25] 篇幅由「100-260 字」上调为「400-700 字」并加入情景要素清单：
 * 用户实测开场白只有 150 字，像一句招呼而非「为本轮对话设定详细情景」。
 * 区间下限过低时模型会贴着下限写，故抬高下限 + 明确要求环境/状态/互动契机三要素。
 */
export function buildFirstMessagePrompt(
  opts: BuildFirstMessagePromptOptions,
): { system: string; user: string } {
  const c = opts.character || {};
  const charName = toText(c.name) || '角色';
  const persona = opts.persona && !opts.persona.isGeneric ? opts.persona : null;
  const personaName = toText(persona?.name);
  const personaDescription = toText(persona?.description);

  // [2026-10-25] 开场白也走与对话轮次相同的语音画像约束：
  // 画像块放在 system 最前部（primacy 位），并在规则里声明其优先级高于描述性设定。
  const voiceProfile = buildExampleVoiceProfile({
    mesExample: c.mesExample,
    charName,
    userName: personaName || 'User',
  });
  const voiceBlock = renderVoiceProfileBlock(voiceProfile);

  // [2026-10-26] 用户要求：不做示例取样，完整示例对话全部放进 system，仅作为角色对话
  // 与行为习惯的参考，开场白的情景由 AI 自由发挥。
  // 原先示例对话放在 user 消息里（角色卡字段区），且 system 里另有一段 2 轮摘录
  // <sample_dialogue>；摘录会把某一情景变成模板，导致开场白反复写成同一场景。
  const mesExample = toText(c.mesExample);
  let exampleBlock = '';
  if (mesExample) {
    const turns = parseExampleDialogue(mesExample, charName, personaName || 'User');
    if (turns.length > 0) {
      const rendered = turns
        .map((t, i) => {
          const parts: string[] = [];
          if (i > 0) parts.push('<START>');
          if (t.user) parts.push(`${personaName || 'User'}: ${t.user}`);
          if (t.char) parts.push(`${charName}: ${t.char}`);
          return parts.join('\n');
        })
        .join('\n');
      exampleBlock =
        '<example_dialogue>\n'
        + '（以下为角色卡自带的示例消息，仅作为角色说话方式与行为习惯的参考：'
        + '模仿其语气、句式、动作描写习惯与反应逻辑；不要照抄其中的具体场景、情节与台词，'
        + '开场白的情景由你自由选择。）\n'
        + rendered
        + '\n</example_dialogue>';
    }
  }

  const styleRule = voiceProfile
    ? '3. 语言与行为参考上方 <character_voice_profile> 提炼的说话方式（句长与节奏、句尾、口头禅）、'
    + '动作描写习惯与对用户的称呼，以及 <example_dialogue> 中体现的对话与行为习惯；'
    + '示例只作参考，不要逐句照抄其中的台词与情节。'
    : '3. 内容必须贴合角色卡中的身份、性格、场景与说话风格；可以参考示例对话的语气，但不要逐句照抄示例。';

  const systemLines: string[] = [
    '你是一位擅长角色扮演与叙事写作的助手，任务是依据角色卡与用户人设，'
    + `写出「${charName}」在故事开场时对用户说的第一条消息（开场白）。`,
  ];
  if (voiceBlock) systemLines.push('', voiceBlock.trim());
  if (exampleBlock) systemLines.push('', exampleBlock);
  systemLines.push(
    '',
    '必须遵守的写作规则：',
    '1. 只输出这条开场白本身：不要标题、不要解释、不要创作说明、不要任何前后缀或 meta 文字。',
    '2. 以角色的口吻叙述：角色的动作、神态、心理与场景描写用星号包裹（如 *她抬眼看你*）；'
    + '角色说出的台词用英文双引号包裹（如 "你来了。"）。',
    styleRule,
    // [2026-10-25] 开场白必须铺开情景，而不是一句招呼：三要素缺一即视为不合格
    '4. 开场白要为这一轮对话设定详细、可感知的情景，至少包含三样：'
    + '①具体的场景与环境细节（地点、时间或光线、周围可感知的物件与声音）；'
    + '②角色当下的状态与正在做的事（姿态、动作、神态、心理）；'
    + '③一个能让用户自然接话的互动契机（话题、动作邀请或冲突点）。'
    + '不要只写一句招呼、一个孤立动作或纯心理独白。',
    '5. 绝对不要替用户说话，不要描写用户的动作、心理或台词，不要出现「用户说」之类的内容。',
    '6. 不要自称 AI、助手或语言模型；你就是这个角色。',
    '7. 使用中文，长度控制在 400 到 700 个汉字之间；篇幅不足时优先补足环境与角色状态的具体细节，'
    + '不要用形容词堆砌、重复台词或空泛抒情凑字数。',
    '8. 不要使用列表、标题、markdown 代码块或 Emoji。',
    // [2026-10-26] 开场白同质化治理：示例对话只作参考，不得把其中某个情景当成开场模板
    // （实测同一角色 13 次开场白全是「回家开门 → 瘫沙发 → 拍拍身边空位 → 抱抱」）。
    '9. <example_dialogue> 只用于参考角色的说话方式与行为习惯，不要复用它里面的具体场景、'
    + '情节与问候句式：不要写「角色在等你回家 / 听到开门声 / 你刚进门」这类与示例重合的开场；'
    + '开场白的情景（时间、地点、正在发生的事）由你自由选择一个与示例不同的合理情境。',
  );
  const system = systemLines.join('\n');

  const cardLines: string[] = [`角色名称：${charName}`];
  const description = toText(c.description);
  const personality = toText(c.personality);
  const scenario = toText(c.scenario);
  const systemPrompt = toText(c.systemPrompt);
  const creatorNotes = toText(c.creatorNotes);
  if (description) cardLines.push(`角色描述：${description}`);
  if (personality) cardLines.push(`性格：${personality}`);
  if (scenario) cardLines.push(`场景：${scenario}`);
  if (systemPrompt) cardLines.push(`角色扮演指令：${systemPrompt}`);
  if (creatorNotes) cardLines.push(`创作者备注：${creatorNotes}`);
  if (c.tags?.length) cardLines.push(`标签：${c.tags.join('、')}`);

  const personaLines: string[] = ['【用户人设】'];
  if (persona) {
    personaLines.push(`人设名称：${personaName || '用户'}`);
    if (personaDescription) personaLines.push(`人设设定：${personaDescription}`);
    personaLines.push(`如需称呼用户，请使用人设名称「${personaName || '用户'}」。`);
  } else {
    personaLines.push(GENERIC_PERSONA_HINT);
    personaLines.push('如需称呼用户，请使用 {{user}} 或其身份称呼。');
  }
  if (opts.personaMatchKind) {
    personaLines.push(MATCH_KIND_HINT[opts.personaMatchKind]);
  }

  const user = [
    '【角色卡】',
    cardLines.join('\n'),
    '',
    ...personaLines,
    '',
    `请写出「${charName}」在这个故事里的第一条消息（开场白）。只输出这条消息本身。`,
  ].join('\n');

  return { system, user };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 清洗 AI 返回的开场白：
 *  - 剥离思考标签（<think>…</think> 等）；
 *  - 剥离整体包裹的 markdown 代码围栏；
 *  - 剥离模型常见的「角色名：」「{{char}}：」「assistant:」等前缀；
 *  - 替换 {{char}} / {{user}} 占位符；
 *  - 压缩多余空行并 trim。
 *
 * 返回空字符表示生成结果不可用（调用方应放弃写入消息）。
 */
export function sanitizeGeneratedFirstMessage(
  raw: string,
  opts: { characterName?: string; userName?: string } = {},
): string {
  const charName = (opts.characterName || '').trim();
  const userName = (opts.userName || '').trim();

  let text = stripThinkingTags(raw || '').trim();
  if (!text) return '';

  // 整体被 ``` 包裹时只取围栏内部
  const fenced = text.match(/^```[^\n]*\n?([\s\S]*?)\n?```\s*$/);
  if (fenced) text = fenced[1].trim();

  // 占位符替换（大小写不敏感）
  text = text.replace(/\{\{\s*char\s*\}\}/gi, charName || '{{char}}');
  if (userName) text = text.replace(/\{\{\s*user\s*\}\}/gi, userName);

  // 去掉模型自行添加的角色名前缀（只处理行首第一处）
  const labelCandidates = [
    charName,
    '{{char}}',
    'assistant',
    'AI',
    '角色',
    '开场白',
  ].filter(Boolean).map(escapeRegExp);
  if (labelCandidates.length > 0) {
    const labelPattern = new RegExp(`^(?:${labelCandidates.join('|')})\\s*[:：]\\s*`, 'i');
    text = text.replace(labelPattern, '');
  }

  // 压缩 3 个及以上连续换行为空行
  text = text.replace(/\n{3,}/g, '\n\n').trim();

  return text.length >= 2 ? text : '';
}
