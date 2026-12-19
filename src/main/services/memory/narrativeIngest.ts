/**
 * 叙事记忆写入服务（Spec: improve-mobile-chat-memory-parity）
 *
 * 把「解析 <memoryEdit> 载荷 → 追加事件 → 覆盖事实 → 按轮次压缩摘要」这一套写入流程
 * 收敛到一处，供桌面端 IPC handler 与 LAN（移动端）对话管线共用，避免两端协议漂移。
 *
 * [2026-12-19 v2.4.9] 新增预算触顶自动整理：写入后估算注入规模，当逼近记忆预算
 * （≥85% 或被截断）时，把「最近 N 轮之外」的未摘要旧事件继续压成摘要，
 * 让注入上下文始终收敛在预算内，不再无限膨胀（确定性拼接，不调用模型）。
 */

import {
  narrativeMemoryStore,
  type NarrativeMemoryStore,
  type NarrativeStats,
  type NarrativeArc,
} from './NarrativeMemoryStore';
import { parseMemoryWritePayload, type MemoryWriteLevel } from './memoryWriteParser';
import { renderMemoryContext, resolveMemoryBudget } from './memoryContextBuilder';

/** 自动整理触发阈值：渲染后的记忆 token 达到预算的该比例即触发（v2.4.9） */
export const MEMORY_AUTO_ORGANIZE_TRIGGER_RATIO = 0.85;
/** 自动整理单次写入最多追加的压缩批次数（防无限循环） */
const MAX_AUTO_ORGANIZE_BATCHES = 6;
/** 自动整理每批合并的事件条数 */
const AUTO_ORGANIZE_BATCH_EVENTS = 40;

export interface NarrativeIngestResult {
  success: boolean;
  insertedEvents: number;
  upsertedFacts: number;
  skipped: number;
  errors: string[];
  /** 本次触发的摘要压缩（未触发为 null） */
  compacted: Pick<NarrativeArc, 'fromSeq' | 'toSeq'> | null;
  /** 预算触顶自动整理额外压缩的批次数（v2.4.9，0 = 未触发） */
  autoCompacted?: number;
  stats: NarrativeStats;
}

/** 估算当前记忆按注入规则渲染后的 token 规模（与 buildMemoryContext 同源裁剪逻辑） */
function estimateInjectedMemory(
  store: NarrativeMemoryStore,
  chatId: string,
  budget: number
): { tokens: number; truncated: boolean } {
  const events = store.getRecentEvents(chatId, 400);
  const arcs = store.getArcs(chatId);
  const facts = store.getFacts(chatId, 200);
  if (events.length === 0 && arcs.length === 0 && facts.length === 0) {
    return { tokens: 0, truncated: false };
  }
  const rendered = renderMemoryContext({ events, arcs, facts, budgetTokens: budget });
  return { tokens: rendered.tokens, truncated: rendered.truncated };
}

/**
 * 写入一轮叙事记忆。
 * @param chatId 记忆会话键（与桌面端一致：角色卡名，回退角色卡 id）
 * @param turn 当前轮次（含本轮 user 消息的累计数量）
 * @param text 模型输出中的 <memoryEdit> 载荷（或兜底构造的 JSON）
 * @param compactEveryTurns 每多少轮把更早事件压成摘要（默认 10）
 * @param store 记忆存储（默认全局单例）
 * @param organizeOptions.maxContextTokens 上下文窗口（推算记忆预算与自动整理触发阈值）
 */
export function ingestNarrativeMemory(
  chatId: string,
  turn: number,
  text: string,
  level: MemoryWriteLevel = 'lite',
  compactEveryTurns = 10,
  store: NarrativeMemoryStore = narrativeMemoryStore,
  organizeOptions?: { maxContextTokens?: number }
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
      autoCompacted: 0,
      stats: store.stats(chatId),
    };
  }

  const appended = store.appendEvents(chatId, parsed.events, turn);
  const facts = store.upsertFacts(chatId, parsed.facts, turn);
  const everyTurns = Number(compactEveryTurns) > 0
    ? Math.max(2, Math.floor(Number(compactEveryTurns)))
    : 10;
  const arc = store.compactIfNeeded(chatId, everyTurns);

  // [2026-12-19 v2.4.9] 预算触顶自动整理：最近 everyTurns 轮保持原文，窗口外旧事件继续压摘要
  let autoCompacted = 0;
  try {
    const budget = resolveMemoryBudget(organizeOptions?.maxContextTokens);
    const triggerTokens = Math.floor(budget * MEMORY_AUTO_ORGANIZE_TRIGGER_RATIO);
    let estimate = estimateInjectedMemory(store, chatId, budget);
    while ((estimate.truncated || estimate.tokens >= triggerTokens) && autoCompacted < MAX_AUTO_ORGANIZE_BATCHES) {
      const cutoff = store.getMaxTurn(chatId) - everyTurns;
      if (cutoff <= 0) break;
      const nextArc = store.compactOldestUpToTurn(chatId, cutoff, AUTO_ORGANIZE_BATCH_EVENTS);
      if (!nextArc) break;
      autoCompacted += 1;
      estimate = estimateInjectedMemory(store, chatId, budget);
    }
  } catch {
    /* 自动整理失败不影响写入主流程 */
  }

  return {
    success: true,
    insertedEvents: appended.inserted,
    upsertedFacts: facts,
    skipped: appended.skipped,
    errors: parsed.errors,
    compacted: arc ? { fromSeq: arc.fromSeq, toSeq: arc.toSeq } : null,
    autoCompacted,
    stats: store.stats(chatId),
  };
}
