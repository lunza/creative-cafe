/**
 * 人类表达基线 IPC handler
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 6
 *
 * 暴露 7 个通道：
 *   humanStyle:getStatus / listSamples / buildPrompt / analyze / approve / reject / clear
 *
 * 本期边界：只做采集、总结、人工验收与持久化，不注入对话提示词。
 * 所有业务逻辑在 humanStyleService，本文件仅做参数透传（错误交由 IPC 抛回渲染进程）。
 */
import { ipcMain } from 'electron';
import { humanStyleService } from '../../services/humanStyle/humanStyleService';

export function registerHumanStyleHandlers(): void {
  ipcMain.handle('humanStyle:getStatus', async () => {
    return await humanStyleService.getStatus();
  });

  ipcMain.handle('humanStyle:listSamples', async (_event, page = 1, pageSize = 20) => {
    return await humanStyleService.listSamples(page, pageSize);
  });

  ipcMain.handle('humanStyle:buildPrompt', async () => {
    return await humanStyleService.buildPrompt();
  });

  ipcMain.handle('humanStyle:analyze', async () => {
    return await humanStyleService.analyze();
  });

  ipcMain.handle('humanStyle:approve', async (_event, summary: string, trial: string) => {
    return await humanStyleService.approve(summary, trial);
  });

  ipcMain.handle('humanStyle:reject', async (_event, note?: string) => {
    return await humanStyleService.reject(note);
  });

  ipcMain.handle('humanStyle:clear', async () => {
    return await humanStyleService.clear();
  });
}
