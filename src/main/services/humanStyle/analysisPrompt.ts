/**
 * 人类表达分析提示词构建（纯函数）
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 4
 *
 * 约束（spec Requirement: 分析提示词可实时查看）：
 * - 确定性：同一输入必产出逐字相同的 system/user（无随机数、无时间戳）；
 * - 抽样必须均匀覆盖全部样本（按数组顺序等步长抽取，而不是只取最近的）；
 * - 字符预算只按样本正文累计，达到预算即停止并标记 truncated，至少保留 1 条；
 * - 输出契约固定为 `<summary>` + `<trial>` 两个标签块。
 *
 * 该构建函数是「预览」与「实际发送」的唯一来源，因此任何展示逻辑都不得在此之外拼装提示词。
 */

import {
  HUMAN_STYLE_DEFAULT_SAMPLE_BUDGET_CHARS,
  HUMAN_STYLE_REJECT_NOTES_LIMIT,
  type HumanStylePrompt,
  type UserMessageSample,
} from '../../../shared/types/humanStyle';

/** buildHumanStyleAnalysisPrompt 入参 */
export interface HumanStylePromptInput {
  samples: UserMessageSample[];
  /** 样本正文预算（字符），缺省 HUMAN_STYLE_DEFAULT_SAMPLE_BUDGET_CHARS */
  budgetChars?: number;
  /** 上次「不通过」的原因（仅保留最近 N 条） */
  rejectNotes?: string[];
}

/** 被抽中的样本（content 可能因单条超预算被截断） */
interface PickedSample {
  sample: UserMessageSample;
  content: string;
}

/** 按 Array.from 计字符数 */
function charLength(text: string): number {
  return Array.from(text).length;
}

/** 按字符截断（中文/emoji 均按字数） */
function truncateChars(text: string, limit: number): string {
  const chars = Array.from(text);
  return chars.length <= limit ? text : chars.slice(0, Math.max(0, limit)).join('');
}

/**
 * 等步长抽样下标：n 条均匀分布在整个数组上，首尾都覆盖。
 * n >= len 时返回全部下标；n === 1 时取第 0 条（最旧，保证「至少 1 条」且从起点开始）。
 */
function uniformIndices(len: number, n: number): number[] {
  if (len <= 0 || n <= 0) return [];
  if (n >= len) return Array.from({ length: len }, (_, i) => i);
  if (n === 1) return [0];
  const indices: number[] = [];
  for (let k = 0; k < n; k += 1) {
    indices.push(Math.round((k * (len - 1)) / (n - 1)));
  }
  return indices;
}

/** 抽样结果 */
interface SamplingResult {
  picks: PickedSample[];
  truncated: boolean;
}

/**
 * 在字符预算内均匀抽样。
 * 先用「预算 / 平均单条字符」估算可容纳条数，再按等步长取下标；
 * 若估算条数的正文总和仍超预算则逐步减少条数（保证 totalChars ≤ budget）。
 * 只剩 1 条且该条超预算时，截断正文并标记 truncated（spec：至少保证 1 条进入）。
 */
function sampleWithinBudget(samples: UserMessageSample[], budget: number): SamplingResult {
  const len = samples.length;
  if (len === 0) return { picks: [], truncated: false };

  const sumOfContents = (indices: number[]): number =>
    indices.reduce((sum, i) => sum + charLength(samples[i].content), 0);

  const totalAllChars = samples.reduce((sum, s) => sum + charLength(s.content), 0);
  const average = Math.max(1, totalAllChars / len);

  let count = Math.max(1, Math.min(len, Math.floor(budget / average)));
  let indices = uniformIndices(len, count);
  while (count > 1 && sumOfContents(indices) > budget) {
    count -= 1;
    indices = uniformIndices(len, count);
  }

  const picks: PickedSample[] = indices.map((i) => ({ sample: samples[i], content: samples[i].content }));
  let truncated = count < len;
  if (picks.length === 1 && charLength(picks[0].content) > budget) {
    picks[0].content = truncateChars(picks[0].content, budget);
    truncated = true;
  }
  return { picks, truncated };
}

/** system 段：角色、硬性约束与输出契约 */
const SYSTEM_PROMPT = [
  '你要做的是「分析某位真实用户自己的说话/写作习惯」，用于让 AI 之后模仿他的表达方式。',
  '',
  '硬性要求：',
  '1. 只能基于下面给出的样本，样本里没有出现过的特征一律不许写，禁止编造、禁止猜测。',
  '2. 禁止空泛套话（例如「语言自然」「表达流畅」「有个人风格」「简洁有力」），每一条特征都必须具体、可执行、可被模仿。',
  '3. 只分析「怎么说」，不分析「说什么」：关注句长节奏、标点习惯、口语程度、开场/收尾方式、常用语气词、是否使用 Markdown/列表、书面连接词的使用情况等。',
  '4. 严格只输出下面两个标签块，不要输出任何标签之外的客套话、前言、解释或补充说明。',
  '',
  '输出格式（严格遵守）：',
  '<summary>',
  '人类表达风格总结，不超过 400 字。要写可执行的具体特征：句长节奏、标点习惯、口语程度、开场/收尾方式、常用语气词、是否用 Markdown/列表、书面连接词使用情况等。',
  '</summary>',
  '<trial>',
  '用该用户的语气和句式，写 3~6 句「像他会说的话」。不要解释，不要标注模仿对象。',
  '</trial>',
].join('\n');

/**
 * 构建分析提示词（预览与实际发送共用）。
 * sampleCount / totalChars 指「实际拼入」的条数与字符数。
 */
export function buildHumanStyleAnalysisPrompt(input: HumanStylePromptInput): HumanStylePrompt {
  const budget = Math.max(0, input.budgetChars ?? HUMAN_STYLE_DEFAULT_SAMPLE_BUDGET_CHARS);
  const { picks, truncated } = sampleWithinBudget(input.samples, budget);

  // 展示顺序：从新到旧（便于阅读）；稳定排序保持同龄样本的原顺序
  const ordered = [...picks].sort((a, b) => b.sample.createdAt - a.sample.createdAt);
  const lines = ordered.map((pick, index) => `[${index + 1}] ${pick.content}`);

  const sampleCount = ordered.length;
  const totalChars = ordered.reduce((sum, pick) => sum + charLength(pick.content), 0);
  const totalAllChars = input.samples.reduce((sum, s) => sum + charLength(s.content), 0);

  const parts: string[] = [
    '请分析下面这位用户的真实表达样本，按 system 里的格式要求输出。',
    '',
    '样本统计：',
    `- 样本总数：${input.samples.length} 条`,
    `- 样本总字符：${totalAllChars} 字`,
    `- 本次抽入：${sampleCount} 条（${totalChars} 字）`,
  ];
  if (truncated) {
    parts.push('- 注意：本次样本已按预算截断，仅覆盖其中一部分，请只就给出的样本下结论。');
  }

  parts.push('', '样本清单（编号仅表示展示顺序，按时间从新到旧）：', ...lines);

  const notes = (input.rejectNotes ?? [])
    .map((note) => note.trim())
    .filter((note) => note.length > 0)
    .slice(-HUMAN_STYLE_REJECT_NOTES_LIMIT);
  if (notes.length > 0) {
    parts.push(
      '',
      '<previous_rejection>',
      '上次试说未被用户接受，原因如下，本次分析要避免同类问题：',
      ...notes.map((note, index) => `${index + 1}. ${note}`),
      '</previous_rejection>'
    );
  }

  return {
    system: SYSTEM_PROMPT,
    user: parts.join('\n'),
    sampleCount,
    totalChars,
    truncated,
  };
}
