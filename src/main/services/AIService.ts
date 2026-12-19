/**
 * AI Service - 统一的 AI 服务调用抽象层
 *
 * 封装所有 AI 调用的通用逻辑：
 * - 配置获取和管理
 * - 请求构建和执行
 * - 流式响应解析（通过 SSEStreamParser）
 * - 错误处理和重试
 *
 * 注意：SSEStreamParser 已提取为独立工具，位于 `./ai/SSEStreamParser.ts`。
 * 本文件 re-export 之，保持向后兼容的导入路径。
 */

// 【M-14/S-11】AI 配置提供收敛到 ai/AIConfigProvider.ts 全局唯一实例：
// 原本文件内嵌的 AIConfigProvider 类已删除，配置方法全部委托单例 aiConfigProvider。
import {
  aiConfigProvider,
  type AIServiceConfig,
  type EngineConfig
} from './ai/AIConfigProvider';
import { SSEStreamParser, type StreamChunkCallback } from './ai/SSEStreamParser';
import { fetchChatCompletionAggregated } from './ai/chatCompletionStream';
import { createLogger } from './logger';
// [2026-11-29] 端点 URL 单一真源：修复「地址已含 /v1 时拼成 /v1/v1/chat/completions → 404」
import { buildChatCompletionsUrl } from '../../shared/utils/apiUrl';
import { resolveReasoningEffort } from '../../shared/modelParameterPresets';

// ai-service 日志：记录每一次 AI 引擎请求的完整入参/出参/精简统计。
// 与 ai-handler（ai:request 代理路径）日志格式统一，便于对照排查参数/管线问题。
// 主对话 agent 模式及世界书/剧情检查/质检/风格学习等主进程 AI 服务均走本类，
// 此前零日志导致对话请求无法落盘排查（Spec: fix-ai-handler-request-logging 延伸）。
const logger = createLogger('ai-service');

// 向后兼容：原内嵌版 AIConfig 接口已改名为 AIServiceConfig（真源在
// ./ai/AIConfigProvider.ts），此处别名转发保持旧 import 路径可用。
export type { AIServiceConfig as AIConfig } from './ai/AIConfigProvider';

// ==================== Types ====================

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | Array<
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string } }
  >;
}

export interface CallOptions {
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  maxRetries?: number;
  abortSignal?: AbortSignal;
}
export interface StreamResponse {
  content: string;
  generationTime: number;
  model: string;
  /**
   * 完成原因（'stop' | 'tool_calls' | 'length' | ...）。
   *
   * 【F1 修复 - 工具调用全链路注入】
   * 当模型返回 tool_calls 时为 'tool_calls'，调用方据此进入工具执行循环。
   * 无 tools 请求时与修复前行为一致（后端通常返回 'stop' 或 undefined）。
   */
  finishReason?: string;
  /**
   * 累积的 tool_calls（仅当请求包含 tools 且模型返回 tool_calls 时非空）。
   *
   * 【F1 修复 - 工具调用全链路注入】
   * 结构：[{ id, type: 'function', function: { name, arguments } }]
   * 调用方应在 finishReason='tool_calls' 时消费此字段，执行工具后把结果以
   * role='tool' 消息回灌到 messages，再次调用 streamChatAPI（agentLoop 循环）。
   */
  toolCalls?: any[];
}

/**
 * OpenAI function-calling 工具定义（最小 schema）。
 *
 * 【F1 修复 - 工具调用全链路注入】
 * 用于 streamChatAPI 的 tools 参数。结构遵循 OpenAI tools 规范：
 *   { type: 'function', function: { name, description, parameters } }
 * parameters 为 JSON Schema 对象，描述函数参数。
 */
export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, any>;
  };
}
// Re-export 以保持向后兼容（其他模块从 AIService 导入 StreamChunkCallback 仍可工作）
export type { StreamChunkCallback } from './ai/SSEStreamParser';

// 【M-14/S-11】原内嵌 AIConfigProvider 类（静态单例 getInstance）已删除，
// 合并到 ./ai/AIConfigProvider.ts 全局唯一实例 aiConfigProvider。
// 原 getInstance() 的唯一外部消费方 debugHarness.ts 已改为直接 patch 单例。

