/**
 * [2026-11-13] minimaxH3Service 单测（Spec: integrate-minimax-h3-and-anima-image-models / Task 3）。
 *
 * 只 mock globalThis.fetch，按 URL 路由（对齐 sdGenerationAnimaIsolation.test.ts 的做法），
 * 断言**真实请求体**与产物形态（imageBase64 不含 data: 前缀，同 Forge images[0] 契约）。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { minimaxH3Service } from '../minimaxH3Service';

const COMFY = 'http://comfy.test';
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const PNG_B64 = PNG_BYTES.toString('base64');

interface PromptCall {
  body: any;
}

interface MockOptions {
  /** /prompt 返回状态码（默认 200） */
  promptStatus?: number;
  /** /prompt 非 200 时的 JSON 错误体 */
  promptErrorBody?: unknown;
  /** /prompt 抛网络错误（TypeError，模拟连接拒绝） */
  promptNetworkError?: boolean;
  /** history 响应工厂（按轮询次数）；默认第一次即返回完成条目 */
  historyFactory?: (n: number) => unknown;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createComfyMock(opts: MockOptions = {}) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const promptCalls: PromptCall[] = [];
  let uploadCount = 0;
  let historyCount = 0;

  const fetchMock = vi.fn(async (input: any, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });

    if (url.includes('/system_stats')) {
      return jsonResponse({ system: {}, devices: [] });
    }
    if (url.includes('/upload/image')) {
      uploadCount += 1;
      return jsonResponse({ name: `upload_${uploadCount}.png`, subfolder: '', type: 'input' });
    }
    if (url.includes('/prompt')) {
      if (opts.promptNetworkError) {
        throw new TypeError('fetch failed');
      }
      promptCalls.push({ body: JSON.parse(String(init?.body)) });
      if (opts.promptStatus && opts.promptStatus !== 200) {
        return jsonResponse(opts.promptErrorBody ?? { error: { type: 'invalid' } }, opts.promptStatus);
      }
      return jsonResponse({ prompt_id: 'pid-1', number: 1 });
    }
    if (url.includes('/history/')) {
      historyCount += 1;
      if (opts.historyFactory) {
        return jsonResponse(opts.historyFactory(historyCount));
      }
      return jsonResponse({
        'pid-1': {
          outputs: {
            '9': { images: [{ filename: 'minimax_h3_00001_.png', subfolder: '', type: 'output' }] },
          },
          status: { status_str: 'success', messages: [] },
        },
      });
    }
    if (url.includes('/view')) {
      return new Response(new Uint8Array(PNG_BYTES), {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }
    return jsonResponse({}, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, calls, promptCalls };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('generate：正常链路', () => {
  it('文生图：/prompt（含 client_id）→ /history 完成 → /view 取字节 → base64（无 data: 前缀）', async () => {
    const { calls, promptCalls } = createComfyMock();
    const out = await minimaxH3Service.generate({ prompt: '一只猫', comfyUrl: COMFY, retryBaseDelayMs: 1 });

    expect(out.imageBase64).toBe(PNG_B64);
    expect(out.imageBase64.startsWith('data:')).toBe(false); // 与 SDGenerationResult 单图契约一致
    expect(Number.isInteger(out.seed)).toBe(true);
    expect(out.finalPrompt).toBe('一只猫');
    expect(out.elapsedMs).toBeGreaterThanOrEqual(0);

    const submit = promptCalls[0].body;
    expect(submit.client_id).toMatch(/^[0-9a-f]{32}$/);
    expect(submit.prompt['7'].inputs.sampler_name).toBe('euler');
    expect(calls.some((c) => c.url.includes('/history/pid-1'))).toBe(true);
    expect(calls.some((c) => c.url.includes('/view') && c.url.includes('filename=minimax_h3_00001_.png'))).toBe(true);
    expect(calls.some((c) => c.url.includes('/upload/image'))).toBe(false);
  });

  it('带参考图：先 /upload/image，edit 工作流含 LoadImage 与 images.image_1，提示词补 Edit 前缀', async () => {
    const { calls, promptCalls } = createComfyMock();
    const out = await minimaxH3Service.generate({
      prompt: '把背景换成雪地',
      referenceImages: [`data:image/png;base64,${PNG_B64}`],
      comfyUrl: COMFY,
      retryBaseDelayMs: 1,
    });

    expect(calls.filter((c) => c.url.includes('/upload/image'))).toHaveLength(1);
    const wf = promptCalls[0].body.prompt;
    expect(wf['31']).toEqual({ class_type: 'LoadImage', inputs: { image: 'upload_1.png' } });
    expect(wf['5'].inputs['images.image_1']).toEqual(['31', 0]);
    expect(out.finalPrompt).toBe('Edit <Picture 1>. 把背景换成雪地');
    expect(out.imageBase64).toBe(PNG_B64);
  });

  it('显式 seed 原样进 KSampler；未指定时两次调用 seed 不同（规避 ComfyUI 缓存秒回）', async () => {
    const { promptCalls } = createComfyMock();
    const fixed = await minimaxH3Service.generate({ prompt: 'A', comfyUrl: COMFY, seed: 777, retryBaseDelayMs: 1 });
    expect(fixed.seed).toBe(777);
    expect(promptCalls[0].body.prompt['7'].inputs.seed).toBe(777);

    const r1 = await minimaxH3Service.generate({ prompt: 'A', comfyUrl: COMFY, retryBaseDelayMs: 1 });
    const r2 = await minimaxH3Service.generate({ prompt: 'A', comfyUrl: COMFY, retryBaseDelayMs: 1 });
    expect(r1.seed).not.toBe(r2.seed);
  });

  // [2026-11-14] 运行时 400 回归：上游按 A1111 惯例用 -1 表示随机，
  // 旧实现用 Number.isFinite 判定导致 -1 原样进 KSampler → ComfyUI 校验拒绝
  // （Value -1 smaller than min of 0）。此处锁定「-1 必须归一为随机非负整数」。
  it('seed=-1（随机惯例）归一为随机非负整数，KSampler 永不为负；seed=0 原样保留', async () => {
    const { promptCalls } = createComfyMock();

    const neg = await minimaxH3Service.generate({ prompt: 'A', comfyUrl: COMFY, seed: -1, retryBaseDelayMs: 1 });
    expect(neg.seed).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(neg.seed)).toBe(true);
    expect(promptCalls[0].body.prompt['7'].inputs.seed).toBe(neg.seed);

    // 两次 -1 应得到不同随机 seed（与「未指定」等价，兼容缓存规避语义）
    const neg2 = await minimaxH3Service.generate({ prompt: 'A', comfyUrl: COMFY, seed: -1, retryBaseDelayMs: 1 });
    expect(neg2.seed).not.toBe(neg.seed);

    // 0 是合法固定种子，不能被误当成「未指定」
    const zero = await minimaxH3Service.generate({ prompt: 'A', comfyUrl: COMFY, seed: 0, retryBaseDelayMs: 1 });
    expect(zero.seed).toBe(0);
  });

  it('negativePrompt 丢弃 + warn 日志，不报错、不阻断出图', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    createComfyMock();
    const out = await minimaxH3Service.generate({
      prompt: '一只猫',
      negativePrompt: 'lowres, bad anatomy',
      comfyUrl: COMFY,
      retryBaseDelayMs: 1,
    });
    expect(out.imageBase64).toBe(PNG_B64); // 负面词丢弃不阻断出图
    expect(warnSpy.mock.calls.some((c) => String(c[0]).includes('不支持负面提示词'))).toBe(true);
  });
});

