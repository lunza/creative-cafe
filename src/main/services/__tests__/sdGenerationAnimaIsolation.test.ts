/**
 * [2026-11-13] Anima 引擎接入（Task 2）—— 请求体级单测。
 * Spec: integrate-minimax-h3-and-anima-image-models
 *
 * 覆盖：
 *  1. 正常流程：请求体含 sd_model_checkpoint 与正确采样参数（Euler a / Automatic），
 *     **不含** clipSkip / Hires.fix / alwayson_scripts / ADetailer 字段；
 *     基线 tag 注入与去重（大小写/空格归一）；
 *  2. 异常参数：checkpoint 缺失 → 可读错误且**无** txt2img 请求发出；
 *     consistency.enabled → 忽略整个一致性块并正常出图；
 *  3. 失败重试：前两次连接拒绝、第三次成功 → 成功且生成请求共 3 次；
 *     三次全失败 → 错误含尝试次数；
 *  4. img2img（generateExpression）anima 分支同样过隔离闸门；
 *  5. checkpoint 校验 TTL 缓存（两次生成只拉一次 /sd-models）；
 *  6. 基线 tag 纯函数（animaPromptBaseline）。
 *
 * 装配方式与 sdGenerationLoraAndEngine.test.ts / sdGenerationConsistency.test.ts 一致：
 * 只 mock globalThis.fetch，按 URL 路由，断言**真实请求体**。
 * 注意：checkpoint 校验缓存是模块级单例（endpoint+checkpoint 为 key），
 * 每个用例使用独立端口避免串扰。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  sdGenerationService,
  ANIMA_DEFAULT_CHECKPOINT,
  ANIMA_DEFAULT_ADDITIONAL_MODULES,
} from '../sdGenerationService';
import {
  ANIMA_POSITIVE_BASELINE,
  ANIMA_NEGATIVE_BASELINE,
  applyAnimaPositiveBaseline,
  mergeAnimaNegativeBaseline,
} from '../animaPromptBaseline';

/** Forge /sdapi/v1/sd-models 真实形态：model_name 带 " [hash]" 后缀，title 带路径 */
const ANIMA_MODELS = [
  {
    title:
      'models/Stable-diffusion/Anima/molKeunMix_anima38B_denoiser-only-bf16.safetensors [3270e5f8a1]',
    model_name: 'molKeunMix_anima38B_denoiser-only-bf16 [3270e5f8a1]',
    hash: '3270e5f8a1',
  },
  {
    title: 'models/Stable-diffusion/Anima/novaFurryAM_v20.safetensors [b5c1d2e3f4]',
    model_name: 'novaFurryAM_v20 [b5c1d2e3f4]',
    hash: 'b5c1d2e3f4',
  },
];

interface Captured {
  url: string;
  body?: Record<string, any>;
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * 安装 fetch mock。
 * @param failFirstN 前 N 次生成请求（txt2img/img2img）抛 TypeError 模拟连接拒绝
 *                   （fetchWithTimeout 会归一为「无法连接到 SD WebUI」→ 触发 anima 重试）
 */
function installFetchMock(
  captured: Captured[],
  opts: { failFirstN?: number; models?: unknown[] } = {}
): void {
  let generationAttempts = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      captured.push({ url, body });

      if (url.includes('/sdapi/v1/sd-models')) {
        return jsonResponse(opts.models ?? ANIMA_MODELS);
      }
      if (url.includes('/sdapi/v1/txt2img') || url.includes('/sdapi/v1/img2img')) {
        generationAttempts += 1;
        if (generationAttempts <= (opts.failFirstN ?? 0)) {
          throw new TypeError('Failed to fetch');
        }
        return jsonResponse({ images: ['ZmFrZQ=='], info: '{"seed":42}' });
      }
      return jsonResponse({});
    }
  );
}

function countRequests(captured: Captured[], fragment: string): number {
  return captured.filter((c) => c.url.includes(fragment)).length;
}

function lastRequestBody(captured: Captured[], fragment: string): Record<string, any> {
  const hit = [...captured].reverse().find((c) => c.url.includes(fragment));
  return hit?.body ?? {};
}