// ==================== AIService ====================

/**
 * 统一的 AI 服务调用类
 * 封装所有 AI 调用的通用逻辑，供 PlotCheckerService、ContentGenerator、OutlineGenerator 复用
 *
 * SSE 流式响应解析由独立的 `SSEStreamParser`（位于 `./ai/SSEStreamParser.ts`）负责。
 * 此处 re-export 以保持向后兼容（其他模块从 AIService 导入 SSEStreamParser 仍可工作）。
 */
export { SSEStreamParser } from './ai/SSEStreamParser';

export class AIService {
  private streamParser: SSEStreamParser;

  constructor() {
    this.streamParser = new SSEStreamParser();
  }

  // ==================== Config Accessors ====================

  /**
   * 获取完整的 AI 配置（含采样参数）。
   * 【M-14/S-11】委托全局唯一实例 aiConfigProvider（原内嵌静态单例已删除）。
   */
  async getConfig(): Promise<AIServiceConfig> {
    return aiConfigProvider.getConfig();
  }

  async getEngineConfig(): Promise<EngineConfig> {
    return aiConfigProvider.getEngineConfig();
  }

  async getBaseUrl(): Promise<string | undefined> {
    const config = aiConfigProvider.getAIConfig();
    return config.baseUrl || undefined;
  }

  async getApiKey(): Promise<string | undefined> {
    const config = aiConfigProvider.getAIConfig();
    return config.apiKey || undefined;
  }

  async getApiKeyTransmission(): Promise<string> {
    const config = aiConfigProvider.getAIConfig();
    return config.apiKeyTransmission;
  }

  /**
   * 带 fallback 的模型名解析（非抛错）。
   * 【M-14/S-11】委托 aiConfigProvider.getModelNameWithFallback。
   */
  async getModelName(fallbackModel: string): Promise<string> {
    return aiConfigProvider.getModelNameWithFallback(fallbackModel);
  }

  async getEngineSystemPrompt(): Promise<string> {
    const config = aiConfigProvider.getAIConfig();
    return config.systemPrompt || '';
  }

  // ==================== Request Building ====================

  /**
   * 构建请求头和请求体
   *
   * 【F1 修复 - 工具调用全链路注入】
   * 新增可选参数 tools / parallelToolCalls / supportsToolCalling：
   *   - 仅当 tools 非空且 supportsToolCalling=true 时才注入 tools / tool_choice / parallel_tool_calls
   *   - tools 为空或 supportsToolCalling=false 时请求体与原行为完全一致（降级保护）
   *   - tool_choice 默认 'auto'（模型自行决定是否调用工具）
   */
  buildRequest(options: {
    messages: ChatMessage[];
    model: string;
    temperature: number;
    maxTokens: number;
    stream: boolean;
    config: AIServiceConfig;
    tools?: any[];
    parallelToolCalls?: boolean;
    supportsToolCalling?: boolean;
  }): { headers: Record<string, string>; requestBody: Record<string, any> } {
    const { messages, model, temperature, maxTokens, stream, config, tools, parallelToolCalls, supportsToolCalling } = options;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    const requestBody: Record<string, any> = {
      model,
      messages,
      temperature,
      max_tokens: maxTokens,
      stream,
    };

    // 从引擎配置注入采样参数（与非 Agent 路径 useWorldBookAIOperations / CharacterDialogueChat 一致）
    if (config.topP !== undefined && config.topP !== null) {
      requestBody.top_p = config.topP;
    }
    if (config.frequencyPenalty !== undefined && config.frequencyPenalty !== null) {
      requestBody.frequency_penalty = config.frequencyPenalty;
    }
    if (config.presencePenalty !== undefined && config.presencePenalty !== null) {
      requestBody.presence_penalty = config.presencePenalty;
    }

    if (config.apiKey) {
      if (config.apiKeyTransmission === 'header') {
        const authValue = config.apiKey.trim().startsWith('Bearer ') ? config.apiKey : `Bearer ${config.apiKey}`;
        headers['Authorization'] = authValue;
      } else {
        requestBody.api_key = config.apiKey;
      }
    }

    // 【F1 修复】工具调用注入：双条件守卫（tools 非空 + supportsToolCalling=true）
    // supportsToolCalling=false 或 tools 为空时跳过，请求体与修复前完全一致
    if (tools && tools.length > 0 && supportsToolCalling === true) {
      requestBody.tools = tools;
      requestBody.tool_choice = 'auto';
      if (parallelToolCalls !== undefined) {
        requestBody.parallel_tool_calls = parallelToolCalls;
      }
    }

    return { headers, requestBody };
  }

