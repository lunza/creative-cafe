/**
 * [2026-11-13] SDModelType 四值类型 / 归一 / 检测单一真源单元测试。
 *
 * Spec: integrate-minimax-h3-and-anima-image-models / Task 1（SubTask 1.4）
 *   - normalizeModelType 识别 'anima' / 'minimax-h3'，旧值归一规则逐字不变
 *   - detectModelType 增加 anima 关键词分支（仅兜底，主路径靠显式选引擎）
 *   - MODEL_TYPE_PRESETS 四值齐备且旧预设逐字不变
 *   - 主进程 normalizeModelType 与渲染层 normalizeImageEngine 两层镜像一致
 */
import { describe, it, expect } from 'vitest';
import {
  detectModelType,
  MODEL_TYPE_PRESETS,
  sdGenerationService,
  type SDModelType,
} from '../sdGenerationService';
import { normalizeImageEngine } from '../../../renderer/components/Character/CharacterDialogueChat/imageEngine';

/** normalizeModelType 为服务私有方法，测试经单例访问（与生成路径内部调用同一实现） */
const normalizeModelType = (value: unknown): SDModelType =>
  (sdGenerationService as unknown as {
    normalizeModelType(v: unknown): SDModelType;
  }).normalizeModelType(value);

describe('[2026-11-13] normalizeModelType：新四值识别 + 旧值兼容', () => {
  it('anima / minimax-h3 直接识别为自身', () => {
    expect(normalizeModelType('anima')).toBe('anima');
    expect(normalizeModelType('minimax-h3')).toBe('minimax-h3');
  });

  it('旧值归一行为逐字不变（Qwen 系 → 2.1，其余含未知 → sdxl）', () => {
    expect(normalizeModelType('qwen-image-2.1')).toBe('qwen-image-2.1');
    expect(normalizeModelType('qwen-image')).toBe('qwen-image-2.1');
    expect(normalizeModelType('qwen-image-edit')).toBe('qwen-image-2.1');
    expect(normalizeModelType('sdxl')).toBe('sdxl');
    expect(normalizeModelType('flux2')).toBe('sdxl');
    expect(normalizeModelType(undefined)).toBe('sdxl');
    expect(normalizeModelType(null)).toBe('sdxl');
    expect(normalizeModelType('')).toBe('sdxl');
    expect(normalizeModelType('something-else')).toBe('sdxl');
  });
});

describe('[2026-11-13] detectModelType：anima 关键词分支', () => {
  it('模型文件名含 anima → anima', () => {
    expect(detectModelType('molKeunMix_anima38B_denoiser-only-bf16.safetensors')).toBe('anima');
    expect(detectModelType('ANIMA-2-Full.safetensors')).toBe('anima');
  });

  it('旧检测规则逐字不变', () => {
    expect(detectModelType('qwen-image-2.1-UC-forge.safetensors')).toBe('qwen-image-2.1');
    expect(detectModelType('qwen-image-edit.safetensors')).toBe('qwen-image-2.1');
    expect(detectModelType('sd_xl_base_1.0.safetensors')).toBe('sdxl');
    // novaFurryAM_v20 同属 Anima 系底模但文件名不含 'anima'：文件名检测仅兜底，
    // 主路径靠用户显式选引擎，故此处按既有规则落 sdxl（不加过泛 'am' 关键词）。
    expect(detectModelType('novaFurryAM_v20.safetensors')).toBe('sdxl');
  });
});

describe('[2026-11-13] MODEL_TYPE_PRESETS：四值齐备', () => {
  it('anima 预设符合规格（Euler a / 25 步 / CFG 5 / 无 ADetailer / 1024×1024）', () => {
    expect(MODEL_TYPE_PRESETS.anima).toEqual({
      endpoint: 'txt2img',
      denoising: 1.0,
      steps: 25,
      cfgScale: 5,
      sampler: 'Euler a',
      adetailerEnabled: false,
      width: 1024,
      height: 1024,
    });
  });

  it('minimax-h3 预设符合规格（ComfyUI 后端：euler / 6 步 / CFG 1 / 1024×1024）', () => {
    expect(MODEL_TYPE_PRESETS['minimax-h3']).toEqual({
      endpoint: 'txt2img',
      denoising: 1.0,
      steps: 6,
      cfgScale: 1,
      sampler: 'euler',
      adetailerEnabled: false,
      width: 1024,
      height: 1024,
    });
  });

  it('旧预设逐字不变', () => {
    expect(MODEL_TYPE_PRESETS.sdxl).toEqual({
      endpoint: 'img2img',
      denoising: 0.55,
      steps: 28,
      cfgScale: 7,
      sampler: 'DPM++ 2M Karras',
      adetailerEnabled: true,
      width: 512,
      height: 512,
    });
    expect(MODEL_TYPE_PRESETS['qwen-image-2.1']).toEqual({
      endpoint: 'txt2img',
      denoising: 1.0,
      steps: 25,
      cfgScale: 2.5,
      sampler: 'Euler',
      adetailerEnabled: false,
      width: 1024,
      height: 1024,
    });
  });
});

describe('[2026-11-13] 两层镜像一致性：normalizeModelType vs normalizeImageEngine', () => {
  it('主进程与渲染层对同一输入归一结果一致', () => {
    const inputs: unknown[] = [
      'sdxl',
      'qwen-image-2.1',
      'anima',
      'minimax-h3',
      'qwen-image',
      'qwen-image-edit',
      'flux2',
      undefined,
      null,
      '',
      'whatever',
    ];
    for (const value of inputs) {
      expect(normalizeModelType(value)).toBe(normalizeImageEngine(value));
    }
  });
});
