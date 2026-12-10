/**
 * [2026-10-23] Qwen-Image 2.1 原生参考图请求构建单元测试。
 *
 * Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75（续：原生参考图集成）
 *
 * 背景：用户指出 Qwen 2.1 / Flux 这类自然语言模型与 SDXL「纯抽卡式」不同，
 * 具有**原生图片参考与编辑能力**，要求集成进系统，且与 SDXL 代码严格区分不互相污染。
 *
 * 实证依据来自本机 Forge 源码（G:\AI\sd-webui-forge-neo）：
 *  - `backend/diffusion_engine/qwen21.py`：ref_latents / ini_latent 参考通道；
 *  - `modules/shared_options.py:264`：`qwen21_do_reference` 默认 True，
 *    说明 "enable Edit ; disable img2img" → 参考图与 img2img 互斥；
 *  - `extensions-builtin/sd_forge_image_stitch/.../image_stitch.py`：
 *    title "ImageStitch Integrated"、AlwaysVisible、ui() 返回 [enable, references, max_dim]、
 *    extract_images 支持 base64 数组。
 */
import { describe, it, expect } from 'vitest';
import {
  QWEN21_REFERENCE_SCRIPT_NAME,
  QWEN21_REFERENCE_MAX_DIM,
  QWEN21_MAX_REFERENCE_IMAGES,
  QWEN21_SAMPLER,
  QWEN21_SCHEDULER,
  QWEN21_STEPS,
  QWEN21_CFG_SCALE,
  getQwen21SamplingParams,
  stripDataUriPrefix,
  normalizeReferenceImages,
  buildQwen21ReferenceScripts,
  shouldUseQwenReference,
  describeQwenReferences,
} from '../qwen21ReferenceBuilder';

const B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const DATA_URI = `data:image/png;base64,${B64}`;

describe('[2026-10-23] Qwen 官方采样参数：不得被 SDXL 设置污染', () => {
  it('采样参数与 Forge 官方 qwen21 预设一致（modules_forge/presets.py）', () => {
    // 这四个值来自本机 Forge 源码 SAMPLERS/SCHEDULERS/STEPS/CFG 的 PresetArch.qwen21 条目
    expect(QWEN21_SAMPLER).toBe('Euler');
    expect(QWEN21_SCHEDULER).toBe('Simple');
    expect(QWEN21_STEPS).toBe(32);
    expect(QWEN21_CFG_SCALE).toBe(2.5);
  });

  it('getQwen21SamplingParams 返回完整四项且字段名与 API 请求体对齐', () => {
    const p = getQwen21SamplingParams();
    expect(Object.keys(p).sort()).toEqual(['cfg_scale', 'sampler_name', 'scheduler', 'steps']);
    expect(p.sampler_name).toBe('Euler');
    expect(p.scheduler).toBe('Simple');
    expect(p.steps).toBe(32);
    expect(p.cfg_scale).toBe(2.5);
  });

  it('【关键】不得使用 SDXL 常见的祖先采样器（Euler a 会破坏 flow-matching 轨迹）', () => {
    const p = getQwen21SamplingParams();
    expect(p.sampler_name).not.toBe('Euler a');
    expect(p.sampler_name).not.toContain('DPM++');
    expect(p.sampler_name).not.toContain('Karras');
  });

  it('调度器不得使用 SDXL 默认的 Automatic 或 Karras 系', () => {
    const p = getQwen21SamplingParams();
    expect(p.scheduler).not.toBe('Automatic');
    expect(p.scheduler).not.toContain('Karras');
  });

  it('每次调用返回新对象（防止调用方改坏单一真源）', () => {
    const a = getQwen21SamplingParams();
    a.steps = 999;
    expect(getQwen21SamplingParams().steps).toBe(32);
  });
});

