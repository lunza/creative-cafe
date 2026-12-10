/**
 * 叙事记忆 IPC handler
 *
 * Spec: refactor-memory-table-to-narrative-timeline / Task 5-7
 *
 * 通道（全部以 `memory:narrative:` 前缀，与旧表格通道并存，互不影响）：
 *  - getContext   读取预算化注入文本（对话注入用）
 *  - ingest       解析模型输出的 <memoryEdit> JSON 并落库
 *  - list         面板读取（事件 / 事实 / 摘要 / 统计）
 *  - search       按关键词/实体/轮次检索
 *  - updateEvent  编辑单条事件摘要
 *  - deleteEvent  删除单条事件
 *  - clear        清空该会话叙事记忆
 *  - snapshot     导出快照（卷回/备份）
 *  - restore      恢复快照
 *  - migrateFromTable 旧表格一次性迁移
 */
import { ipcMain } from 'electron';
import { narrativeMemoryStore } from '../../../services/memory/NarrativeMemoryStore';
import { buildMemoryContext, resolveMemoryBudget } from '../../../services/memory/memoryContextBuilder';
import { ingestNarrativeMemory } from '../../../services/memory/narrativeIngest';
import type { MemoryWriteLevel } from '../../../services/memory/memoryWriteParser';
import { migrateTableToNarrative } from '../../../services/memory/narrativeMigration';
import { addLog } from '../../../services/memory/logger';

function normalizeLevel(level: unknown): MemoryWriteLevel {
  return level === 'structured' ? 'structured' : 'lite';
}