/** 出现次数（大小写不敏感），用于基线 tag 去重断言 */
function countOccurrences(haystack: string, needle: string): number {
  const h = haystack.toLowerCase();
  const n = needle.toLowerCase();
  let count = 0;
  let idx = h.indexOf(n);
  while (idx !== -1) {
    count += 1;
    idx = h.indexOf(n, idx + n.length);
  }
  return count;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('anima txt2img：请求体隔离与基线 tag（Task 2 正常流程）', () => {
  it('请求体含 sd_model_checkpoint 与 Euler a/Automatic，不含 clipSkip/Hires/alwayson_scripts/ADetailer', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const result = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17801',
      prompt: '1girl, cat ears',
      negativePrompt: 'bad feet',
      options: {
        modelType: 'anima',
        steps: 25,
        cfgScale: 5,
        txt2imgWidth: 1024,
        txt2imgHeight: 1024,
        // 以下均为 SDXL 语义字段，anima 分支必须整体剔除：
        clipSkip: 2,
        hrFixEnabled: true,
        hrUpscaler: '4x-UltraSharp',
        hrScale: 1.5,
        adetailerEnabled: true,
        sampler: 'DPM++ 3M SDE',
        scheduler: 'Karras',
      },
    });

    expect(result.success).toBe(true);
    expect(result.imageBase64).toBe('ZmFrZQ==');

    const txt = lastRequestBody(captured, '/txt2img');
    // 底模经 override_settings.sd_model_checkpoint 切换（默认 checkpoint）
    expect(txt.override_settings.sd_model_checkpoint).toBe(ANIMA_DEFAULT_CHECKPOINT);
    // 采样固定 Euler a + Automatic（忽略 SDXL 的 sampler/scheduler 入参）
    expect(txt.sampler_name).toBe('Euler a');
    expect(txt.scheduler).toBe('Automatic');
    // steps/cfg 透传 Anima 预设值
    expect(txt.steps).toBe(25);
    expect(txt.cfg_scale).toBe(5);
    // 【隔离断言】clipSkip 不进 override_settings
    expect(txt.override_settings.CLIP_stop_at_last_layers).toBeUndefined();
    // 【隔离断言】无 Hires.fix
    expect(txt.enable_hr).toBeUndefined();
    expect(txt.hr_upscaler).toBeUndefined();
    expect(txt.hr_scale).toBeUndefined();
    // 【隔离断言】无 ADetailer / 一致性 alwayson_scripts 块
    expect(txt.alwayson_scripts).toBeUndefined();
    // 【基线断言】正向基线前置注入
    expect(txt.prompt).toBe(`masterpiece, best quality, score_9, very aesthetic, 1girl, cat ears`);
    // 【基线断言】负向基线合并，用户 tag 保留
    expect(txt.negative_prompt).toContain('worst quality');
    expect(txt.negative_prompt).toContain('censored');
    expect(txt.negative_prompt).toContain('bad feet');
  });

  it('正向基线逐 tag 去重：已含（大小写/空格归一）的 tag 不重复加，缺失项前置补入', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const result = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17802',
      prompt: 'Masterpiece, BEST  quality, 1girl',
      options: { modelType: 'anima' },
    });

    expect(result.success).toBe(true);
    const txt = lastRequestBody(captured, '/txt2img');
    // masterpiece / best quality 已存在（归一后），不重复；score_9 / very aesthetic 缺失 → 前置。
    // 注：'BEST  quality' 的双空格由 applyTraitsAndLora 既有的统一逗号/空格清理逻辑折叠为单空格。
    expect(countOccurrences(txt.prompt, 'masterpiece')).toBe(1);
    expect(countOccurrences(txt.prompt, 'best quality')).toBe(1);
    expect(txt.prompt).toBe('score_9, very aesthetic, Masterpiece, BEST quality, 1girl');
  });

  it('负向基线与传入 negativePrompt 合并去重（小写 tag 口径）', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const result = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17803',
      prompt: '1girl',
      negativePrompt: 'Blurry, my style',
      options: { modelType: 'anima' },
    });

    expect(result.success).toBe(true);
    const txt = lastRequestBody(captured, '/txt2img');
    // 'blurry' 基线已有（大小写归一去重），用户独有 'my style' 追加在后
    expect(countOccurrences(txt.negative_prompt, 'blurry')).toBe(1);
    expect(txt.negative_prompt).toContain('my style');
    expect(txt.negative_prompt).toContain('score_1');
  });

  it('显式指定 animaCheckpoint（novaFurryAM_v20）→ 进 override_settings 且校验通过', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const result = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17804',
      prompt: '1girl',
      options: { modelType: 'anima', animaCheckpoint: 'novaFurryAM_v20.safetensors' },
    });

    expect(result.success).toBe(true);
    const txt = lastRequestBody(captured, '/txt2img');
    expect(txt.override_settings.sd_model_checkpoint).toBe('novaFurryAM_v20.safetensors');
  });
});

