/**
 * 人类表达分析结果解析（纯函数）
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 4
 *
 * 处理流程：剥离 think/thinking/reasoning 推理块 → 剥离 Markdown 代码围栏
 * → 提取 `<summary>` / `<trial>`（取最后一次出现）→ 最小化清理模型客套
 * → summary 超 400 字按字符截断。
 *
 * 降级策略（spec：缺标签时降级）：两个标签都缺 → 全文作 summary、trial 为空、fallback=true；
 * 只缺一个 → 缺失字段补空、fallback=true。不抛错，保证主流程可展示结果。
 */

import type { HumanStyleAnalysis } from '../../../shared/types/humanStyle';

/** summary 字数上限（spec：≤400 字） */
const SUMMARY_MAX_CHARS = 400;

/** 推理块（think / thinking / reasoning），大小写不敏感、跨行 */
const THINK_BLOCK = /<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi;
/** 未闭合的推理块（模型输出被截断时），从开标签吃到结尾 */
const UNCLOSED_THINK_BLOCK = /<(think|thinking|reasoning)>[\s\S]*$/i;
/** 独占一行的代码围栏（``` 或 ```ts 等） */
const CODE_FENCE_LINE = /^```[^\n]*$/gm;

/** 模型可能加的开场首行前缀（最小化清理） */
const POLITE_PREFIXES = ['以下是', '总结如下', '希望以上', '综上'];
/** 收尾客套行（如「以上。」） */
const POLITE_TRAILER = /^以上[。.！!？?]*$/;

/** 剥离推理块（先配对的，再兜底未闭合的） */
function stripThinkTags(text: string): string {
  return text.replace(THINK_BLOCK, '').replace(UNCLOSED_THINK_BLOCK, '');
}

/** 剥离独占一行的 Markdown 代码围栏 */
function stripCodeFences(text: string): string {
  return text.replace(CODE_FENCE_LINE, '');
}

/**
 * 最小化清理客套：仅当存在后续内容时，去掉以「以下是」「总结如下」等开头的首行，
 * 以及「以上。」这类收尾行。正文内容不做任何删改。
 */
function stripPoliteness(text: string): string {
  let lines = text.split('\n');
  if (lines.length > 1) {
    const first = lines[0].trim();
    if (POLITE_PREFIXES.some((prefix) => first.startsWith(prefix))) {
      lines = lines.slice(1);
    }
  }
  if (lines.length > 1) {
    const last = lines[lines.length - 1].trim();
    if (POLITE_TRAILER.test(last)) {
      lines = lines.slice(0, -1);
    }
  }
  return lines.join('\n').trim();
}

/**
 * 提取标签内容（取最后一次出现，避免模型先给草稿再给终稿时取到草稿）。
 * 标签存在但内容为空视为「缺失」。
 */
function extractLastTag(text: string, tag: 'summary' | 'trial'): string | null {
  const pattern = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  let content: string | null = null;
  for (const match of text.matchAll(pattern)) {
    content = match[1];
  }
  if (content === null) return null;
  const trimmed = stripPoliteness(content);
  return trimmed.length > 0 ? trimmed : null;
}

/** summary 超 400 字时按字符截断并加省略号 */
function limitSummary(summary: string): string {
  const chars = Array.from(summary);
  if (chars.length <= SUMMARY_MAX_CHARS) return summary;
  return `${chars.slice(0, SUMMARY_MAX_CHARS).join('')}…`;
}

/**
 * 解析 AI 返回的原文为 HumanStyleAnalysis。
 * 无随机性、无时间戳，同输入必同输出。
 */
export function parseHumanStyleAnalysis(raw: string): HumanStyleAnalysis {
  const cleaned = stripCodeFences(stripThinkTags(raw ?? ''));

  const summary = extractLastTag(cleaned, 'summary');
  const trial = extractLastTag(cleaned, 'trial');

  // 两个标签都缺：整段作为 summary（降级），保证 UI 总有内容可展示
  if (summary === null && trial === null) {
    return { summary: limitSummary(stripPoliteness(cleaned)), trial: '', fallback: true };
  }

  return {
    summary: summary === null ? '' : limitSummary(summary),
    trial: trial === null ? '' : trial,
    fallback: summary === null || trial === null,
  };
}
