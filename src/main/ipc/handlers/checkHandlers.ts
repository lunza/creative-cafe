/**
 * 随机点数鉴定 IPC：check:roll。
 *
 * 渲染层不传任何参数，主进程直接产出一个 1-100 的点数。
 */

import { ipcMain } from 'electron';
import { rollCheck } from '../../services/checkService';

/** 注册 check:roll 通道；异常统一降级为 failure 返回值，不向渲染层抛出 */
export function registerCheckHandlers(): void {
  ipcMain.handle('check:roll', async () => {
    try {
      return rollCheck();
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
}
