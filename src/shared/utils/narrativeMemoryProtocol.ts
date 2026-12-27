/**
 * 叙事记忆写入协议（共享文案）
 *
 * Spec: refactor-memory-table-to-narrative-timeline / Task 2
 *
 * 放在 shared 是因为主进程解析器与渲染层提示词注入都要用同一份协议文本，
 * 避免「主进程改了协议、渲染层还在发旧格式」的漂移。
 */

export type MemoryWriteLevel = 'lite' | 'structured';

/**
 * 生成给模型的写入协议说明（同步/异步整理共用）。
 * 只给自然语言键，不出现任何数字索引。
 */
export function buildMemoryWriteInstruction(level: MemoryWriteLevel = 'lite'): string {
  const common = `【记忆写入格式 - 必须严格遵守】
本轮结束后，把「本轮新发生、且值得长期记住」的剧情写进 <memoryEdit> 标签内的 JSON。
【输出顺序 - 最重要】先写正文，紧接着输出 <memoryEdit>{...}</memoryEdit>，然后再输出
<<<STATE_UPDATE>>>、<<<SUGGESTED_OPTIONS>>>、<<<EXPRESSION>>> 等系统标签。
绝对不要把 <memoryEdit> 放在这些标签之后：回复可能被长度限制截断，导致记忆丢失。
要求：
1. 用第三人称叙事，一条事件一句话，包含「谁 + 做了什么 + 结果」，不超过 60 字；
2. 每条事件都必须带 when：写剧情内的时间点（如「深夜」「次日清晨」「三天后的午后」），
   不要写现实日期或系统时间；时间必须延续注入的【当前剧情时间】，除非剧情明确推进、
   跨越或回忆，不得无故跳回更早的时段；
3. 只写本轮真实发生的内容，不推测、不重复已有事件、不写心理描写；
4. 没有值得记录的内容就输出 {"events":[]}；`;

  if (level === 'lite') {
    return `${common}
5. 只输出事件；summary 与 when 必填，其它字段可省略。

示例（正确顺序）：
正文……（角色表演）
<memoryEdit>
{"events":[{"summary":"莱西在仓库把钥匙交给了尼克","when":"深夜"}]}
</memoryEdit>
<<<STATE_UPDATE>>>affinity:1(对方主动关心自己，心里感到温暖)<<<END_STATE_UPDATE>>>`;
  }

  return `${common}
5. 每条事件 when 必填；who / where / importance 可选（0 日常、1 重要、2 关键）；
6. 事实档案只记录「会长期成立」的稳定信息（身份、关系、持有物、位置、伤势等），
   字段名用简短中文，同一实体同一字段只保留最新值。

示例（正确顺序）：
正文……（角色表演）
<memoryEdit>
{"events":[{"summary":"莱西在仓库把钥匙交给了尼克","who":["莱西","尼克"],"where":"仓库","when":"深夜","importance":2}],
 "facts":[{"entity":"莱西","field":"持有物","value":"仓库钥匙（已交给尼克）"}]}
</memoryEdit>
<<<STATE_UPDATE>>>affinity:1(对方主动关心自己，心里感到温暖)<<<END_STATE_UPDATE>>>`;
}
