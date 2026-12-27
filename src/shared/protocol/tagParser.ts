/**
 * 统一协议标签解析器（桌面端 / LAN 共用，纯函数）。
 *
 * [2026-12-18] Spec: design-multi-model-orchestration-and-rp-prompt-audit / Task 2.4
 *
 * 解析并剥离：<memoryEdit>、<<<STATE_UPDATE>>>、<<<EXPRESSION>>>、
 * <<<SUGGESTED_OPTIONS>>> 等控制标签。所有解析器对残缺/缩写标记保持容错，
 * 解析失败不抛异常（安全默认：不修改状态/记忆）。
 */
import { parseStateUpdateTag as parseStateTagCore } from '../characterState/stateTagParser';
import type { ParsedProtocol } from '../modelAdaptation/types';

export interface ParseExpressionResult {
  emotion: string | null;
  cleanedContent: string;
  matchedPattern: string | null;
  matched: boolean;
}

const EXPRESSION_PATTERNS: Array<{ regex: RegExp; name: string }> = [
  { regex: /<<<EXPRESSION>>>\s*([a-z_][a-z0-9_]*)\s*<<<END_EXPRESSION>>>/i, name: 'text-marker' },
  { regex: /<<<EXPRESSION>>>\s*([a-z_][a-z0-9_]*)\s*$/i, name: 'text-marker-unclosed' },
  { regex: /<<<EXPRESSION>>>\s*([a-z_][a-z0-9_]*)\s*<<<END_EXP[A-Z]*>>>/i, name: 'text-marker-end-exp-abbreviated' },
  { regex: /[<>_]+EXPRESSION[<>_]+\s*([a-z_][a-z0-9_]*)\s*[<>_]+(?:END[_]*EXPRESSION|EXPRESSION)[<>_]+/i, name: 'text-marker-malformed' },
  { regex: /<<<EXPRESSION>>>\s*([a-z_][a-z0-9_]*)\s*[<>_]+END_EXP[A-Z]*[<>_]+/i, name: 'text-marker-malformed-end-exp' },
  { regex: /<<<EXPRESSION>>>\s*([a-z_][a-z0-9_]*)\s*<<<[^>]*EXPR[^>]*>>>/i, name: 'text-marker-expr-fallback' },
  { regex: /[<>_]+EXPRESSION[<>_]+\s*([a-z_][a-z0-9_]*)\s*$/i, name: 'text-marker-malformed-unclosed' },
  { regex: /\b([a-z_][a-z0-9_]*)\s*[<>_]+(?:END[_]*EXPRESSION|EXPRESSION)[<>_]+\s*$/i, name: 'text-marker-fallback-before' },
  { regex: /EXPRESSION[<>_]+\s*([a-z_][a-z0-9_]*)\s*[<>_]*\s*$/i, name: 'text-marker-fallback-after' },
  { regex: /<<<[A-Z_]{4,}>>>\s*([a-z_][a-z0-9_]*)\s*<<<END_[A-Z_]{4,}>>>\s*$/i, name: 'text-marker-generic' },
  { regex: /<<<[A-Z_]{4,}>>>\s*([a-z_][a-z0-9_]*)\s*$/i, name: 'text-marker-generic-unclosed' },
  { regex: /<expression>\s*([a-z_][a-z0-9_]*)\s*<\/expression>/i, name: 'plain-tag' },
  { regex: /<expression>\s*([a-z_][a-z0-9_]*)\s*$/i, name: 'plain-tag-unclosed' },
  // [2026-12-20 v2.8.1] 模型偶发输出 JSON 表情负载（<<<EXPRESSION>>>{"face":...}）或被截断的未闭合块：
  // 不再要求负载必须是 `情绪键名`，一律整体剥离（无法解析情绪时 emotion 保持 null）。
  { regex: /<<<EXPRESSION>>>[\s\S]*?<<<END_EXPRESSION>>>/i, name: 'text-marker-any-payload' },
  { regex: /<<<EXPRESSION>>>[\s\S]*<<<[^>]*EXPR[^>]*>>>/i, name: 'text-marker-any-payload-malformed-end' },
  { regex: /<<<EXPRESSION>>>[\s\S]*$/i, name: 'text-marker-any-payload-unclosed' },
  { regex: /<expression>[\s\S]*<\/expression>/i, name: 'plain-tag-any-payload' },
  { regex: /<expression>[\s\S]*$/i, name: 'plain-tag-any-payload-unclosed' },
];

export function parseExpressionTag(content: string): ParseExpressionResult {
  if (!content || typeof content !== 'string') {
    return { emotion: null, cleanedContent: content || '', matchedPattern: null, matched: false };
  }
  for (const pattern of EXPRESSION_PATTERNS) {
    pattern.regex.lastIndex = 0;
    const m = content.match(pattern.regex);
    if (m) {
      // [2026-12-20 v2.8.1] 任意负载兜底规则没有捕获组（JSON/残缺块），情绪保持 null 而不是抛错
      const emotion = m[1] ? m[1].toLowerCase() : null;
      let cleanedContent = content.replace(m[0], '').trim();
      // 跨标签污染守卫：仅在无其它 <<<TAG>>> 结构残留时清理尾部括号碎片
      if (!/<<<[A-Z_][A-Z_]*>/.test(cleanedContent)) {
        cleanedContent = cleanedContent.replace(/[<>_]{2,}\s*$/, '').trim();
      }
      return { emotion, cleanedContent, matchedPattern: pattern.name, matched: true };
    }
  }
  return { emotion: null, cleanedContent: content, matchedPattern: null, matched: false };
}