  /**
   * [2026-10-29] 注入思维链参数（与渲染层 ChatEngine.ts 完全同一协议）。
   *
   * 修复两个历史缺陷：
   *  ① 原判断用 `config.enableChainOfThought`，但 AIConfigProvider 此前根本没暴露该字段，
   *     等于智能体路径几乎永不注入思考参数；
   *  ② 原实现写成**顶层** `enable_thinking`，llama-server / vLLM 会静默忽略
   *     （必须嵌套在 `chat_template_kwargs` 内），且完全不读引擎的 `thinking_mode`。
   *
   * 结果：智能体路径（tool calling）的请求体与普通对话路径一致，思考模型的
   * `delta.reasoning_content` 才会真正产生并可回传 UI。
   */
  private applyThinkingParams(requestBody: Record<string, any>, config: AIServiceConfig): void {
    const mode = config.thinkingMode;
    const wantsThinking =
      mode === 'off'
        ? false
        : mode === 'on'
          ? true
          : (config.enableChainOfThought === true && config.capabilities?.supportsThinking === true
            ? true
            : undefined);
    if (wantsThinking === undefined) return;
    requestBody.chat_template_kwargs = {
      ...(requestBody.chat_template_kwargs as Record<string, unknown> | undefined),
      enable_thinking: wantsThinking,
    };
    // [2026-12-18] 思考强度：DeepSeek V4 模板仅在 reasoning_effort=high/max 时注入长思考指令
    if (wantsThinking === true) {
      const reasoningEffort = resolveReasoningEffort(
        config.model,
        config.baseUrl,
        config.reasoningEffort,
        config.modelSeries
      );
      if (reasoningEffort) {
        requestBody.reasoning_effort = reasoningEffort;
      }
    }
  }

  /**
   * 将引擎系统提示词注入到 system message 中
   *
   * 【重点标记 - 多模态兼容】类型守卫说明：
   * - 为何需要类型守卫：ChatMessage.content 已扩展为联合类型（string | 多模态数组），
   *   多模态数组形如 [{ type: 'text', text }, { type: 'image_url', image_url: { url } }]。
   *   若直接用 '+' 拼接数组 content，会得到 "[object Object]" 字符串，导致 prompt 损坏。
   * - 字符串 content：正常拼接引擎 system prompt（现有行为），保持向后兼容。
   * - 数组 content：保留不变，引擎 system prompt 的注入由调用方在构建 messages 时自行处理，
   *   此处不做字符串拼接以避免产生 "[object Object]"。
   * - 安全性说明：目前所有调用方（GameNarrativeService 等）的 system message 始终为字符串，
   *   此守卫为防御性编程，防止未来多模态 system message 传入时静默出错。
   */
  enrichSystemPrompt(messages: ChatMessage[], engineSystemPrompt: string): ChatMessage[] {
    if (!engineSystemPrompt || !engineSystemPrompt.trim()) {
      return messages;
    }
    let trimmedEngine = engineSystemPrompt.trim();

    return messages.map((msg, index) => {
      if (index === 0 && msg.role === 'system') {
        if (typeof msg.content === 'string') {
          // 【跨进程引擎 sp 兜底】（Spec: unify-prompt-injection-and-remove-dead-pipeline，2026-10-19）
          // 引擎 sp 由渲染进程单一注入（effectiveSystemPrompt = 引擎sp + 业务指令），且其 {{char}}/{{user}}
          // 已被 hooks.ts replaceWildcards（单一权威替换点）替换。本处仅对 config.systemPrompt 这份「主进程
          // 副本」做正则反推替换（AIService 拿不到角色名，从 system message 的固定措辞「你正在扮演 X 这个角色，
          // 与 Y 进行角色扮演对话」反推）——与渲染进程非重复，是同一「替换变量」语义下按进程边界的分工。
          if (trimmedEngine.includes('{{char}}') || trimmedEngine.includes('{{user}}')) {
            const charM = msg.content.match(/你正在扮演\s+(\S+)\s+这个角色/);
            const userM = msg.content.match(/与\s+(\S+)\s+进行角色扮演对话/);
            if (charM?.[1]) trimmedEngine = trimmedEngine.split('{{char}}').join(charM[1]);
            if (userM?.[1]) trimmedEngine = trimmedEngine.split('{{user}}').join(userM[1]);
          }
          // 【引擎 sp 单一注入去重】替换后若 system message 已以引擎 sp 开头（渲染进程已注入），跳过 prepend，
          // 仅在调用方未注入时才补 prepend——避免引擎 sp 被重复注入。
          if (msg.content.startsWith(trimmedEngine)) {
            return msg;
          }
          return {
            role: 'system' as const,
            content: trimmedEngine + '\n\n' + msg.content,
          };
        }
        // 多模态数组 content：保留不变，引擎 sp 注入由调用方自行处理
        return msg;
      }
      return msg;
    });
  }

