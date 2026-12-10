import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ImageAdapter, shouldTriggerSceneImage } from '../imageAdapter';

/**
 * ImageAdapter 单测。
 *
 * 覆盖：成功返回 dataUrl、失败不抛只返回 error、调用参数整形、
 * 以及 `shouldTriggerSceneImage` 四种场景触发策略。
 */

describe('ImageAdapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('成功时走 sd.generateTxt2Img 并返回 dataUrl', async () => {
    const generateTxt2Img = vi.fn(async () => ({ success: true, imageBase64: 'QUJD' }));
    vi.stubGlobal('window', { electronAPI: { sd: { generateTxt2Img } } });

    const adapter = new ImageAdapter({ endpoint: 'http://127.0.0.1:7860', options: { steps: 20 } });
    const result = await adapter.generate({
      prompt: '红龙盘旋在城堡上空',
      negativePrompt: 'blurry',
      width: 768,
      height: 512,
      stylePrompt: 'oil painting',
    });

    expect(result).toEqual({ dataUrl: 'data:image/png;base64,QUJD' });
    expect(generateTxt2Img).toHaveBeenCalledWith({
      endpoint: 'http://127.0.0.1:7860',
      prompt: '红龙盘旋在城堡上空, oil painting',
      negativePrompt: 'blurry',
      options: {
        steps: 20,
        width: 768,
        height: 512,
        txt2imgWidth: 768,
        txt2imgHeight: 512,
      },
    });
  });

  it('通道返回失败时只返回 error，不抛异常', async () => {
    const generateTxt2Img = vi.fn(async () => ({ success: false, error: '模型未加载' }));
    vi.stubGlobal('window', { electronAPI: { sd: { generateTxt2Img } } });

    const adapter = new ImageAdapter();
    const result = await adapter.generate({ prompt: '一座塔', width: 512, height: 512 });

    expect(result).toEqual({ error: '模型未加载' });
  });

  it('通道抛错时降级为 error，不向调用方抛出', async () => {
    const generateTxt2Img = vi.fn(async () => {
      throw new Error('connection refused');
    });
    vi.stubGlobal('window', { electronAPI: { sd: { generateTxt2Img } } });

    const adapter = new ImageAdapter();
    await expect(
      adapter.generate({ prompt: '一座塔', width: 512, height: 512 })
    ).resolves.toEqual({ error: 'connection refused' });
  });

  it('没有 electronAPI 时返回「未接入」错误而不是抛异常', async () => {
    const adapter = new ImageAdapter();
    const result = await adapter.generate({ prompt: '一座塔', width: 512, height: 512 });

    expect(result.error).toContain('未接入');
  });
});

describe('shouldTriggerSceneImage', () => {
  it('never：场景变化也不触发', () => {
    expect(
      shouldTriggerSceneImage({ previousScene: '森林', currentScene: '王城', triggerPolicy: 'never' })
    ).toBe(false);
  });

  it('always：场景未变也触发', () => {
    expect(
      shouldTriggerSceneImage({ previousScene: '森林', currentScene: '森林', triggerPolicy: 'always' })
    ).toBe(true);
  });

  it('on_scene_change：仅场景文本变化时触发，首次不算切换', () => {
    expect(
      shouldTriggerSceneImage({ previousScene: '森林', currentScene: '王城', triggerPolicy: 'on_scene_change' })
    ).toBe(true);
    expect(
      shouldTriggerSceneImage({ previousScene: '森林', currentScene: '森林', triggerPolicy: 'on_scene_change' })
    ).toBe(false);
    expect(
      shouldTriggerSceneImage({ currentScene: '王城', triggerPolicy: 'on_scene_change' })
    ).toBe(false);
  });

  it('on_keyword：场景文本含转场标记词时触发', () => {
    expect(
      shouldTriggerSceneImage({ currentScene: '众人来到城门前', triggerPolicy: 'on_keyword' })
    ).toBe(true);
    expect(
      shouldTriggerSceneImage({ currentScene: '火光映着墙壁', triggerPolicy: 'on_keyword' })
    ).toBe(false);
  });

  it('空场景文本一律不触发', () => {
    expect(shouldTriggerSceneImage({ currentScene: '   ', triggerPolicy: 'always' })).toBe(false);
  });
});
