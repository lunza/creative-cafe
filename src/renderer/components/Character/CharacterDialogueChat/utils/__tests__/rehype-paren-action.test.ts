/**
 * [2026-10-20] rehypeParenAction 运行时验证
 *
 * 目的：证明括号动作标记插件在真实 remark/rehype 管线中确实产出
 * `span.message-renderer-action`，且不污染代码块、不误伤数字与路径。
 */
import { describe, it, expect } from 'vitest';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import { visit } from 'unist-util-visit';
import { rehypeParenAction } from '../plugins/rehype-paren-action';

/** markdown → mdast → hast → rehypeParenAction → 收集动作文本 */
function collectActions(markdown: string): string[] {
  const md = unified().use(remarkParse).use(remarkGfm);
  const mdast = md.runSync(md.parse(markdown));
  // unified 的 Processor 泛型在此处推断过窄，测试内放宽为 any
  const rehype: any = unified().use(remarkRehype);
  const hast: any = rehype.runSync(mdast);
  // Plugin 返回的 Transformer 带 `this: Processor` 约定，直接调用需放宽类型
  const transformer: any = (rehypeParenAction as any)();
  transformer(hast);

  const found: string[] = [];
  visit(hast, 'element', (node: any) => {
    const cls = node.properties?.className;
    if (!Array.isArray(cls) || !cls.includes('message-renderer-action')) return;
    visit(node, 'text', (t: any) => found.push(t.value));
  });
  return found;
}

describe('rehypeParenAction', () => {
  it('标记全角括号动作描写，并保留括号本体', () => {
    expect(collectActions('他笑了笑（指尖在桌面上敲了两下）。')).toEqual([
      '（指尖在桌面上敲了两下）',
    ]);
  });

  it('标记含中日韩字符的半角括号', () => {
    expect(collectActions('She paused (轻轻叹了口气) and continued.')).toEqual([
      '(轻轻叹了口气)',
    ]);
  });

  it('不标记纯数字/单位半角括号，避免误伤', () => {
    expect(collectActions('公式 f(x) = 2 与 (3) 都不应被标记。')).toEqual([]);
  });

  it('不标记路径与链接', () => {
    expect(collectActions('详见（docs/README.md）与 (https://a.com/x)。')).toEqual([]);
  });

  it('不污染代码块内容', () => {
    const markdown = ['```ts', 'const a = fn(测试内容);', '```'].join('\n');
    expect(collectActions(markdown)).toEqual([]);
  });

  it('不污染行内代码', () => {
    expect(collectActions('调用 `fn(参数说明)` 即可。')).toEqual([]);
  });

  it('同一段落内多个括号动作各自标记', () => {
    expect(collectActions('（起身）他走向窗边（推开窗）。')).toEqual(['（起身）', '（推开窗）']);
  });
});
