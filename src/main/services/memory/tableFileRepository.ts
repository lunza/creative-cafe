/**
 * 表格文件仓储
 * 负责：
 * - getTableData / saveTableData：表格 JSON 文件读写（Task 6 在 getTableData 返回值增加 filePath 字段）
 * - applyAIResults：应用 AI 处理结果
 * - autoInitializeChatSession：首次对话时自动绑定默认模板并创建空表格
 * - deleteChatSession：删除聊天会话表格文件
 * - saveProcessingResult：保存整理结果到 _processing_results.json
 *
 * 注：整理失败回滚已内联到 organizeOrchestrator.processChatWithCommonFlow 的错误分支（经 memoryTableStore.save 写回 SQLite），
 * 原 rollbackTableData 函数已随 Task 7 表格 SQLite 化移除。
 */

import fs from 'fs';
import path from 'path';
import { tableTemplateService } from './tableTemplateService';
import type { TableTemplate, TableSheet } from './tableTemplateService';
import {
  addLog,
  getSafeChatId,
  AIProcessingResult,
  ChatLogContext,
} from './logger';
import {
  associateTemplate,
  getAssociatedTemplate,
  resolveAvailableTemplate,
  setSessionProcessedStatus,
} from './associationRepository';
import type { TableOperation } from './aiClient';
// Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 7 —— 表格读写改道 SQLite 行级存储
import { memoryTableStore } from './MemoryTableStore';

/**
 * 表格数据返回结构（getTableData 返回值）
 * 与 aiPromptBuilder.TableDataFile 等结构一致，但 filePath 为运行时附加字段。
 */
interface TableDataResult {
  sheets: string[];
  headers: Record<string, string[]>;
  data: Record<string, Record<string, unknown>[]>;
  sheetDescriptions: Record<string, string>;
  filePath: string;
}

/**
 * 表格数据文件结构（chatlog/<safeChatId>.json）
 */
interface TableDataFile {
  sheets: string[];
  headers?: Record<string, string[]>;
  data: Record<string, Record<string, unknown>[]>;
  sheetDescriptions?: Record<string, string>;
}

/**
 * 保存整理结果到 chatId_processing_results.json，并标记会话为已处理。
 */
export function saveProcessingResult(ctx: ChatLogContext, chatId: string, templateId: string, operations: TableOperation[]): void {
  const resultsPath = path.join(ctx.chatlogDir, `${chatId}_processing_results.json`);

  const processingResult = {
    chatId,
    templateId,
    operations,
    processedAt: new Date().toISOString()
  };

  try {
    fs.writeFileSync(resultsPath, JSON.stringify(processingResult, null, 2), 'utf-8');
    addLog(`处理结果已保存: ${resultsPath}`, 'debug');

    // 同时标记会话为已处理
    setSessionProcessedStatus(ctx, chatId, true);
  } catch (error) {
    console.error('保存处理结果失败:', error);
    // 不抛出错误，继续执行
  }
}

/**
 * 应用 AI 处理结果到表格文件（JSON格式）
 */
export function applyAIResults(ctx: ChatLogContext, chatId: string, results: AIProcessingResult[]): string {
  // 替换 chatId 中的路径分隔符和特殊字符，避免文件路径错误
  const safeChatId = getSafeChatId(chatId);

  // 构建JSON文件路径（仅用于返回值兼容）
  const jsonPath = path.join(ctx.chatlogDir, `${safeChatId}.json`);

  // Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 7 —— AI 结果落盘改道 SQLite 行级追加
  const table = memoryTableStore.load(chatId);
  if (!table) {
    throw new Error('表格文件不存在');
  }

  results.forEach(result => {
    if (table.data[result.sheetName]) {
      // 按 sheet 追加新行（单事务，崩溃安全）
      memoryTableStore.appendRows(chatId, result.sheetName, result.updates);
    }
  });

  return jsonPath;
}

/**
 * 删除聊天会话
 */
export function deleteChatSession(ctx: ChatLogContext, chatId: string): boolean {
  const excelPath = path.join(ctx.chatlogDir, `${chatId}.xlsx`);

  if (fs.existsSync(excelPath)) {
    fs.unlinkSync(excelPath);
    return true;
  }

  return false;
}

/**
 * 自动初始化聊天会话（首次对话时自动绑定默认模板并创建空表格）
 */
