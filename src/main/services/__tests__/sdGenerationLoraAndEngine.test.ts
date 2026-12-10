/**
 * [2026-10-23] sdGenerationService 引擎隔离 / LoRA 注入的请求体级验证。
 *
 * 为什么要测到请求体这一层：
 *  - 「提示词里有没有 LoRA 标签」与「请求体里有没有」是两件事，
 *    历史上就出现过「UI 选了 LoRA 但 Qwen 路径根本没读 options.selectedLoras」；
 *  - Qwen 采样参数泄漏也是同类问题（参数名不带引擎前缀，看代码容易漏）。
 * 所以这里 mock 掉 fetch，直接断言真正发出去的 JSON。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const captured: Array<{ url: string; body: any }> = [];

/** 构造一个最小可用的成功响应 */
function okResponse(imageB64 = 'ZmFrZQ==') {
  return {
    ok: true,
    status: 200,
    json: async () => ({ images: [imageB64] }),
    text: async () => '',
  } as unknown as Response;
}

function installFetchMock() {
  global.fetch = vi.fn(async (url: any, init?: any) => {
    const body = init?.body ? JSON.parse(init.body) : undefined;
    captured.push({ url: String(url), body });
    // 模型切换 / 状态查询类请求给一个通用成功响应
    if (!String(url).includes('/txt2img') && !String(url).includes('/img2img')) {
      return okResponse();
    }
    return okResponse();
  }) as unknown as typeof fetch;
}

describe('[2026-10-23] generateQwenWithReferences：LoRA 注入', () => {
  beforeEach(() => {
    captured.length = 0;
    installFetchMock();
  });
  afterEach(() => { vi.restoreAllMocks(); });

  const call = async (selectedLoras: Array<{ name: string; weight: number }> | undefined) => {
    const { sdGenerationService } = await import('../sdGenerationService');
    return sdGenerationService.generateQwenWithReferences({
      endpoint: 'http://127.0.0.1:7860',
      prompt: '一张角色立绘，画中的角色全身入镜。',
      negativePrompt: '',
      references: [],
      referenceEnabled: false,
      options: { selectedLoras } as any,
    });
  };

  it('选了 LoRA → 请求体 prompt 以 <lora:...> 开头', async () => {
    const r = await call([{ name: 'pussyV2', weight: 1 }]);
    expect(r.success).toBe(true);
    const txt = captured.find((c) => c.url.includes('/txt2img'))!;
    expect(txt.body.prompt).toBe('<lora:pussyV2:1> 一张角色立绘，画中的角色全身入镜。');
  });

  it('未选 LoRA → 请求体 prompt 保持原样（无多余空格）', async () => {
    await call([]);
    const txt = captured.find((c) => c.url.includes('/txt2img'))!;
    expect(txt.body.prompt).toBe('一张角色立绘，画中的角色全身入镜。');
  });

  it('回传的 finalPrompt 含 LoRA 标签（供历史记录审计）', async () => {
    const r = await call([{ name: 'pussyV2', weight: 0.7 }]);
    expect(r.finalPrompt).toBe('<lora:pussyV2:0.7> 一张角色立绘，画中的角色全身入镜。');
  });

  it('Qwen 请求体使用官方预设采样参数，不读 SDXL 设置', async () => {
    const { sdGenerationService } = await import('../sdGenerationService');
    await sdGenerationService.generateQwenWithReferences({
      endpoint: 'http://127.0.0.1:7860',
      prompt: '自然语言提示词',
      references: [],
      referenceEnabled: false,
      // 故意传入 SDXL 风格参数，验证它们不会泄漏进 Qwen 请求体
      options: { steps: 28, cfgScale: 7, sampler: 'DPM++ 3M SDE', scheduler: 'Karras', clipSkip: 2 } as any,
    });
    const txt = captured.find((c) => c.url.includes('/txt2img'))!;
    expect(txt.body.steps).toBe(32);
    expect(txt.body.cfg_scale).toBe(2.5);
    expect(txt.body.sampler_name).toBe('Euler');
    expect(txt.body.scheduler).toBe('Simple');
    expect(txt.body.override_settings?.CLIP_stop_at_last_layers).toBeUndefined();
  });
});

describe('[2026-10-23] generateTxt2Img：Qwen 引擎的采样参数隔离', () => {
  beforeEach(() => {
    captured.length = 0;
    installFetchMock();
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('modelType=qwen-image-2.1 → 用 Qwen 预设，且不含 CLIP skip / Hires.fix', async () => {
    const { sdGenerationService } = await import('../sdGenerationService');
    await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:7860',
      prompt: '自然语言提示词',
      negativePrompt: '',
      options: {
        modelType: 'qwen-image-2.1',
        steps: 28,
        cfgScale: 7,
        sampler: 'DPM++ 3M SDE',
        scheduler: 'Karras',
        clipSkip: 2,
        hrFixEnabled: true,
        hrScale: 2,
        selectedLoras: [{ name: 'pussyV2', weight: 1 }],
      } as any,
    });
    const txt = captured.find((c) => c.url.includes('/txt2img'))!;
    expect(txt.body.sampler_name).toBe('Euler');
    expect(txt.body.scheduler).toBe('Simple');
    expect(txt.body.steps).toBe(32);
    expect(txt.body.cfg_scale).toBe(2.5);
    expect(txt.body.override_settings?.CLIP_stop_at_last_layers).toBeUndefined();
    expect(txt.body.enable_hr).toBeUndefined();
    // LoRA 仍然注入（原本就有，确认未被引擎分支破坏）
    expect(txt.body.prompt).toContain('<lora:pussyV2:1>');
  });

  it('modelType=sdxl → 保持原行为（采样器来自设置、CLIP skip 存在、Hires 生效）', async () => {
    const { sdGenerationService } = await import('../sdGenerationService');
    await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:7860',
      prompt: '标签提示词 {traits}',
      negativePrompt: '',
      options: {
        modelType: 'sdxl',
        steps: 30,
        cfgScale: 6.5,
        sampler: 'DPM++ 3M SDE',
        scheduler: 'Karras',
        clipSkip: 2,
        hrFixEnabled: true,
        selectedLoras: [{ name: 'someSdxlLora', weight: 0.8 }],
      } as any,
    });
    const txt = captured.find((c) => c.url.includes('/txt2img'))!;
    expect(txt.body.sampler_name).toBe('DPM++ 3M SDE');
    expect(txt.body.scheduler).toBe('Karras');
    expect(txt.body.steps).toBe(30);
    expect(txt.body.cfg_scale).toBe(6.5);
    expect(txt.body.override_settings?.CLIP_stop_at_last_layers).toBe(2);
    expect(txt.body.enable_hr).toBe(true);
    expect(txt.body.prompt).toContain('<lora:someSdxlLora:0.8>');
  });
});
