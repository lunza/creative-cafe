/**
 * 渲染进程 LLM 端口实现：复用既有 `window.electronAPI.ai` 通道。
 *
 * Spec: redesign-trpg-optimal-architecture / 阶段 4（能力接线）
 * 依据：`src/renderer/types/electron.d.ts` 的 `ai` 段与 `src/main/preload.ts` 的 `ai` 段。
 *
 * 使用的既有通道（禁止发明）：
 * - `ai:request`（`electronAPI.ai.request` / 通用 `invoke`）发起补全；
 * - `ai:cancel`（`electronAPI.ai.cancel`）取消当前活跃请求；
 * - `ai:stream` / `ai:stream:complete` / `ai:stream:error` 流式事件（经 `electronAPI.on/off` 订阅）。
 *
 * 中断语义：**协作式**——触发既有 `ai:cancel` 并忽略后续增量，已累积文本随结果返回
 * （`interrupted: true`）。既有主进程通道不支持真正的 `AbortSignal` 透传，
 * 因此取消后仍可能收到少量迟到事件，这些事件会被本适配器直接丢弃，不会抛出未捕获异常。
 */
import type {
  LlmGenerateRequest,
  LlmGenerateResult,
  LlmPort,
  LlmStreamRequest,
} from '../ports/llmPort';
// [2026-11-29] 端点 URL 单一真源（与设置页连通性测试共用同一套拼接口径）
import { normalizeApiBaseUrl } from '../../../../../shared/utils/apiUrl';

/** 流式事件名（与主进程 `event.sender.send` 一致）。 */
const STREAM_CHANNEL = 'ai:stream';
const COMPLETE_CHANNEL = 'ai:stream:complete';
const ERROR_CHANNEL = 'ai:stream:error';

/** 流式事件兜底等待上限：complete 丢失时用已累积文本收口。 */
const STREAM_FALLBACK_MS = 1500;

/** 事件载荷的最小判据。 */
interface StreamChunkPayload {
  chunk?: unknown;
  requestId?: unknown;
}

interface StreamCompletePayload {
  data?: unknown;
  requestId?: unknown;
}

/** 普通对象判定。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 事件是否属于本次请求（载荷无 requestId 时按旧版主进程行为放行）。 */
function isOwnEvent(payload: unknown, requestId: string): boolean {
  if (!isRecord(payload)) return true;
  return typeof payload.requestId !== 'string' || payload.requestId === requestId;
}

/** 从单条 chat.completion / chat.completion.chunk 结构中提取增量文本。 */
function extractContentFromPayload(payload: unknown): string {
  if (!isRecord(payload)) return '';

  if (typeof payload.content === 'string') return payload.content;

  const choices = payload.choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const first = choices[0];
  if (!isRecord(first)) return '';

  const delta = first.delta;
  if (isRecord(delta) && typeof delta.content === 'string') return delta.content;

  const message = first.message;
  if (isRecord(message) && typeof message.content === 'string') return message.content;

  return '';
}

/** 从原始 SSE 文本中提取本 chunk 的增量内容（容忍 `data:` 多行与直接 JSON）。 */
function parseChunkText(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length === 0) return '';

  let extracted = '';
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const jsonText = trimmed.slice(5).trim();
    if (!jsonText || jsonText === '[DONE]') continue;
    try {
      extracted += extractContentFromPayload(JSON.parse(jsonText));
    } catch {
      // 单个 data 行解析失败不影响其余增量
    }
  }
  if (extracted) return extracted;

  try {
    return extractContentFromPayload(JSON.parse(raw));
  } catch {
    return '';
  }
}

/** 从 complete 事件载荷中取出完整内容与 token 用量。 */
function parseCompletionPayload(payload: unknown): { content: string; tokens?: number } {
  if (!isRecord(payload)) return { content: '' };
  const data = payload.data;
  if (!isRecord(data)) return { content: '' };

  const content = extractContentFromPayload(data);
  const usage = data.usage;
  const tokens =
    isRecord(usage) && typeof usage.total_tokens === 'number' ? usage.total_tokens : undefined;

  return tokens === undefined ? { content } : { content, tokens };
}

