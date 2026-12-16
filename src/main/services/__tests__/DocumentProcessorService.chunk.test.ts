/**
 * DocumentProcessorService 分块自适应 embedding 预算单元测试
 *
 * 背景（用户反馈）：日志持续报
 *   `[EmbeddingService] 输入超长截断: 914 -> 406 字符（预算 480 tokens）`
 * 用户担心"知识库不全"。
 *
 * 查证结论：完整正文确实存进了元数据、也完整注入给 AI，**内容不丢**；
 * 但分块（1000 字）远大于 embedding 预算（480 tokens ≈ 400 中文字），
 * 超出部分不参与相似度计算 → 分块后半段永远无法被语义检索命中（检索盲区）。
 *
 * 修复：分块大小按 embeddingMaxInputTokens 动态推导（resolveChunkSize），
 * 保证每块完整参与向量计算。本测试锁定该推导与分块结果。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

// ============ Mock 依赖（分块是纯逻辑，外部依赖全部打桩） ============
const configState = vi.hoisted(() => ({
  vectorConfig: {} as Record<string, any>,
}));

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '/tmp/test-userdata'), isPackaged: false },
  ipcMain: { handle: vi.fn() },
}));

vi.mock('../storageService', () => ({
  getStorageService: () => ({
    getSettings: () => ({ vector: configState.vectorConfig }),
    get: () => [],
    set: () => undefined,
    setSettings: () => undefined,
  }),
}));

vi.mock('../VectorConfigManager', () => ({
  vectorConfigManager: {
    loadVectorConfig: () => configState.vectorConfig,
  },
}));

vi.mock('../EmbeddingService', () => ({
  getEmbeddingService: () => ({
    generateBatchEmbeddings: vi.fn(async () => ({ success: true, vectors: [] })),
    generateEmbedding: vi.fn(async () => ({ success: true, vector: [0.1] })),
  }),
}));

vi.mock('../VectorStoreService', () => ({
  vectorStoreService: {
    addBatchNoPersist: vi.fn(async () => undefined),
    persist: vi.fn(async () => undefined),
    countByPrefix: vi.fn(async () => 0),
    deleteByPrefix: vi.fn(async () => 0),
    getVecstoreStoreForSource: vi.fn(() => null),
  },
}));

vi.mock('../VectorRegistryService', () => ({
  vectorRegistryService: {
    registerVectorFile: vi.fn(async () => 'reg_mock'),
    deleteVectorFile: vi.fn(async () => undefined),
    updateVectorFile: vi.fn(async () => undefined),
    getAvailableScopes: vi.fn(async () => []),
    getVectorFilesBySourceId: vi.fn(async () => []),
    getVectorFileById: vi.fn(async () => null),
  },
  VectorSourceType: {
    WORLDBOOK: 'worldbook',
    KNOWLEDGE: 'knowledge',
    MANUAL_KNOWLEDGE: 'manual_knowledge',
    CHARACTER_CHAT: 'character_chat',
    TAG_LIBRARY: 'tag_library',
  },
}));

vi.mock('../../types/vectorConfig', async (importOriginal) => {
  const actual = await importOriginal<any>();
  return actual;
});

import { DocumentProcessorService } from '../DocumentProcessorService';

/** 通过私有方法直接验证分块逻辑（避免触发文件 IO） */
function chunkOf(service: DocumentProcessorService, text: string) {
  return (service as any).chunkStandardText(text) as Array<{ index: number; text: string }>;
}

function resolveOf(service: DocumentProcessorService) {
  return (service as any).resolveChunkSize() as { chunkSize: number; overlap: number };
}

