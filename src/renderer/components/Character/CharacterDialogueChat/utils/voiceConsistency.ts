/**
 * 角色语音一致性校验 — voiceConsistency
 *
 * [2026-10-25] 新增。Spec: optimize-example-dialogue-character-consistency / Task 3.1
 *
 * 生成后对每条回复做确定性校验（零额外 AI 调用），以示例对话画像为基准：
 * - 硬违规（触发 1 次纠正重试）：助手腔 / 元声明 / 语言错配 / 动作描写缺失
 * - 软信号（仅记录，不重试）：Markdown 结构 / 句长漂移
 *
 * 反馈文本 `buildVoiceFeedback` 追加到最后一条 user 消息副本（不能用 system 消息：
 * ChatEngine.sanitizeChatHistory 会剔除所有 role='system' 历史消息）。
 */

import { renderVoiceAnchorCompact, type ExampleVoiceProfile } from './exampleDialogueProfile';

/** 反馈文本字符上限（与合规反馈同量级，避免挤压上下文） */
export const VOICE_FEEDBACK_MAX_CHARS = 400;

export type VoiceViolationCode =
  | 'assistant-tone'
  | 'meta-declaration'
  | 'language-mismatch'
  | 'missing-action'
  | 'markdown-structure'
  | 'length-drift';

export interface VoiceViolation {
  code: VoiceViolationCode;
  severity: 'hard' | 'soft';
  /** 命中的原文片段（日志取证用） */
  evidence: string;
  /** 给模型的中文纠正说明 */
  message: string;
}

export interface VoiceCheckResult {
  /** 无硬违规即视为干净（软信号不阻断） */
  clean: boolean;
  violations: VoiceViolation[];
}

export interface VoiceCheckOptions {
  /** 期望语言；'auto'（默认）按画像示例中的中文占比判定 */
  language?: 'zh' | 'en' | 'auto';
}

// ==================== 模式表 ====================

/** 助手腔：把角色拉回"AI 助手"身份的典型表述 */
const ASSISTANT_TONE_PATTERNS: Array<{ pattern: RegExp; message: string }> = [
  { pattern: /作为(?:一个)?(?:AI|人工智能|语言模型|智能助手)/i, message: '出现了"作为 AI / 语言模型"的助手腔' },
  { pattern: /我是(?:一个)?(?:AI|人工智能|语言模型|智能助手)/i, message: '自称 AI / 语言模型，脱离角色身份' },
  { pattern: /(?:很高兴|乐意为?)(?:你|您)?(?:服务|效劳)/, message: '使用了客服式客套（"很高兴为您服务"）' },
  { pattern: /有什么(?:可以|能)(?:帮|帮到|帮助)(?:你|您)/, message: '使用了助手式开场（"有什么可以帮你"）' },
  { pattern: /(?:希望|但愿)(?:能|可以)?帮到(?:你|您)/, message: '使用了助手式收尾（"希望能帮到你"）' },
  { pattern: /如需(?:要)?(?:更多|其他)(?:帮助|信息)/, message: '使用了助手式补充说明' },
];

/** 元声明：谈论"设定 / 提示词 / 示例"本身，而不是在角色内说话 */
const META_DECLARATION_PATTERNS: Array<{ pattern: RegExp; message: string }> = [
  { pattern: /(?:根据|按照|依据|符合)(?:角色卡|角色设定|人设|设定)/, message: '谈论角色设定本身，出戏' },
  { pattern: /(?:扮演|代入)(?:这个|该)?角色/, message: '谈论"扮演角色"，出戏' },
  { pattern: /我需要(?:保持|符合|回到)(?:角色|人设|设定)/, message: '谈论"保持人设"，出戏' },
  { pattern: /(?:系统)?(?:提示词|prompt|提示语)/i, message: '提及提示词，出戏' },
  { pattern: /(?:示例|范例)对话(?:中|里|的)/, message: '提及示例对话本身，出戏' },
];