/** 规范化 API 基础地址（与既有 `AIService.validateBaseUrl` 语义一致）。 */
function normalizeBaseUrl(apiUrl: string): string {
  let trimmed = (apiUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('未配置 AI 引擎的 API 地址');
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error(`API 基础 URL 格式无效：${apiUrl}`);
  }
  // [2026-11-29] 基础地址统一剔除版本段与端点后缀，后续只负责追加 `/v1/chat/completions`，
  // 避免用户把地址写成 `.../proxy/v1` 时拼出 `/v1/v1/...` → 404。
  trimmed = normalizeApiBaseUrl(trimmed);
  return trimmed;
}

/** 读取当前激活引擎（与既有 `useAiConfig` 的选取顺序一致）。 */
async function resolveActiveEngine(): Promise<{
  apiUrl: string;
  apiKey: string;
  modelName: string;
  temperature: number;
  maxTokens: number;
  transmission: 'header' | 'body';
  /** [2026-11-10] 模型上下文窗口（token）；未知 = undefined → 跑团不裁剪 */
  contextWindow?: number;
}> {
  const loaded = await window.electronAPI.setting.load();
  if (!loaded.success) {
    throw new Error(loaded.error || '读取 AI 引擎设置失败');
  }

  const setting = loaded.setting;
  const engines = setting.aiEngines ?? [];
  const engine = engines.find((item) => item.id === setting.activeEngineId) ?? engines[0];
  if (!engine) {
    throw new Error('未配置 AI 引擎，无法发起跑团请求');
  }
  if (!engine.model_name) {
    throw new Error('未配置 AI 模型名称');
  }

  return {
    apiUrl: normalizeBaseUrl(engine.api_url),
    apiKey: engine.api_key || '',
    modelName: engine.model_name,
    temperature: engine.temperature,
    maxTokens: engine.max_tokens,
    transmission: engine.api_key_transmission === 'body' ? 'body' : 'header',
    contextWindow:
      typeof engine.context_window === 'number' && engine.context_window > 0
        ? engine.context_window
        : undefined,
  };
}

/** 引擎上下文 / 输出参数快照（跑团上下文预算用）。 */
export interface ActiveEngineLimits {
  /** 模型上下文窗口（token）；undefined = 未知 → 不裁剪 */
  contextWindow?: number;
  /** 引擎 max_tokens（从窗口里预留的输出空间） */
  maxOutputTokens?: number;
}

/** 最近一次成功解析的引擎参数（供隔离检查器同步读取，保证提示词与真实调用同源）。 */
let cachedEngineLimits: ActiveEngineLimits | undefined;

/** 同步读取缓存（未解析过 → undefined，调用方按「不裁剪」处理）。 */
export function getCachedEngineLimits(): ActiveEngineLimits | undefined {
  return cachedEngineLimits;
}

/**
 * [2026-11-10] 读取并缓存引擎上下文参数（每个回合调用一次）。
 *
 * 读取失败 / 未配置引擎 → null（视为未知 → 不裁剪），绝不因为读不到设置就退化成某个固定上限。
 */