  // ==================== Non-Stream Call ====================

  /**
   * 执行非流式 AI 调用
   */
  async callChatAPI(
    messages: ChatMessage[],
    options: CallOptions & {
      model: string;
      temperature: number;
      maxTokens: number;
    }
  ): Promise<string> {
    const config = await this.getConfig();
    const { model, temperature, maxTokens, timeoutMs } = options;

    if (!config.baseUrl) {
      throw new Error('未配置 AI 服务地址，请在设置中配置');
    }

    const { headers, requestBody } = this.buildRequest({
      messages,
      model,
      temperature,
      maxTokens,
      // 内部统一流式：fetchChatCompletionAggregated 会聚合为完整正文
      stream: true,
      config
    });

    // [2026-10-29] 思维链参数统一走 applyThinkingParams（嵌套 chat_template_kwargs 协议）
    this.applyThinkingParams(requestBody, config);

    // ===== ai-service 日志：requestId + 完整入参（美化 JSON，不截断，api_key 脱敏）=====
    const requestId = `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const url = buildChatCompletionsUrl(config.baseUrl);
    const reqStartTime = Date.now();
    const sanitizedBody = { ...requestBody };
    if (sanitizedBody.api_key) sanitizedBody.api_key = '[REDACTED]';
    logger.info(
      `[${requestId}] ▶ 入参 | POST ${url} | model=${model} | streaming=forced-internal`,
      JSON.stringify(sanitizedBody, null, 2)
    );

    try {
      // 【全量流式化 - v1.21.2】内部以 stream=true 请求并聚合正文：
      // 响应头到达即视为请求已建立，不再有「总时长」超时；timeoutMs 退化为
      // 空闲看门狗（只有连续 timeoutMs 收不到任何数据才中止），
      // 解决本地慢模型（27B 级）长输出被 120s/300s 硬超时误杀的问题。
      const aggregate = await fetchChatCompletionAggregated({
        url,
        headers,
        body: requestBody,
        idleTimeoutMs: timeoutMs && timeoutMs > 0 ? timeoutMs : undefined
      });
      const content = aggregate.content;

      // ===== 出参（完整，不截断）+ 精简统计 =====
      logger.info(`[${requestId}] ◀ 出参 | AI完整回复（${content.length} 字符）`, content);
      logger.info(
        `[${requestId}] 统计 | streaming=forced | total=${Date.now() - reqStartTime}ms | bytes=${content.length}`,
        undefined,
        { requestId }
      );

      return content;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new Error('AI 请求超时（流式响应长时间无数据），请稍后重试');
      }
      throw error;
    }
  }

  // ==================== Stream Call ====================

  /**
   * 执行流式 AI 调用
   *
   * 【F1 修复 - 工具调用全链路注入】
   * 新增可选参数：
   *   - tools: OpenAI function-calling 工具定义数组
   *   - parallelToolCalls: 是否允许并行工具调用
   *   - supportsToolCalling: 模型是否支持工具调用（由调用方通过 probeAllCapabilities 探测后传入）
   *
   * 注入逻辑：仅当 tools 非空且 supportsToolCalling=true 时才把 tools / tool_choice /
   * parallel_tool_calls 注入请求体；否则请求体与修复前完全一致（降级保护）。
   *
   * 响应解析：streamParser.parseStream 已扩展为累积 tool_calls 分片与 finish_reason，
   * 本方法将其透传到 StreamResponse，调用方据 finishReason='tool_calls' 进入工具执行循环。
   */
  async streamChatAPI(
    messages: ChatMessage[],
    options: CallOptions & {
      model: string;
      temperature: number;
      maxTokens: number;
      maxRetries?: number;
      tools?: any[];
      parallelToolCalls?: boolean;
      supportsToolCalling?: boolean;
    },
    onChunk: StreamChunkCallback,
    /**
     * [2026-10-29] 思考增量回调（`delta.reasoning_content`）。
     * 思考内容与正文严格分离：正文仍走 onChunk，思考仅经此回调透出，
     * 供智能体路径通过 `agent:reasoning` 事件送达渲染层折叠块。
     */
    onReasoning?: StreamChunkCallback
  ): Promise<StreamResponse> {
    const config = await this.getConfig();
    const { model, temperature, maxTokens, abortSignal, maxRetries = 2, tools, parallelToolCalls, supportsToolCalling } = options;

    if (!config.baseUrl) {
      throw new Error('未配置 AI 服务地址，请在设置中配置');
    }

    const enrichedMessages = this.enrichSystemPrompt(messages, config.systemPrompt || '');

    const { headers, requestBody } = this.buildRequest({
      messages: enrichedMessages,
      model,
      temperature,
      maxTokens,
      stream: true,
      config,
      tools,
      parallelToolCalls,
      supportsToolCalling,
    });

    // [2026-10-29] 思维链参数统一走 applyThinkingParams（嵌套 chat_template_kwargs 协议）。
    // 智能体路径此前不注入思考参数，是「折叠模式无任何思维链输出」的直接根因之一。
    this.applyThinkingParams(requestBody, config);

    // ===== ai-service 日志：requestId + 完整入参（美化 JSON，不截断，api_key 脱敏）=====
    // 入参在重试循环外记录一次（每次重试请求体相同）；统计日志带 attempts 反映实际尝试次数。
    const requestId = `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const url = buildChatCompletionsUrl(config.baseUrl);
    const reqStartTime = Date.now();
    const sanitizedBody = { ...requestBody };
    if (sanitizedBody.api_key) sanitizedBody.api_key = '[REDACTED]';
    logger.info(
      `[${requestId}] ▶ 入参 | POST ${url} | model=${model} | streaming=true`,
      JSON.stringify(sanitizedBody, null, 2)
    );

    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        const backoffMs = Math.pow(2, attempt - 1) * 1000;
        await new Promise<void>(resolve => setTimeout(resolve, backoffMs));

        if (abortSignal?.aborted) {
          throw new Error('操作已被取消');
        }
      }