describe('DocumentProcessorService 分块自适应 embedding 预算', () => {
  let service: DocumentProcessorService;

  beforeEach(() => {
    configState.vectorConfig = {};
    service = new DocumentProcessorService();
  });

  describe('resolveChunkSize 推导', () => {
    it('预算 480 tokens → 分块约 380 字（480/1.2*0.95）', () => {
      configState.vectorConfig = { embeddingMaxInputTokens: 480 };
      const { chunkSize } = resolveOf(service);
      // 480 / 1.2 * 0.95 = 380
      expect(chunkSize).toBe(380);
    });

    it('未配置预算时按默认 480 推导（不留盲区）', () => {
      configState.vectorConfig = {};
      const { chunkSize } = resolveOf(service);
      expect(chunkSize).toBe(380);
    });

    it('大预算模型（bge-m3 8192）→ 分块被上限 1000 封顶', () => {
      configState.vectorConfig = { embeddingMaxInputTokens: 8000 };
      const { chunkSize } = resolveOf(service);
      // 8000/1.2*0.95 ≈ 6333，受 MAX_CHUNK_SIZE=1000 限制
      expect(chunkSize).toBe(1000);
    });

    it('极小预算 → 不低于 120 字下限（避免块过碎丢失上下文）', () => {
      configState.vectorConfig = { embeddingMaxInputTokens: 64 };
      const { chunkSize } = resolveOf(service);
      expect(chunkSize).toBe(120);
    });

    it('重叠按分块大小约 15% 等比缩放', () => {
      configState.vectorConfig = { embeddingMaxInputTokens: 480 };
      const { chunkSize, overlap } = resolveOf(service);
      expect(overlap).toBe(Math.floor(chunkSize * 0.15));
    });
  });

  describe('分块结果不产生检索盲区', () => {
    it('长文本分块后，每块长度都不超过 embedding 可覆盖的字数', () => {
      configState.vectorConfig = { embeddingMaxInputTokens: 480 };
      const { chunkSize } = resolveOf(service);

      // 构造一段连续长文本（无段落分隔，触发硬切分路径）
      const longText = '这是一段用于测试分块边界的长文本内容。'.repeat(200);

      const chunks = chunkOf(service, longText);

      expect(chunks.length).toBeGreaterThan(1);
      for (const chunk of chunks) {
        // 关键断言：每块都在 embedding 预算覆盖范围内 → 完整参与相似度计算
        expect(chunk.text.length).toBeLessThanOrEqual(chunkSize);
      }
    });

    it('此前会被截断的 914 字级分块，现在不再出现（回归现场日志）', () => {
      configState.vectorConfig = { embeddingMaxInputTokens: 480 };
      const { chunkSize } = resolveOf(service);

      const text = '字'.repeat(914);
      const chunks = chunkOf(service, text);

      // 914 字在旧实现（1000 上限）下是一整块，会触发 914 -> 406 的截断；
      // 新实现下必须被切成多块，且每块都在预算内
      expect(chunks.length).toBeGreaterThan(1);
      for (const chunk of chunks) {
        expect(chunk.text.length).toBeLessThanOrEqual(chunkSize);
      }
      // 拼回去应覆盖原文绝大部分（允许重叠导致的重复）
      const totalChars = chunks.reduce((sum, c) => sum + c.text.length, 0);
      expect(totalChars).toBeGreaterThanOrEqual(914);
    });

    it('短段落合并时也不超过分块上限', () => {
      configState.vectorConfig = { embeddingMaxInputTokens: 480 };
      const { chunkSize } = resolveOf(service);

      // 多个短段落，应被合并但不能超上限
      const paragraphs = Array.from({ length: 40 }, (_, i) => `第${i}段短内容。`);
      const text = paragraphs.join('\n\n');

      const chunks = chunkOf(service, text);

      for (const chunk of chunks) {
        expect(chunk.text.length).toBeLessThanOrEqual(chunkSize);
      }
    });

    it('分块索引连续无空洞，便于按序回溯原文', () => {
      configState.vectorConfig = { embeddingMaxInputTokens: 480 };
      const text = '内容'.repeat(1000);

      const chunks = chunkOf(service, text);

      chunks.forEach((chunk, i) => {
        expect(chunk.index).toBe(i);
        expect(chunk.text.length).toBeGreaterThan(0);
      });
    });
  });
});