export async function loadActiveEngineLimits(): Promise<ActiveEngineLimits | null> {
  try {
    const engine = await resolveActiveEngine();
    const limits: ActiveEngineLimits = {
      contextWindow: engine.contextWindow,
      maxOutputTokens:
        typeof engine.maxTokens === 'number' && engine.maxTokens > 0 ? engine.maxTokens : undefined,
    };
    cachedEngineLimits = limits;
    return limits;
  } catch (error) {
    console.warn(
      '[ChatMode][budget] 读取引擎上下文窗口失败（按未知处理，不裁剪）:',
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

/** 构造请求体与请求头。 */
function buildRequest(
  params: Record<string, unknown> | undefined,
  messages: LlmGenerateRequest['messages'],
  engine: Awaited<ReturnType<typeof resolveActiveEngine>>,
): { headers: Record<string, string>; body: Record<string, unknown> } {
  const extra = params ?? {};
  const body: Record<string, unknown> = {
    ...extra,
    model: engine.modelName,
    messages,
    temperature: typeof extra.temperature === 'number' ? extra.temperature : engine.temperature,
    max_tokens: typeof extra.max_tokens === 'number' ? extra.max_tokens : engine.maxTokens,
    stream: true,
  };

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (engine.apiKey) {
    if (engine.transmission === 'body') {
      body.api_key = engine.apiKey;
    } else {
      const key = engine.apiKey.trim();
      headers.Authorization = key.startsWith('Bearer ') ? key : `Bearer ${key}`;
    }
  }

  return { headers, body };
}

/** 单次流式调用：优先走 `ai:stream` 事件，complete 丢失时以已累积文本收口。 */
function runStreaming(
  request: LlmGenerateRequest & { onDelta?: (text: string) => void },
): Promise<LlmGenerateResult> {
  return new Promise<LlmGenerateResult>((resolve, reject) => {
    if (typeof window === 'undefined' || !window.electronAPI) {
      reject(new Error('electronAPI 不可用，无法发起 AI 请求'));
      return;
    }

    const requestId = `llm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const signal = request.signal;
    let accumulated = '';
    let finished = false;
    let safetyTimer: ReturnType<typeof setTimeout> | undefined;

    const detach = (): void => {
      if (safetyTimer !== undefined) {
        clearTimeout(safetyTimer);
        safetyTimer = undefined;
      }
      window.electronAPI?.off(STREAM_CHANNEL, onChunk);
      window.electronAPI?.off(COMPLETE_CHANNEL, onComplete);
      window.electronAPI?.off(ERROR_CHANNEL, onError);
      signal?.removeEventListener('abort', onAbort);
    };

    const finish = (result: LlmGenerateResult): void => {
      if (finished) return;
      finished = true;
      detach();
      resolve(result);
    };

    const fail = (error: Error): void => {
      if (finished) return;
      finished = true;
      detach();
      reject(error);
    };

    const onChunk = (payload: unknown): void => {
      if (finished || !isOwnEvent(payload, requestId)) return;
      const text = parseChunkText((payload as StreamChunkPayload).chunk);
      if (!text) return;
      accumulated += text;
      try {
        request.onDelta?.(text);
      } catch {
        // 消费方回调异常不得中断上游读取
      }
    };

    const onComplete = (payload: unknown): void => {
      if (finished || !isOwnEvent(payload, requestId)) return;
      const { content, tokens } = parseCompletionPayload(payload as StreamCompletePayload);
      const result: LlmGenerateResult = { content: content || accumulated };
      if (tokens !== undefined) result.tokens = tokens;
      finish(result);
    };

    const onError = (payload: unknown): void => {
      if (finished || !isOwnEvent(payload, requestId)) return;
      const message =
        isRecord(payload) && typeof payload.message === 'string'
          ? payload.message
          : 'AI 流式请求失败';
      fail(new Error(message));
    };

    // 协作式中断：触发既有 cancel，保留已累积文本；后续迟到事件被 finished 丢弃。
    const onAbort = (): void => {
      void window.electronAPI.ai.cancel().catch(() => undefined);
      finish({ content: accumulated, interrupted: true });
    };

    if (signal?.aborted) {
      resolve({ content: '', interrupted: true });
      return;
    }

    window.electronAPI.on(STREAM_CHANNEL, onChunk);
    window.electronAPI.on(COMPLETE_CHANNEL, onComplete);
    window.electronAPI.on(ERROR_CHANNEL, onError);
    signal?.addEventListener('abort', onAbort, { once: true });

    void (async () => {
      try {
        const engine = await resolveActiveEngine();
        if (finished) return;

        const { headers, body } = buildRequest(request.params, request.messages, engine);
        const config = {
          url: `${engine.apiUrl}/v1/chat/completions`,
          method: 'POST',
          headers,
          body,
          // [2026-11-10] 跑团（角色 / 法官）**不设总时长**：只要流式还在出数据就一直等。
          // 0 会让主进程同时跳过「连接超时」与「请求超时」，活性兜底改由主进程的
          // 流式空闲超时负责（`aiHandlers.IDLE_TIMEOUT_MS`：连续 120s 没有任何数据才中止）。
          timeout: 0,
          streaming: true,
          requestId,
        };

        const result = await window.electronAPI.ai.request(config);
        if (finished) return;
        if (!result.success) {
          fail(new Error(result.error || 'AI 请求失败'));
          return;
        }

        // complete 事件通常已先到达；兜底防主进程事件丢失导致永不收口。
        safetyTimer = setTimeout(() => {
          finish({ content: accumulated });
        }, STREAM_FALLBACK_MS);
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    })();
  });
}

/** 用既有 `window.electronAPI.ai` 通道实现 `LlmPort`。 */
export function createElectronLlmPort(): LlmPort {
  return {
    generate(request: LlmGenerateRequest): Promise<LlmGenerateResult> {
      return runStreaming(request);
    },
    stream(request: LlmStreamRequest): Promise<LlmGenerateResult> {
      return runStreaming(request);
    },
  };
}
