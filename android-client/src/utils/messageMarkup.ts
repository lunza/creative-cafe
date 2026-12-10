/**
 * 消息语义解析（Spec: refactor-mobile-bedside-chat-ux / Task 2）
 * [2026-10-22] 新增：把 AI/用户正文切成"块 + 行内片段"，供 RichMessageText 渲染。
 *
 * 覆盖范围（够用且不引入 markdown 依赖）：
 * - 块级：段落 / 标题 / 无序列表 / 有序列表 / 引用 / 代码块 / 分隔线；
 * - 行内：对白（「」“”中英引号）/ 动作（中文（）与 CJK 内容的半角括号、*…*）/ 加粗 / 行内代码。
 *
 * 关键约束：
 * - 代码块与行内代码内部一律不二次解析；
 * - 流式未闭合的单星号按动作处理（避免"先出现星号再消失"的闪烁）；
 * - 解析是纯函数、无平台依赖，可在 jest 中直接测试与做性能基线。
 */

export type InlineKind = 'text' | 'dialogue' | 'action' | 'bold' | 'code';

export interface InlineSegment {
  kind: InlineKind;
  /** 展示文本（对白保留引号；*…* 动作已剥离星号） */
  text: string;
}

export type MessageBlock =
  | { type: 'paragraph'; segments: InlineSegment[] }
  | { type: 'heading'; level: number; segments: InlineSegment[] }
  | { type: 'list'; ordered: boolean; items: InlineSegment[][] }
  | { type: 'quote'; segments: InlineSegment[] }
  | { type: 'code'; lang?: string; text: string }
  | { type: 'divider' };

/** 中日韩字符（用于判定半角括号/直角引号是否为中文语境） */
const CJK_REGEX = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;

