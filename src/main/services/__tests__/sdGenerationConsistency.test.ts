/**
 * [2026-10-30] 条件单元构建与请求注入解析的单测
 *
 * Spec: implement-sdxl-character-consistency-pipeline / Task 3.6
 *
 * 只覆盖纯函数（不启动进程、不发起真实网络）：
 *  - `buildAlwaysOnScripts` 的合并语义（ADetailer 与 ControlNet 互不覆盖，都无则 undefined）；
 *  - `resolveConsistencyRequest` 的零副作用 / 降级 / 预设覆盖 / mask 默认值。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  buildAlwaysOnScripts,
  getConsistencyPreset,
  resolveConsistencyRequest,
  resolveControlNetModelForModule,
  type SdxlConditionCapabilities,
} from '../sdxlConsistencyService';
import { sdGenerationService } from '../sdGenerationService';

function caps(overrides: Partial<SdxlConditionCapabilities> = {}): SdxlConditionCapabilities {
  return {
    controlNetScriptAvailable: false,
    ipAdapterAvailable: false,
    sdxlIpAdapterModels: [],
    sdxlControlNetModels: [],
    instantIdAvailable: false,
    missingSdxlModels: [],
    ...overrides,
  };
}

/** 本机装了 SDXL IP-Adapter 的完整能力对象 */
function sdxlCaps(): SdxlConditionCapabilities {
  return caps({
    controlNetScriptAvailable: true,
    ipAdapterAvailable: true,
    sdxlIpAdapterModels: ['ip-adapter-plus_sdxl-vit-h.safetensors'],
    sdxlControlNetModels: ['controlnet-canny-sdxl-1.0'],
  });
}

const AD_ARGS = { ad_model: 'face_yolov8n.pt', ad_prompt: 'portrait' };
const CN_UNITS = [{ enabled: true, module: 'canny', model: 'controlnet-canny-sdxl-1.0' }];

describe('buildAlwaysOnScripts：按键合并', () => {
  it('ADetailer + ControlNet → 两个键同时存在（不再互相覆盖）', () => {
    const scripts = buildAlwaysOnScripts({
      adetailerArgs: AD_ARGS,
      controlNetUnits: CN_UNITS,
    });

    expect(scripts).toEqual({
      ADetailer: { args: [true, AD_ARGS] },
      ControlNet: { args: CN_UNITS },
    });
  });

  it('仅 ControlNet → 只有 ControlNet 键', () => {
    const scripts = buildAlwaysOnScripts({ controlNetUnits: CN_UNITS });

    expect(scripts).toEqual({ ControlNet: { args: CN_UNITS } });
    expect(scripts?.ADetailer).toBeUndefined();
  });

  it('仅 ADetailer → 只有 ADetailer 键（与改造前的形态一致）', () => {
    const scripts = buildAlwaysOnScripts({ adetailerArgs: AD_ARGS });

    expect(scripts).toEqual({ ADetailer: { args: [true, AD_ARGS] } });
    expect(scripts?.ControlNet).toBeUndefined();
  });

  it('都无（含空数组）→ undefined（调用方不赋值）', () => {
    expect(buildAlwaysOnScripts({})).toBeUndefined();
    expect(buildAlwaysOnScripts({ controlNetUnits: [] })).toBeUndefined();
  });
});

describe('resolveConsistencyRequest：未启用时零副作用', () => {
  it('enabled=false → units 空、denoise 原样、无 mask / warning / usedConditioning', () => {
    const plan = resolveConsistencyRequest({
      scene: 'img2img',
      consistency: {
        enabled: false,
        presetId: 'edit-inpaint',
        referenceImages: ['data:image/png;base64,AAAA'],
        maskBase64: 'BBBB',
      },
      capabilities: sdxlCaps(),
      baseDenoisingStrength: 0.55,
    });

    expect(plan).toEqual({ units: [], denoisingStrength: 0.55 });
    expect(plan.mask).toBeUndefined();
    expect(plan.warning).toBeUndefined();
    expect(plan.usedConditioning).toBeUndefined();
  });

  it('缺省 consistency → 同上（旧调用方行为不变）', () => {
    const plan = resolveConsistencyRequest({
      scene: 'txt2img',
      capabilities: sdxlCaps(),
      baseDenoisingStrength: 0.6,
    });

    expect(plan).toEqual({ units: [], denoisingStrength: 0.6 });
  });
});

