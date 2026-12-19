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
 */
export function stripResidualProtocolTags(input: string): string {
  let s = String(input ?? '');
  s = s.replace(/<<<STATE_UPDATE>>>[\s\S]*?<<<END_STATE_UPDATE>>>/gi, '');
  s = s.replace(/<<<SUGGESTED_OPTIONS>>>[\s\S]*?<<<END_OPTIONS>>>/gi, '');
  s = s.replace(/<<<EXPRESSION>>>[\s\S]*?<<<END_EXPRESSION>>>/gi, '');
  s = s.replace(/<expression>[\s\S]*?<\/expression>/gi, '');
  s = s.replace(/<memoryEdit>[\s\S]*?<\/memoryEdit>/gi, '');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}
