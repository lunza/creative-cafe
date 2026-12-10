/**
 * 思考标签拆分（[2026-10-22] 从 ChatScreen 抽出，供消息渲染与最近会话摘要共用）
 */

const THINK_TAG_REGEX = /<think>([\s\S]*?)<\/think>/gi;

/** 从内容中提取全部 <think> 块（合并）并返回剥离后正文 */
export function splitThink(content: string): { reasoning: string; body: string } {
  let reasoning = '';
  const body = String(content ?? '').replace(THINK_TAG_REGEX, (_m: string, inner: string) => {
    reasoning += (reasoning ? '\n' : '') + inner;
    return '';
  });
  return { reasoning: reasoning.trim(), body: body.trim() };
}