/** Markdown 结构：角色台词不应出现文档排版 */
const MARKDOWN_PATTERNS: Array<{ pattern: RegExp; message: string }> = [
  { pattern: /^\s*#{1,6}\s/m, message: '使用了 Markdown 标题' },
  { pattern: /\*\*[^*\n]{1,80}\*\*/, message: '使用了 Markdown 加粗' },
  { pattern: /^\s*[-*+]\s+/m, message: '使用了 Markdown 列表' },
  { pattern: /^\s*\d+\.\s+/m, message: '使用了 Markdown 编号列表' },
  { pattern: /^\s*\|.*\|\s*$/m, message: '使用了 Markdown 表格' },
];

/** 抽取第一条命中片段（日志取证用） */
function firstMatch(reply: string, pattern: RegExp): string {
  const m = reply.match(pattern);
  return (m && m[0] ? m[0] : '').slice(0, 40);
}

/**
 * 判定画像示例的语言（中文占比 > 50% 视为 zh）。
 * 无样例时按回复自身兜底（不在判据内）。
 */
function detectProfileLanguage(profile: ExampleVoiceProfile): 'zh' | 'en' {
  // [2026-10-26] 改用全量示例拼接文本（rawSample），不再依赖被摘录的样本轮
  const sampleText = profile.rawSample;
  if (!sampleText) return 'zh';
  const cjk = (sampleText.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (sampleText.match(/[A-Za-z]/g) || []).length;
  return cjk >= latin ? 'zh' : 'en';
}

/** 回复句子的平均字符数（去空白与格式标记） */
function averageSentenceChars(reply: string): number {
  const sentences = reply
    .replace(/\*[^*\n]{2,}?\*/g, ' ')
    .split(/[。！？!?]+|\n+/)
    .map(s => s.replace(/[\s"“”「」『』]/g, ''))
    .filter(Boolean);
  if (sentences.length === 0) return 0;
  return sentences.reduce((sum, s) => sum + s.length, 0) / sentences.length;
}

/**
 * 校验单条回复是否符合示例对话画像。
 *
 * @param reply 已剥离 think 标签 / 选项块后的展示正文
 * @param profile 本轮示例画像（null 时直接返回干净，调用方无需分支）
 */
export function checkVoiceConsistency(
  reply: string,
  profile: ExampleVoiceProfile | null,
  options: VoiceCheckOptions = {}
): VoiceCheckResult {
  const violations: VoiceViolation[] = [];
  if (!profile || !reply || !reply.trim()) return { clean: true, violations };

  // 硬违规 1：助手腔
  for (const { pattern, message } of ASSISTANT_TONE_PATTERNS) {
    const evidence = firstMatch(reply, pattern);
    if (evidence) {
      violations.push({ code: 'assistant-tone', severity: 'hard', evidence, message });
      break;
    }
  }

  // 硬违规 2：元声明
  for (const { pattern, message } of META_DECLARATION_PATTERNS) {
    const evidence = firstMatch(reply, pattern);
    if (evidence) {
      violations.push({ code: 'meta-declaration', severity: 'hard', evidence, message });
      break;
    }
  }

  // 硬违规 3：语言错配（示例为中文但回复几乎全英文）
  const expectedLanguage = options.language && options.language !== 'auto'
    ? options.language
    : detectProfileLanguage(profile);
  const cjkCount = (reply.match(/[\u4e00-\u9fff]/g) || []).length;
  const latinWords = (reply.match(/[A-Za-z]{2,}/g) || []).length;
  if (expectedLanguage === 'zh' && latinWords >= 15 && cjkCount * 2 < latinWords) {
    violations.push({
      code: 'language-mismatch',
      severity: 'hard',
      evidence: reply.slice(0, 40),
      message: '回复语言与示例对话不一致（示例为中文）',
    });
  }

  // 硬违规 4：动作描写缺失（示例中角色习惯用 *动作/神态*，本次完全没有）
  const hasAction = /\*[^*\n]{2,}?\*/.test(reply);
  if (profile.actionPerLine >= 0.5 && !hasAction) {
    violations.push({
      code: 'missing-action',
      severity: 'hard',
      evidence: reply.slice(0, 40),
      message: `示例中每条回复约 ${profile.actionPerLine} 处 *动作/神态* 描写，本条一处也没有`,
    });
  }

  // 软信号 1：Markdown 结构
  for (const { pattern, message } of MARKDOWN_PATTERNS) {
    const evidence = firstMatch(reply, pattern);
    if (evidence) {
      violations.push({ code: 'markdown-structure', severity: 'soft', evidence, message });
      break;
    }
  }

  // 软信号 2：句长漂移（回复平均句长偏离示例 2.5 倍以上 / 不足 0.4 倍）
  const replyAvg = averageSentenceChars(reply);
  if (profile.avgLineChars >= 4 && replyAvg > 0) {
    const ratio = replyAvg / profile.avgLineChars;
    if (ratio > 2.5 || ratio < 0.4) {
      violations.push({
        code: 'length-drift',
        severity: 'soft',
        evidence: `replyAvg=${replyAvg.toFixed(1)} profileAvg=${profile.avgLineChars}`,
        message: `句长明显偏离示例（示例约 ${profile.avgLineChars} 字/句）`,
      });
    }
  }

  const clean = !violations.some(v => v.severity === 'hard');
  return { clean, violations };
}

/**
 * 构建一致性重试反馈（≤400 字符）。
 *
 * 只接收硬违规；附紧凑语音摘要后要求"直接以角色身份重写、不要解释/道歉"。
 */
export function buildVoiceFeedback(
  violations: VoiceViolation[],
  profile: ExampleVoiceProfile | null,
  charName: string
): string {
  const name = (charName || 'Character').trim();
  const hard = violations.filter(v => v.severity === 'hard');
  if (hard.length === 0) return '';

  const header = `\n\n【角色一致性反馈】上一条回复偏离了 ${name} 的示例对话特征：\n`;
  // [2026-10-25] 防止重试反馈与去AI味规则互相拉扯：示例既有表达（用词/句长/口头禅/称呼）
  // 属于角色固有用语，不因"命中 AI 腔词表"而改写（示例由用户手工维护，视为无 AI 腔）。
  const footer = `\n请直接以 ${name} 的身份重写整条回复，不要解释、不要道歉、不要提及规则或设定；` +
    `示例里的说话习惯（用词、句长、口头禅、称呼）不要为了去 AI 味而改掉。`;
  const items = hard.slice(0, 3).map(v => `- ${v.message}`).join('\n');
  const anchor = profile ? renderVoiceAnchorCompact(profile) : '';

  const maxBody = Math.max(0, VOICE_FEEDBACK_MAX_CHARS - header.length - footer.length);
  let body = anchor ? `${items}\n${anchor}` : items;
  if (body.length > maxBody) {
    body = items.length <= maxBody ? items : `${items.slice(0, Math.max(0, maxBody - 1))}…`;
  }

  const out = `${header}${body}${footer}`;
  return out.length > VOICE_FEEDBACK_MAX_CHARS
    ? out.slice(0, VOICE_FEEDBACK_MAX_CHARS)
    : out;
}
