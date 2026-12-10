/**
 * [2026-10-30] SDXL 一致性服务单测
 *
 * Spec: implement-sdxl-character-consistency-pipeline / Task 2.4、3.6、4.4
 *
 * 重点覆盖：
 *  - 现状（IP-Adapter 只有 SD1.5）必须降级且给出下载清单，绝不能挂 SD1.5 单元；
 *  - Forge 单元字段名 / data URI 剥除 / 权重两位小数（字段名写错会静默无效）；
 *  - 六个场景预设与参数表逐项一致。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  RECOMMENDED_SDXL_CONTROLNET_MODELS,
  RECOMMENDED_SDXL_IPADAPTER_MODELS,
  SDXL_CONSISTENCY_PRESETS,
  buildConditioningControlNetUnits,
  buildIpadapterControlNetUnit,
  buildPlainControlNetUnit,
  classifyIpadapterModel,
  evaluateCapabilities,
  getConsistencyPreset,
  isSdxlControlNetModel,
  probeSdxlConditionCapabilities,
  resolveIpadapterModule,
  type SdxlConditionCapabilities,
} from '../sdxlConsistencyService';

function jsonResponse(data: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => data,
  } as unknown as Response;
}

function emptyCaps(overrides: Partial<SdxlConditionCapabilities> = {}): SdxlConditionCapabilities {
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

describe('模型识别', () => {
  it('classifyIpadapterModel：SDXL / SD1.5 / unknown', () => {
    expect(classifyIpadapterModel('ip-adapter-plus_sdxl_vit-h.safetensors')).toBe('sdxl');
    expect(classifyIpadapterModel('ip-adapter_xl.safetensors')).toBe('sdxl');
    expect(classifyIpadapterModel('ip-adapter-plus_sd15.safetensors')).toBe('sd15');
    expect(classifyIpadapterModel('ip-adapter-plus_sdxl_vit-h.safetensors.sd15')).toBe('sd15');
    expect(classifyIpadapterModel('some-unknown-model.bin')).toBe('unknown');
    expect(classifyIpadapterModel('')).toBe('unknown');
  });

  it('isSdxlControlNetModel：xinsir / union / promax 视为 SDXL，sd15 一律排除', () => {
    expect(isSdxlControlNetModel('controlnet-canny-sdxl-1.0')).toBe(true);
    expect(isSdxlControlNetModel('xinsir-controlnet-scribble-sdxl-1.0')).toBe(true);
    expect(isSdxlControlNetModel('controlnet-union-sdxl-1.0-promax')).toBe(true);
    expect(isSdxlControlNetModel('control_v11p_sd15_openpose_fp16')).toBe(false);
    expect(isSdxlControlNetModel('control_v11f1p_sd15_depth_fp16')).toBe(false);
    expect(isSdxlControlNetModel('')).toBe(false);
  });
});

describe('evaluateCapabilities', () => {
  it('全 SDXL：模型识别、无缺失、无降级原因', () => {
    const caps = evaluateCapabilities({
      controlTypes: {
        'IP-Adapter': { model_list: ['None', 'ip-adapter-plus_sdxl_vit-h.safetensors'] },
        Canny: { model_list: ['None', 'controlnet-canny-sdxl-1.0'] },
        'Instant-ID': { model_list: ['None'] },
      },
      scripts: [{ name: 'ControlNet' }, { name: 'adetailer' }],
    });

    expect(caps.ipAdapterAvailable).toBe(true);
    expect(caps.controlNetScriptAvailable).toBe(true);
    expect(caps.sdxlIpAdapterModels).toEqual(['ip-adapter-plus_sdxl_vit-h.safetensors']);
    expect(caps.sdxlControlNetModels).toEqual(['controlnet-canny-sdxl-1.0']);
    expect(caps.missingSdxlModels).toEqual([]);
    expect(caps.fallbackReason).toBeUndefined();
    expect(caps.instantIdAvailable).toBe(false);
  });

  it('全 SD1.5（本机现状）：SDXL 列表为空、降级原因非空、缺失清单齐全', () => {
    const caps = evaluateCapabilities({
      controlTypes: {
        'IP-Adapter': { model_list: ['None', 'ip-adapter-plus_sd15'] },
        Depth: { model_list: ['None', 'control_v11f1p_sd15_depth_fp16'] },
        OpenPose: { model_list: ['None', 'control_v11p_sd15_openpose_fp16'] },
        'Instant-ID': { model_list: ['None'] },
      },
      scripts: [{ name: 'controlnet' }, { name: 'adetailer' }],
    });

    expect(caps.sdxlIpAdapterModels).toEqual([]);
    expect(caps.sdxlControlNetModels).toEqual([]);
    // SD1.5 模型确实存在 → IP-Adapter 通道可用，但不是 SDXL 可用
    expect(caps.ipAdapterAvailable).toBe(true);
    expect(caps.controlNetScriptAvailable).toBe(true);
    expect(caps.instantIdAvailable).toBe(false);
    expect(caps.fallbackReason).toBeTruthy();
    expect(caps.fallbackReason).toContain('SDXL');
    expect(caps.missingSdxlModels).toEqual([
      ...RECOMMENDED_SDXL_IPADAPTER_MODELS,
      ...RECOMMENDED_SDXL_CONTROLNET_MODELS,
    ]);
  });

  it('混合：只保留 SDXL 变体，SD1.5 被过滤', () => {
    const caps = evaluateCapabilities({
      controlTypes: {
        'IP-Adapter': {
          model_list: ['None', 'ip-adapter-plus_sd15', 'ip-adapter-plus_sdxl_vit-h.safetensors'],
        },
        Canny: {
          model_list: ['None', 'controlnet-canny-sdxl-1.0', 'control_v11p_sd15_openpose_fp16'],
        },
      },
      scripts: [{ name: 'controlnet' }],
    });

    expect(caps.sdxlIpAdapterModels).toEqual(['ip-adapter-plus_sdxl_vit-h.safetensors']);
    expect(caps.sdxlControlNetModels).toEqual(['controlnet-canny-sdxl-1.0']);
    expect(caps.missingSdxlModels).toEqual([]);
    expect(caps.fallbackReason).toBeUndefined();
  });

  it('空对象：全部不可用 + 缺失清单 + 降级原因', () => {
    const caps = evaluateCapabilities({});

    expect(caps.ipAdapterAvailable).toBe(false);
    expect(caps.controlNetScriptAvailable).toBe(false);
    expect(caps.instantIdAvailable).toBe(false);
    expect(caps.sdxlIpAdapterModels).toEqual([]);
    expect(caps.sdxlControlNetModels).toEqual([]);
    expect(caps.missingSdxlModels).toHaveLength(
      RECOMMENDED_SDXL_IPADAPTER_MODELS.length + RECOMMENDED_SDXL_CONTROLNET_MODELS.length
    );
    expect(caps.fallbackReason).toContain('IP-Adapter');
  });

  it('IP-Adapter 分类只有 None 时通道不可用', () => {
    const caps = evaluateCapabilities({
      controlTypes: { 'IP-Adapter': { model_list: ['None'] } },
      scripts: [{ name: 'controlnet' }],
    });
    expect(caps.ipAdapterAvailable).toBe(false);
    expect(caps.controlNetScriptAvailable).toBe(true);
  });

  it('error 输入：降级原因追加端点错误摘要', () => {
    const caps = evaluateCapabilities({ error: 'connect ECONNREFUSED 127.0.0.1:7860' });
    expect(caps.fallbackReason).toContain('ECONNREFUSED');
    expect(caps.ipAdapterAvailable).toBe(false);
  });
});

describe('probeSdxlConditionCapabilities', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('成功探测：解析两个端点并填充 probedAt（容忍 endpoint 尾斜杠）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const target = String(url);
        if (target.endsWith('/controlnet/control_types')) {
          return jsonResponse({
            'IP-Adapter': { model_list: ['None', 'ip-adapter-plus_sdxl_vit-h.safetensors'] },
            Canny: { model_list: ['None', 'controlnet-canny-sdxl-1.0'] },
          });
        }
        if (target.endsWith('/sdapi/v1/script-info')) {
          return jsonResponse([{ name: 'controlnet' }]);
        }
        throw new Error(`unexpected url ${target}`);
      })
    );

    const caps = await probeSdxlConditionCapabilities('http://127.0.0.1:7860/');

    expect(caps.sdxlIpAdapterModels).toEqual(['ip-adapter-plus_sdxl_vit-h.safetensors']);
    expect(caps.sdxlControlNetModels).toEqual(['controlnet-canny-sdxl-1.0']);
    expect(caps.controlNetScriptAvailable).toBe(true);
    expect(caps.fallbackReason).toBeUndefined();
    expect(typeof caps.probedAt).toBe('number');
  });

  it('请求失败：不抛异常，返回降级对象并带错误摘要', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      })
    );

    const caps = await probeSdxlConditionCapabilities('http://127.0.0.1:7860', 100);

    expect(caps.ipAdapterAvailable).toBe(false);
    expect(caps.controlNetScriptAvailable).toBe(false);
    expect(caps.fallbackReason).toContain('ECONNREFUSED');
    expect(caps.missingSdxlModels.length).toBeGreaterThan(0);
    expect(typeof caps.probedAt).toBe('number');
  });

  it('真实 Forge 响应形态（外层包 control_types）：必须解包后再识别模型', async () => {
    // 2026-10-30 实测：Forge Neo 返回 { control_types: { "IP-Adapter": {...}, ... } }。
    // 若不识别这层包装，装好 SDXL 模型也会被误判为缺失（永远降级）。
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const target = String(url);
        if (target.endsWith('/controlnet/control_types')) {
          return jsonResponse({
            control_types: {
              All: {
                module_list: ['None', 'CLIP-ViT-H (IPAdapter)'],
                model_list: ['None', 'ip-adapter-plus_sd15', 'ip-adapter-plus_sdxl_vit-h.safetensors'],
              },
              'IP-Adapter': {
                module_list: ['None', 'CLIP-ViT-H (IPAdapter)'],
                model_list: ['None', 'ip-adapter-plus_sd15', 'ip-adapter-plus_sdxl_vit-h.safetensors'],
              },
              Canny: { module_list: ['None', 'canny'], model_list: ['None', 'controlnet-canny-sdxl-1.0'] },
            },
          });
        }
        if (target.endsWith('/sdapi/v1/script-info')) {
          return jsonResponse([{ name: 'controlnet', is_alwayson: false }]);
        }
        throw new Error(`unexpected url ${target}`);
      })
    );

    const caps = await probeSdxlConditionCapabilities('http://127.0.0.1:7860');

    expect(caps.sdxlIpAdapterModels).toEqual(['ip-adapter-plus_sdxl_vit-h.safetensors']);
    expect(caps.sdxlControlNetModels).toEqual(['controlnet-canny-sdxl-1.0']);
    expect(caps.ipAdapterAvailable).toBe(true);
    expect(caps.controlNetScriptAvailable).toBe(true);
    expect(caps.fallbackReason).toBeUndefined();
  });
});

describe('条件单元构建', () => {
  it('IP-Adapter 单元：module 按模型自动选择、无 ipadapter 子对象、权重两位小数', () => {
    const unit = buildIpadapterControlNetUnit({
      imageBase64: 'data:image/png;base64,AAAA',
      model: 'ip-adapter-plus_sdxl_vit-h.safetensors',
      weight: 0.666,
      guidanceStart: 0,
      guidanceEnd: 0.9,
    });

    // Forge ControlNetUnit 只接受白名单字段（external_code.py:154-176）：
    // 不应出现 `ipadapter` 子对象、`is_pixel_perfect`、`weight_type` 等会被静默丢弃的键。
    expect(unit).toMatchObject({
      enabled: true,
      image: 'AAAA',
      module: 'CLIP-ViT-H (IPAdapter)',
      model: 'ip-adapter-plus_sdxl_vit-h.safetensors',
      weight: 0.67,
      guidance_start: 0,
      guidance_end: 0.9,
      pixel_perfect: true,
      resize_mode: 1,
      control_mode: 0,
      hr_option: 'Both',
    });
    expect(unit.ipadapter).toBeUndefined();
    expect(unit.is_pixel_perfect).toBeUndefined();
    expect(unit.weight_type).toBeUndefined();
  });

  it('resolveIpadapterModule：bigG 模型走 bigG 预处理，其余走 ViT-H', () => {
    expect(resolveIpadapterModule('ip-adapter_sdxl.safetensors')).toBe(
      'CLIP-ViT-bigG (IPAdapter)'
    );
    expect(resolveIpadapterModule('ip-adapter-plus_sdxl_vit-h.safetensors')).toBe(
      'CLIP-ViT-H (IPAdapter)'
    );
  });

  it('普通 ControlNet 单元：guidance_start 固定 0，字段齐全', () => {
    const unit = buildPlainControlNetUnit({
      imageBase64: 'data:image/jpeg;base64,BBBB',
      module: 'lineart_anime',
      model: 'controlnet-lineart-anime-sdxl',
      weight: 0.45,
      guidanceEnd: 0.7,
    });

    expect(unit).toMatchObject({
      enabled: true,
      image: 'BBBB',
      module: 'lineart_anime',
      model: 'controlnet-lineart-anime-sdxl',
      weight: 0.45,
      guidance_start: 0,
      guidance_end: 0.7,
      pixel_perfect: true,
      resize_mode: 1,
      control_mode: 0,
    });
  });

  it('普通 ControlNet 单元：pixelPerfect 可显式关闭', () => {
    const unit = buildPlainControlNetUnit({
      imageBase64: 'BBBB',
      module: 'canny',
      weight: 0.5,
      guidanceEnd: 0.6,
      pixelPerfect: false,
    });
    expect(unit.pixel_perfect).toBe(false);
    expect(unit.model).toBe('');
  });

  it('无任何 SDXL 模型 → 返回 []（绝不挂 SD1.5 单元）', () => {
    const units = buildConditioningControlNetUnits({
      capabilities: emptyCaps(),
      referenceImages: ['data:image/png;base64,AAAA'],
      controlNetUnits: [{ module: 'canny', model: 'control_v11p_sd15_openpose_fp16' }],
    });
    expect(units).toEqual([]);
  });

  it('有 SDXL IP-Adapter + SDXL ControlNet → 生成两个单元', () => {
    const caps = emptyCaps({
      controlNetScriptAvailable: true,
      ipAdapterAvailable: true,
      sdxlIpAdapterModels: ['ip-adapter-plus_sdxl_vit-h.safetensors'],
      sdxlControlNetModels: ['controlnet-canny-sdxl-1.0'],
    });

    const units = buildConditioningControlNetUnits({
      capabilities: caps,
      referenceImages: ['data:image/png;base64,AAAA'],
      ipAdapterWeight: 0.8,
      ipAdapterGuidanceEnd: 0.9,
      controlNetUnits: [
        { module: 'canny', model: 'controlnet-canny-sdxl-1.0', weight: 0.45, guidanceEnd: 0.7 },
      ],
    });

    expect(units).toHaveLength(2);
    expect(units[0].model).toBe('ip-adapter-plus_sdxl_vit-h.safetensors');
    expect(units[0].weight).toBe(0.8);
    expect(units[0].ipadapter).toBeUndefined();
    expect(units[0].module).toBe('CLIP-ViT-H (IPAdapter)');
    expect(units[1].module).toBe('canny');
    expect(units[1].image).toBe('AAAA');
    expect(units[1].weight).toBe(0.45);
    expect(units[1].guidance_end).toBe(0.7);
  });

  it('controlNetModelFor 返回 undefined 时跳过该 ControlNet 单元', () => {
    const caps = emptyCaps({
      sdxlIpAdapterModels: ['ip-adapter-plus_sdxl_vit-h.safetensors'],
    });

    const units = buildConditioningControlNetUnits({
      capabilities: caps,
      referenceImages: ['AAAA'],
      controlNetUnits: [{ module: 'lineart_anime' }],
      controlNetModelFor: () => undefined,
    });

    expect(units).toHaveLength(1);
    expect(units[0].model).toBe('ip-adapter-plus_sdxl_vit-h.safetensors');
  });
});

describe('场景预设', () => {
  it('六个预设 id 齐全', () => {
    expect(Object.keys(SDXL_CONSISTENCY_PRESETS)).toHaveLength(6);
  });

  it('reference-portrait：IPA 0.8 linear 0.0~0.9，无 ControlNet，seed lock', () => {
    const preset = SDXL_CONSISTENCY_PRESETS['reference-portrait'];
    expect(preset).toMatchObject({
      scene: 'txt2img',
      ipAdapter: { weight: 0.8, weightType: 'linear', guidanceStart: 0.0, guidanceEnd: 0.9 },
      seedPolicy: 'lock',
    });
    expect(preset.controlNet).toBeUndefined();
    expect(preset.denoisingStrength).toBeUndefined();
  });

  it('reference-fullbody：IPA 0.62 0.0~0.85 + lineart_anime 0.45 / 0.7', () => {
    const preset = SDXL_CONSISTENCY_PRESETS['reference-fullbody'];
    expect(preset).toMatchObject({
      scene: 'txt2img',
      ipAdapter: { weight: 0.62, weightType: 'linear', guidanceStart: 0.0, guidanceEnd: 0.85 },
      controlNet: { module: 'lineart_anime', weight: 0.45, guidanceEnd: 0.7 },
      seedPolicy: 'lock',
    });
  });

  it('reference-three-view：IPA 0.58 0.0~0.8 + depth_anything 0.5 / 0.75', () => {
    const preset = SDXL_CONSISTENCY_PRESETS['reference-three-view'];
    expect(preset).toMatchObject({
      scene: 'txt2img',
      ipAdapter: { weight: 0.58, weightType: 'linear', guidanceStart: 0.0, guidanceEnd: 0.8 },
      controlNet: { module: 'depth_anything', weight: 0.5, guidanceEnd: 0.75 },
      seedPolicy: 'lock',
    });
  });

  it('edit-subtle：img2img denoise 0.35，IPA 0.65 0.0~0.9', () => {
    const preset = SDXL_CONSISTENCY_PRESETS['edit-subtle'];
    expect(preset).toMatchObject({
      scene: 'img2img',
      denoisingStrength: 0.35,
      ipAdapter: { weight: 0.65, weightType: 'linear', guidanceStart: 0.0, guidanceEnd: 0.9 },
      seedPolicy: 'lock',
    });
    expect(preset.inpaint).toBeUndefined();
  });

  it('edit-outfit：img2img denoise 0.5，IPA 0.6 0.0~0.85', () => {
    const preset = SDXL_CONSISTENCY_PRESETS['edit-outfit'];
    expect(preset).toMatchObject({
      scene: 'img2img',
      denoisingStrength: 0.5,
      ipAdapter: { weight: 0.6, weightType: 'linear', guidanceStart: 0.0, guidanceEnd: 0.85 },
      seedPolicy: 'lock',
    });
  });

  it('edit-inpaint：img2img denoise 0.55，IPA 0.55 0.0~0.85，inpaint 全分辨率', () => {
    const preset = SDXL_CONSISTENCY_PRESETS['edit-inpaint'];
    expect(preset).toMatchObject({
      scene: 'img2img',
      denoisingStrength: 0.55,
      ipAdapter: { weight: 0.55, weightType: 'linear', guidanceStart: 0.0, guidanceEnd: 0.85 },
      seedPolicy: 'lock',
      inpaint: { fullRes: true, padding: 32, maskBlur: 12 },
    });
  });

  it('getConsistencyPreset：已知 id 返回预设，未知 / 空 id 返回 undefined', () => {
    expect(getConsistencyPreset('edit-inpaint')?.id).toBe('edit-inpaint');
    expect(getConsistencyPreset('unknown-preset')).toBeUndefined();
    expect(getConsistencyPreset(undefined)).toBeUndefined();
    expect(getConsistencyPreset('')).toBeUndefined();
    expect(getConsistencyPreset('toString')).toBeUndefined();
  });
});
