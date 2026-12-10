/**
 * [2026-11-30] AI 模型元数据（测试连通性时自动探测，可回填引擎配置）。
 *
 * 背景：用户要求「点击测试连通性 → 自动获取模型属性并回填到 AI 引擎配置（如最大 token 数）」。
 * OpenAI 兼容端点本身**不保证**返回上下文长度 / 输出上限：
 * - vLLM `/v1/models` 会带 `max_model_len`；
 * - LM Studio `/api/v0/models` 带 `max_context_length`；
 * - llama.cpp `/props` 带 `default_generation_settings.n_ctx`；
 * - Ollama `/api/show` 的 `model_info["*.context_length"]`；
 * - 多数网关（如本机 `proxy-gateway`）只返回 `id/object/created/owned_by`，这时**不得猜值**。
 *
 * 因此本类型强调 `source` 与 `notes`：回填只使用真实探测值，探测不到就留空并提示。
 */

/** 单个数值属性的来源端点（便于 UI 标注「这个值是从哪来的」） */
export type ModelMetadataSource =
  | 'v1/models'
  | 'props'
  | 'api/v0/models'
  | 'api/show';

export interface AIModelMetadata {
  /** 探测时匹配到的模型 id（未匹配到时为请求传入的模型名） */
  modelId?: string;
  /** 模型上下文窗口（token）；undefined = 接口未暴露 */
  contextWindow?: number;
  contextWindowSource?: ModelMetadataSource | string;
  /** 最大输出 token；undefined = 接口未暴露（禁止用上下文窗口估算） */
  maxOutputTokens?: number;
  maxOutputTokensSource?: ModelMetadataSource | string;
  /** 探测过程的说明（成功来源 / 未暴露原因），供测试结果面板展示 */
  notes: string[];
}