      try {
        const response = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(requestBody),
          signal: abortSignal
        });

        if (!response.ok) {
          const errorText = await response.text();
          logger.error(`[${requestId}] 请求失败 | status=${response.status} ${response.statusText}（attempt ${attempt + 1}）`, errorText);
          throw new Error(`AI 请求失败: ${response.status} ${response.statusText}`);
        }

        const ttfbMs = Date.now() - reqStartTime;
        const result = await this.streamParser.parseStream(response, onChunk, abortSignal, onReasoning);

        // ===== 出参（完整累加回复，不截断）+ 精简统计 =====
        logger.info(`[${requestId}] ◀ 出参 | AI完整回复（${result.content.length} 字符）`, result.content);
        logger.info(
          `[${requestId}] 统计 | status=${response.status} | ttfb=${ttfbMs}ms | total=${Date.now() - reqStartTime}ms | gen=${result.generationTime}ms | finish=${result.finishReason || 'stop'} | attempts=${attempt + 1}`,
          undefined,
          { requestId }
        );

        return {
          content: result.content,
          generationTime: result.generationTime,
          model,
          finishReason: result.finishReason,
          toolCalls: result.toolCalls,
        };
      } catch (error) {
        lastError = error as Error;

        const isAbortError = (error instanceof DOMException && error.name === 'AbortError')
          || (typeof (error as Error).message === 'string' && (error as Error).message.toLowerCase().includes('abort'));

        if (isAbortError) {
          logger.warn(`[${requestId}] 请求被中止`);
          throw new Error('请求被中止');
        }

        const isTransient = this.isTransientError(error as Error);
        if (!isTransient || attempt === maxRetries) {
          logger.error(`[${requestId}] 流请求最终失败（attempt ${attempt + 1}）`, (error as Error).message);
          throw error;
        }
        // 瞬时错误且仍有重试机会：记录后进入下一轮退避重试
        logger.warn(`[${requestId}] 瞬时错误，准备重试（${attempt + 1}/${maxRetries}）`, (error as Error).message);
      }
    }

    throw new Error(`AI 流请求最终失败: ${lastError?.message ?? '未知错误'}`);
  }

  // ==================== Error Classification ====================

  private isTransientError(error: Error): boolean {
    const msg = error.message.toLowerCase();
    return (
      msg.includes('network') ||
      msg.includes('fetch') ||
      msg.includes('connection') ||
      msg.includes('econnreset') ||
      msg.includes('econnrefused') ||
      msg.includes('timeout') ||
      msg.includes('socket') ||
      msg.includes('stream')
    );
  }

  classifyError(error: Error): 'timeout' | 'network' | 'service' | 'unknown' {
    const msg = error.message.toLowerCase();
    if (msg.includes('timeout') || msg.includes('timed out')) {
      return 'timeout';
    }
    if (msg.includes('network') || msg.includes('fetch') || msg.includes('connection') ||
        msg.includes('econnreset') || msg.includes('econnrefused') || msg.includes('socket') ||
        msg.includes('enotfound') || msg.includes('eai_again')) {
      return 'network';
    }
    if (msg.includes('429') || msg.includes('rate limit') || msg.includes('unavailable') ||
        msg.includes('503') || msg.includes('502') || msg.includes('500') ||
        msg.includes('service') || msg.includes('model')) {
      return 'service';
    }
    return 'unknown';
  }

  // ==================== Stream Parser Access ====================

  getStreamParser(): SSEStreamParser {
    return this.streamParser;
  }

  // ==================== Model Capability Probing ====================

  /**
   * 探测模型是否支持视觉输入（多模态）
   * 发送含 32×32 测试 PNG 的多模态请求，HTTP 200 则判定支持
   * （[2026-10-24] 原注释写的 1×1 透明 PNG 实际是损坏的 base64，见下方常量注释）
   */
  async probeVisionCapability(config: {
    baseUrl: string;
    apiKey: string;
    apiKeyTransmission: string;
    modelName: string;
  }): Promise<boolean> {
    try {
      /**
       * [2026-10-24] 测试图改为**合法的 32×32 PNG**（棋盘格）。
       *
       * 【重点标记 - 用户报障「引擎里 Deepseek 没有视觉标志」的根因】
       * 原常量是 1×1 透明 PNG 的 base64，但被截断了：解码后仅 66 字节、**没有 IEND 块**，
       * 属于损坏 PNG。服务端做图片解码校验时直接以 400 拒绝：
       *   `messages[0].image[0]: You have uploaded an unsupported image...`
       * 探测因此把「图坏了」误判成「模型不支持视觉」→ 写回 `supportsVision=false`
       * → 引擎列表不显示绿色眼睛徽章、所有按该标志做的门禁（漫画分析、多模态特征提取）全部降级。
       * 实测（真实引擎 `deepseek-flash` @ api.deepseek.com）：
       *   原常量 400；合法 1×1 也 400（该供应商不接受 1px）；8×8 起 200。
       * 故取 32×32，既小到可内联，又不会因尺寸被拒。
       */
      const VISION_PROBE_PNG = 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAABXSURBVFhH7c6xDcAwDANBjeJRMlo2d/orwlINH/hGoI2fG3if82vCvY4PxAeacK8NaEADxoMm3GuiAQ1owH6AB/FDTbjXBjSgAfsBHjThXhMNaEAD1gM+m6G2pqxDSwEAAAAASUVORK5CYII=';

      const url = buildChatCompletionsUrl(config.baseUrl);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (config.apiKeyTransmission !== 'body') {
        headers['Authorization'] = `Bearer ${config.apiKey}`;
      }
      const body: Record<string, unknown> = {
        model: config.modelName,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: 'Describe this image in one word.' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${VISION_PROBE_PNG}` } },
          ],
        }],
        max_tokens: 16,
      };
      if (config.apiKeyTransmission === 'body') {
        body['api_key'] = config.apiKey;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * 探测模型是否支持思维链（基于模型名关键词匹配）
   *
   * 修复（2026-09-08）：新增 hybridThinkingSeries 系列。2025-2026 新一代混合思考模型
   * （DeepSeek V3.1+/V4、GLM-4.5+、Qwen3+、Kimi K2/K3、MiniMax M1+、GPT-OSS 等）
   * 模型名不含显式思考关键词，导致 supportsThinking 误判为 false → 用户开启思考后
   * 请求不带 chat_template_kwargs.enable_thinking → llama.cpp 模板默认 thinking=false
   * → 模型完全不思考（deepseekv4-flash 实测复现）。
   *
   * 误报安全性：supportsThinking=true 仅在用户显式开启思考时注入
   * chat_template_kwargs.enable_thinking=true；不消费该模板变量的模型会自动忽略，
   * 无副作用。依据：llama.cpp models/templates/*.jinja（deepseek V4 模板
   * L4-L8 显式回退 enable_thinking → thinking；GLM-4.6/Qwen3 同类分支）。
   */
  probeThinkingCapability(modelName: string): boolean {
    const lower = (modelName || '').toLowerCase();
    const keywords = ['thinking', 'reasoning', 'r1', 'o1', 'o3', 'qwq'];
    const hybridThinkingSeries = [
      'deepseek',   // V3.1/V3.2/V4 全系混合思考（V3 及更老误报无害：模板忽略未知变量）
      'glm',        // GLM-4.5+/GLM-5 混合思考
      'qwen3',      // Qwen3+ 全系混合思考（enable_thinking 为 Qwen3 引入）
      'kimi',       // K2-Thinking/K3 思考系
      'minimax',    // M1/M2/M3 思考系
      'gpt-oss',    // OpenAI open-weight 推理模型
    ];
    return (
      keywords.some(kw => lower.includes(kw)) ||
      hybridThinkingSeries.some(kw => lower.includes(kw))
    );
  }

  /**
   * 探测模型是否支持工具调用（function calling）
   * 发送含 tools 参数的最小请求，HTTP 200 且无 error 则判定支持
   */
  async probeToolCallingCapability(config: {
    baseUrl: string;
    apiKey: string;
    apiKeyTransmission: string;
    modelName: string;
  }): Promise<boolean> {
    try {
      const url = buildChatCompletionsUrl(config.baseUrl);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (config.apiKeyTransmission !== 'body') {
        headers['Authorization'] = `Bearer ${config.apiKey}`;
      }
      const body: Record<string, unknown> = {
        model: config.modelName,
        messages: [{ role: 'user', content: 'test' }],
        tools: [{
          type: 'function',
          function: {
            name: 'test',
            description: 'test',
            parameters: { type: 'object', properties: {} },
          },
        }],
        max_tokens: 1,
      };
      if (config.apiKeyTransmission === 'body') {
        body['api_key'] = config.apiKey;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * 并行探测全部模型能力
   */
  async probeAllCapabilities(config: {
    baseUrl: string;
    apiKey: string;
    apiKeyTransmission: string;
    modelName: string;
  }): Promise<{
    supportsStopArray: boolean;
    supportsRepPen: boolean;
    supportsDrySampler: boolean;
    supportsVision: boolean;
    supportsThinking: boolean;
    supportsToolCalling: boolean;
  }> {
    const [supportsVision, supportsThinking, supportsToolCalling] = await Promise.all([
      this.probeVisionCapability(config),
      Promise.resolve(this.probeThinkingCapability(config.modelName)),
      this.probeToolCallingCapability(config),
    ]);
    return {
      // Preserve existing defaults based on api_mode
      supportsStopArray: true,
      supportsRepPen: true,
      supportsDrySampler: true,
      supportsVision,
      supportsThinking,
      supportsToolCalling,
    };
  }
}

// 单例导出
export const aiService = new AIService();
