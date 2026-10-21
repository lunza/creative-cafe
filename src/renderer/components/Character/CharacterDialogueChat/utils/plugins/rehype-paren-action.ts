/**
 * [2026-10-20] rehype 插件：括号动作描写标记
 *
 * 背景：对话模式中「动作 / 心理描写」有两种写法——
 *   1. `*…*` 斜体 → 已由 MessageRenderer 的 `em` 组件映射为 `.message-renderer-action`；
 *   2. `（…）` 全角括号 → 此前完全没有任何语义标记，与旁白同色同重，
 *      导致整段回复缺少视觉锚点、需要逐字阅读才能分辨谁在说话（阅读疲劳主因之一）。
 *
 * 本插件把括号内容标记为 `span.message-renderer-action`，让「对白 / 动作 / 旁白」
 * 三类文本形成色相 + 底色 + 字重的三层区分。
 *
 * 保守匹配策略（宁可漏标，不可误标）：
 *  - 全角括号 `（…）`：内容需为 1-60 字符，含 `/` `\` 或 URL 特征时跳过；
 *  - 半角括号 `(…)`：内容必须含中日韩字符，且排除纯数字/单位、路径、URL；
 *  - 跳过 code / pre 上下文；
 *  - 跳过已在对白高亮（message-renderer-quote-highlight）或已有动作标记
 *    （message-renderer-action，来自 *…*）内部的节点，避免嵌套叠加。
 */
import type { Root } from 'hast';
import type { Plugin } from 'unified';
import { u } from 'unist-builder';

const CODE_TAGS = ['code', 'pre'];
// em / i 在 MessageRenderer 的 components 映射中同样被渲染为 .message-renderer-action，
// 其内部文本无需再次标记
const ACTION_TAGS = ['em', 'i'];
const SKIP_CLASSES = ['message-renderer-quote-highlight', 'message-renderer-action'];
const CJK_RE = /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/;

interface TextEntry {
  parent: any;
  index: number;
  value: string;
}

function hasClass(node: any, classes: string[]): boolean {
  const cls = node?.properties?.className;
  if (!Array.isArray(cls)) return false;
  return cls.some((c: string) => classes.includes(c));
}

/**
 * 递归收集可处理的文本节点，同时把 code / pre、已高亮的祖先节点整体排除。
 * 自建遍历（而非 unist-util-visit）是为了携带祖先上下文标记，
 * 并避免在遍历过程中 splice 已访问数组造成的索引漂移与重复处理。
 */
function collectTextNodes(node: any, skip: boolean, out: TextEntry[]): void {
  const children = node?.children as any[] | undefined;
  if (!children) return;

  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.type === 'text') {
      if (!skip) out.push({ parent: node, index: i, value: child.value || '' });
      continue;
    }
    if (!child.children) continue;
    const isElement = child.type === 'element';
    const nextSkip =
      skip ||
      (isElement &&
        (CODE_TAGS.includes(child.tagName || '') ||
          ACTION_TAGS.includes(child.tagName || '') ||
          hasClass(child, SKIP_CLASSES)));
    collectTextNodes(child, nextSkip, out);
  }
}

interface MatchInfo {
  start: number;
  end: number;
  open: string;
  close: string;
  content: string;
}

function isActionLike(content: string): boolean {
  if (!content) return false;
  // 路径 / URL / 文件引用不当作动作描写
  if (/[/\\]/.test(content)) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(content)) return false;
  return true;
}

function findMatches(value: string): MatchInfo[] {
  const patterns: Array<{ open: string; close: string; regex: RegExp; requireCjk: boolean }> = [
    { open: '\uFF08', close: '\uFF09', regex: /\uFF08([^\uFF08\uFF09]{1,60}?)\uFF09/g, requireCjk: false },
    { open: '(', close: ')', regex: /\(([^()]{1,60}?)\)/g, requireCjk: true },
  ];

  const found: MatchInfo[] = [];
  for (const { open, close, regex, requireCjk } of patterns) {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(value)) !== null) {
      const content = m[1];
      if (requireCjk && !CJK_RE.test(content)) continue;
      if (!isActionLike(content.trim())) continue;
      found.push({ start: m.index, end: m.index + m[0].length, open, close, content });
    }
  }

  found.sort((a, b) => a.start - b.start);
  const result: MatchInfo[] = [];
  let lastEnd = -1;
  for (const m of found) {
    if (m.start >= lastEnd) {
      result.push(m);
      lastEnd = m.end;
    }
  }
  return result;
}

function processValue(value: string): any[] | null {
  const matches = findMatches(value);
  if (matches.length === 0) return null;

  const children: any[] = [];
  let cursor = 0;
  for (const m of matches) {
    if (m.start > cursor) children.push(u('text', value.slice(cursor, m.start)));
    children.push(
      u('element', {
        tagName: 'span',
        properties: { className: ['message-renderer-action'] },
        children: [u('text', `${m.open}${m.content}${m.close}`)],
      })
    );
    cursor = m.end;
  }
  if (cursor < value.length) children.push(u('text', value.slice(cursor)));
  return children;
}

export const rehypeParenAction: Plugin<[], Root> = () => {
  return (tree: Root) => {
    const entries: TextEntry[] = [];
    collectTextNodes(tree, false, entries);

    // 倒序处理：先改后面的节点，保证前面节点的 index 仍然有效
    for (let i = entries.length - 1; i >= 0; i--) {
      const { parent, index, value } = entries[i];
      if (!parent || typeof index !== 'number') continue;
      if (!value || value.length < 3) continue;
      const replacement = processValue(value);
      if (replacement) parent.children.splice(index, 1, ...replacement);
    }
  };
};
