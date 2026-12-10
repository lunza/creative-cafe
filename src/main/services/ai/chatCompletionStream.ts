/**
 * 对话补全「内部流式」聚合工具
 *
 * 背景：非流式请求要等服务端把整段内容生成完才返回响应头，本地慢速模型
 * （如 27B）长输出会撞上 fetch / AbortSignal 的总时长超时（120s / 300s 等），
 * 表现为「AI 请求超时」，但实际生成仍在正常进行。
 *
 * 本工具把请求统一以 `stream: true` 发出，等响应头到达后即视为请求已建立，
 * 不再施加「总时长」超时；`idleTimeoutMs` 只作为卡死看门狗（连续 N 毫秒
 * 收不到任何数据才中止）。最终把 SSE 增量聚合为完整正文，供期望非流式
 * 返回的调用方直接使用。
 */

import { SSEStreamParser } from './SSEStreamParser';

export interface AggregatedChatCompletion {
  content: string;
  finishReason?: string;
}

export interface StreamingChatRequest {
  url: string;
  headers: Record<string, string>;
  /** 原始请求体；本工具会强制覆盖 stream=true */
  body: Record<string, unknown>;
  /** 空闲看门狗（毫秒）：仅在持续无数据时中止；<=0 或缺省表示不设 */
  idleTimeoutMs?: number;
  /** 外部取消信号 */
  abortSignal?: AbortSignal;
  /** 每个正文增量回调（可选，用于进度透出） */
  onChunk?: (chunk: string) => void;
}

/**
 * 以流式方式发起对话补全请求并聚合正文。
 *
 * @throws 网络错误直接抛出；HTTP 非 2xx 时抛出的 Error 带 `status` 字段，
 *         便于调用方沿用既有的 5xx 重试判断。
 */
export async function fetchChatCompletionAggregated(
  request: StreamingChatRequest
): Promise<AggregatedChatCompletion> {
  const { url, headers, body, idleTimeoutMs, abortSignal, onChunk } = request;

  const controller = new AbortController();
  let idleAborted = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const clearIdle = () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };
  const armIdle = () => {
    if (!idleTimeoutMs || idleTimeoutMs <= 0) return;
    clearIdle();
    idleTimer = setTimeout(() => {
      idleAborted = true;
      controller.abort();
    }, idleTimeoutMs);
  };

  const onExternalAbort = () => controller.abort();
  if (abortSignal) {
    if (abortSignal.aborted) controller.abort();
    else abortSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...body, stream: true }),
      signal: controller.signal
    });

    // 响应头已到达 = 请求已建立：取消总时长语义，只留空闲看门狗
    armIdle();

    if (!response.ok) {
      const errorText = await response.text().catch(() => '无法读取错误响应体');
      const httpError = new Error(`API 调用失败: ${response.status} ${response.statusText} - ${errorText}`);
      (httpError as any).status = response.status;
      throw httpError;
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream')) {
      // 部分服务忽略 stream=true，直接返回 JSON：兼容解析
      const data = await response.json();
      if (!data?.choices || !Array.isArray(data.choices) || data.choices.length === 0) {
        throw new Error('API 响应格式错误：没有返回 choices');
      }
      const choice = data.choices[0];
      const content: unknown = choice?.message?.content ?? choice?.text;
      if (!content || typeof content !== 'string') {
        throw new Error('AI 响应内容为空或格式错误');
      }
      onChunk?.(content);
      return { content, finishReason: choice?.finish_reason };
    }

    const parser = new SSEStreamParser();
    const result = await parser.parseStream(
      response,
      (chunk) => {
        armIdle();
        onChunk?.(chunk);
      },
      controller.signal
    );

    if (idleAborted) {
      throw new Error(
        `AI 流式响应空闲超时（${Math.round((idleTimeoutMs || 0) / 1000)}秒内未收到任何数据），请稍后重试`
      );
    }
    if (controller.signal.aborted) {
      throw new Error('AI 请求已取消');
    }
    if (!result.content || !result.content.trim()) {
      throw new Error('AI 响应内容为空或格式错误');
    }

    return { content: result.content, finishReason: result.finishReason };
  } finally {
    clearIdle();
    abortSignal?.removeEventListener('abort', onExternalAbort);
  }
}