const OPTION_PATTERNS: Array<{ regex: RegExp; name: string }> = [
  { regex: /<<<SUGGESTED_OPTIONS>>>\s*([\s\S]*?)<<<END_OPTIONS>>>/i, name: 'text-marker' },
  { regex: /<<<SUGGESTED_OPTIONS>>>\s*([\s\S]*?)$/i, name: 'text-marker-unclosed' },
  { regex: /<<<[^>]*OPTIONS[^>]*>>>\s*([\s\S]*?)<<<[^>]*END[^>]*OPTIONS[^>]*>>>/i, name: 'text-marker-corrupted' },
  { regex: /<<<[^>]*OPTIONS[^>]*>>>\s*([\s\S]*?)$/i, name: 'text-marker-corrupted-unclosed' },
  { regex: /<!--\s*<suggestedOptions>([\s\S]*?)<\/suggestedOptions>\s*-->/i, name: 'html-comment' },
  { regex: /<suggestedOptions>([\s\S]*?)$/i, name: 'plain-tag-unclosed' },
  { regex: /<suggestedOptions>([\s\S]*?)<\/suggestedOptions>/i, name: 'plain-tag' },
  { regex: /\[suggested_options\]\s*([\s\S]*?)\[\/suggested_options\]/i, name: 'bracket-tag' },
];

export interface ParseOptionsResult {
  matched: boolean;
  options: string[];
  cleanedContent: string;
  matchedPattern?: string | null;
}

export function parseSuggestedOptions(content: string): ParseOptionsResult {
  if (!content || typeof content !== 'string') {
    return { matched: false, options: [], cleanedContent: content || '', matchedPattern: null };
  }
  for (const pattern of OPTION_PATTERNS) {
    pattern.regex.lastIndex = 0;
    const m = content.match(pattern.regex);
    if (!m) continue;
    const options = m[1]
      .split('\n')
      .map((line) =>
        line
          .replace(/^[①②③④⑤⑥⑦⑧⑨⑩]\s*/, '')
          .replace(/^\d+[\.\)、\)]\s*/, '')
          .replace(/^[-\*]\s*/, '')
          .replace(/^\(\d+\)\s*/, '')
          .trim()
      )
      .filter(
        (line) =>
          line.length > 0 &&
          !/^<<<|^<!--|^<suggestedOptions|^<\/suggestedOptions|^\[\/?suggested|^<<<END/i.test(line)
      )
      .slice(0, 3);
    const cleanedContent = content.replace(m[0], '').replace(/\n{3,}/g, '\n\n').trim();
    return { matched: true, options, cleanedContent, matchedPattern: pattern.name };
  }
  return { matched: false, options: [], cleanedContent: content, matchedPattern: null };
}

export interface ParseMemoryEditResult {
  matched: boolean;
  payload: string | null;
  validJson: boolean;
  cleanedContent: string;
}

const MEMORY_EDIT_REGEX = /<memoryEdit[^>]*>([\s\S]*?)<\/memoryEdit>/i;

export function parseMemoryEdit(content: string): ParseMemoryEditResult {
  if (!content || typeof content !== 'string') {
    return { matched: false, payload: null, validJson: false, cleanedContent: content || '' };
  }
  const m = content.match(MEMORY_EDIT_REGEX);
  if (!m) {
    return { matched: false, payload: null, validJson: false, cleanedContent: content };
  }
  const payload = m[1] ?? '';
  let validJson = false;
  try {
    const parsed = JSON.parse(payload);
    validJson = !!parsed && typeof parsed === 'object' && !Array.isArray(parsed);
  } catch {
    validJson = false;
  }
  const cleanedContent = content
    .replace(/<memoryEdit[^>]*>[\s\S]*?<\/memoryEdit>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { matched: true, payload, validJson, cleanedContent };
}

export interface ParseStateResult {
  matched: boolean;
  deltas: Array<{ key: string; delta: number }>;
  cleanedContent: string;
  matchedPattern: string | null;
}

export function parseStateUpdate(content: string): ParseStateResult {
  const res = parseStateTagCore(content);
  return {
    matched: !!res.matchedPattern,
    deltas: res.deltas,
    cleanedContent: res.cleanedContent,
    matchedPattern: res.matchedPattern,
  };
}

/**
 * 统一解析整条回复：按桌面端既有剥离顺序 options → expression → state → memory，
 * 返回剥离后的正文与各协议负载。
 */
export function parseProtocol(content: string): ParsedProtocol {
  const input = typeof content === 'string' ? content : '';
  let current = input;

  const optionsRes = parseSuggestedOptions(current);
  current = optionsRes.cleanedContent;

  const exprRes = parseExpressionTag(current);
  current = exprRes.cleanedContent;

  const stateRes = parseStateUpdate(current);
  current = stateRes.cleanedContent;

  const memRes = parseMemoryEdit(current);
  current = memRes.cleanedContent;

  return {
    prose: current.trim(),
    state: { matched: stateRes.matched, deltas: stateRes.deltas },
    memoryEdit: {
      matched: memRes.matched,
      payload: memRes.payload,
      validJson: memRes.validJson,
    },
    expression: { matched: exprRes.matched, emotion: exprRes.emotion },
    options: { matched: optionsRes.matched, options: optionsRes.options },
  };
}

/** 仅剥离协议标签，保留正文（供流转/展示/校验使用） */
export function stripProtocolTags(content: string): string {
  return parseProtocol(content).prose;
}