describe('resolveConsistencyRequest：降级路径', () => {
  it('启用但无参考图 → units 为空 + warning 说明「未提供参考图」', () => {
    const plan = resolveConsistencyRequest({
      scene: 'txt2img',
      consistency: { enabled: true, presetId: 'reference-portrait', referenceImages: [] },
      capabilities: sdxlCaps(),
    });

    expect(plan.units).toEqual([]);
    expect(plan.usedConditioning).toBeUndefined();
    expect(plan.warning).toContain('未提供参考图');
  });

  it('无 SDXL IP-Adapter 模型 → 不挂单元，warning 取能力的 fallbackReason', () => {
    const degraded = caps({
      ipAdapterAvailable: true,
      sdxlIpAdapterModels: [],
      fallbackReason: '未检测到 SDXL 版 IP-Adapter 模型，已降级为固定 seed + 特征 tag',
    });

    const plan = resolveConsistencyRequest({
      scene: 'txt2img',
      consistency: {
        enabled: true,
        presetId: 'reference-portrait',
        referenceImages: ['data:image/png;base64,AAAA'],
      },
      capabilities: degraded,
    });

    // 绝不挂 SD1.5 单元（这里连 unit 都应为空）
    expect(plan.units).toEqual([]);
    expect(plan.usedConditioning).toBeUndefined();
    expect(plan.warning).toBe(degraded.fallbackReason);
  });
});

describe('resolveConsistencyRequest：预设与显式覆盖', () => {
  it('有 SDXL IPA + preset → denoise 来自预设、units[0] 为 IPA 且权重来自预设', () => {
    const plan = resolveConsistencyRequest({
      scene: 'img2img',
      consistency: {
        enabled: true,
        presetId: 'edit-subtle',
        referenceImages: ['data:image/png;base64,AAAA'],
      },
      capabilities: sdxlCaps(),
      baseDenoisingStrength: 0.55,
    });

    // edit-subtle 的 denoisingStrength = 0.35，优先级高于 baseDenoisingStrength
    expect(plan.denoisingStrength).toBe(0.35);
    expect(plan.units).toHaveLength(1);
    expect(plan.units[0].module).toBe('CLIP-ViT-H (IPAdapter)');
    expect(plan.units[0].weight).toBe(0.65);
    expect(plan.usedConditioning?.ipAdapter).toEqual({
      model: 'ip-adapter-plus_sdxl-vit-h.safetensors',
      weight: 0.65,
    });
    expect(plan.usedConditioning?.presetId).toBe('edit-subtle');
    expect(plan.usedConditioning?.controlNetUnits).toBe(1);
    expect(plan.warning).toBeUndefined();
  });

  it('显式 ipAdapter.weight 覆盖预设权重', () => {
    const plan = resolveConsistencyRequest({
      scene: 'img2img',
      consistency: {
        enabled: true,
        presetId: 'edit-subtle',
        referenceImages: ['AAAA'],
        ipAdapter: { weight: 0.9 },
      },
      capabilities: sdxlCaps(),
      baseDenoisingStrength: 0.4,
    });

    expect(plan.units[0].weight).toBe(0.9);
    expect(plan.usedConditioning?.ipAdapter?.weight).toBe(0.9);
    // denoise 仍来自预设（覆盖只作用于用户显式传值的那一项）
    expect(plan.denoisingStrength).toBe(0.35);
  });

  it('预设有 ControlNet 且用户显式传同 module 单元 → 以用户单元为准（不重复挂载）', () => {
    const plan = resolveConsistencyRequest({
      scene: 'txt2img',
      consistency: {
        enabled: true,
        presetId: 'reference-fullbody',
        referenceImages: ['AAAA'],
        controlNetUnits: [
          { module: 'lineart_anime', model: 'controlnet-lineart-anime-sdxl', weight: 0.3 },
        ],
      },
      capabilities: sdxlCaps(),
    });

    // IPA + 1 个 ControlNet（预设的 lineart_anime 被用户显式单元替代）
    expect(plan.units).toHaveLength(2);
    expect(plan.units[1].module).toBe('lineart_anime');
    expect(plan.units[1].weight).toBe(0.3);
  });

  // [2026-10-31] 回归：预设的 ControlNet 单元曾因缺少 model 被 buildConditioningControlNetUnits 跳过
  it('预设的 ControlNet 单元会解析出可用 model（不再被跳过）', () => {
    const plan = resolveConsistencyRequest({
      scene: 'txt2img',
      consistency: {
        enabled: true,
        presetId: 'reference-fullbody',
        referenceImages: ['AAAA'],
      },
      capabilities: caps({
        controlNetScriptAvailable: true,
        ipAdapterAvailable: true,
        sdxlIpAdapterModels: ['ip-adapter-plus_sdxl-vit-h.safetensors'],
        sdxlControlNetModels: ['controlnet-scribble-sdxl-1.0'],
      }),
    });

    expect(plan.units).toHaveLength(2);
    expect(plan.units[1].module).toBe('lineart_anime');
    expect(plan.units[1].model).toBe('controlnet-scribble-sdxl-1.0');
  });

  it('没有可用 SDXL ControlNet 模型时预设单元被跳过（绝不误挂 SD1.5）', () => {
    const plan = resolveConsistencyRequest({
      scene: 'txt2img',
      consistency: {
        enabled: true,
        presetId: 'reference-fullbody',
        referenceImages: ['AAAA'],
      },
      capabilities: caps({
        controlNetScriptAvailable: true,
        ipAdapterAvailable: true,
        sdxlIpAdapterModels: ['ip-adapter-plus_sdxl-vit-h.safetensors'],
        sdxlControlNetModels: [],
      }),
    });

    expect(plan.units).toHaveLength(1);
    expect(plan.units[0].module).toBe('CLIP-ViT-H (IPAdapter)');
  });

  it('resolveControlNetModelForModule：按 module 关键词匹配，union 兜底', () => {
    const models = [
      'controlnet-depth-sdxl-1.0',
      'controlnet-scribble-sdxl-1.0',
      'controlnet-union-sdxl-1.0-promax',
    ];
    expect(resolveControlNetModelForModule('depth_anything', models)).toBe('controlnet-depth-sdxl-1.0');
    expect(resolveControlNetModelForModule('lineart_anime', models)).toBe('controlnet-scribble-sdxl-1.0');
    expect(resolveControlNetModelForModule('openpose_full', models)).toBe('controlnet-union-sdxl-1.0-promax');
    expect(resolveControlNetModelForModule('canny', ['controlnet-union-sdxl-1.0-promax'])).toBe(
      'controlnet-union-sdxl-1.0-promax'
    );
    expect(resolveControlNetModelForModule('depth_anything', [])).toBeUndefined();
  });
});

