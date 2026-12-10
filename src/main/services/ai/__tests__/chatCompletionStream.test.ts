import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchChatCompletionAggregated } from '../chatCompletionStream';

function sseResponse(lines: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(line));
      controller.close();
    }
  });
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
  });
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('fetchChatCompletionAggregated', () => {
  it('强制 stream=true，并把 SSE 增量聚合为完整正文', async () => {
    let sentBody: any;
    globalThis.fetch = vi.fn(async (_url: string, init: any) => {
      sentBody = JSON.parse(init.body);
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n'
      ]);
    }) as any;

    const result = await fetchChatCompletionAggregated({
      url: 'http://localhost/v1/chat/completions',
      headers: { 'Content-Type': 'application/json' },
      body: { model: 'm', messages: [], stream: false }
    });

    expect(sentBody.stream).toBe(true);
    expect(result.content).toBe('你好');
    expect(result.finishReason).toBe('stop');
  });

  it('服务端忽略 stream 直接返回 JSON 时兼容解析', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '整段回复' }, finish_reason: 'stop' }] }), {
        status: 200
      })) as any;

    const result = await fetchChatCompletionAggregated({
      url: 'http://localhost/v1/chat/completions',
      headers: { 'Content-Type': 'application/json' },
      body: { model: 'm', messages: [] }
    });

    expect(result.content).toBe('整段回复');
  });

  it('HTTP 错误带 status 字段，便于调用方沿用 5xx 重试判断', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response('server error', { status: 503, statusText: 'Service Unavailable' })) as any;

    await expect(
      fetchChatCompletionAggregated({
        url: 'http://localhost/v1/chat/completions',
        headers: { 'Content-Type': 'application/json' },
        body: { model: 'm', messages: [] }
      })
    ).rejects.toMatchObject({ status: 503 });
  });
});