export function registerNarrativeMemoryHandlers(): void {
  ipcMain.handle(
    'memory:narrative:getContext',
    async (_e, chatId: string, opts?: { maxContextTokens?: number; budgetTokens?: number }) => {
      try {
        const result = buildMemoryContext(chatId, {
          maxContextTokens: opts?.maxContextTokens,
          budgetTokens: opts?.budgetTokens,
        });
        const stats = narrativeMemoryStore.stats(chatId);
        addLog(
          `[NarrativeMemory] 注入上下文: chatId=${chatId}, tokens=${result.tokens}/${result.budget}, events=${result.includedEvents}, arcs=${result.includedArcs}, facts=${result.includedFacts}, currentTime=${result.currentStoryTime ?? '未记录'}, truncated=${result.truncated}`,
          'info'
        );
        return { success: true, ...result, stats };
      } catch (e) {
        addLog(`[NarrativeMemory] 构建注入上下文失败: ${(e as Error).message}`, 'error');
        return {
          success: false,
          text: '',
          tokens: 0,
          budget: resolveMemoryBudget(opts?.maxContextTokens),
          includedEvents: 0,
          includedArcs: 0,
          includedFacts: 0,
          truncated: false,
          error: (e as Error).message,
        };
      }
    }
  );

  ipcMain.handle(
    'memory:narrative:ingest',
    async (
      _e,
      chatId: string,
      turn: number,
      text: string,
      level?: MemoryWriteLevel,
      options?: { compactEveryTurns?: number }
    ) => {
      try {
        const result = ingestNarrativeMemory(
          chatId,
          turn,
          text,
          normalizeLevel(level),
          options?.compactEveryTurns ?? 10
        );
        if (!result.success) {
          addLog(
            `[NarrativeMemory] parse-failed: chatId=${chatId}, turn=${turn}, errors=${result.errors.join('; ')}`,
            'warn'
          );
          return {
            success: false,
            insertedEvents: 0,
            upsertedFacts: 0,
            skipped: 0,
            errors: result.errors,
          };
        }

        addLog(
          `[NarrativeMemory] 写入完成: chatId=${chatId}, turn=${turn}, events+${result.insertedEvents}/skip${result.skipped}, facts+${result.upsertedFacts}, compacted=${result.compacted ? `${result.compacted.fromSeq}-${result.compacted.toSeq}` : 'no'}, total=${result.stats.events}`,
          'info'
        );
        return {
          success: true,
          insertedEvents: result.insertedEvents,
          upsertedFacts: result.upsertedFacts,
          skipped: result.skipped,
          errors: result.errors,
          stats: result.stats,
        };
      } catch (e) {
        addLog(`[NarrativeMemory] 写入失败: ${(e as Error).message}`, 'error');
        return {
          success: false,
          insertedEvents: 0,
          upsertedFacts: 0,
          skipped: 0,
          errors: [(e as Error).message],
        };
      }
    }
  );

  /**
   * 卷回 / 重新生成：把记忆回退到 cutoffTurn 之前。
   * [2026-12-05] 跟随「卷回到输入框」「重新生成」两个入口。
   */
  ipcMain.handle('memory:narrative:rollback', async (_e, chatId: string, cutoffTurn: number) => {
    try {
      const result = narrativeMemoryStore.rollbackToTurn(chatId, cutoffTurn);
      addLog(
        `[NarrativeMemory] 卷回完成: chatId=${chatId}, cutoffTurn=${cutoffTurn}, events-${result.deletedEvents}, facts~${result.restoredFacts}/-${result.removedFacts}, arcs-${result.deletedArcs}`,
        'info'
      );
      return { success: true, ...result };
    } catch (error) {
      addLog(
        `[NarrativeMemory] 卷回失败: chatId=${chatId}, cutoffTurn=${cutoffTurn}, error=${error instanceof Error ? error.message : String(error)}`,
        'error'
      );
      return {
        success: false,
        deletedEvents: 0,
        restoredFacts: 0,
        removedFacts: 0,
        deletedArcs: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  ipcMain.handle('memory:narrative:list', async (_e, chatId: string) => {
    try {
      return {
        success: true,
        ...narrativeMemoryStore.snapshot(chatId),
        stats: narrativeMemoryStore.stats(chatId),
      };
    } catch (e) {
      return { success: false, events: [], facts: [], arcs: [], meta: {}, error: (e as Error).message };
    }
  });

  ipcMain.handle(
    'memory:narrative:search',
    async (
      _e,
      chatId: string,
      query: { keywords?: string; entity?: string; fromTurn?: number; toTurn?: number; limit?: number }
    ) => {
      try {
        return { success: true, events: narrativeMemoryStore.searchEvents(chatId, query ?? {}) };
      } catch (e) {
        return { success: false, events: [], error: (e as Error).message };
      }
    }
  );

  ipcMain.handle(
    'memory:narrative:updateEvent',
    async (_e, chatId: string, seq: number, summary: string) => {
      try {
        return { success: narrativeMemoryStore.updateEventSummary(chatId, seq, summary) };
      } catch (e) {
        return { success: false, error: (e as Error).message };
      }
    }
  );

  ipcMain.handle('memory:narrative:deleteEvent', async (_e, chatId: string, seq: number) => {
    try {
      return { success: narrativeMemoryStore.deleteEvent(chatId, seq) };
    } catch (e) {
      return { success: false, error: (e as Error).message };
    }
  });

  ipcMain.handle('memory:narrative:clear', async (_e, chatId: string) => {
    try {
      narrativeMemoryStore.clear(chatId);
      return { success: true };
    } catch (e) {
      return { success: false, error: (e as Error).message };
    }
  });

  ipcMain.handle('memory:narrative:snapshot', async (_e, chatId: string) => {
    try {
      return { success: true, snapshot: narrativeMemoryStore.snapshot(chatId) };
    } catch (e) {
      return { success: false, error: (e as Error).message };
    }
  });

  ipcMain.handle('memory:narrative:restore', async (_e, chatId: string, snapshot: any) => {
    try {
      narrativeMemoryStore.restoreSnapshot(chatId, snapshot);
      return { success: true, stats: narrativeMemoryStore.stats(chatId) };
    } catch (e) {
      return { success: false, error: (e as Error).message };
    }
  });

  ipcMain.handle('memory:narrative:migrateFromTable', async (_e, chatId: string) => {
    try {
      return { success: true, ...migrateTableToNarrative(chatId) };
    } catch (e) {
      return { success: false, error: (e as Error).message };
    }
  });
}