describe('stripDataUriPrefix', () => {
  it('剥离 data URI 前缀（Forge 的 decode_base64_to_image 不接受前缀）', () => {
    expect(stripDataUriPrefix(DATA_URI)).toBe(B64);
  });

  it('纯 base64 原样返回', () => {
    expect(stripDataUriPrefix(B64)).toBe(B64);
  });

  it('空值返回空串', () => {
    expect(stripDataUriPrefix('')).toBe('');
    expect(stripDataUriPrefix('   ')).toBe('');
    expect(stripDataUriPrefix(undefined as unknown as string)).toBe('');
  });

  it('支持非 png 的 data URI（jpeg/webp）', () => {
    expect(stripDataUriPrefix(`data:image/jpeg;base64,${B64}`)).toBe(B64);
    expect(stripDataUriPrefix(`data:image/webp;base64,${B64}`)).toBe(B64);
  });
});

describe('normalizeReferenceImages', () => {
  it('剥离前缀并保留来源信息', () => {
    const out = normalizeReferenceImages([
      { base64: DATA_URI, role: 'avatar', label: '角色卡图片' },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].base64).toBe(B64);
    expect(out[0].role).toBe('avatar');
    expect(out[0].label).toBe('角色卡图片');
  });

  it('丢弃空的 base64', () => {
    const out = normalizeReferenceImages([{ base64: '' }, { base64: '   ' }]);
    expect(out).toHaveLength(0);
  });

  it('重复图片去重（同图重复送无收益只吃显存）', () => {
    const out = normalizeReferenceImages([
      { base64: DATA_URI },
      { base64: B64 },
      { base64: DATA_URI },
    ]);
    expect(out).toHaveLength(1);
  });

  it('不同图片不被误去重', () => {
    const other = B64.slice(0, -4) + 'AAAA';
    const out = normalizeReferenceImages([{ base64: B64 }, { base64: other }]);
    expect(out).toHaveLength(2);
  });

  it('截断到上限（默认 5 张）', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ base64: `${B64}${'A'.repeat(i + 1)}` }));
    const out = normalizeReferenceImages(many);
    expect(out).toHaveLength(QWEN21_MAX_REFERENCE_IMAGES);
    expect(QWEN21_MAX_REFERENCE_IMAGES).toBe(5);
    // 只取前 5：尾部被截断
    expect(out[4].base64).toBe(many[4].base64);
  });

  it('保留传入顺序（Forge 按顺序编码，靠前影响更强）', () => {
    const other = B64.slice(0, -4) + 'BBBB';
    const out = normalizeReferenceImages([
      { base64: B64, role: 'avatar' },
      { base64: other, role: 'manual' },
    ]);
    expect(out[0].role).toBe('avatar');
    expect(out[1].role).toBe('manual');
  });

  it('undefined / 空数组返回空数组', () => {
    expect(normalizeReferenceImages(undefined)).toEqual([]);
    expect(normalizeReferenceImages([])).toEqual([]);
  });
});

describe('buildQwen21ReferenceScripts', () => {
  it('无参考图时返回 undefined（不要传 enable=false，避免空 gallery 报错）', () => {
    expect(buildQwen21ReferenceScripts([])).toBeUndefined();
    expect(buildQwen21ReferenceScripts(undefined)).toBeUndefined();
    expect(buildQwen21ReferenceScripts([{ base64: '' }])).toBeUndefined();
  });

  it('使用 Forge 内置脚本的准确注册名', () => {
    const scripts = buildQwen21ReferenceScripts([{ base64: DATA_URI }]);
    expect(scripts).toBeDefined();
    expect(Object.keys(scripts!)).toEqual(['ImageStitch Integrated']);
    expect(QWEN21_REFERENCE_SCRIPT_NAME).toBe('ImageStitch Integrated');
  });

  it('args 顺序严格对应 ImageStitch.ui() 的 [enable, references, max_dim]', () => {
    const scripts = buildQwen21ReferenceScripts([{ base64: DATA_URI }]);
    const args = scripts![QWEN21_REFERENCE_SCRIPT_NAME].args;
    expect(args).toHaveLength(3);
    expect(args[0]).toBe(true);                       // enable
    expect(Array.isArray(args[1])).toBe(true);        // references
    expect(args[1]).toEqual([B64]);                   // 已剥离前缀
    expect(args[2]).toBe(QWEN21_REFERENCE_MAX_DIM);   // max_dim
    expect(QWEN21_REFERENCE_MAX_DIM).toBe(1024);
  });

  it('多张参考图全部以纯 base64 送入', () => {
    const other = B64.slice(0, -4) + 'CCCC';
    const scripts = buildQwen21ReferenceScripts([{ base64: DATA_URI }, { base64: other }]);
    const refs = scripts![QWEN21_REFERENCE_SCRIPT_NAME].args[1];
    expect(refs).toEqual([B64, other]);
    // 关键：绝不能带 data: 前缀，否则服务端 base64 解码失败
    expect(refs.every((r) => !r.startsWith('data:'))).toBe(true);
  });
});

