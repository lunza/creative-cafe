/**
 * 叙事记忆写入服务（Spec: improve-mobile-chat-memory-parity）
 *
 * 把「解析 <memoryEdit> 载荷 → 追加事件 → 覆盖事实 → 按轮次压缩摘要」这一套写入流程
 * 收敛到一处，供桌面端 IPC handler 与 LAN（移动端）对话管线共用，避免两端协议漂移。
 */

import {
  narrativeMemoryStore,
  type NarrativeMemoryStore,
  type NarrativeStats,
  type NarrativeArc,
} from './NarrativeMemoryStore';
import { parseMemoryWritePayload, type MemoryWriteLevel } from './memoryWriteParser';

export interface NarrativeIngestResult {
  success: boolean;
  insertedEvents: number;
  upsertedFacts: number;
  skipped: number;
  errors: string[];
  /** 本次触发的摘要压缩（未触发为 null） */
  compacted: Pick<NarrativeArc, 'fromSeq' | 'toSeq'> | null;
  stats: NarrativeStats;
}

/**
 * 写入一轮叙事记忆。
 * @param chatId 记忆会话键（与桌面端一致：角色卡名，回退角色卡 id）
 * @param turn 当前轮次（含本轮 user 消息的累计数量）
 * @param text 模型输出中的 <memoryEdit> 载荷（或兜底构造的 JSON）
 * @param compactEveryTurns 每多少轮把更早事件压成摘要（默认 10）
 */
export function ingestNarrativeMemory(
  chatId: string,
  turn: number,
  text: string,
  level: MemoryWriteLevel = 'lite',
  compactEveryTurns = 10,
  store: NarrativeMemoryStore = narrativeMemoryStore
): NarrativeIngestResult {
  const parsed = parseMemoryWritePayload(text, level);
  if (!parsed.ok) {
    return {
      success: false,
      insertedEvents: 0,
      upsertedFacts: 0,
      skipped: 0,
      errors: parsed.errors,
      compacted: null,
      stats: store.stats(chatId),
    };
  }

  const appended = store.appendEvents(chatId, parsed.events, turn);
  const facts = store.upsertFacts(chatId, parsed.facts, turn);
  const everyTurns = Number(compactEveryTurns) > 0
    ? Math.max(2, Math.floor(Number(compactEveryTurns)))
    : 10;
  const arc = store.compactIfNeeded(chatId, everyTurns);

  return {
    success: true,
    insertedEvents: appended.inserted,
    upsertedFacts: facts,
    skipped: appended.skipped,
    errors: parsed.errors,
    compacted: arc ? { fromSeq: arc.fromSeq, toSeq: arc.toSeq } : null,
    stats: store.stats(chatId),
  };
}