export function autoInitializeChatSession(ctx: ChatLogContext, chatId: string): boolean {
  // 检查表格是否已存在
  // Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 7 —— 存在性判定改道 SQLite（load 非空即已存在）
  const safeChatId = getSafeChatId(chatId);
  const tableFilePath = path.join(ctx.chatlogDir, `${safeChatId}.json`);
  const tableFileExists = memoryTableStore.load(chatId) !== null;

  // 检查是否已存在关联关系
  const existingTemplateId = getAssociatedTemplate(ctx, chatId);
  if (existingTemplateId && tableFileExists) {
    addLog(`[AutoInit] 聊天会话 ${chatId} 已有关联模板 ${existingTemplateId} 且表格文件存在，跳过初始化`, 'info');
    return false;
  }

  // 如果关联存在但表格文件缺失，使用可用模板重建表格文件
  if (existingTemplateId && !tableFileExists) {
    addLog(`[AutoInit] 聊天会话 ${chatId} 有关联模板 ${existingTemplateId} 但表格文件缺失，尝试重建`, 'info');
    const templateId = resolveAvailableTemplate(ctx, chatId);
    if (!templateId) {
      addLog('[AutoInit] 没有可用的表格模板，无法重建', 'error');
      return false;
    }
    try {
      tableTemplateService.createTableFile(chatId, templateId, safeChatId);
      addLog(`[AutoInit] 表格文件已重建: ${tableFilePath} (模板: ${templateId})`, 'info');
      return true;
    } catch (rebuildError) {
      addLog(`[AutoInit] 重建表格文件失败: ${rebuildError}`, 'error');
      console.error('[AutoInit] Rebuild table file error:', rebuildError);
      return false;
    }
  }

  addLog(`[AutoInit] 开始自动初始化聊天会话: ${chatId}`, 'info');

  try {
    // 获取默认模板ID（取第一个可用模板）
    const allTemplates = tableTemplateService.getAllTemplates();
    if (!allTemplates || allTemplates.length === 0) {
      addLog('[AutoInit] 没有可用的表格模板，无法自动初始化', 'error');
      return false;
    }

    const defaultTemplateId = allTemplates[0].id;
    addLog(`[AutoInit] 使用默认模板: ${defaultTemplateId} (${allTemplates[0].name})`, 'info');

    // 调用现有的 associateTemplate 方法完成初始化
    // associateTemplate 内部会：
    //   - 创建模板副本（包含 originalTemplateId, chatId 等元数据）
    //   - 调用 createTableFile 创建空表格JSON文件
    //   - 调用 saveAssociation 保存关联关系
    associateTemplate(ctx, chatId, defaultTemplateId);

    addLog(`[AutoInit] 聊天会话 ${chatId} 自动初始化完成`, 'info');
    return true;
  } catch (error) {
    addLog(`[AutoInit] 自动初始化失败: ${error}`, 'error');
    console.error('[AutoInit] Auto initialization error:', error);
    return false;
  }
}

/**
 * 获取表格数据（JSON格式）
 */
export function getTableData(ctx: ChatLogContext, chatId: string): TableDataResult {
  // tableTemplateService 将表格数据保存在 chatlog/ 目录下
  const safeChatId = getSafeChatId(chatId);

  // 从 chatlog 目录读取（tableTemplateService 保存的位置）
  const jsonPath = path.join(ctx.chatlogDir, `${safeChatId}.json`);

  addLog(`[getTableData] chatId=${chatId}, safeChatId=${safeChatId}, jsonPath=${jsonPath}`, 'debug');

  // Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 7 —— 表格读改道 SQLite
  // memoryTableStore.load：DB 优先（首次自旧 JSON 一次性迁移），无 DB 时降级读旧 JSON。
  // 旧 chats/ 目录备份回退已随 SQLite 化移除（历史数据经一次性迁移进入 DB）。
  const table = memoryTableStore.load(chatId);
  if (!table) {
    addLog(`[getTableData] 表格无数据 (新对话或尚未创建表格): ${jsonPath}`, 'debug');
    addLog('[getTableData] 尝试自动初始化聊天会话', 'debug');
    const initSuccess = autoInitializeChatSession(ctx, chatId);

    if (initSuccess) {
      addLog('[getTableData] 自动初始化成功，重新读取表格数据', 'info');
      return getTableData(ctx, chatId);
    }

    addLog('[getTableData] 自动初始化失败，返回空数据', 'debug');
    return { sheets: [], headers: {}, data: {}, sheetDescriptions: {}, filePath: '' };
  }

  const sheets = table.sheets || [];
  const headers = table.headers || {};
  const data = table.data || {};

  // 获取关联模板的表格描述信息
  let sheetDescriptions: Record<string, string> = {};
  try {
    const templateId = getAssociatedTemplate(ctx, chatId);
    if (templateId) {
      const templates = tableTemplateService.getAllTemplates();
      const template = templates?.find((t: TableTemplate) => t.id === templateId);
      if (template && template.sheets) {
        template.sheets.forEach((sheet: TableSheet) => {
          if (sheet.name) {
            sheetDescriptions[sheet.name] = sheet.description || '';
          }
        });
      }
    }
  } catch (descError) {
    console.warn('获取表格描述信息失败:', descError);
  }

  return { sheets, headers, data, sheetDescriptions, filePath: jsonPath };
}

/**
 * 保存表格数据（JSON格式）
 */
export function saveTableData(ctx: ChatLogContext, chatId: string, sheetName: string, sheetData: Record<string, unknown>[]): void {
  try {
    addLog(`保存表格数据: chatId=${chatId}, sheetName=${sheetName}, rows=${sheetData.length}`, 'debug');

    // Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 7 —— 单 sheet 事务替换（SQLite 行级）
    // 保留该 sheet 已有表头（与旧 saveTableData 只改 data 不动 headers 的语义一致）；新 sheet 无表头则写空。
    const existing = memoryTableStore.load(chatId);
    const headers = existing?.headers?.[sheetName];
    memoryTableStore.replaceSheet(chatId, sheetName, sheetData, headers);
    addLog(`表格数据保存成功（SQLite）: ${chatId}/${sheetName}`, 'info');
  } catch (error) {
    console.error('保存表格数据失败:', error);
    throw error;
  }
}