describe('anima checkpoint 校验（Task 2 异常参数）', () => {
  it('checkpoint 缺失 → 可读错误且不发 txt2img 请求', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const result = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17805',
      prompt: '1girl',
      options: { modelType: 'anima', animaCheckpoint: 'nonexistentModel_v9.safetensors' },
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('Anima 模型未找到');
    expect(result.error).toContain('nonexistentModel_v9.safetensors');
    expect(countRequests(captured, '/sd-models')).toBe(1);
    expect(countRequests(captured, '/txt2img')).toBe(0);
  });

  it('校验通过结果缓存：两次生成只拉一次 /sd-models（避免重复网络往返）', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const first = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17806',
      prompt: '1girl',
      options: { modelType: 'anima' },
    });
    const second = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17806',
      prompt: '2girl',
      options: { modelType: 'anima' },
    });

    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    expect(countRequests(captured, '/sd-models')).toBe(1);
    expect(countRequests(captured, '/txt2img')).toBe(2);
  });
});

describe('anima 一致性降级（Task 2 隔离闸门）', () => {
  it('consistency.enabled → 忽略整个一致性块并正常出图（无 alwayson_scripts/mask）', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const result = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17807',
      prompt: '1girl, {traits}',
      options: {
        modelType: 'anima',
        consistency: {
          enabled: true,
          referenceImages: ['data:image/png;base64,AAAA'],
          presetId: 'preset-1',
        },
      },
    });

    expect(result.success).toBe(true);
    const txt = lastRequestBody(captured, '/txt2img');
    expect(txt.alwayson_scripts).toBeUndefined();
    // 一致性能力探测请求（/sdapi/v1/samplers 等）不应发生；只允许 sd-models + txt2img
    expect(captured.every((c) => c.url.includes('/sd-models') || c.url.includes('/txt2img'))).toBe(
      true
    );
  });
});

describe('anima img2img（generateExpression，Task 2）', () => {
  it('anima 走 Forge img2img：sd_model_checkpoint + Euler a，剔除 clipSkip/alwayson_scripts/mask', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const result = await sdGenerationService.generateExpression({
      endpoint: 'http://127.0.0.1:17808',
      baseImageBase64: 'AAAA',
      prompt: '1girl, smiling',
      negativePrompt: 'bad feet',
      options: {
        modelType: 'anima',
        width: 1024,
        height: 1024,
        denoisingStrength: 0.55,
        img2imgHiresMode: 'direct',
        clipSkip: 2,
        adetailerEnabled: true,
        consistency: {
          enabled: true,
          referenceImages: ['data:image/png;base64,AAAA'],
          presetId: 'preset-1',
        },
      },
    });

    expect(result.success).toBe(true);
    const img = lastRequestBody(captured, '/img2img');
    expect(img.override_settings.sd_model_checkpoint).toBe(ANIMA_DEFAULT_CHECKPOINT);
    expect(img.override_settings.CLIP_stop_at_last_layers).toBeUndefined();
    expect(img.sampler_name).toBe('Euler a');
    expect(img.scheduler).toBe('Automatic');
    expect(img.alwayson_scripts).toBeUndefined();
    // 一致性被闸门忽略 → 无局部重绘字段
    expect(img.mask).toBeUndefined();
    expect(img.inpainting_fill).toBeUndefined();
    // denoising 用现有传入值
    expect(img.denoising_strength).toBe(0.55);
    // 基线 tag 同样生效
    expect(img.prompt).toContain('masterpiece');
    expect(img.negative_prompt).toContain('worst quality');
    expect(img.negative_prompt).toContain('bad feet');
  });
});

