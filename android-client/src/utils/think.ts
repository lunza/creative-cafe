/**
 * 思考标签拆分（[2026-10-22] 从 ChatScreen 抽出，供消息渲染与最近会话摘要共用）
 *
 * [2026-12-19] 对齐桌面端 stripThinkingTags：支持  thinking / <thinking> / <thought> 三种变体；
 * 未闭合标签仅在行首生效（避免正文中间的字面量被整段删掉）。
 */

const THINK_TAG_REGEX = /<(think|thinking|thought)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
const UNCLOSED_THINK_REGEX = /(?:^|\n)[ \t]*<(think|thinking|thought)\b[^>]*>([\s\S]*)$/i;

/** 从内容中提取全部思考块（合并）并返回剥离后正文 */
export function splitThink(content: string): { reasoning: string; body: string } {
  let reasoning = '';
  let body = String(content ?? '').replace(
    THINK_TAG_REGEX,
    (_m: string, _tag: string, inner: string) => {
      reasoning += (reasoning ? '\n' : '') + inner;
      return '';
    }
  );
  // 未闭合标签（流式/截断场景）：仅当位于行首时剥离并视为思考
  const unclosed = body.match(UNCLOSED_THINK_REGEX);
  if (unclosed) {
    const inner = unclosed[2] || '';
    if (inner.trim()) reasoning += (reasoning ? '\n' : '') + inner;
    body = body.slice(0, unclosed.index ?? body.length);
  }
  return { reasoning: reasoning.trim(), body: body.trim() };
}

/**
 * [2026-12-19 v2.6.0] 清洗历史消息中可能残留的协议标签（状态/选项/表情/记忆），
 * 避免手机端正文渲染直接把 <<<STATE_UPDATE>>> 之类标记显示出来。
 * 新消息在服务端已剥离，这里主要兜底旧数据与异常输出。
 *
 * [2026-12-20 v2.8.1] 增加残缺/未闭合标签容错：
 *  - 模型被中途停止/截断时会输出未闭合的 `<<<EXPRESSION>>>{"face":...}` 或尾部 `<<<` 碎片；
 *  - JSON 形式的表情负载不是旧的 `情绪键名` 格式，旧正则匹配不到；
 *  - 现在：先剥成对标签，再把未闭合的协议块从起始标记一路清到结尾，并清掉零散标记与尾部 `<<<` 残片。
 */
export function stripResidualProtocolTags(input: string): string {
  let s = String(input ?? '');

  // 1) 成对闭合标签（任意负载，包含 JSON 表情负载 / 跨行内容）
  s = s.replace(/<<<STATE_UPDATE>>>[\s\S]*?<<<END_STATE_UPDATE>>>/gi, '');
  s = s.replace(/<<<SUGGESTED_OPTIONS>>>[\s\S]*?<<<END_OPTIONS>>>/gi, '');
  s = s.replace(/<<<EXPRESSION>>>[\s\S]*?<<<END_EXPRESSION>>>/gi, '');
  s = s.replace(/<expression>[\s\S]*?<\/expression>/gi, '');
  s = s.replace(/<memoryEdit\b[^>]*>[\s\S]*?<\/memoryEdit>/gi, '');
  s = s.replace(/<!--\s*<suggestedOptions>[\s\S]*?<\/suggestedOptions>\s*-->/gi, '');
  s = s.replace(/<suggestedOptions>[\s\S]*?<\/suggestedOptions>/gi, '');

  // 2) 未闭合协议块（被截断/停止生成）：从起始标记清理到文本末尾
  s = s.replace(/<<<EXPRESSION>>>[\s\S]*$/i, '');
  s = s.replace(/<expression>[\s\S]*$/i, '');
  s = s.replace(/<<<STATE_UPDATE>>>[\s\S]*$/i, '');
  s = s.replace(/<<<SUGGESTED_OPTIONS>>>[\s\S]*$/i, '');
  s = s.replace(/<<<[^>\r\n]*OPTIONS[^>\r\n]*>>>[\s\S]*$/i, '');
  s = s.replace(/<memoryEdit\b[^>]*>[\s\S]*$/i, '');
  s = s.replace(/<suggestedOptions>[\s\S]*$/i, '');

  // 3) 孤立/残缺的协议标记（只剩开/闭标记或截断的 `<<<`）
  s = s.replace(/<<<\s*\/?\s*(?:END_)?(?:STATE_UPDATE|SUGGESTED_OPTIONS|OPTIONS|EXPRESSION)\s*>>>/gi, '');
  s = s.replace(/<\s*\/?\s*(?:END_)?(?:STATE_UPDATE|SUGGESTED_OPTIONS|EXPRESSION)\s*>/gi, '');
  // 行内残留的协议标记碎片（如行尾的 `<<<`、`<<<END_EXP` 之类）
  s = s.replace(/<<<[A-Za-z_]*(?:>>>)?\s*$/gm, '');
  s = s.replace(/<<<\s*$/gm, '');

  // 4) 清理多余空行
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '').trim();
}
