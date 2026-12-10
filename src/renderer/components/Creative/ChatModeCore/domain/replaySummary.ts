/**
 * 逐轮回放摘要（纯函数）：把 v3 会话的消息流按轮次聚合成可读摘要。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 6.3.3
 * 依据：`spec.md` 九、UI 交互（逐轮回放摘要：每轮 brief + 关键裁决 + 缺席角色）。
 *
 * 设计约束：
 * - 纯函数、零副作用：不 import React / electronAPI / zustand / fs；
 * - 只读 `session.messages` 与 `session.cast`，不改动入参；
 * - 消息信封不持久化 effects 明细，`effectCount` 按本轮 `ruling` 消息条数近似
 *   （每条 ruling 在 `judgeProtocol.routeReport` 中对应一组 effects）。
 */
import type { ChatMessageEnvelope, ChatSessionV3 } from '../../../../../shared/types/chatMode.types';

/** 摘要正文最大字数（超出截断并追加省略号）。 */
export const REPLAY_SUMMARY_MAX_CHARS = 80;

/** 法官消息作者 id（与 `judgeProtocol` 的 `JUDGE_AUTHOR_ID` 一致）。 */
const JUDGE_AUTHOR_ID = 'judge';

/** 单轮回放摘要。 */
export interface ReplayRoundSummary {
  /** 轮次序号（从 1 开始，升序） */
  roundIndex: number;
  /** 本轮摘要文本（`brief` 消息；缺失时回落到裁决摘要） */
  brief: string;
  /** `brief` 是否由裁决摘要兜底 */
  briefFallback: boolean;
  /** 法官裁决 / 旁白摘要（截断 80 字，无则为空） */
  rulingSummary?: string;
  /** 关键裁决条数（近似 effects 组数） */
  effectCount: number;
  /** 本轮未产出消息的参与角色展示名 */
  absentRoles: string[];
}

/** 截断文本（按字符数，不破坏代理对之外的常见中文场景）。 */
export function truncateReplayText(text: string, max = REPLAY_SUMMARY_MAX_CHARS): string {
  const value = (text ?? '').trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

/** 角色展示名（与工作区其它面板口径一致）。 */
function roleDisplayName(role: ChatSessionV3['cast'][number]): string {
  return role.displayName || role.characterCardName || role.id;
}

/**
 * 构造逐轮回放摘要。
 *
 * - 仅聚合 `roundIndex >= 1` 的消息（自由模式 / 用户插话的 `roundIndex = 0` 不计入）；
 * - 轮次升序返回；
 * - `brief` 缺失时用本轮首条裁决摘要兜底，并置 `briefFallback = true`。
 */
export function buildReplaySummary(session: ChatSessionV3): ReplayRoundSummary[] {
  const messages: ChatMessageEnvelope[] = Array.isArray(session?.messages) ? session.messages : [];
  const cast = Array.isArray(session?.cast) ? session.cast : [];

  const grouped = new Map<number, ChatMessageEnvelope[]>();
  messages.forEach((message) => {
    if (!message || typeof message.roundIndex !== 'number' || !Number.isFinite(message.roundIndex)) return;
    if (message.roundIndex < 1) return;
    const bucket = grouped.get(message.roundIndex);
    if (bucket) {
      bucket.push(message);
    } else {
      grouped.set(message.roundIndex, [message]);
    }
  });

  const participatingRoles = cast.filter((role) => role.kind !== 'judge' && role.enabled !== false);

  return Array.from(grouped.keys())
    .sort((a, b) => a - b)
    .map((roundIndex) => {
      const roundMessages = grouped.get(roundIndex) ?? [];

      const briefMessage = roundMessages.find(
        (message) => message.kind === 'brief' && (message.content ?? '').trim().length > 0
      );
      const rulings = roundMessages.filter((message) => message.kind === 'ruling');
      const judgeNarration = roundMessages.find(
        (message) => message.kind === 'narration' && message.authorId === JUDGE_AUTHOR_ID
      );

      const rulingText = (rulings[0]?.content ?? judgeNarration?.content ?? '').trim();
      const briefText = (briefMessage?.content ?? '').trim();
      const briefFallback = !briefText && rulingText.length > 0;

      const authors = new Set(roundMessages.map((message) => message.authorId));
      const absentRoles = participatingRoles
        .filter((role) => !authors.has(role.id))
        .map((role) => roleDisplayName(role));

      return {
        roundIndex,
        brief: truncateReplayText(briefText || rulingText),
        briefFallback,
        rulingSummary: rulingText ? truncateReplayText(rulingText) : undefined,
        effectCount: rulings.length,
        absentRoles,
      };
    });
}
