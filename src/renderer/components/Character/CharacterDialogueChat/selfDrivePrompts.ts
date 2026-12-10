/**
 * 角色自驱（时间轴推进）提示词构建（Spec: add-character-self-drive）
 *
 * 背景：对话模式下 AI 角色一直由用户消息触发。用户希望角色能基于当前情况自驱，
 * 例如「打印莱西在早上 6 点到 12 点的行动」，让角色自由发挥，按时间轴推进。
 *
 * 设计取舍（用户已确认）：
 *  - 时间粒度用**相对时长**（接下来 N 小时），由 AI 从当前剧情时间往后推；
 *  - 单段 / 多段分段由用户在弹层里自选；
 *  - **纯 AI 自驱**：不插入用户消息，直接产出 assistant 叙述并入库。
 *
 * 纯函数模块：只负责「时间段文案」与「自驱任务提示词」，便于单测。
 */

/** 自驱时间段（相对时长） */
export interface SelfDriveRange {
  /** 时长（小时），支持 0.5 小时粒度 */
  hours: number;
  /** 可选：起始剧情时间（来自叙事记忆的【当前剧情时间】，如「深夜」）；无则由 AI 从最近剧情接续 */
  fromStoryTime?: string;
}

/** 合法的相对时长选项（小时） */
export const SELF_DRIVE_HOUR_OPTIONS: ReadonlyArray<{ hours: number; label: string }> = [
  { hours: 1, label: '接下来 1 小时' },
  { hours: 3, label: '接下来 3 小时' },
  { hours: 6, label: '接下来 6 小时' },
  { hours: 12, label: '接下来 12 小时' },
  { hours: 24, label: '接下来 24 小时' },
];

/** 单次自驱最多分段数（避免请求爆炸） */
export const SELF_DRIVE_MAX_SEGMENTS = 4;

/** 规范化时长：限制在 0.5 ~ 72 小时之间，非法值回退 6 小时 */
export function normalizeSelfDriveHours(hours: unknown): number {
  const value = Number(hours);
  if (!Number.isFinite(value) || value <= 0) return 6;
  return Math.min(72, Math.max(0.5, Math.round(value * 2) / 2));
}

/** 分段数规范化：1 ~ SELF_DRIVE_MAX_SEGMENTS */
export function normalizeSegmentCount(count: unknown): number {
  const value = Math.floor(Number(count));
  if (!Number.isFinite(value) || value < 1) return 1;
  return Math.min(SELF_DRIVE_MAX_SEGMENTS, value);
}

/** 时长文案：6 →「6 小时」，0.5 →「半小时」，1.5 →「1.5 小时」 */
export function formatHoursLabel(hours: number): string {
  const value = normalizeSelfDriveHours(hours);
  if (value === 0.5) return '半小时';
  if (Number.isInteger(value)) return `${value} 小时`;
  return `${value} 小时`;
}

/**
 * 生成单段的时间范围文案（用于气泡标签与提示词）。
 * 相对时长没有绝对起止时间，标签展示「自驱 · 6 小时」；有起点时展示「自驱 · 深夜起 6 小时」。
 */
export function formatSelfDriveLabel(range: SelfDriveRange): string {
  const duration = formatHoursLabel(range.hours);
  const from = range.fromStoryTime?.trim();
  return from ? `自驱 · ${from}起 ${duration}` : `自驱 · ${duration}`;
}

/** 把总时长均分为 segmentCount 段，返回每段时长（小时，保留 0.5 精度） */
export function splitSegments(hours: number, segmentCount: number): number[] {
  const total = normalizeSelfDriveHours(hours);
  const count = normalizeSegmentCount(segmentCount);
  const each = Math.round((total / count) * 2) / 2;
  const segments = new Array(count).fill(each);
  // 修正四舍五入误差，保证总和等于总时长
  let diff = Math.round((total - each * count) * 2) / 2;
  let i = count - 1;
  while (diff !== 0 && i >= 0) {
    const step = diff > 0 ? 0.5 : -0.5;
    segments[i] = Math.max(0.5, segments[i] + step);
    diff = Math.round((diff - step) * 2) / 2;
    i -= 1;
    if (i < 0 && diff !== 0) i = count - 1;
  }
  return segments;
}

/**
 * 构建自驱任务提示词（追加到 system prompt 末尾）。
 *
 * 约束要点：
 *  - 以角色视角叙述该时间段内的行动、见闻、心理，不等待用户输入；
 *  - 从当前剧情时间往后推进，不回溯已发生的内容；
 *  - 不替用户说话、不写用户的行动；
 *  - 保持既有输出标签（STATE_UPDATE / EXPRESSION）不变。
 */
export function buildSelfDrivePrompt(
  charName: string,
  userName: string,
  range: SelfDriveRange,
  segment?: { index: number; total: number; hours: number }
): string {
  const name = charName || 'Character';
  const user = userName && userName.trim() ? userName.trim() : 'User';
  const duration = formatHoursLabel(segment?.hours ?? range.hours);
  const from = range.fromStoryTime?.trim();
  const segmentLine = segment && segment.total > 1
    ? `\n本次是分 ${segment.total} 段推进中的第 ${segment.index} 段，只写这 ${duration}内的内容，不要提前写后续段落。`
    : '';
  const startLine = from
    ? `\n时间起点：${from}（从此刻往后推进 ${duration}）。`
    : `\n时间起点：紧接上一条消息的剧情时间，往后推进 ${duration}；若上文没有明确时间，就用钟点或「几小时后」这类自然说法自行交代。`;

  return `\n\n【角色自驱 · 时间轴推进】
本轮不是回复 ${user} 的消息，而是由系统推进时间，请你以 ${name} 的第一人称视角，自主叙述接下来 ${duration}内发生的事。${startLine}${segmentLine}

写作要求：
1. 只写 ${name} 自己的行动、见闻、心理与遇到的人事；不要替 ${user} 说话、行动或做决定，也不要等待 ${user} 回应。
2. 时间要真实流动：可以分几个小节写不同时刻（如「上午…」「临近中午…」），让 ${duration}的跨度读起来是过去的，而不是一个瞬间。
3. 内容要有实质推进：新的信息、新的处境或情绪变化；不要空泛抒情，也不要复述上文已发生的事。
4. 保持角色的性格、口吻与既有设定；按当前状态阶段的行为方式行动。
5. 结尾停在自然的时间点，不要刻意制造悬念或向 ${user} 提问。
6. 保留系统要求的末尾标签（状态更新 / 表情等），不要在正文里解释这些标签。`;
}

/** 自驱消息的来源标记（写入 ChatMessage.selfDrive，供气泡标签与重试判断） */
export interface SelfDriveMeta {
  hours: number;
  fromStoryTime?: string;
  segmentIndex?: number;
  segmentTotal?: number;
}

/** 气泡上的自驱标记文案：「自驱 · 6 小时」/「自驱 · 6 小时（1/3）」 */
export function formatSelfDriveBadge(meta: SelfDriveMeta): string {
  const base = `自驱 · ${formatHoursLabel(meta.hours)}`;
  if (meta.segmentTotal && meta.segmentTotal > 1 && meta.segmentIndex) {
    return `${base}（${meta.segmentIndex}/${meta.segmentTotal}）`;
  }
  return base;
}