const LIST_LINE_REGEX = /^\s*([-*+]|\d+[.)])\s+(.*)$/;
const ORDERED_LINE_REGEX = /^\s*\d+[.)]\s+/;
const QUOTE_LINE_REGEX = /^\s*>\s?/;
const FENCE_REGEX = /^\s*```(.*)$/;
const DIVIDER_REGEX = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const HEADING_REGEX = /^\s*(#{1,6})\s+(.*)$/;

function pushText(out: InlineSegment[], text: string): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === 'text') {
    last.text += text;
    return;
  }
  out.push({ kind: 'text', text });
}

/** 是否为可开启 *动作* 的上下文（避免 3*4 之类被误判） */
function canStartAction(prev: string): boolean {
  if (!prev) return true;
  if (/[\dA-Za-z]/.test(prev)) return false;
  return true;
}

/**
 * 行内解析。
 * 未闭合的 `*动作` 在流式期间按动作渲染（内容到行尾），闭合后样式不变，仅去掉星号。
 */
export function parseInline(input: string): InlineSegment[] {
  const s = String(input ?? '');
  const out: InlineSegment[] = [];
  let i = 0;

  while (i < s.length) {
    const ch = s[i];

    // 行内代码
    if (ch === '`') {
      const end = s.indexOf('`', i + 1);
      if (end > i + 1 && !s.slice(i + 1, end).includes('\n')) {
        out.push({ kind: 'code', text: s.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // 加粗 **…**
    if (ch === '*' && s[i + 1] === '*') {
      const end = s.indexOf('**', i + 2);
      if (end > i + 2) {
        out.push({ kind: 'bold', text: s.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
      // 未闭合的 ** 原样保留，避免吞掉后续正文
      pushText(out, '**');
      i += 2;
      continue;
    }

    // 对白：「…」
    if (ch === '「') {
      const end = s.indexOf('」', i + 1);
      if (end > i && !s.slice(i + 1, end).includes('\n')) {
        out.push({ kind: 'dialogue', text: s.slice(i, end + 1) });
        i = end + 1;
        continue;
      }
    }

    // 对白：“…”
    if (ch === '“') {
      const end = s.indexOf('”', i + 1);
      if (end > i && !s.slice(i + 1, end).includes('\n')) {
        out.push({ kind: 'dialogue', text: s.slice(i, end + 1) });
        i = end + 1;
        continue;
      }
    }

    // 对白："…"（仅中文语境，避免英文引号/URL 误判）
    if (ch === '"') {
      const end = s.indexOf('"', i + 1);
      if (end > i + 1) {
        const inner = s.slice(i + 1, end);
        if (!inner.includes('\n') && CJK_REGEX.test(inner)) {
          out.push({ kind: 'dialogue', text: s.slice(i, end + 1) });
          i = end + 1;
          continue;
        }
      }
    }

    // 动作：中文全角括号（…）
    if (ch === '（') {
      const end = s.indexOf('）', i + 1);
      if (end > i) {
        const inner = s.slice(i + 1, end);
        if (!inner.includes('\n') && inner.length <= 200 && CJK_REGEX.test(inner)) {
          out.push({ kind: 'action', text: s.slice(i, end + 1) });
          i = end + 1;
          continue;
        }
      }
    }

    // 动作：半角括号 (…)——仅当内部含中日韩字符
    if (ch === '(') {
      const end = s.indexOf(')', i + 1);
      if (end > i) {
        const inner = s.slice(i + 1, end);
        if (!inner.includes('\n') && inner.length <= 200 && CJK_REGEX.test(inner)) {
          out.push({ kind: 'action', text: s.slice(i, end + 1) });
          i = end + 1;
          continue;
        }
      }
    }

    // 动作：*…*（单星号）
    if (ch === '*') {
      let end = -1;
      for (let j = i + 1; j < s.length; j++) {
        if (s[j] === '\n') break;
        if (s[j] === '*' && s[j + 1] !== '*') {
          end = j;
          break;
        }
      }
      if (end > i + 1) {
        out.push({ kind: 'action', text: s.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
      // 流式未闭合：只要不是数字/字母紧邻，就把行尾内容按动作渲染
      if (end === -1 && canStartAction(i > 0 ? s[i - 1] : '')) {
        const rest = s.slice(i + 1).split('\n')[0];
        if (rest.trim().length >= 2) {
          out.push({ kind: 'action', text: rest });
          i = i + 1 + rest.length;
          continue;
        }
      }
    }

    pushText(out, ch);
    i += 1;
  }

  return out;
}

/** 把完整消息切成块 */
export function parseMessageMarkup(input: string): MessageBlock[] {
  const text = String(input ?? '').replace(/\r\n?/g, '\n');
  if (!text.trim()) return [];
  const lines = text.split('\n');
  const blocks: MessageBlock[] = [];
  let paragraph: string[] = [];
  let i = 0;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push({ type: 'paragraph', segments: parseInline(paragraph.join('\n')) });
    paragraph = [];
  };

  while (i < lines.length) {
    const line = lines[i];

    // 代码块
    const fence = line.match(FENCE_REGEX);
    if (fence) {
      flushParagraph();
      const lang = fence[1].trim();
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        body.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // 跳过结束围栏
      blocks.push({ type: 'code', lang: lang || undefined, text: body.join('\n') });
      continue;
    }

    // 空行 → 段落边界
    if (!line.trim()) {
      flushParagraph();
      i += 1;
      continue;
    }

    // 分隔线
    if (DIVIDER_REGEX.test(line)) {
      flushParagraph();
      blocks.push({ type: 'divider' });
      i += 1;
      continue;
    }

    // 标题
    const heading = line.match(HEADING_REGEX);
    if (heading) {
      flushParagraph();
      blocks.push({
        type: 'heading',
        level: Math.min(heading[1].length, 4),
        segments: parseInline(heading[2]),
      });
      i += 1;
      continue;
    }

    // 引用
    if (QUOTE_LINE_REGEX.test(line)) {
      flushParagraph();
      const quoteLines: string[] = [];
      while (i < lines.length && QUOTE_LINE_REGEX.test(lines[i])) {
        quoteLines.push(lines[i].replace(QUOTE_LINE_REGEX, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', segments: parseInline(quoteLines.join('\n')) });
      continue;
    }

    // 列表
    const listMatch = line.match(LIST_LINE_REGEX);
    if (listMatch) {
      flushParagraph();
      const ordered = ORDERED_LINE_REGEX.test(line);
      const items: InlineSegment[][] = [];
      while (i < lines.length) {
        const m = lines[i].match(LIST_LINE_REGEX);
        if (!m) break;
        if (ORDERED_LINE_REGEX.test(lines[i]) !== ordered) break;
        items.push(parseInline(m[2]));
        i += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    paragraph.push(line);
    i += 1;
  }

  flushParagraph();
  return blocks;
}

/** 用于摘要/复制的纯文本（剥离标记，保留换行语义） */
export function markupToPlainText(input: string): string {
  return parseMessageMarkup(input)
    .map(block => {
      switch (block.type) {
        case 'paragraph':
        case 'heading':
        case 'quote':
          return segmentsToPlain(block.segments);
        case 'list':
          return block.items.map(segmentsToPlain).join('\n');
        case 'code':
          return block.text;
        case 'divider':
          return '';
        default:
          return '';
      }
    })
    .filter(Boolean)
    .join('\n\n')
    .trim();
}

function segmentsToPlain(segments: InlineSegment[]): string {
  return segments
    .map(seg => {
      switch (seg.kind) {
        case 'action':
          return `（${seg.text}）`;
        case 'bold':
          return seg.text;
        default:
          return seg.text;
      }
    })
    .join('');
}