describe('anima 网络错误退避重试（Task 2）', () => {
  it('前两次连接拒绝、第三次成功 → 返回成功且生成请求共 3 次', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured, { failFirstN: 2 });

    vi.useFakeTimers();
    const pending = sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17809',
      prompt: '1girl',
      options: { modelType: 'anima' },
    });
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(result.success).toBe(true);
    expect(result.imageBase64).toBe('ZmFrZQ==');
    expect(countRequests(captured, '/txt2img')).toBe(3);
  });

  it('三次全部连接拒绝 → 失败且错误含尝试次数', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured, { failFirstN: 3 });

    vi.useFakeTimers();
    const pending = sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17810',
      prompt: '1girl',
      options: { modelType: 'anima' },
    });
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(result.success).toBe(false);
    expect(result.error).toContain('已尝试 3 次');
    expect(countRequests(captured, '/txt2img')).toBe(3);
  });
});

describe('anima forge_additional_modules 注入（Task 7：denoiser-only VAE/TE 缺口修复）', () => {
  it('txt2img 默认注入：请求体 forge_additional_modules === ANIMA_DEFAULT_ADDITIONAL_MODULES', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const result = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17811',
      prompt: '1girl',
      options: { modelType: 'anima' },
    });

    expect(result.success).toBe(true);
    const txt = lastRequestBody(captured, '/txt2img');
    expect(txt.override_settings.forge_additional_modules).toEqual([
      ...ANIMA_DEFAULT_ADDITIONAL_MODULES,
    ]);
    // 【回归】Task 2 隔离闸门不破：仍不含 SDXL 专属字段
    expect(txt.override_settings.CLIP_stop_at_last_layers).toBeUndefined();
    expect(txt.enable_hr).toBeUndefined();
    expect(txt.alwayson_scripts).toBeUndefined();
  });

  it('txt2img 自定义覆盖：animaAdditionalModules 数组优先于默认值', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const result = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17812',
      prompt: '1girl',
      options: {
        modelType: 'anima',
        animaAdditionalModules: ['my_custom_vae.safetensors', 'my_custom_te.safetensors'],
      },
    });

    expect(result.success).toBe(true);
    const txt = lastRequestBody(captured, '/txt2img');
    expect(txt.override_settings.forge_additional_modules).toEqual([
      'my_custom_vae.safetensors',
      'my_custom_te.safetensors',
    ]);
  });

  it('txt2img 空数组回退默认：animaAdditionalModules: [] → 使用 ANIMA_DEFAULT_ADDITIONAL_MODULES', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const result = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17813',
      prompt: '1girl',
      options: { modelType: 'anima', animaAdditionalModules: [] },
    });

    expect(result.success).toBe(true);
    const txt = lastRequestBody(captured, '/txt2img');
    expect(txt.override_settings.forge_additional_modules).toEqual([
      ...ANIMA_DEFAULT_ADDITIONAL_MODULES,
    ]);
  });

  it('img2img（generateExpression）默认注入 + 自定义覆盖 + 隔离回归', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const defaultPass = await sdGenerationService.generateExpression({
      endpoint: 'http://127.0.0.1:17814',
      baseImageBase64: 'AAAA',
      prompt: '1girl, smiling',
      negativePrompt: 'bad feet',
      options: { modelType: 'anima', img2imgHiresMode: 'direct' },
    });
    expect(defaultPass.success).toBe(true);
    const imgDefault = lastRequestBody(captured, '/img2img');
    expect(imgDefault.override_settings.forge_additional_modules).toEqual([
      ...ANIMA_DEFAULT_ADDITIONAL_MODULES,
    ]);
    // 【回归】img2img 隔离闸门不破
    expect(imgDefault.override_settings.CLIP_stop_at_last_layers).toBeUndefined();

    const customPass = await sdGenerationService.generateExpression({
      endpoint: 'http://127.0.0.1:17815',
      baseImageBase64: 'AAAA',
      prompt: '1girl, smiling',
      negativePrompt: 'bad feet',
      options: {
        modelType: 'anima',
        img2imgHiresMode: 'direct',
        animaAdditionalModules: ['override_a.safetensors'],
      },
    });
    expect(customPass.success).toBe(true);
    const imgCustom = lastRequestBody(captured, '/img2img');
    expect(imgCustom.override_settings.forge_additional_modules).toEqual([
      'override_a.safetensors',
    ]);
  });

  it('默认模块名实证值：VAE + 文本编码器两文件（.runtime/verify-20261113/forge2.log 对照实验）', () => {
    expect(ANIMA_DEFAULT_ADDITIONAL_MODULES).toEqual([
      'qwen_image_vae.safetensors',
      'qwen_3_8b.safetensors',
    ]);
  });
});

