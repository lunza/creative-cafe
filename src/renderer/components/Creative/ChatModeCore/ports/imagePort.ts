/**
 * 图像生成端口（依赖倒置接口）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 2.1
 * 依据：`spec.md` 一、1.1 四层分层、七、7.3 复用表（「图像生成」）、
 * 十二、模块对接边界（「领域 ↔ 图像：prompt / 尺寸 / 风格」）。
 *
 * 对应既有模块：`src/main/services/sdGenerationService.ts`（Qwen / SDXL 分支、
 * 角色特征与 LoRA 注入）及其 IPC 通道 `sd:generateTxt2Img`；
 * 触发时机的四值规则见既有 `imageTrigger.ts`。
 *
 * 边界约束（spec 十二「禁止越界」）：
 * - 适配层不得包含业务判断：何时触发绘图、用哪个角色的特征、失败是否重试
 *   由领域层 / 编排层决定；适配层只把 prompt / 尺寸 / 风格整形成既有通道参数。
 * - 本文件为零实现纯接口，不 import 任何既有服务 / React / electronAPI / zustand。
 */

/** 图像生成请求。 */
export interface ImageGenerateRequest {
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  stylePrompt?: string;
}

/** 图像生成结果（素材 id 或 dataUrl 二选一；失败时给 error）。 */
export interface ImageGenerateResult {
  assetId?: string;
  dataUrl?: string;
  error?: string;
}

/** 图像端口：由适配层实现，领域层 / 编排层只依赖此抽象。 */
export interface ImagePort {
  generate(request: ImageGenerateRequest): Promise<ImageGenerateResult>;
}
