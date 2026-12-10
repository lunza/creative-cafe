/**
 * [2026-11-13] minimaxH3WorkflowBuilder 单测（Spec: integrate-minimax-h3-and-anima-image-models / Task 3）。
 *
 * 断言口径：节点图**逐字段对齐** `G:\AI\minimax-H3 image\webui\workflows.py`
 * （_loaders / _sampler / build_t2i / build_edit 的 expand=False 形态）。
 */
import { describe, it, expect } from 'vitest';
import {
  buildT2iWorkflow,
  buildEditWorkflow,
  targetSize,
  ensurePicturePrefix,
  resolveDitName,
  MINIMAX_DEFAULT_DIT_INT8,
  MINIMAX_DEFAULT_DIT_BF16,
  MINIMAX_DEFAULT_TEXT_ENCODER,
  MINIMAX_DEFAULT_VAE,
  MINIMAX_MAX_REFERENCE_IMAGES,
  MINIMAX_SAVE_IMAGE_PREFIX,
} from '../minimaxH3WorkflowBuilder';

const baseArgs = { prompt: '一只戴帽子的柴犬', width: 1024, height: 1024, seed: 42 };

describe('buildT2iWorkflow：节点图形状（对齐 workflows.py build_t2i）', () => {
  const wf = buildT2iWorkflow(baseArgs);

  it('恰好包含 1/2/3/5/6/7/8/9 九个节点（无扩写器子图）', () => {
    expect(Object.keys(wf).sort()).toEqual(['1', '2', '3', '5', '6', '7', '8', '9']);
  });

  it('权重加载：UNETLoader/CLIPLoader(type=minimax)/VAELoader 文件名与 workflows.py 一致', () => {
    expect(wf['1']).toEqual({
      class_type: 'UNETLoader',
      inputs: { unet_name: MINIMAX_DEFAULT_DIT_INT8, weight_dtype: 'default' },
    });
    expect(wf['2']).toEqual({
      class_type: 'CLIPLoader',
      inputs: { clip_name: MINIMAX_DEFAULT_TEXT_ENCODER, type: 'minimax', device: 'default' },
    });
    expect(wf['3']).toEqual({
      class_type: 'VAELoader',
      inputs: { vae_name: MINIMAX_DEFAULT_VAE },
    });
  });

  it('KSampler 固定值：euler/simple/6 步/CFG1/denoise1.0，negative 是 ConditioningZeroOut 连线', () => {
    expect(wf['7'].class_type).toBe('KSampler');
    expect(wf['7'].inputs).toEqual({
      model: ['1', 0],
      positive: ['5', 0],
      negative: ['6', 0],
      latent_image: ['5', 1],
      seed: 42,
      steps: 6,
      cfg: 1.0,
      sampler_name: 'euler',
      scheduler: 'simple',
      denoise: 1.0,
    });
    expect(wf['6']).toEqual({
      class_type: 'ConditioningZeroOut',
      inputs: { conditioning: ['5', 0] },
    });
  });

  // [2026-11-14] 运行时 400 回归：ComfyUI KSampler seed schema 为 INT {min:0}，
  // 传 -1（上游 A1111 随机惯例）会被 prompt_outputs_failed_validation 拒绝。
  it('seed 夹取防御：负数/非有限数写进 KSampler 后一定 ≥ 0（防 HTTP 400）', () => {
    for (const raw of [-1, -999, Number.NaN, Number.POSITIVE_INFINITY]) {
      const wfBad = buildT2iWorkflow({ ...baseArgs, seed: raw });
      const s = wfBad['7'].inputs.seed as number;
      expect(Number.isInteger(s)).toBe(true);
      expect(s).toBeGreaterThanOrEqual(0);
    }
    // 合法 seed 原样保留（含 0）
    expect(buildT2iWorkflow({ ...baseArgs, seed: 0 })['7'].inputs.seed).toBe(0);
    expect(buildEditWorkflow({ ...baseArgs, seed: 12345, refNames: ['a.png'] })['7'].inputs.seed).toBe(12345);
  });

  it('条件节点：prompt 原样、宽高写入；VAEDecode/SaveImage 连线正确', () => {
    expect(wf['5'].class_type).toBe('MiniMaxH3ImageConditioning');
    expect(wf['5'].inputs).toEqual({
      clip: ['2', 0],
      vae: ['3', 0],
      prompt: baseArgs.prompt,
      width: 1024,
      height: 1024,
    });
    expect(wf['8']).toEqual({ class_type: 'VAEDecode', inputs: { samples: ['7', 0], vae: ['3', 0] } });
    expect(wf['9']).toEqual({
      class_type: 'SaveImage',
      inputs: { images: ['8', 0], filename_prefix: MINIMAX_SAVE_IMAGE_PREFIX },
    });
  });

  it('precision=bf16 切换 DiT；unetName 显式覆盖 precision', () => {
    expect(buildT2iWorkflow({ ...baseArgs, precision: 'bf16' })['1'].inputs.unet_name).toBe(MINIMAX_DEFAULT_DIT_BF16);
    expect(buildT2iWorkflow({ ...baseArgs, precision: 'bf16', unetName: 'custom.safetensors' })['1'].inputs.unet_name).toBe('custom.safetensors');
  });
});

