/**
 * [2026-10-23] 素材管理主页面引擎感知单元测试。
 *
 * 背景（用户反馈）：进入角色卡素材管理页发现「页面完全没有变化」。
 * 根因：`AssetManagerModal`（主页面）此前对引擎零感知，只有点开 AI 生成子弹窗
 * （`AssetGenerateModal`）才体现差异。本次给主页面补上引擎横幅与入口文案切换。
 *
 * Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75（NFR-4 / AC-6）
 * 验证：主页面上能体现引擎差异的文案全部随引擎切换，且两套文案互不相同。
 *
 * [2026-11-13] 扩展（Spec: integrate-minimax-h3-and-anima-image-models / Task 4.3）：
 * 补 minimax-h3（自然语言范式）与 anima（标签范式）的显隐断言，
 * 以及 buildSdOptionsFromConfig 对 animaCheckpoint / minimaxComfyUrl 的透传断言。
 */
import { describe, it, expect } from 'vitest';
import {
  isNaturalLanguageEngine,
  isQwenImageEngine,
  describeImageEngine,
  describeImageEngineParadigm,
} from '../imageEngine';
import { buildSdOptionsFromConfig } from '../buildSdOptions';

/** 复刻 AssetManagerModal 中的文案派生规则（与实现保持同一份判定真源）
 *  [2026-11-13] useQwen 更名为 useNaturalLanguage：实现侧 assetUseQwen = isNaturalLanguageEngine(engine) */
function deriveAssetPageUi(modelType: unknown) {
  const useNaturalLanguage = isNaturalLanguageEngine(modelType);
  return {
    useNaturalLanguage,
    engineName: describeImageEngine(modelType),
    paradigm: describeImageEngineParadigm(modelType),
    aiGenerateLabel: useNaturalLanguage ? 'AI 生成（自然语言描述）' : 'AI 生成（标签控制）',
    batchGenerateLabel: useNaturalLanguage
      ? 'AI 生成全部表情（自然语言描述）'
      : 'AI 生成全部表情（标签控制）',
  };
}

describe('素材管理主页面引擎感知（NFR-4）', () => {
  it('Qwen 引擎下主页显示引擎名与自然语言范式', () => {
    const ui = deriveAssetPageUi('qwen-image-2.1');
    expect(ui.useNaturalLanguage).toBe(true);
    expect(ui.engineName).toBe('Qwen-Image 2.1');
    expect(ui.paradigm).toContain('自然语言');
    expect(ui.aiGenerateLabel).toContain('自然语言描述');
    expect(ui.batchGenerateLabel).toContain('自然语言描述');
    // [关键] 页面不得再出现「标签」字样作为当前范式
    expect(ui.aiGenerateLabel).not.toContain('标签控制');
  });

  it('SDXL 引擎下主页显示标签范式（与改造前一致）', () => {
    const ui = deriveAssetPageUi('sdxl');
    expect(ui.useNaturalLanguage).toBe(false);
    expect(ui.engineName).toBe('SDXL');
    expect(ui.paradigm).toContain('标签');
    expect(ui.aiGenerateLabel).toBe('AI 生成（标签控制）');
    expect(ui.batchGenerateLabel).toBe('AI 生成全部表情（标签控制）');
  });

  // [2026-11-13] Spec: integrate-minimax-h3-and-anima-image-models / Task 4.3 新增两引擎断言
  it('MiniMax-H3 引擎下主页走自然语言形态（与 Qwen 同范式、但引擎名不同）', () => {
    const ui = deriveAssetPageUi('minimax-h3');
    expect(ui.useNaturalLanguage).toBe(true);
    expect(ui.engineName).toBe('MiniMax-H3-Image');
    expect(ui.paradigm).toContain('自然语言');
    expect(ui.aiGenerateLabel).toContain('自然语言描述');
    expect(ui.batchGenerateLabel).toContain('自然语言描述');
    expect(ui.aiGenerateLabel).not.toContain('标签控制');
    // 横幅引擎名必须区别于 Qwen（NFR-4：用户能看出当前是哪个引擎）
    expect(ui.engineName).not.toBe(describeImageEngine('qwen-image-2.1'));
  });

  it('Anima 引擎下主页走标签形态（与 SDXL 同范式、但引擎名不同）', () => {
    const ui = deriveAssetPageUi('anima');
    expect(ui.useNaturalLanguage).toBe(false);
    expect(ui.engineName).toBe('Anima');
    expect(ui.paradigm).toContain('标签');
    expect(ui.aiGenerateLabel).toBe('AI 生成（标签控制）');
    expect(ui.batchGenerateLabel).toBe('AI 生成全部表情（标签控制）');
    expect(ui.engineName).not.toBe(describeImageEngine('sdxl'));
  });

  it('两套引擎的入口文案必须不同（否则用户看不出切换生效）', () => {
    const qwen = deriveAssetPageUi('qwen-image-2.1');
    const sdxl = deriveAssetPageUi('sdxl');
    expect(qwen.aiGenerateLabel).not.toBe(sdxl.aiGenerateLabel);
    expect(qwen.batchGenerateLabel).not.toBe(sdxl.batchGenerateLabel);
    expect(qwen.engineName).not.toBe(sdxl.engineName);
    expect(qwen.paradigm).not.toBe(sdxl.paradigm);
  });

  it('旧配置值走 Qwen 分支（与主进程归一规则一致）', () => {
    for (const legacy of ['qwen-image', 'qwen-image-edit']) {
      expect(deriveAssetPageUi(legacy).useNaturalLanguage).toBe(true);
    }
  });

  it('配置缺失/未知值时回退 SDXL 分支（保守行为）', () => {
    for (const unknown of [undefined, null, '', 'flux2', 'whatever']) {
      expect(deriveAssetPageUi(unknown).useNaturalLanguage).toBe(false);
    }
  });

  it('[2026-11-13] isQwenImageEngine 语义未扩：仅 qwen-image-2.1 为 true，minimax-h3 为 false', () => {
    expect(isQwenImageEngine('qwen-image-2.1')).toBe(true);
    expect(isQwenImageEngine('minimax-h3')).toBe(false);
    expect(isQwenImageEngine('anima')).toBe(false);
    expect(isNaturalLanguageEngine('minimax-h3')).toBe(true);
    expect(isNaturalLanguageEngine('anima')).toBe(false);
  });
});

