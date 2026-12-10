/**
 * [2026-10-24] 角色信息审计 IPC 处理器
 *
 * Spec: audit-character-info-from-images / Task 3
 *
 * 通道列表：
 *   - character-info-audit:run       收集图片 → 逐图多模态分析 → 聚合/比对 → 返回建议
 *   - character-info-audit:cancel    取消指定 run（AbortController）
 *   - character-info-audit:merge     把用户确认的条目交给 AI 自然融合进字段（[2026-10-24] 新增）
 *   - character-info-audit:logApply  追加「应用建议」决策日志
 *
 * 事件通道（主进程 → 渲染进程单向推送）：
 *   - character-info-audit:progress  { runId, phase, current, total, imageLabel?, message? }
 *
 * 注册模式与 registerCharacterTraitAIHandlers / registerAssetHandlers 一致：
 * service 内部已 try/catch，外层 handler 再做 IPC 序列化兜底，保证渲染进程永不收到 reject。
 */
import { ipcMain } from 'electron';
import {
  characterInfoAuditService,
  type AuditProgressPayload,
  type LogApplyParams,
  type MergeSuggestionsParams,
  type RunAuditParams,
} from '../../services/characterInfoAuditService';

export function registerCharacterInfoAuditHandlers() {
  ipcMain.handle('character-info-audit:run', async (event, args: RunAuditParams) => {
    try {
      return await characterInfoAuditService.runAudit(args, (payload: AuditProgressPayload) => {
        try {
          if (!event.sender.isDestroyed()) {
            event.sender.send('character-info-audit:progress', payload);
          }
        } catch (sendError) {
          // 渲染进程可能已销毁，忽略进度事件发送失败（不影响主流程）
          console.warn('[CharacterInfoAuditHandler] progress send failed:', sendError);
        }
      });
    } catch (error) {
      console.error('[CharacterInfoAuditHandler] run failed:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  });

  ipcMain.handle('character-info-audit:cancel', async (_event, args: { runId?: string }) => {
    try {
      return characterInfoAuditService.cancel(args?.runId || '');
    } catch (error) {
      console.error('[CharacterInfoAuditHandler] cancel failed:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  });

  ipcMain.handle('character-info-audit:merge', async (_event, args: MergeSuggestionsParams) => {
    try {
      return await characterInfoAuditService.mergeSuggestions(args);
    } catch (error) {
      console.error('[CharacterInfoAuditHandler] merge failed:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  });

  ipcMain.handle('character-info-audit:logApply', async (_event, args: LogApplyParams) => {
    try {
      return await characterInfoAuditService.logApply(args);
    } catch (error) {
      console.error('[CharacterInfoAuditHandler] logApply failed:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  });
}