describe('buildEditWorkflow：参考图链（对齐 workflows.py build_edit）', () => {
  it('LoadImage 节点 id 3{i}，条件输入名 images.image_{i}（带下划线）', () => {
    const wf = buildEditWorkflow({ ...baseArgs, refNames: ['a.png', 'b.png'] });
    expect(wf['31']).toEqual({ class_type: 'LoadImage', inputs: { image: 'a.png' } });
    expect(wf['32']).toEqual({ class_type: 'LoadImage', inputs: { image: 'b.png' } });
    expect(wf['5'].inputs['images.image_1']).toEqual(['31', 0]);
    expect(wf['5'].inputs['images.image_2']).toEqual(['32', 0]);
    expect(wf['5'].inputs['images.image1']).toBeUndefined(); // 不带下划线 = 扩写器节点专用，禁止混用
  });

  it('提示词自动补 Edit <Picture 1>. 前缀', () => {
    const wf = buildEditWorkflow({ ...baseArgs, refNames: ['a.png'], prompt: '把背景换成雪地' });
    expect(wf['5'].inputs.prompt).toBe('Edit <Picture 1>. 把背景换成雪地');
  });

  it('超过 16 张截断到官方上限', () => {
    const names = Array.from({ length: 20 }, (_, i) => `img${i}.png`);
    const wf = buildEditWorkflow({ ...baseArgs, refNames: names });
    expect(Object.keys(wf).filter((k) => wf[k].class_type === 'LoadImage')).toHaveLength(MINIMAX_MAX_REFERENCE_IMAGES);
    expect(wf['5'].inputs[`images.image_${MINIMAX_MAX_REFERENCE_IMAGES}`]).toEqual([`3${MINIMAX_MAX_REFERENCE_IMAGES}`, 0]);
    expect(wf['5'].inputs['images.image_17']).toBeUndefined();
  });

  it('空/空白 refNames 不产生 LoadImage 节点，也不加 Picture 前缀', () => {
    const wf = buildEditWorkflow({ ...baseArgs, refNames: ['', '  '] });
    expect(Object.keys(wf).filter((k) => wf[k].class_type === 'LoadImage')).toHaveLength(0);
    expect(wf['5'].inputs.prompt).toBe(baseArgs.prompt);
  });
});

describe('targetSize：32 对齐 / 面积下限 / 单边上限', () => {
  it('已对齐尺寸原样保留', () => {
    expect(targetSize(1024, 1024)).toEqual({ width: 1024, height: 1024 });
  });

  it('非对齐尺寸四舍五入到 32 倍数', () => {
    expect(targetSize(1000, 750)).toEqual({ width: 992, height: 736 });
  });

  it('面积 < 512×512 等比放大到下限', () => {
    expect(targetSize(256, 256)).toEqual({ width: 512, height: 512 });
  });

  it('单边 > 2048 等比缩到上限', () => {
    expect(targetSize(4096, 2048)).toEqual({ width: 2048, height: 1024 });
  });

  it('非法输入回退 512×512', () => {
    expect(targetSize(NaN, -1)).toEqual({ width: 512, height: 512 });
  });
});

describe('ensurePicturePrefix：幂等补前缀', () => {
  it('无前缀时补 Edit <Picture 1>. ', () => {
    expect(ensurePicturePrefix('换背景', 1)).toBe('Edit <Picture 1>. 换背景');
  });

  it('已有前缀（含大小写变体）不重复加', () => {
    expect(ensurePicturePrefix('Edit <Picture 1>. 换背景', 2)).toBe('Edit <Picture 1>. 换背景');
    expect(ensurePicturePrefix('edit <picture 2>. 换背景', 2)).toBe('edit <picture 2>. 换背景');
  });

  it('refCount<1（文生图语义）原样返回', () => {
    expect(ensurePicturePrefix('换背景', 0)).toBe('换背景');
  });
});

describe('resolveDitName', () => {
  it('默认 int8；bf16 取高画质版；显式名优先', () => {
    expect(resolveDitName()).toBe(MINIMAX_DEFAULT_DIT_INT8);
    expect(resolveDitName('bf16')).toBe(MINIMAX_DEFAULT_DIT_BF16);
    expect(resolveDitName('int8', ' x.safetensors ')).toBe('x.safetensors');
  });
});
