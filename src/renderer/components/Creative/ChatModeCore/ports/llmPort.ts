/**
 * LLM 端口（依赖倒置接口）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 2.1
 * 依据：`spec.md` 一、1.1 四层分层（「端口接口（依赖倒置）」）与十二、模块对接边界
 * （「编排 ↔ LLM：messages + 参数 → SSE 流 / 一次性响应」）。
 *
 * 对应既有模块：渲染进程既有 SSE 客户端
 * （`src/renderer/components/Common/ChatEngine/ChatEngine.ts` / `AIService.tsx`，
 * 主进程侧 `src/main/services/ai/SSEStreamParser.ts`）。
 * `LlmAdapter` 只把这些既有通道整形成本接口，**不改内部实现**。
 *
 * 边界约束（spec 十二「禁止越界」）：
 * - 适配层不得包含业务判断，只做数据整形（提示词分词、参数透传、流式回调转发）；
 *   消息裁剪、预算控制、重试策略、降级判定一律留在领域层 / 编排层。
 * - 本文件为零实现纯接口，不 import 任何既有服务 / React / electronAPI / zustand。
 */

/** 单条对话消息（最小结构，与 OpenAI 风格 role/content 对齐）。 */
export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** 一次性生成请求。 */
export interface LlmGenerateRequest {
  messages: LlmMessage[];
  /** 采样参数（temperature/top_p/max_tokens 等，透传给既有 SSE 客户端） */
  params?: Record<string, unknown>;
  /** 中断信号 */
  signal?: AbortSignal;
}

/** 生成结果（一次性 / 流式共用）。 */
export interface LlmGenerateResult {
  content: string;
  tokens?: number;
  interrupted?: boolean;
}

/** 流式生成请求：`onDelta` 按增量文本回调。 */
export interface LlmStreamRequest extends LlmGenerateRequest {
  onDelta: (text: string) => void;
}

/** LLM 端口：由适配层实现，领域层 / 编排层只依赖此抽象。 */
export interface LlmPort {
  generate(request: LlmGenerateRequest): Promise<LlmGenerateResult>;
  stream(request: LlmStreamRequest): Promise<LlmGenerateResult>;
}