/**
 * [2026-11-13] buildSdOptionsFromConfig 新字段透传断言
 * （Spec: integrate-minimax-h3-and-anima-image-models / Task 4.3：
 *  setting.sdWebui.animaCheckpoint / minimaxComfyUrl → SDGenerationOptions）。
 */
describe('buildSdOptionsFromConfig：animaCheckpoint / minimaxComfyUrl 透传', () => {
  const baseParams = {
    enabledTraitTexts: [{ text: '1girl' }],
    effectiveTraits: [
      { categoryId: 'basic', text: '1girl', enabled: true },
    ] as any,
    characterLoras: [],
    selectedSize: { width: 512, height: 512 },
  };

  it('anima 引擎：animaCheckpoint 透传进 options', () => {
    const options = buildSdOptionsFromConfig({
      ...baseParams,
      sdConfig: {
        endpoint: 'http://localhost:7860',
        modelType: 'anima',
        animaCheckpoint: 'novaFurryAM_v20.safetensors',
      },
    });
    expect(options.modelType).toBe('anima');
    expect(options.animaCheckpoint).toBe('novaFurryAM_v20.safetensors');
    expect(options.minimaxComfyUrl).toBeUndefined();
  });

  it('minimax-h3 引擎：minimaxComfyUrl 透传进 options', () => {
    const options = buildSdOptionsFromConfig({
      ...baseParams,
      sdConfig: {
        endpoint: 'http://localhost:7860',
        modelType: 'minimax-h3',
        minimaxComfyUrl: 'http://127.0.0.1:8189',
      },
    });
    expect(options.modelType).toBe('minimax-h3');
    expect(options.minimaxComfyUrl).toBe('http://127.0.0.1:8189');
    expect(options.animaCheckpoint).toBeUndefined();
  });

  it('旧引擎（sdxl / qwen）：两字段为 undefined，请求体形状与改造前一致', () => {
    for (const modelType of ['sdxl', 'qwen-image-2.1']) {
      const options = buildSdOptionsFromConfig({
        ...baseParams,
        sdConfig: { endpoint: 'http://localhost:7860', modelType },
      });
      expect(options.animaCheckpoint).toBeUndefined();
      expect(options.minimaxComfyUrl).toBeUndefined();
    }
  });
});
