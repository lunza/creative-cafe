/**
 * 剧情时间点识别（纯函数，主进程与渲染层共用）
 *
 * [2026-12-06] 背景：
 *  - 叙事记忆默认 `lite` 写入档位早期只要求 summary，模型几乎不输出 when，
 *    `storyTime` 恒为空 → 注入文本只剩「第 N 轮」，角色失去时间感（深夜却说早上的事）。
 *  - 这里用固定词表 + `indexOf`（刻意不用正则，规避本项目中文正则末字误写的高危坑）
 *    从事件摘要里尽力还原时间点，作为写入与注入两侧的兜底，也兼容历史数据。
 *
 * 规则：
 *  1. 优先取开头（索引 ≤2）的时间词，如「深夜，她…」「第二天清晨，…」；
 *  2. 开头没有时取**最后一次**出现的时间词，兼容「她想起早上的事，现在已经是深夜」；
 *  3. 相对日期与时段相邻时合并，如「第二天」+「清晨」→「第二天清晨」；
 *  4. 识别不到返回 undefined，绝不臆造时间。
 */

const TIME_OF_DAY_WORDS = [
  '凌晨', '清晨', '早晨', '早上', '上午', '中午', '午后',
  '下午', '傍晚', '黄昏', '晚上', '夜晚', '夜里', '深夜', '午夜', '半夜',
  // 「雨夜/雪夜」在叙事摘要里等价于夜晚时间点，一并识别
  '雨夜', '雪夜',
];

const RELATIVE_TIME_WORDS = ['第二天', '次日', '翌日', '当天', '几天后', '数日后', '一周后', '一个月后'];

interface TimeHit {
  text: string;
  index: number;
}

/** 收集全部时间词命中；相对日期与紧邻时段合并为一个命中 */
function collectTimeHits(text: string): TimeHit[] {
  const hits: TimeHit[] = [];

  for (const rel of RELATIVE_TIME_WORDS) {
    let from = 0;
    while (true) {
      const index = text.indexOf(rel, from);
      if (index < 0) break;
      const tod = TIME_OF_DAY_WORDS.find((w) => text.startsWith(w, index + rel.length));
      hits.push({ text: tod ? `${rel}${tod}` : rel, index });
      from = index + rel.length;
    }
  }

  for (const tod of TIME_OF_DAY_WORDS) {
    let from = 0;
    while (true) {
      const index = text.indexOf(tod, from);
      if (index < 0) break;
      const covered = hits.some((h) => index >= h.index && index < h.index + h.text.length);
      if (!covered) hits.push({ text: tod, index });
      from = index + tod.length;
    }
  }

  return hits;
}

/**
 * 从事件摘要中推断剧情时间点。
 *
 * @param text 事件摘要（也可传开场白等剧情文本）
 * @returns 时间点文本（如「深夜」「第二天清晨」），识别不到返回 undefined
 */
export function inferStoryTimeFromText(text: string): string | undefined {
  const value = String(text ?? '').trim();
  if (!value) return undefined;

  const hits = collectTimeHits(value);
  if (hits.length === 0) return undefined;

  const nearStart = hits
    .filter((h) => h.index <= 2)
    .sort((a, b) => a.index - b.index)[0];
  if (nearStart) return nearStart.text;

  // 开头没有时间词时取最后一次出现，通常更接近当前时间
  return hits.sort((a, b) => b.index - a.index)[0].text;
}
