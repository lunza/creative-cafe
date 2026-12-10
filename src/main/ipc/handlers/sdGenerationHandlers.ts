/**
 * SD 表情生成 IPC 处理器（Spec: add-ai-expression-generation / Task 2）
 *
 * 通道列表：
 *   - sd:checkStatus              检查 SD WebUI API 状态
 *   - sd:getModels                获取 SD WebUI 已加载的模型列表
 *   - sd:generateExpression       生成单个表情图片（img2img）
 *   - sd:generateTxt2Img          文生图（txt2img，NL 驱动模型专用）
 *
 * [2026-10-24] 已移除 sd:generateAllExpressions / sd:cancelGeneration 及其进度事件
 * （sd:generationProgress / sd:generationComplete）：批量表情生成改为渲染层逐张复用
 * 「单个表情」管线，主进程批量循环已无调用方。
 *
 * 注册模式参照 registerExpressionHandlers()：导出 registerSdGenerationHandlers() 函数。
 */
import { ipcMain } from 'electron';
import { sdGenerationService } from '../../services/sdGenerationService';
// [2026-11-13] Task 3：checkStatus 联合入参类型（sd:checkStatus IPC 契约，渲染层按此形状调用）
import type { SDGenerationOptions, SDStatusCheckInput } from '../../services/sdGenerationService';

export function registerSdGenerationHandlers() {
  /**
   * 检查 SD WebUI API 状态
   * Spec: add-ai-expression-generation / Task 2
   *
   * [2026-11-13] Task 3：入参扩为联合（向后兼容，旧调用方传字符串 endpoint 不变）：
   *   `string | { endpoint?, modelType?, animaCheckpoint?, minimaxComfyUrl? }`。
   *   - modelType='minimax-h3'：探 ComfyUI /system_stats，回传 minimaxOnline；
   *   - animaCheckpoint：透传服务层做 Forge checkpoint 校验（Task 2 遗留的接线补齐）。
   * @returns { available, currentModel?, error?, minimaxOnline?, animaCheckpointAvailable? }
   */
  ipcMain.handle(
    'sd:checkStatus',
    async (_event, input?: string | SDStatusCheckInput) => {
      try {
        return await sdGenerationService.checkStatus(input);
      } catch (error) {
        console.error('[sd:checkStatus] failed:', error);
        return {
          available: false,
          error: error instanceof Error ? error.message : 'Unknown error',
        };
      }
    }
  );

  /**
   * 获取 SD WebUI 已加载的模型列表
   * Spec: add-ai-expression-generation / Task 2
   *
   * @param args.endpoint SD WebUI API 端点
   * @returns { success, models, error? }
   */
  ipcMain.handle(
    'sd:getModels',
    async (_event, args: { endpoint: string }) => {
      try {
        const { endpoint } = args;
        return await sdGenerationService.getModels(endpoint);
      } catch (error) {
        console.error('[sd:getModels] failed:', error);
        return {
          success: false,
          models: [],
          error: error instanceof Error ? error.message : 'Unknown error',
        };
      }
    }
  );

  /**
   * 生成单个表情图片
   * Spec: add-ai-expression-generation / Task 2
   *
   * 流程：先 extractBaseImage 提取角色卡基底图片，再 generateExpression 通过 img2img 生成。
   *
   * @param args.characterCardPath 角色卡 PNG 文件绝对路径
   * @param args.emotionKey 情绪键（用于日志）
   * @param args.prompt 正面提示词
   * @param args.negativePrompt 负面提示词
   * @param args.options SD 生成选项（端点 / 采样参数 / ADetailer 等）
   * @returns { success, imageBase64?, error? }
   */
  ipcMain.handle(
    'sd:generateExpression',
    async (
      _event,
      args: {
        characterCardPath: string;
        emotionKey: string;
        prompt: string;
        negativePrompt: string;
        options?: SDGenerationOptions;
      }
    ) => {
      try {
        const { characterCardPath, prompt, negativePrompt, options } = args;

        // Step 1: 从角色卡提取基底图片
        const extractResult = await sdGenerationService.extractBaseImage(characterCardPath);
        if (!extractResult.success || !extractResult.imageBase64) {
          return {
            success: false,
            error: extractResult.error || '提取基底图片失败',
          };
        }

        // Step 2: 通过 img2img 生成表情
        const endpoint = options?.endpoint || '';
        const generateResult = await sdGenerationService.generateExpression({
          endpoint,
          baseImageBase64: extractResult.imageBase64,
          prompt,
          negativePrompt,
          options,
        });

        return generateResult;
      } catch (error) {
        console.error('[sd:generateExpression] failed:', error);
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Unknown error',
        };
      }
    }
  );

  /**
   * 文生图（txt2img）— 不需要基底图片
   * Spec: integrate-nl-driven-sd-models / Task 5
   *
   * 适用于 qwen-image / flux2 等 NL 驱动模型的文生图模式，
   * 直接通过 prompt 生成图片，不走 img2img 流程。
   *
   * @param args.endpoint SD WebUI API 端点
   * @param args.prompt 正面提示词
   * @param args.negativePrompt 负面提示词（可选）
   * @param args.options SD 生成选项（采样参数 / 模型类型 / 宽高等）
   * @returns { success, imageBase64?, error?, warning? }
   */
  ipcMain.handle(
    'sd:generateTxt2Img',
    async (
      _event,
      args: {
        endpoint: string;
        prompt: string;
        negativePrompt?: string;
        options?: SDGenerationOptions;
      }
    ) => {
      try {
        const result = await sdGenerationService.generateTxt2Img({
          endpoint: args.endpoint,
          prompt: args.prompt,
          negativePrompt: args.negativePrompt,
          options: args.options,
        });
        return result; // { success, imageBase64?, error?, warning?, finalPrompt? }（Spec: enhance-conversation-image-auditability / Task 4.4 透传 finalPrompt）
      } catch (error) {
        console.error('[sd:generateTxt2Img] failed:', error);
        return {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }
  );

  /**
   * [2026-10-23] Qwen-Image 2.1 原生参考图生成。
   *
   * Spec: qwen-image-2-1-…（续：原生参考图集成）
   *
   * 与 `sd:generateTxt2Img` / `sd:generateExpression` 严格分离：
   * 独立通道、独立参数（references），避免 SDXL 调用方误用参考图语义。
   *
   * @param args.references 参考图列表（纯 base64 或 data URI 均可，服务端会剥离前缀）
   * @param args.referenceEnabled 用户是否启用参考（false 退化为纯自然语言出图）
   */
  ipcMain.handle(
    'sd:generateQwenWithReferences',
    async (
      _event,
      args: {
        endpoint: string;
        prompt: string;
        negativePrompt?: string;
        references: Array<{ base64: string; role?: 'avatar' | 'asset' | 'manual'; label?: string }>;
        referenceEnabled?: boolean;
        options?: SDGenerationOptions;
      }
    ) => {
      try {
        return await sdGenerationService.generateQwenWithReferences({
          endpoint: args.endpoint,
          prompt: args.prompt,
          negativePrompt: args.negativePrompt,
          references: args.references || [],
          referenceEnabled: args.referenceEnabled,
          options: args.options,
        });
      } catch (error) {
        console.error('[sd:generateQwenWithReferences] failed:', error);
        return {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }
  );

  // [2026-10-24] 已移除 sd:generateAllExpressions / sd:cancelGeneration：
  // 批量表情生成改为在渲染层逐张复用「单个表情」的生成管线（AssetGenerateModal.handleBatchStart），
  // 主进程批量循环（img2img + 进度事件）已无任何调用方，连同 isCancelled / safeSend 一并删除。
}
