/**
 * 提示词模板 IPC 处理器
 */

import { ipcMain, dialog } from 'electron';
import * as fs from 'fs';
import { getPromptTemplateService } from '../../services/promptTemplateService';
import type {
  PromptTemplate,
  PromptPolishRequest,
  ImportStrategy,
  PromptImportResult
} from '../../../shared/types/promptTemplate.types';

/**
 * 【P2 修复 R-07/O-12】IPC 入参结构校验：拦截畸形模板对象，防止缺 parts/variables、
 * content 非字符串等脏数据落盘到 prompt-templates.json。返回错误信息，null 表示通过。
 */
function validateTemplateStructure(t: any): string | null {
  if (!t || typeof t !== 'object') return '模板对象无效';
  if (typeof t.moduleId !== 'string' || t.moduleId.length === 0) return 'moduleId 缺失或非字符串';
  if (!Array.isArray(t.parts) || t.parts.length === 0) return 'parts 缺失或为空数组';
  for (const p of t.parts) {
    if (!p || typeof p.id !== 'string') return '存在缺少 id 的 part';
    if (typeof p.content !== 'string') return `part ${p.id} 的 content 非字符串`;
    if (p.type !== 'fixed' && p.type !== 'editable') return `part ${p.id} 的 type 非法（须为 fixed/editable）`;
    if (p.role !== 'system' && p.role !== 'user') return `part ${p.id} 的 role 非法（须为 system/user）`;
    if (typeof p.order !== 'number') return `part ${p.id} 的 order 非数字`;
  }
  if (!Array.isArray(t.variables)) return 'variables 缺失或非数组';
  for (const v of t.variables) {
    if (!v || typeof v.name !== 'string') return '存在缺少 name 的变量';
  }
  if (!t.metadata || typeof t.metadata.version !== 'number') return 'metadata.version 缺失或非数字';
  return null;
}

export function registerPromptHandlers(): void {
  const service = getPromptTemplateService();

  // 获取所有模板
  ipcMain.handle('prompt:getAll', async () => {
    try {
      const data = service.getAllTemplates();
      return { success: true, data };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '未知错误' };
    }
  });

  // 获取单个模板
  ipcMain.handle('prompt:get', async (_event, moduleId: string) => {
    try {
      const data = service.getTemplate(moduleId);
      return { success: true, data: data || undefined };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '未知错误' };
    }
  });

  // 保存模板
  ipcMain.handle(
    'prompt:save',
    async (_event, template: PromptTemplate, modifiedBy: string, changeSummary: string) => {
      // 【P2 修复 R-07/O-12】入参结构校验，畸形对象直接拒绝，不落脏数据
      const structError = validateTemplateStructure(template);
      if (structError) {
        return { success: false, error: `模板结构校验失败：${structError}` };
      }
      try {
        const data = service.saveTemplate(template, modifiedBy, changeSummary);
        return { success: true, data };
      } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : '未知错误' };
      }
    }
  );

  // 获取历史记录
  ipcMain.handle('prompt:getHistory', async (_event, moduleId: string) => {
    try {
      const data = service.getHistory(moduleId);
      return { success: true, data };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '未知错误' };
    }
  });

  // 回滚到指定版本（【P1 修复 R-05/O-3】按 recordId 精确定位）
  ipcMain.handle(
    'prompt:rollback',
    async (_event, moduleId: string, recordId: string, modifiedBy: string) => {
      try {
        const data = service.rollback(moduleId, recordId, modifiedBy);
        if (!data) {
          return { success: false, error: '未找到指定的历史记录' };
        }
        return { success: true, data };
      } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : '未知错误' };
      }
    }
  );

  // 清空指定模块的历史记录
  ipcMain.handle('prompt:clearHistory', async (_event, moduleId: string) => {
    try {
      const ok = service.clearHistory(moduleId);
      if (!ok) {
        return { success: false, error: '未找到该模块的历史记录' };
      }
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '未知错误' };
    }
  });

  // 构建提示词（【P1 修复 UX-01/O-2】支持传入未保存的 template 覆盖已保存模板）
  ipcMain.handle(
    'prompt:build',
    async (
      _event,
      moduleId: string,
      variables: Record<string, string>,
      templateOverride?: PromptTemplate
    ) => {
      try {
        const data = service.buildPrompt(moduleId, variables, templateOverride);
        return { success: true, data };
      } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : '未知错误' };
      }
    }
  );

  // 校验模板
  ipcMain.handle('prompt:validate', async (_event, template: PromptTemplate) => {
    try {
      const data = service.validateTemplate(template);
      return { success: true, data };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '未知错误' };
    }
  });

  // 重置模板为默认值
  ipcMain.handle('prompt:reset', async (_event, moduleId: string) => {
    try {
      const data = service.resetTemplate(moduleId);
      return { success: true, data };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '未知错误' };
    }
  });

  // 【FP-06 用量统计】获取各模板被 buildPrompt 调用的次数与最后使用时间
  ipcMain.handle('prompt:usageStats', async () => {
    try {
      const data = service.getUsageStats();
      return { success: true, data };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '获取用量统计失败' };
    }
  });

  // 【高级功能·安全兜底】还原全部模板为系统默认值
  ipcMain.handle('prompt:resetAll', async () => {
    try {
      const count = service.resetAllTemplates();
      return { success: true, data: { count } };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '还原失败' };
    }
  });

  // AI 优化提示词（带框架推荐 + 理由）
  ipcMain.handle(
    'prompt:optimize',
    async (_event, request: PromptPolishRequest) => {
      try {
        const data = await service.optimizePrompt(request);
        return { success: true, data };
      } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : '未知错误' };
      }
    }
  );

  // 【FP-02】全量导出：弹出保存对话框，写入模板+历史备份包（数据安全/迁移/分享）
  ipcMain.handle('prompt:exportAll', async () => {
    try {
      const date = new Date().toISOString().slice(0, 10);
      const saveResult = await dialog.showSaveDialog({
        title: '导出提示词模板备份',
        defaultPath: `prompt-templates-backup-${date}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (saveResult.canceled || !saveResult.filePath) {
        return { success: false, error: '已取消导出' };
      }
      const bundle = service.buildExportBundle();
      fs.writeFileSync(saveResult.filePath, JSON.stringify(bundle, null, 2), 'utf-8');
      return { success: true, data: { path: saveResult.filePath } };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '导出失败' };
    }
  });

  // 【FP-02】全量导入：弹出打开对话框，读取备份包并按冲突策略（覆盖/跳过/重命名）导入
  ipcMain.handle('prompt:import', async (_event, strategy: ImportStrategy) => {
    try {
      const openResult = await dialog.showOpenDialog({
        title: '导入提示词模板备份',
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (openResult.canceled || openResult.filePaths.length === 0) {
        return { success: false, error: '已取消导入' };
      }
      const filePath = openResult.filePaths[0];
      const raw = fs.readFileSync(filePath, 'utf-8');
      const bundle = JSON.parse(raw);
      const result = service.importBundle(bundle, strategy);
      const data: { result: PromptImportResult; path: string } = { result, path: filePath };
      return { success: true, data };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '导入失败' };
    }
  });
}
