/**
 * VectorConfigManager 维度变更事件单元测试
 *
 * 现场 bug（用户报障）：刚用 768 维模型向量化的文档，输入任何内容都检索不到。
 *
 * 根因：`saveVectorConfig` 触发 `emitDimensionChange` 的条件是
 *   `typeof oldDimension === 'number' && oldDimension !== newDimension`
 * 但 settings.json 里常常没有 `dimension` 字段（出厂默认只存在于
 * DEFAULT_VECTOR_CONFIGS，不落盘）→ oldDimension === undefined → 事件不触发
 * → 已初始化的 backend 继续停留在初始化时推断的维度（未知模型默认 4096）
 * → 查询向量 768 维与 backend 的 4096 维不符 → search 静默返回空。
 *
 * 本测试锁定：oldDimension 缺失时也必须触发维度变更事件。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

// ============ Mock storageService（可变状态） ============
const storageState = vi.hoisted(() => ({
  settings: {} as Record<string, any>,
  setSettingsCalls: [] as Array<Record<string, any>>,
}));

vi.mock('../storageService', () => ({
  getStorageService: () => ({
    getSettings: () => storageState.settings,
    setSettings: (next: Record<string, any>) => {
      storageState.setSettingsCalls.push(next);
      storageState.settings = next;
    },
  }),
}));

import { VectorConfigManager } from '../VectorConfigManager';

describe('VectorConfigManager 维度变更事件（backend 重建触发）', () => {
  let manager: VectorConfigManager;

  beforeEach(() => {
    storageState.settings = {};
    storageState.setSettingsCalls.length = 0;
    manager = new VectorConfigManager();
  });

  it('settings 中无 dimension 字段时保存新维度 → 必须触发变更事件（现场 bug）', () => {
    // 模拟：settings.json 里根本没有 dimension（出厂默认 4096 只在代码里）
    storageState.settings = {
      vector: {
        embeddingMode: 'remote',
        remoteModel: 'test-model',
        remoteApiUrl: 'http://127.0.0.1:8081/v1/embeddings',
        // 注意：没有 dimension 字段
      },
    };

    const events: Array<{ oldDimension: number; newDimension: number }> = [];
    manager.onDimensionChange((e) => events.push({ oldDimension: e.oldDimension, newDimension: e.newDimension }));

    const result = manager.saveVectorConfig({
      embeddingMode: 'remote',
      remoteModel: 'test-model',
      remoteApiUrl: 'http://127.0.0.1:8081/v1/embeddings',
      dimension: 768,
    });

    expect(result.success).toBe(true);
    // 关键断言：oldDimension 缺失（按 0 处理）也必须通知 backend 重建，
    // 否则 backend 停在初始化推断的 4096 维，检索永远返回空
    expect(events).toHaveLength(1);
    expect(events[0].newDimension).toBe(768);
    expect(events[0].oldDimension).toBe(0);
  });

  it('旧维度存在且与新维度不同 → 触发事件并携带正确的新旧值', () => {
    storageState.settings = {
      vector: { embeddingMode: 'remote', remoteModel: 'm', remoteApiUrl: 'http://x', dimension: 4096 },
    };

    const events: Array<{ oldDimension: number; newDimension: number }> = [];
    manager.onDimensionChange((e) => events.push({ oldDimension: e.oldDimension, newDimension: e.newDimension }));

    manager.saveVectorConfig({
      embeddingMode: 'remote', remoteModel: 'm', remoteApiUrl: 'http://x', dimension: 768,
    });

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ oldDimension: 4096, newDimension: 768 });
  });

  it('维度未变化时不触发事件（避免无谓重建）', () => {
    storageState.settings = {
      vector: { embeddingMode: 'remote', remoteModel: 'm', remoteApiUrl: 'http://x', dimension: 768 },
    };

    const events: unknown[] = [];
    manager.onDimensionChange((e) => events.push(e));

    manager.saveVectorConfig({
      embeddingMode: 'remote', remoteModel: 'm', remoteApiUrl: 'http://x', dimension: 768,
    });

    expect(events).toHaveLength(0);
  });

  it('非法维度（0/负数/缺失）不触发事件，避免重建到无效维度', () => {
    storageState.settings = {
      vector: { embeddingMode: 'remote', remoteModel: 'm', remoteApiUrl: 'http://x', dimension: 4096 },
    };

    const events: unknown[] = [];
    manager.onDimensionChange((e) => events.push(e));

    manager.saveVectorConfig({
      embeddingMode: 'remote', remoteModel: 'm', remoteApiUrl: 'http://x', dimension: 0,
    });

    expect(events).toHaveLength(0);
  });
});