describe('generate：错误解析与重试', () => {
  it('/prompt 非 200：解析 error JSON 拼可读错误，不重试', async () => {
    const { promptCalls } = createComfyMock({
      promptStatus: 400,
      promptErrorBody: { error: { type: 'prompt_outputs_failed_validation' }, node_errors: {} },
    });
    await expect(minimaxH3Service.generate({ prompt: 'A', comfyUrl: COMFY, retryBaseDelayMs: 1 })).rejects.toThrow(
      /ComfyUI 拒绝该任务.*prompt_outputs_failed_validation/,
    );
    expect(promptCalls).toHaveLength(1); // 业务拒绝不参与网络重试
  });

  it('history status_str=error：提取 messages 抛出', async () => {
    createComfyMock({
      historyFactory: () => ({
        'pid-1': {
          outputs: {},
          status: { status_str: 'error', messages: [['execution_error', { exception_message: 'CUDA out of memory' }]] },
        },
      }),
    });
    await expect(minimaxH3Service.generate({ prompt: 'A', comfyUrl: COMFY, retryBaseDelayMs: 1 })).rejects.toThrow(
      /MiniMax 出图失败.*out of memory/,
    );
  });

  it('轮询超时：history 迟迟不出现条目 → 抛「MiniMax 生成超时」', async () => {
    createComfyMock({ historyFactory: () => ({}) });
    await expect(
      minimaxH3Service.generate({ prompt: 'A', comfyUrl: COMFY, timeoutMs: 1200, retryBaseDelayMs: 1 }),
    ).rejects.toThrow(/MiniMax 生成超时/);
  }, 15000);

  it('连接拒绝：退避重试 ≤2 次（总尝试 3）后失败，文案含「MiniMax 后端未启动（<url>）」', async () => {
    const { fetchMock } = createComfyMock({ promptNetworkError: true });
    await expect(minimaxH3Service.generate({ prompt: 'A', comfyUrl: COMFY, retryBaseDelayMs: 1 })).rejects.toThrow(
      /MiniMax 后端未启动（http:\/\/comfy\.test）.*已尝试 3 次/,
    );
    const promptAttempts = fetchMock.mock.calls.filter((c) => String(c[0]).includes('/prompt')).length;
    expect(promptAttempts).toBe(3);
  });

  it('prompt 为空直接拒绝，不发任何请求', async () => {
    const { fetchMock } = createComfyMock();
    await expect(minimaxH3Service.generate({ prompt: '   ', comfyUrl: COMFY })).rejects.toThrow(/prompt 不能为空/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('probe', () => {
  it('/system_stats 200 → true；连接拒绝 → false（绝不抛出）', async () => {
    createComfyMock();
    await expect(minimaxH3Service.probe(COMFY)).resolves.toBe(true);

    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await expect(minimaxH3Service.probe(COMFY)).resolves.toBe(false);
  });
});