describe('resolveConsistencyRequest：mask 默认值', () => {
  it('img2img + maskBase64 → fullRes=true / padding=32 / maskBlur=12', () => {
    const plan = resolveConsistencyRequest({
      scene: 'img2img',
      consistency: {
        enabled: true,
        referenceImages: ['AAAA'],
        maskBase64: 'BBBB',
      },
      capabilities: sdxlCaps(),
    });

    expect(plan.mask).toEqual({
      maskBase64: 'BBBB',
      inpaintFullRes: true,
      inpaintFullResPadding: 32,
      maskBlur: 12,
    });
  });

  it('txt2img 不产生 mask（即使传了 maskBase64）', () => {
    const plan = resolveConsistencyRequest({
      scene: 'txt2img',
      consistency: {
        enabled: true,
        referenceImages: ['AAAA'],
        maskBase64: 'BBBB',
      },
      capabilities: sdxlCaps(),
    });

    expect(plan.mask).toBeUndefined();
  });

  it('getConsistencyPreset("edit-inpaint") 的 maskBlur 为 12（与请求默认值对齐）', () => {
    expect(getConsistencyPreset('edit-inpaint')?.inpaint?.maskBlur).toBe(12);
  });
});

/**
 * 【重点标记 - 运行时发现的缺陷回归（2026-10-30）】
 *
 * Forge 的 img2img API 默认 `inpainting_fill = 0`（fill），大面积蒙版（尤其全白）会出近似全黑图；
 * 必须在带 mask 时显式传 `inpainting_fill = 1`（original）。真实 Forge 实测对照：
 * 全白蒙版 + 默认 0 → 95% 黑图；改 1 → 正常角色图；局部椭圆蒙版 + 1 → 仅蒙版区重绘、其余保持。
 */
