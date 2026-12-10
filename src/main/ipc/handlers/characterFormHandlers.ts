/**
 * [2026-10-24] 角色形态 / 画风锚点 + 提示词融合 IPC 处理器
 *
 * Spec: fix-qwen-nonhuman-face-and-style-drift
 *
 * 通道列表：
 *   - character-form:compose  点击「生成」时调用的 4 步管线：
 *                             ① 画面描述（渲染层提供）
 *                             ② AI 分析角色卡内容 + 本次参考图（视觉引擎可用时）
 *                             ③ AI 融合①与②，产出完整提示词
 *                             ④ 渲染层拿 `prompt` + 参考图交 Qwen 生图
 *
 * 只暴露 compose：分析（第 2 步）由 service 内部调用并带缓存，
 * 不单独开通道，避免出现「有 API 无消费方」的死代码。
 * 外层 handler 再做 IPC 序列化兜底，保证渲染进程永不收到 reject
 * （分析/融合失败只降级为原画面描述，不阻断出图）。
 */
import { ipcMain } from 'electron';
import {
  characterFormAnchorService,
  type ComposePromptParams,
  type RevisePromptParams,
} from '../../services/characterFormAnchorService';

export function registerCharacterFormHandlers() {
  ipcMain.handle('character-form:compose', async (_event, args: ComposePromptParams) => {
    try {
      return await characterFormAnchorService.composePrompt(args);
    } catch (error) {
      console.error('[CharacterFormHandler] compose failed:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  });

  // [2026-10-25] 反馈驱动重生成：用户填写的修改建议 + 原始参数 + 上一次提示词 → AI 修正后的提示词
  ipcMain.handle('character-form:revise', async (_event, args: RevisePromptParams) => {
    try {
      return await characterFormAnchorService.revisePrompt(args);
    } catch (error) {
      console.error('[CharacterFormHandler] revise failed:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  });
}
