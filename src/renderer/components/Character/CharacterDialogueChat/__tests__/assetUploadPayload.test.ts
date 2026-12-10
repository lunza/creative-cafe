/**
 * [2026-10-23] 手动上传载荷构建的单元测试。
 *
 * 需求：「手动上传一般图像和角色立绘时，改为不进行裁剪，此条同时适用于素材管理，
 * 以及 qwen 和 sdxl 系列的图片参考。」
 *
 * 这里锁死的核心契约是：**dataUrl 必须逐字透传到 imageBase64**。
 * 只要有人重新引入 canvas 裁剪/缩放/重编码，这些测试就会失败。
 */
import { describe, it, expect } from 'vitest';
import {
  buildManualAssetUpload,
  validateImageDataUrl,
} from '../assetUploadPayload';

/** 构造一个任意大小的 PNG data URL（内容无关紧要，只验证透传） */
const PNG_1x1 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** 模拟一张 512×768 的竖版立绘（非方形 —— 裁剪会立刻破坏它） */
const PORTRAIT = `${PNG_1x1.slice(0, 40)}PORTRAIT_512x768_PAYLOAD${PNG_1x1.slice(40)}`;

describe('[2026-10-23] 不裁剪契约：dataUrl 逐字透传', () => {
  it('imageBase64 与传入 dataUrl 完全一致（不许任何像素处理）', () => {
    const r = buildManualAssetUpload({
      characterCardId: 'card-1',
      assetType: 'illustration',
      idPrefix: 'ill',
      dataUrl: PNG_1x1,
    });
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    expect(r.imageBase64).toBe(PNG_1x1);
  });

  it('非方形（竖版）图片同样原样保留 —— 不做方形裁剪', () => {
    const r = buildManualAssetUpload({
      characterCardId: 'card-1',
      assetType: 'general',
      idPrefix: 'gen',
      dataUrl: PORTRAIT,
    });
    if ('error' in r) throw new Error(r.error);
    expect(r.imageBase64).toBe(PORTRAIT);
    // 长度不变 ⇒ 没有被重新编码（canvas.toDataURL 会改变长度）
    expect(r.imageBase64.length).toBe(PORTRAIT.length);
  });

  it('一般图像（general）与角色立绘（illustration）走同一套透传逻辑', () => {
    for (const assetType of ['illustration', 'general'] as const) {
      const r = buildManualAssetUpload({
        characterCardId: 'c',
        assetType,
        idPrefix: assetType === 'illustration' ? 'ill' : 'gen',
        dataUrl: PORTRAIT,
      });
      if ('error' in r) throw new Error(`${assetType}: ${r.error}`);
      expect(r.imageBase64).toBe(PORTRAIT);
    }
  });
});

describe('[2026-10-23] assetId 生成规则', () => {
  it('格式为 {前缀}_{时间戳}_{6 位 base36}', () => {
    const r = buildManualAssetUpload({
      characterCardId: 'c',
      assetType: 'illustration',
      idPrefix: 'ill',
      dataUrl: PNG_1x1,
      now: 1700000000000,
      random: () => 0.5,
    });
    if ('error' in r) throw new Error(r.error);
    // 0.5.toString(36) = '0.i'，slice(2,8) = 'i'
    expect(r.assetId).toBe('ill_1700000000000_i');
  });

  it('同一次上传重复调用（不同随机数）生成不同 id', () => {
    const make = (rand: number) =>
      buildManualAssetUpload({
        characterCardId: 'c',
        assetType: 'general',
        idPrefix: 'gen',
        dataUrl: PNG_1x1,
        now: 1700000000000,
        random: () => rand,
      });
    const a = make(0.1);
    const b = make(0.9);
    if ('error' in a || 'error' in b) throw new Error('unexpected error');
    expect(a.assetId).not.toBe(b.assetId);
  });
});

describe('[2026-10-23] 入参校验', () => {
  it('缺 characterCardId → 报错', () => {
    const r = buildManualAssetUpload({
      characterCardId: '',
      assetType: 'illustration',
      idPrefix: 'ill',
      dataUrl: PNG_1x1,
    });
    expect('error' in r && r.error).toContain('角色卡');
  });

  it('空 dataUrl / 非图片 dataUrl → 报错（不放行脏数据进 manifest）', () => {
    const base = {
      characterCardId: 'c',
      assetType: 'general' as const,
      idPrefix: 'gen',
    };
    expect('error' in buildManualAssetUpload({ ...base, dataUrl: '' })).toBe(true);
    expect('error' in buildManualAssetUpload({ ...base, dataUrl: 'data:text/plain;base64,QQ==' })).toBe(true);
    expect('error' in buildManualAssetUpload({ ...base, dataUrl: 'not-a-data-url' })).toBe(true);
    expect('error' in buildManualAssetUpload({ ...base, dataUrl: 'data:image/png;base64,' })).toBe(true);
  });
});

describe('[2026-10-23] validateImageDataUrl', () => {
  it('接受常见图片 MIME', () => {
    expect(validateImageDataUrl(PNG_1x1)).toBeNull();
    expect(validateImageDataUrl('data:image/webp;base64,AAAA')).toBeNull();
    expect(validateImageDataUrl('data:image/jpeg;base64,AAAA')).toBeNull();
    expect(validateImageDataUrl('data:image/svg+xml;base64,AAAA')).toBeNull();
  });

  it('拒绝非图片与非 base64', () => {
    expect(validateImageDataUrl('data:text/html;base64,AAAA')).toBeTruthy();
    expect(validateImageDataUrl('data:image/png,AAAA')).toBeTruthy();
    expect(validateImageDataUrl('')).toBeTruthy();
  });
});