describe('img2img 请求体：局部重绘字段', () => {
  const captured: Array<Record<string, unknown>> = [];

  function json(data: unknown): Response {
    return { ok: true, status: 200, json: async () => data } as unknown as Response;
  }

  function mockFetch(): void {
    captured.length = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: unknown, init?: unknown) => {
      const url = String(input);
      if (url.includes('/controlnet/control_types')) {
        return json({ control_types: { 'IP-Adapter': { model_list: ['None'] } } });
      }
      if (url.includes('/sdapi/v1/script-info')) {
        return json([{ name: 'controlnet' }]);
      }
      const body = (init as { body?: unknown } | undefined)?.body;
      if (typeof body === 'string') captured.push(JSON.parse(body));
      return json({ images: ['A'.repeat(32)], info: '{"seed":20261030}' });
    });
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('带 mask → 下发 inpainting_fill=1（original），并保留其余蒙版字段', async () => {
    mockFetch();
    const result = await sdGenerationService.generateExpression({
      endpoint: 'http://127.0.0.1:7860',
      baseImageBase64: 'AAAA',
      prompt: 'portrait',
      negativePrompt: '',
      options: {
        modelType: 'sdxl',
        img2imgHiresMode: 'direct',
        adetailerEnabled: false,
        seed: 20261030,
        consistency: {
          enabled: true,
          presetId: 'edit-inpaint',
          maskBase64: 'data:image/png;base64,BBBB',
        },
      },
    });

    expect(result.success).toBe(true);
    expect(captured.length).toBe(1);
    const body = captured[0];
    expect(body.mask).toBe('BBBB');
    expect(body.inpainting_fill).toBe(1);
    expect(body.inpaint_full_res).toBe(true);
    expect(body.mask_blur).toBe(12);
    expect(body.inpainting_mask_invert).toBe(0);
  });

  it('无 mask → 不下发任何局部重绘字段（零副作用）', async () => {
    mockFetch();
    const result = await sdGenerationService.generateExpression({
      endpoint: 'http://127.0.0.1:7860',
      baseImageBase64: 'AAAA',
      prompt: 'portrait',
      negativePrompt: '',
      options: { modelType: 'sdxl', img2imgHiresMode: 'direct', adetailerEnabled: false },
    });

    expect(result.success).toBe(true);
    const body = captured[0];
    expect(body.mask).toBeUndefined();
    expect(body.inpainting_fill).toBeUndefined();
    expect(body.inpaint_full_res).toBeUndefined();
  });
});

/**
 * 请求体级验证：装了 SDXL 版 IP-Adapter 时，txt2img / img2img 是否真的挂上条件单元。
 * 端点用不同端口，避免 `getSdxlCapabilities` 的 TTL 缓存串味（缓存按 endpoint 分键）。
 */
describe('alwayson_scripts：有 SDXL IP-Adapter 时的真实注入', () => {
  const captured: Array<{ url: string; body: Record<string, unknown> }> = [];

  function json(data: unknown): Response {
    return { ok: true, status: 200, json: async () => data } as unknown as Response;
  }

  function mockFetchSdxl(): void {
    captured.length = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: unknown, init?: unknown) => {
      const url = String(input);
      if (url.includes('/controlnet/control_types')) {
        return json({
          control_types: {
            'IP-Adapter': { model_list: ['None', 'ip-adapter-plus_sdxl_vit-h.safetensors'] },
          },
        });
      }
      if (url.includes('/sdapi/v1/script-info')) {
        return json([{ name: 'controlnet' }, { name: 'ADetailer' }]);
      }
      const body = (init as { body?: unknown } | undefined)?.body;
      if (typeof body === 'string') captured.push({ url, body: JSON.parse(body) });
      return json({ images: ['A'.repeat(32)], info: '{"seed":20261030}' });
    });
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('txt2img：参考图 + SDXL IPA → alwayson_scripts.ControlNet 挂 IP-Adapter 单元', async () => {
    mockFetchSdxl();
    const result = await sdGenerationService.generateTxt2Img({
      endpoint: 'http://127.0.0.1:7861',
      prompt: 'portrait, {traits}, upper body',
      negativePrompt: '',
      options: {
        modelType: 'sdxl',
        seed: 20261030,
        consistency: {
          enabled: true,
          presetId: 'reference-portrait',
          referenceImages: ['AAAA'],
        },
      },
    });

    expect(result.success).toBe(true);
    const body = captured.find((c) => c.url.includes('/txt2img'))!.body;
    const alwayson = body.alwayson_scripts as Record<string, any>;
    expect(alwayson.ControlNet.args[0]).toMatchObject({
      enabled: true,
      module: 'CLIP-ViT-H (IPAdapter)',
      model: 'ip-adapter-plus_sdxl_vit-h.safetensors',
      weight: 0.8,
    });
    expect(body.seed).toBe(20261030);
  });

  it('img2img：参考图 + SDXL IPA → ControlNet 与 ADetailer 同时存在（互不覆盖）', async () => {
    mockFetchSdxl();
    const result = await sdGenerationService.generateExpression({
      endpoint: 'http://127.0.0.1:7862',
      baseImageBase64: 'AAAA',
      prompt: 'portrait, {traits}, smile',
      negativePrompt: '',
      options: {
        modelType: 'sdxl',
        img2imgHiresMode: 'direct',
        adetailerEnabled: true,
        seed: 20261030,
        consistency: {
          enabled: true,
          presetId: 'edit-subtle',
          referenceImages: ['AAAA'],
        },
      },
    });

    expect(result.success).toBe(true);
    const body = captured.find((c) => c.url.includes('/img2img'))!.body;
    const alwayson = body.alwayson_scripts as Record<string, any>;
    expect(alwayson.ControlNet.args[0].module).toBe('CLIP-ViT-H (IPAdapter)');
    expect(alwayson.ADetailer).toBeTruthy();
    expect(body.denoising_strength).toBe(0.35);
  });
});
