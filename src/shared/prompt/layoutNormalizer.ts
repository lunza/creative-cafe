/**
 * 对话排版归一化 —— 消除「动作段 / 台词段」机械交替的八股文排版。
 *
 * [2026-12-18 v2.4.4] 用户反馈：DeepSeek 回复固定为
 *   一段动作描写 → 空行 → 一句角色台词 → 空行 → 一段动作描写……
 * 这种「八股文」节奏让人一眼看出 AI 生成。提示词层已加入反八股规则，
 * 但历史消息本身仍是八股格式（会作为 few-shot 持续误导模型），
 * 因此需要一个确定性的文本归一化：把相邻的「纯动作段」与「纯台词段」
 * 之间的空行去掉、合并为同一段（不改语义、不删内容）。
 *
 * 纯函数，桌面端与 LAN 共用。
 */

const QUOTE_DIALOGUE_RE = /"[^"\n]+"|“[^”\n]+”|「[^」\n]+」/;
const ACTION_MARK_RE = /（[^）\n]+）|\([^)\n]+\)|\*[^*\n]+\*/;
/** 未加引号的「角色名: 台词」行（角色名可含空格） */
const SPEAKER_LINE_RE = /(^|\n)\s*[^\n:：]{1,40}\s*[:：]\s*\S/;

type ParagraphKind = 'action' | 'dialogue' | 'mixed';

function classifyParagraph(paragraph: string): ParagraphKind {
  const hasQuoteDialogue = QUOTE_DIALOGUE_RE.test(paragraph);
  const hasSpeakerDialogue = SPEAKER_LINE_RE.test(paragraph);
  const hasDialogue = hasQuoteDialogue || hasSpeakerDialogue;
  const hasAction = ACTION_MARK_RE.test(paragraph) || (!hasDialogue && paragraph.trim().length > 0);
  if (hasDialogue && hasAction) return 'mixed';
  if (hasDialogue) return 'dialogue';
  return 'action';
}

/**
 * 归一化八股排版：
 * - 按空行切段；
 * - 当相邻段的类型是 action ↔ dialogue（或 dialogue ↔ action）交替时，
 *   去掉两者之间的空行，改用单个换行连接（保留可读性，但不再是一段一行）；
 * - 若出现 mixed 段（动作与台词已经融合在同一段）则保留原有空行节奏；
 * - 不会删除或改写任何文字，只调整段落之间的空行。
 *
 * 示例：
 *   （她把手机翻了个身）\n\n"你这人……"\n\n（她停了两秒）\n\n"我还没说完。"
 *   → （她把手机翻了个身）\n"你这人……"\n（她停了两秒）\n"我还没说完。"
 */
export function normalizeFormulaicLayout(text: string): string {
  if (!text || typeof text !== 'string') return text;
  // 只处理纯正文：如果包含协议标签，仅处理标签前部分（标签区不动）
  const protocolIdx = text.search(/<(?:memoryEdit)\b|<<<[A-Z_]+>>>/);
  const hasProtocol = protocolIdx >= 0;
  const body = hasProtocol ? text.slice(0, protocolIdx) : text;
  const tail = hasProtocol ? text.slice(protocolIdx) : '';

  const rawParagraphs = body.split(/\n\s*\n/);
  if (rawParagraphs.length < 2) return text;

  const chunks: Array<{ kind: ParagraphKind; text: string }> = rawParagraphs
    .map(p => ({ kind: classifyParagraph(p), text: p.replace(/^\s+|\s+$/g, '') }))
    .filter(c => c.text.length > 0);
  if (chunks.length < 2) return text;

  // 判断是否存在至少一对 action↔dialogue 交替（避免对自然文本做无意义改动）
  let hasAlternation = false;
  for (let i = 1; i < chunks.length; i++) {
    const prev = chunks[i - 1].kind;
    const cur = chunks[i].kind;
    if (
      (prev === 'action' && cur === 'dialogue') ||
      (prev === 'dialogue' && cur === 'action')
    ) {
      hasAlternation = true;
      break;
    }
  }
  if (!hasAlternation) return text;

  // 合并相邻的 action↔dialogue 交替对：用单个换行连接，其余保持空行
  const out: string[] = [chunks[0].text];
  for (let i = 1; i < chunks.length; i++) {
    const prev = chunks[i - 1].kind;
    const cur = chunks[i].kind;
    const alternating =
      (prev === 'action' && cur === 'dialogue') ||
      (prev === 'dialogue' && cur === 'action');
    out.push(alternating ? '\n' : '\n\n');
    out.push(chunks[i].text);
  }
  return out.join('') + (tail ? `\n\n${tail}` : '');
}