describe('anima steps/cfg 缺省取 Anima 预设（遗留风险 #1 修复）', () => {
  it('txt2img 不传 steps/cfgScale → 请求体 25/5（而非 SDXL 默认 28/7）', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const result = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17816',
      prompt: '1girl',
      options: { modelType: 'anima' },
    });

    expect(result.success).toBe(true);
    const txt = lastRequestBody(captured, '/txt2img');
    expect(txt.steps).toBe(25);
    expect(txt.cfg_scale).toBe(5);
    // 采样仍固定 Euler a + Automatic（不受缺省链改动影响）
    expect(txt.sampler_name).toBe('Euler a');
    expect(txt.scheduler).toBe('Automatic');
  });

  it('txt2img 显式传 steps/cfgScale → 以传入为准', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const result = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:17817',
      prompt: '1girl',
      options: { modelType: 'anima', steps: 32, cfgScale: 6.5 },
    });

    expect(result.success).toBe(true);
    const txt = lastRequestBody(captured, '/txt2img');
    expect(txt.steps).toBe(32);
    expect(txt.cfg_scale).toBe(6.5);
  });

  it('img2img（generateExpression）不传 steps/cfgScale → 请求体 25/5', async () => {
    const captured: Captured[] = [];
    installFetchMock(captured);

    const result = await sdGenerationService.generateExpression({
      endpoint: 'http://127.0.0.1:17818',
      baseImageBase64: 'AAAA',
      prompt: '1girl, smiling',
      negativePrompt: 'bad feet',
      options: { modelType: 'anima', img2imgHiresMode: 'direct' },
    });

    expect(result.success).toBe(true);
    const img = lastRequestBody(captured, '/img2img');
    expect(img.steps).toBe(25);
    expect(img.cfg_scale).toBe(5);
    expect(img.sampler_name).toBe('Euler a');
    expect(img.scheduler).toBe('Automatic');
  });
});

describe('anima 基线 tag 纯函数（animaPromptBaseline）', () => {
  it('applyAnimaPositiveBaseline：空 prompt → 直接返回基线', () => {
    expect(applyAnimaPositiveBaseline('')).toBe(ANIMA_POSITIVE_BASELINE);
  });

  it('applyAnimaPositiveBaseline：全部已含 → 原样返回（零改动）', () => {
    const prompt = 'masterpiece, best quality, score_9, very aesthetic, 1girl';
    expect(applyAnimaPositiveBaseline(prompt)).toBe(prompt);
  });

  it('applyAnimaPositiveBaseline：部分已含（大小写/空格归一）→ 仅补缺失项', () => {
    expect(applyAnimaPositiveBaseline('Masterpiece, BEST  quality, 1girl')).toBe(
      'score_9, very aesthetic, Masterpiece, BEST  quality, 1girl'
    );
  });

  it('mergeAnimaNegativeBaseline：undefined → 纯基线', () => {
    expect(mergeAnimaNegativeBaseline(undefined)).toBe(ANIMA_NEGATIVE_BASELINE);
  });

  it('mergeAnimaNegativeBaseline：与用户 tag 合并去重（小写口径），用户独有 tag 追加在后', () => {
    expect(mergeAnimaNegativeBaseline('Blurry, my style')).toBe(
      `${ANIMA_NEGATIVE_BASELINE}, my style`
    );
  });
});