describe('shouldUseQwenReference：引擎严格隔离', () => {
  const refs = [{ base64: B64 }];

  it('Qwen 引擎 + 有参考图 + 未关闭 → 使用参考图', () => {
    expect(shouldUseQwenReference({ modelType: 'qwen-image-2.1', references: refs })).toBe(true);
  });

  it('【关键】SDXL 引擎永不使用参考图（引擎隔离第一道闸）', () => {
    expect(shouldUseQwenReference({ modelType: 'sdxl', references: refs })).toBe(false);
  });

  it('旧配置值 qwen-image / qwen-image-edit 不算 2.1（上层已归一到 2.1，此处只认准确值）', () => {
    // 归一由 imageEngine.normalizeImageEngine 负责；本函数只接受已归一的值，
    // 传入未归一的旧值必须拒绝，避免绕过归一逻辑
    expect(shouldUseQwenReference({ modelType: 'qwen-image', references: refs })).toBe(false);
    expect(shouldUseQwenReference({ modelType: 'qwen-image-edit', references: refs })).toBe(false);
  });

  it('用户显式关闭参考 → 不使用（退化为纯自然语言出图）', () => {
    expect(shouldUseQwenReference({ modelType: 'qwen-image-2.1', references: refs, referenceEnabled: false })).toBe(false);
  });

  it('无有效参考图 → 不使用', () => {
    expect(shouldUseQwenReference({ modelType: 'qwen-image-2.1', references: [] })).toBe(false);
    expect(shouldUseQwenReference({ modelType: 'qwen-image-2.1', references: undefined })).toBe(false);
    expect(shouldUseQwenReference({ modelType: 'qwen-image-2.1', references: [{ base64: '' }] })).toBe(false);
  });

  it('未知引擎值 → 不使用', () => {
    for (const v of [undefined, null, '', 'flux2', 'whatever']) {
      expect(shouldUseQwenReference({ modelType: v, references: refs })).toBe(false);
    }
  });
});

describe('describeQwenReferences：日志安全', () => {
  it('不输出 base64 全文（避免日志文件爆炸）', () => {
    const summary = describeQwenReferences([{ base64: DATA_URI, label: '角色卡图片' }]);
    expect(summary).toContain('角色卡图片');
    expect(summary).toContain('KB');
    expect(summary).not.toContain(B64);
    expect(summary.length).toBeLessThan(200);
  });

  it('无参考图时给出明确文案', () => {
    expect(describeQwenReferences([])).toBe('无参考图');
    expect(describeQwenReferences(undefined)).toBe('无参考图');
  });

  it('多图时逐条列出并带序号', () => {
    const other = B64.slice(0, -4) + 'DDDD';
    const summary = describeQwenReferences([{ base64: B64, label: 'A' }, { base64: other, label: 'B' }]);
    expect(summary).toContain('#1');
    expect(summary).toContain('#2');
  });
});
