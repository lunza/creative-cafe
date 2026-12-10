/**
 * [2026-10-23] 双引擎出图分支单元测试。
 *
 * Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75
 *   - AC-5：对话模式按引擎切换提示词
 *   - AC-8：SDXL 提示词与改造前逐字一致（回归保障）
 *   - AC-10：Qwen 路径不得是标签换皮
 */
import { describe, it, expect } from 'vitest';

// PromptBuilder 会连带引入较重的依赖，这里只关心模板字符串，做最小 mock 不现实；
// 直接 import 真实实现 —— 该模块是纯函数集合，node 环境可正常加载。
import { buildAssetPromptTemplate } from '../PromptBuilder';
import {
  SDXL_DEFAULT_NEGATIVE_PROMPT,
  buildConversationPrompts,
} from '../useImageGeneration';

describe('buildConversationPrompts：SDXL 分支（AC-8 回归）', () => {
  it('正面提示词与标签模板逐字一致', () => {
    const { prompt } = buildConversationPrompts({
      engine: 'sdxl',
      traits: [{ text: 'silver_hair' }],
      conversationContext: '任意对话',
    });
    expect(prompt).toBe(buildAssetPromptTemplate('general', undefined));
    // 标签模板特征：包含 {traits} 占位符
    expect(prompt).toContain('{traits}');
  });

  it('负面提示词使用 SDXL 默认 tag 串', () => {
    const { negativePrompt } = buildConversationPrompts({
      engine: 'sdxl',
      traits: [],
      conversationContext: '',
    });
    expect(negativePrompt).toBe(SDXL_DEFAULT_NEGATIVE_PROMPT);
  });

  it('用户配置了负面提示词时优先使用配置值', () => {
    const { negativePrompt } = buildConversationPrompts({
      engine: 'sdxl',
      traits: [],
      conversationContext: '',
      sdNegativePrompt: 'lowres, bad hands',
    });
    expect(negativePrompt).toBe('lowres, bad hands');
  });
});

describe('buildConversationPrompts：Qwen 分支（AC-5 / AC-10）', () => {
  const base = {
    engine: 'qwen-image-2.1' as const,
    characterName: '艾琳',
    traits: [{ text: 'silver_hair' }, { text: 'blue_eyes' }, { text: '1girl' }],
    emotionKey: 'joy',
    conversationContext: '用户：今天天气真好。艾琳：是啊，我们去散步吧。',
  };

  it('不使用标签模板（无 {traits} 占位符、无标签残留）', () => {
    const { prompt } = buildConversationPrompts(base);
    expect(prompt).not.toContain('{traits}');
    expect(prompt).not.toContain('1girl');
    expect(prompt).not.toContain('silver_hair');
    // 与 SDXL 模板必须不同，否则就是「标签换皮」
    expect(prompt).not.toBe(buildAssetPromptTemplate('general', undefined));
  });

  it('包含人类可读的外貌与情绪描述', () => {
    const { prompt } = buildConversationPrompts(base);
    expect(prompt).toContain('银色的长发');
    expect(prompt).toContain('蓝色的眼睛');
    expect(prompt).toContain('笑容灿烂');
    expect(prompt).toContain('艾琳');
  });

  it('改用中文否定句作为负面提示词', () => {
    const { negativePrompt } = buildConversationPrompts(base);
    expect(negativePrompt).toContain('不要出现');
    expect(negativePrompt).not.toBe(SDXL_DEFAULT_NEGATIVE_PROMPT);
  });

  it('优先采用 LLM 改写出的画面描述', () => {
    const { prompt } = buildConversationPrompts({
      ...base,
      rewrittenScene: '她靠在窗边，午后阳光从左侧照进来。',
    });
    expect(prompt).toContain('她靠在窗边，午后阳光从左侧照进来');
  });

  it('改写失败时降级为对话摘录，不阻断出图', () => {
    const { prompt } = buildConversationPrompts({ ...base, rewrittenScene: '' });
    expect(prompt).toContain('这一幕的情境是');
    expect(prompt).toContain('我们去散步吧');
  });

  it('用户自定义负面描述生效', () => {
    const { negativePrompt } = buildConversationPrompts({
      ...base,
      customNegativePrompt: '不要出现血腥画面',
    });
    expect(negativePrompt).toContain('不要出现血腥画面');
  });

  it('同一输入两次构建结果稳定（纯函数）', () => {
    expect(buildConversationPrompts(base).prompt).toBe(buildConversationPrompts(base).prompt);
  });
});

/**
 * [2026-11-13] 四值引擎路由（Spec: integrate-minimax-h3-and-anima-image-models / Task 4.3）：
 * minimax-h3 与 qwen-image-2.1 共用自然语言构建（qwenPromptBuilder 路由），
 * anima 与 sdxl 共用标签模板分支。
 */
describe('buildConversationPrompts：四值引擎路由', () => {
  const base = {
    characterName: '艾琳',
    traits: [{ text: 'silver_hair' }, { text: 'blue_eyes' }, { text: '1girl' }],
    emotionKey: 'joy',
    conversationContext: '用户：今天天气真好。艾琳：是啊，我们去散步吧。',
  };

  it('minimax-h3 走自然语言分支，且与 qwen-image-2.1 同输入产出一致（共用构建器）', () => {
    const minimax = buildConversationPrompts({ ...base, engine: 'minimax-h3' });
    const qwen = buildConversationPrompts({ ...base, engine: 'qwen-image-2.1' });
    expect(minimax.prompt).toBe(qwen.prompt);
    expect(minimax.prompt).not.toContain('{traits}');
    expect(minimax.prompt).not.toContain('1girl');
  });

  it('anima 走标签模板分支，与 sdxl 同输入产出一致', () => {
    const anima = buildConversationPrompts({ ...base, engine: 'anima' });
    const sdxl = buildConversationPrompts({ ...base, engine: 'sdxl' });
    expect(anima.prompt).toBe(sdxl.prompt);
    expect(anima.prompt).toBe(buildAssetPromptTemplate('general', undefined));
    expect(anima.negativePrompt).toBe(sdxl.negativePrompt);
  });
});
