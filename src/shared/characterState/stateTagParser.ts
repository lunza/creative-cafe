/**
 * 数值驱动角色状态系统——STATE_UPDATE 标签解析（多格式容错）。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 6.4
 * 位置：src/shared/characterState/ —— 主进程与渲染进程共用的单一事实来源。
 *
 * 标签格式（架构决策：专用标签，与表情 <<<EXPRESSION>>> / 选项 <<<SUGGESTED_OPTIONS>>> 互不冲突）：
 *   <<<STATE_UPDATE>>>affinity:3;trust:-2<<<END_STATE_UPDATE>>>
 * 无变化时 AI 输出 none 或省略整个标签（解析结果 deltas=[]）。
 *
 * 容错策略复用 parseExpressionFromContent 的成熟经验（expressionPrompts.ts）：
 * 1. 开始标记严格 <<<STATE_UPDATE>>>，结束标记前缀容错（AI 常缩写为 <<<END_STATE>>> 等）
 * 2. 结束标记残缺时匹配 [<>_] 包围的 END_STATE 前缀变体
 * 3. 仅有开始标记到文本末尾（AI 遗漏结束标记或被截断）
 * 4. 解析失败走安全默认：deltas=[]，状态不变（spec 约束：所有标签解析失败不得改状态）
 *
 * ⚠️ 与表情/选项标签的边界：本解析器只认 STATE_UPDATE 字样，
 * 不会误吞 <<<EXPRESSION>>> / <<<SUGGESTED_OPTIONS>>>（两者在 hooks 中先于本解析器剥离）。
 */
import { StateTagParseResult, StateUpdate } from './types';

/**
 * 解析单个键值项（key:delta 或 key:delta(理由)），非法项跳过。
 * 键名兼容中文（自定义态中文键名）与全角冒号；理由支持中英文括号，最长保留 80 字。
 */
function parseDeltaEntry(entry: string): StateUpdate | null {
  const m = entry.match(
    /^([\w\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\s*[:=：]\s*([+-]?\d+(?:\.\d+)?)\s*(?:[（(]\s*([^（）()]*?)\s*[）)])?\s*$/
  );
  if (!m) return null;
  const delta = Number(m[2]);
  if (!Number.isFinite(delta)) return null;
  const reason = String(m[3] ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return reason ? { key: m[1], delta, reason } : { key: m[1], delta };
}

/**
 * 解析标签体内部分号/逗号分隔的键值列表（none/空/省略 → 空数组）。
 *
 * ⚠️ [2026-12-27 重点修复] 不能直接用正则 split：v2.12.0 起每个键可带括号理由
 * `affinity:2(你主动关心我，让我安心)`，理由是一句话、天然带中文逗号/分号；
 * 旧实现先按 `[;,，；]` 切分会把一条记录切成两半，两项都解析失败 →
 * 整轮 STATE_UPDATE 全部丢弃（表现为数值不动、气泡没有变更记录）。
 * 现改为按「括号深度」扫描：只有深度为 0 时才把分隔符当作记录边界。
 */
export function parseStateUpdateBody(body: string): StateUpdate[] {
  if (!body) return [];
  const trimmed = body.trim();
  if (!trimmed || /^none$/i.test(trimmed)) return [];
  const entries: string[] = [];
  let buf = '';
  let depth = 0;
  for (const ch of trimmed) {
    if (ch === '(' || ch === '（') {
      depth += 1;
      buf += ch;
      continue;
    }
    if (ch === ')' || ch === '）') {
      depth = Math.max(0, depth - 1);
      buf += ch;
      continue;
    }
    const isSeparator = ch === ';' || ch === ',' || ch === '，' || ch === '；' || ch === '\n' || ch === '\r';
    if (depth === 0 && isSeparator) {
      if (buf.trim()) entries.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) entries.push(buf.trim());
  return entries.map(parseDeltaEntry).filter((x): x is StateUpdate => x !== null);
}

/** 多格式容错正则组（优先级从高到低，与表情解析器同构） */
const STATE_TAG_PATTERNS: Array<{ regex: RegExp; name: string }> = [
  // 主格式：完整开始+结束标记（大小写不敏感）
  { regex: /<<<STATE_UPDATE>>>([\s\S]*?)<<<END_STATE_UPDATE>>>/i, name: 'state-tag-full' },
  // 容错：结束标记缩写（END_STATE_UPDATE → END_STATE / END_STAT / END_STA 等前缀变体）
  { regex: /<<<STATE_UPDATE>>>([\s\S]*?)<<<END_STATE[A-Z_]*>>>/i, name: 'state-tag-end-abbreviated' },
  // 容错：结束标记残缺（<>_ 包围的 END_STATE 前缀）
  { regex: /<<<STATE_UPDATE>>>([\s\S]*?)[<>_]+END_STATE[A-Z_]*[<>_]+/i, name: 'state-tag-end-malformed' },
  // 容错：仅有开始标记到文本末尾（AI 遗漏结束标记或被 stop 截断）
  { regex: /<<<STATE_UPDATE>>>([\s\S]*?)\s*$/i, name: 'state-tag-unclosed' },
];

/**
 * 从 AI 回复内容解析 STATE_UPDATE 标签。
 * @returns { deltas: 增量列表; cleanedContent: 剥离标签后的内容; matchedPattern: 诊断用 }
 */
export function parseStateUpdateTag(content: string): StateTagParseResult {
  if (!content || typeof content !== 'string') {
    return { deltas: [], cleanedContent: content || '', matchedPattern: null };
  }
  for (const pattern of STATE_TAG_PATTERNS) {
    pattern.regex.lastIndex = 0;
    const m = content.match(pattern.regex);
    if (m) {
      const deltas = parseStateUpdateBody(m[1]);
      let cleanedContent = content.replace(m[0], '').trim();
      // 清理残留的孤立标记碎片（与表情解析器同一策略）
      // ⚠️ 跨标签污染守卫：仅当没有其它 <<<TAG>>> 结构残留时才剥离尾部括号碎片，
      // 否则会把兄弟标签（如表情 <<<EXPRESSION>>> 之于状态标签）的闭合括号 >>> 误当孤立碎片吃掉，
      // 使兄弟标签畸形、解析后残留 "UPDATE"/"EXPRESSION" 等碎片。孤立碎片（如 <<>>）无 <<<TAG> 前缀，仍会被清理。
      if (!/<<<[A-Z_][A-Z_]*>/.test(cleanedContent)) {
        cleanedContent = cleanedContent.replace(/[<>_]{2,}\s*$/, '').trim();
      }
      return { deltas, cleanedContent, matchedPattern: pattern.name };
    }
  }
  return { deltas: [], cleanedContent: content, matchedPattern: null };
}
