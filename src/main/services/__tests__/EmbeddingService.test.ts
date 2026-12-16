/**
 * EmbeddingService 统一向量化管线（embedWithCache）单元测试
 *
 * spec: .trae/specs/unify-embedding-cache-pipeline
 * 背景：批量路径 generateBatchEmbeddings 曾完全绕过 EmbeddingCache（内存 LRU + SQLite），
 * 导致 CSV 变更/强制重跑/中断续跑时全量重复推理（tagRag 31.7 万标签、文档分块两处受影响）。
 * 本次重构后单条/批量均委托 embedWithCache，本测试锁定批量缓存行为。
 *
 * 覆盖场景（对应 spec ADDED Requirements）：
 *  - 批量全部命中缓存：0 次 fetch，向量正确，cacheHits=3
 *  - 批量部分命中：仅未命中文本进 API 请求体；返回顺序与输入一致
 *  - 写回缓存：推理成功后持久化可查到对应 cache_key（SHA-256(text|model)）
 *  - 维度校验：单条路径新鲜结果维度不符判失败；陈旧缓存命中自愈降级为未命中
 *  - 重复文本位置映射：重复文本不错位
 *
 * Mock 策略：
 *  - fetch：vi.stubGlobal，按输入下标返回可区分向量（验证顺序与位置映射）
 *  - storageService：vi.mock（ensureConfigLoaded → initialize 不覆盖测试注入的配置）
 *  - EmbeddingWorkerService：vi.mock（本测试只跑 remote 模式，占位防真实 ONNX 加载）
 *  - agent/memory/sqliteBackend：vi.mock（initAgentBackendIfNeeded 返回 null，避免真实 DB）
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createHash } from 'crypto';

vi.mock('../storageService', () => ({
  getStorageService: () => ({ getSettings: () => ({}) }),
}));

vi.mock('../EmbeddingWorkerService', () => ({
  embeddingWorkerService: {
    initializeLocalModel: vi.fn().mockResolvedValue({ success: true }),
    generateLocalEmbedding: vi.fn(),
  },
}));

vi.mock('../agent/memory/sqliteBackend', () => ({
  initAgentBackendIfNeeded: vi.fn().mockResolvedValue(null),
}));

/**
 * VectorConfigManager mock：维度自愈会调 loadVectorConfig / saveVectorConfig。
 * 用 vi.hoisted 暴露可变状态，便于测试断言"是否写盘"与"写入了什么维度"。
 */
const vectorConfigState = vi.hoisted(() => ({
  savedConfigs: [] as Array<Record<string, any>>,
  currentConfig: {} as Record<string, any>,
  saveSuccess: true,
}));

vi.mock('../VectorConfigManager', () => ({
  vectorConfigManager: {
    loadVectorConfig: vi.fn(() => vectorConfigState.currentConfig),
    saveVectorConfig: vi.fn((config: Record<string, any>) => {
      if (!vectorConfigState.saveSuccess) {
        return { success: false, error: 'mock save failure' };
      }
      vectorConfigState.savedConfigs.push(config);
      vectorConfigState.currentConfig = config;
      return { success: true };
    }),
  },
}));

import { EmbeddingService } from '../EmbeddingService';
import { resetEmbeddingCache } from '../EmbeddingCache';

/** 构造注入配置的 EmbeddingService 实例 */
function makeService(config: Record<string, any>): EmbeddingService {
  const service = new EmbeddingService();
  (service as any).vectorConfig = config;
  return service;
}

const REMOTE_CONFIG = {
  embeddingMode: 'remote',
  remoteModel: 'test-model',
  remoteApiUrl: 'http://mock.local/v1/embeddings',
  dimension: 8,
};

/** 生成可区分的向量：第 i 个文本的向量首元素为 i+1，避免归一化后互相混淆 */
function distinctVector(index: number, dim: number): number[] {
  return Array.from({ length: dim }, (_, j) => (index + 1) * 10 + j + 1);
}

/**
 * mock 远程 fetch：按请求体 input 下标返回 distinctVector，
 * 并记录每次调用的请求体供断言（验证"仅未命中文本进请求体"）。
 */
function mockRemoteFetch(dim: number): { fetchMock: ReturnType<typeof vi.fn>; requestBodies: any[] } {
  const requestBodies: any[] = [];
  const fetchMock = vi.fn(async (_url: any, opts: any) => {
    const body = JSON.parse(opts.body);
    requestBodies.push(body);
    const inputs: string[] = Array.isArray(body.input) ? body.input : [body.input];
    return {
      ok: true,
      status: 200,
      json: async () => ({
        model: 'test-model',
        data: inputs.map((_text: string, i: number) => ({
          object: 'embedding',
          index: i,
          embedding: distinctVector(i, dim),
        })),
      }),
    };
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, requestBodies };
}

describe('EmbeddingService 统一向量化管线（embedWithCache）', () => {
  beforeEach(() => {
    resetEmbeddingCache();
    vectorConfigState.savedConfigs.length = 0;
    vectorConfigState.currentConfig = {};
    vectorConfigState.saveSuccess = true;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('批量缓存命中', () => {
    it('全命中：0 次 fetch，向量正确，cacheHits=3', async () => {
      const service = makeService(REMOTE_CONFIG);
      const { fetchMock } = mockRemoteFetch(8);
      const cache = (service as any).embeddingCache;

      // 预置三条文本的缓存（模拟此前已被同模型推理过）
      const seeded = ['tag-a', 'tag-b', 'tag-c'].map((_t, i) => distinctVector(i, 8));
      seeded.forEach((vector, i) => {
        cache.set(`tag-${'abc'[i]}`, 'test-model', { vector, dimension: 8, model: 'test-model', mode: 'remote' });
      });

      const result = await service.generateBatchEmbeddings(['tag-a', 'tag-b', 'tag-c']);

      expect(result.success).toBe(true);
      expect(fetchMock).not.toHaveBeenCalled(); // 全命中 → 零 API 调用
      expect(result.cacheHits).toBe(3);
      expect(result.vectors).toHaveLength(3);
      // 缓存命中路径原样返回缓存内容（生产环境缓存的是归一化后的向量）
      expect(result.vectors![0]).toEqual(seeded[0]);
      expect(result.vectors![1]).toEqual(seeded[1]);
      expect(result.vectors![2]).toEqual(seeded[2]);
    });

    it('部分命中：仅未命中文本进请求体，返回顺序与输入一致', async () => {
      const service = makeService(REMOTE_CONFIG);
      const { fetchMock, requestBodies } = mockRemoteFetch(8);
      const cache = (service as any).embeddingCache;

      // 仅 t2 在缓存中
      const seededVector = distinctVector(99, 8);
      cache.set('t2', 'test-model', { vector: seededVector, dimension: 8, model: 'test-model', mode: 'remote' });

      const result = await service.generateBatchEmbeddings(['t1', 't2', 't3']);

      expect(result.success).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(result.cacheHits).toBe(1);
      // 请求体只含未命中的 t1、t3（t2 走缓存不发请求）
      expect(requestBodies[0].input).toEqual(['t1', 't3']);
      // 返回 3 条，顺序与输入一致：vectors[1] 是缓存的 t2 向量（原样返回缓存内容）
      expect(result.vectors).toHaveLength(3);
      expect(result.vectors![1]).toEqual(seededVector);
      // vectors[0]/[2] 来自 API 新推理（已归一化，首元素显著小于原始量级）
      expect(result.vectors![0][0]).toBeLessThan(1);
      expect(result.vectors![2][0]).toBeLessThan(1);
    });

    it('重复文本按位置映射不错位', async () => {
      const service = makeService(REMOTE_CONFIG);
      const { requestBodies } = mockRemoteFetch(8);

      const result = await service.generateBatchEmbeddings(['a', 'a', 'b']);

      expect(result.success).toBe(true);
      expect(requestBodies[0].input).toEqual(['a', 'a', 'b']);
      // API 按输入顺序 1:1 返回：三个下标各不相同的向量
      expect(result.vectors).toHaveLength(3);
      expect(result.vectors![0][0]).not.toBeCloseTo(result.vectors![1][0], 5);
    });
  });

  describe('写回缓存', () => {
    it('推理成功后持久化可查到对应 cache_key（SHA-256(text|model)）', async () => {
      const service = makeService(REMOTE_CONFIG);
      mockRemoteFetch(8);

      // 内存 Map 模拟 SQLite 持久化（验证双写 + 跨实例回填）
      const persisted = new Map<string, any>();
      (service as any).embeddingCache.attachPersistence({
        get: (key: string) => persisted.get(key),
        upsert: (row: any) => { persisted.set(row.cache_key, row); },
        deleteByKey: (key: string) => { persisted.delete(key); },
        deleteByModel: () => 0,
        clear: () => persisted.clear(),
      });

      const result = await service.generateBatchEmbeddings(['write-a', 'write-b']);
      expect(result.success).toBe(true);
      expect(result.cacheHits).toBe(0);
      // 双写：两条均落入持久化，键 = SHA-256(text|modelName)
      expect(persisted.size).toBe(2);
      const keyA = createHash('sha256').update('write-a|test-model').digest('hex');
      expect(persisted.has(keyA)).toBe(true);
    });

    it('持久化命中回填：第二次调用 0 次 fetch', async () => {
      const service = makeService(REMOTE_CONFIG);
      const { fetchMock } = mockRemoteFetch(8);

      const persisted = new Map<string, any>();
      (service as any).embeddingCache.attachPersistence({
        get: (key: string) => persisted.get(key),
        upsert: (row: any) => { persisted.set(row.cache_key, row); },
        deleteByKey: (key: string) => { persisted.delete(key); },
        deleteByModel: () => 0,
        clear: () => persisted.clear(),
      });

      // 第一次：全未命中，2 次推理
      const first = await service.generateBatchEmbeddings(['persist-a']);
      expect(first.success).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 第二次：内存缓存已命中（或持久化回填），0 次 fetch
      const second = await service.generateBatchEmbeddings(['persist-a']);
      expect(second.success).toBe(true);
      expect(second.cacheHits).toBe(1);
      expect(fetchMock).toHaveBeenCalledTimes(1); // 仍为 1，未新增调用
    });
  });

  describe('维度校验', () => {
    it('单条路径：新鲜结果维度不符判失败（错误文案与原版一致）', async () => {
      const service = makeService(REMOTE_CONFIG); // dimension: 8
      mockRemoteFetch(4); // 模型实际返回 4 维

      const result = await service.generateEmbedding('dim-check');

      expect(result.success).toBe(false);
      expect(result.error).toContain('维度不匹配');
      expect(result.error).toContain('配置期望 8 维');
    });

    it('陈旧缓存命中自愈：维度不符的缓存被删除并重新推理', async () => {
      const service = makeService(REMOTE_CONFIG); // dimension: 8
      const { fetchMock } = mockRemoteFetch(8);
      const cache = (service as any).embeddingCache;

      // 预置一条 4 维的"陈旧"缓存（模拟模型升级后缓存维度过期）
      cache.set('stale-text', 'test-model', { vector: [1, 2, 3, 4], dimension: 4, model: 'test-model', mode: 'remote' });

      const result = await service.generateEmbedding('stale-text');

      expect(result.success).toBe(true);
      // 陈旧缓存被删除并重新推理（fetch 恰好 1 次）
      expect(fetchMock).toHaveBeenCalledTimes(1);
      // 重新推理的 8 维向量被缓存（再次调用 0 次 fetch）
      const again = await service.generateEmbedding('stale-text');
      expect(again.success).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('批量路径：不校验新鲜结果（错误维度向量交由调用方 fail-fast 处理）', async () => {
      const service = makeService(REMOTE_CONFIG); // dimension: 8
      mockRemoteFetch(4); // 模型实际返回 4 维

      // 原批量行为：不逐条维度校验，返回 4 维向量（tagRag fail-fast 负责检测并给出修复指引）
      const result = await service.generateBatchEmbeddings(['batch-dim']);

      expect(result.success).toBe(true);
      expect(result.vectors).toHaveLength(1);
      expect(result.vectors![0]).toHaveLength(4);
    });
  });

  /**
   * 【v1.45.1 现场回归】用户报错：
   * 「向量测试 维度不匹配: 配置期望 4096 维, 实际返回 768 维」
   *
   * 根因：dimension 出厂默认是 4096，但用户模型实际输出 768 维。
   * 用户从未设置过维度，却被当成显式配置硬性拦截，功能完全不可用。
   *
   * 修复：仅当配置 == 出厂默认 4096 且与真实输出不符时自动自愈；
   * 用户显式设置过的维度（≠4096）仍严格校验。
   */
  describe('维度自愈（出厂默认值 vs 模型真实维度）', () => {
    it('配置为出厂默认 4096、模型实际 768 维 → 自动采用真实维度并持久化，不报错', async () => {
      const service = makeService({ ...REMOTE_CONFIG, dimension: 4096 });
      mockRemoteFetch(768); // 模型真实输出 768 维
      vectorConfigState.currentConfig = { embeddingMode: 'remote', remoteModel: 'test-model', dimension: 4096 };

      const result = await service.generateEmbedding('维度自愈测试');

      expect(result.success).toBe(true);
      expect(result.dimension).toBe(768);
      // 已写盘且写入的是真实维度
      expect(vectorConfigState.savedConfigs).toHaveLength(1);
      expect(vectorConfigState.savedConfigs[0].dimension).toBe(768);
      // 内存配置同步更新，后续调用不再触发自愈
      expect((service as any).vectorConfig.dimension).toBe(768);
    });

    it('自愈后同一实例再次调用不再重复写盘（内存已同步）', async () => {
      const service = makeService({ ...REMOTE_CONFIG, dimension: 4096 });
      mockRemoteFetch(768);
      vectorConfigState.currentConfig = { embeddingMode: 'remote', remoteModel: 'test-model', dimension: 4096 };

      await service.generateEmbedding('第一次');
      expect(vectorConfigState.savedConfigs).toHaveLength(1);

      await service.generateEmbedding('第二次');
      // 第二次维度已匹配（768 == 768），不再触发校验失败与写盘
      expect(vectorConfigState.savedConfigs).toHaveLength(1);
    });

    it('用户显式设置过维度（如 1024）且不符 → 严格报错，不自动改写', async () => {
      const service = makeService({ ...REMOTE_CONFIG, dimension: 1024 });
      mockRemoteFetch(768);
      vectorConfigState.currentConfig = { embeddingMode: 'remote', remoteModel: 'test-model', dimension: 1024 };

      const result = await service.generateEmbedding('显式维度测试');

      expect(result.success).toBe(false);
      expect(result.error).toContain('维度不匹配');
      expect(result.error).toContain('1024');
      expect(result.error).toContain('768');
      // 关键：不覆盖用户显式配置
      expect(vectorConfigState.savedConfigs).toHaveLength(0);
      expect((service as any).vectorConfig.dimension).toBe(1024);
    });

    it('自愈写盘失败时降级为原报错（不静默放行维度不符的向量）', async () => {
      const service = makeService({ ...REMOTE_CONFIG, dimension: 4096 });
      mockRemoteFetch(768);
      vectorConfigState.currentConfig = { embeddingMode: 'remote', remoteModel: 'test-model', dimension: 4096 };
      vectorConfigState.saveSuccess = false;

      const result = await service.generateEmbedding('写盘失败测试');

      expect(result.success).toBe(false);
      expect(result.error).toContain('维度不匹配');
      // 内存配置不应被改写
      expect((service as any).vectorConfig.dimension).toBe(4096);
    });

    it('报错文案包含具体修复指引（设置页 → 测试嵌入连接）', async () => {
      const service = makeService({ ...REMOTE_CONFIG, dimension: 1024 });
      mockRemoteFetch(768);
      vectorConfigState.currentConfig = { embeddingMode: 'remote', remoteModel: 'test-model', dimension: 1024 };

      const result = await service.generateEmbedding('文案测试');

      expect(result.success).toBe(false);
      expect(result.error).toContain('测试嵌入连接');
    });
  });

  describe('失败语义不变', () => {
    it('远程模式空结果返回 success:true + 空数组（调用方按整批失败处理）', async () => {
      const service = makeService(REMOTE_CONFIG);
      // API 返回空 embedding（格式正确但无向量）
      vi.stubGlobal('fetch', vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ model: 'test-model', data: [{ object: 'embedding', index: 0, embedding: null }] }),
      })));

      const result = await service.generateBatchEmbeddings(['empty-vector']);

      expect(result.success).toBe(true);
      expect(result.vectors).toEqual([]);
    });

    it('API 失败返回 success:false（错误文案保留）', async () => {
      const service = makeService(REMOTE_CONFIG);
      vi.stubGlobal('fetch', vi.fn(async () => ({
        ok: false,
        status: 500,
        text: async () => 'internal error',
      })));

      const result = await service.generateBatchEmbeddings(['fail-text']);

      expect(result.success).toBe(false);
      expect(result.error).toContain('API 请求失败 (500)');
    });

    it('单条路径空文本返回「文本为空」', async () => {
      const service = makeService(REMOTE_CONFIG);
      mockRemoteFetch(8);

      const result = await service.generateEmbedding('   ');

      expect(result.success).toBe(false);
      expect(result.error).toBe('文本为空');
    });
  });

  describe('超长文本截断（世界书长条目被模型 500 拒收的修复）', () => {
    it('超过 token 预算的文本被截断后再发模型（请求体 input 变短）', async () => {
      // 预算设为 10 tokens：CJK 1:1，约 10 个中文字符即超预算
      const service = makeService({ ...REMOTE_CONFIG, embeddingMaxInputTokens: 10 });
      const { fetchMock, requestBodies } = mockRemoteFetch(8);

      const longText = '这是一段非常长的世界书条目内容，远超模型的输入上限，应该会被截断处理。';
      const result = await service.generateEmbedding(longText);

      expect(result.success).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      // 请求体 input 是数组（embedWithCache 统一发数组），单条 = 1 元素，元素为截断后的短文本
      const sentInput = requestBodies[0].input[0];
      expect(typeof sentInput).toBe('string');
      expect(sentInput.length).toBeLessThan(longText.length);
      expect(sentInput.length).toBeGreaterThan(0);
    });

    it('预算内文本不截断（请求体 input 与原文一致）', async () => {
      const service = makeService({ ...REMOTE_CONFIG, embeddingMaxInputTokens: 480 });
      const { requestBodies } = mockRemoteFetch(8);

      const shortText = '短条目';
      await service.generateEmbedding(shortText);

      // 单条路径 input 为 1 元素数组，内容等于原文（未截断）
      expect(requestBodies[0].input).toEqual([shortText]);
    });

    it('截断后的文本作为缓存键（同截断前缀命中缓存）', async () => {
      const service = makeService({ ...REMOTE_CONFIG, embeddingMaxInputTokens: 10 });
      const { fetchMock } = mockRemoteFetch(8);

      // 两条原文不同但截断后前缀相同 → 缓存键相同，第二次命中
      const a = await service.generateEmbedding('相同前缀开头的长文本甲，后面内容完全不同甲甲甲甲甲');
      const b = await service.generateEmbedding('相同前缀开头的长文本乙，后面内容完全不同乙乙乙乙乙');

      expect(a.success).toBe(true);
      expect(b.success).toBe(true);
      // 第二次命中缓存，无新增 fetch
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    /**
     * 【重点标记·bug回归】批量入口未截断导致知识库长文档向量化整本失败。
     *
     * 现场报错：API 请求失败 (500): input (841 tokens) is too large to process.
     * increase the physical batch size (current batch size: 512)
     * 成因：DocumentProcessorService 按 1000 字符/块切分小说，每 10 块调 generateBatchEmbeddings，
     * 而截断此前只在单条 generateEmbedding 入口生效，批量路径把 1000 字中文块（≈841+ tokens）
     * 原样发给物理批上限 512 的 llama.cpp embedding server，整批被 500 拒收。
     */
    it('批量路径同样按预算截断（知识库 1000 字块不再触发 500）', async () => {
      // 预算 480：模拟 llama.cpp physical batch 512 的留余量配置
      const service = makeService({ ...REMOTE_CONFIG, embeddingMaxInputTokens: 480 });
      const { fetchMock, requestBodies } = mockRemoteFetch(8);

      // 构造 1000 个中文字符的"小说分块"（中文 ≈1 token/字，实际约 841~1000 tokens）
      const novelChunk = '天'.repeat(1000);
      const secondChunk = '地'.repeat(1000);

      const result = await service.generateBatchEmbeddings([novelChunk, secondChunk]);

      expect(result.success).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      // 两条输入均被截断到预算内（480 字 < 1000 字）
      const sentInputs: string[] = requestBodies[0].input;
      expect(sentInputs).toHaveLength(2);
      expect(sentInputs[0].length).toBeLessThanOrEqual(480);
      expect(sentInputs[1].length).toBeLessThanOrEqual(480);
      expect(sentInputs[0].length).toBeGreaterThan(0);
      // 向量数量仍与输入 1:1 对齐（截断不影响返回条数）
      expect(result.vectors).toHaveLength(2);
    });

    it('批量路径混合长短文本：短文本原样、长文本截断，位置不错位', async () => {
      const service = makeService({ ...REMOTE_CONFIG, embeddingMaxInputTokens: 10 });
      const { requestBodies } = mockRemoteFetch(8);

      const result = await service.generateBatchEmbeddings(['短', '这是一段明显超过十个字预算限制的长文本内容']);

      expect(result.success).toBe(true);
      const sentInputs: string[] = requestBodies[0].input;
      expect(sentInputs[0]).toBe('短'); // 预算内不截断
      expect(sentInputs[1].length).toBeLessThanOrEqual(10);
      expect(result.vectors).toHaveLength(2);
    });

    it('embeddingMaxInputTokens 未配置时按默认 480 截断（不会被 512 上限拒收）', async () => {
      const service = makeService({ ...REMOTE_CONFIG }); // 未配置预算字段
      const { requestBodies } = mockRemoteFetch(8);

      await service.generateBatchEmbeddings(['长'.repeat(2000)]);

      const sentInput: string = requestBodies[0].input[0];
      expect(sentInput.length).toBeLessThanOrEqual(480);
    });

    /**
     * 【v1.44.2 现场回归】预算 480 仍被服务端判为 544 tokens 超限。
     *
     * 现场第二次报错：`input (544 tokens) is too large ... (current batch size: 512)`
     * 根因：启发式按 1 token/字估算，实测中文约 1.13 token/字（480 字 ≈ 544 tokens）。
     * 修复：① 系数上调到 1.2；② 撞 500 时按上报 token 数自适应收缩重试。
     */
    it('中文估算系数按 1.2 保守计：480 预算截断到 400 字（避免 544 tokens 超限）', async () => {
      const service = makeService({ ...REMOTE_CONFIG, embeddingMaxInputTokens: 480 });
      const { requestBodies } = mockRemoteFetch(8);

      await service.generateBatchEmbeddings(['字'.repeat(1000)]);

      const sentInput: string = requestBodies[0].input[0];
      // 480 / 1.2 = 400 字；若仍按 1.0 估算是 480 字 → 服务端算成 544 tokens 被拒
      expect(sentInput.length).toBeLessThanOrEqual(400);
      expect(sentInput.length).toBeGreaterThan(390);
    });

    it('服务端报 input 超限时自动收缩预算重试，最终成功且请求体变短', async () => {
      const service = makeService({ ...REMOTE_CONFIG, embeddingMaxInputTokens: 480 });
      const requestBodies: any[] = [];
      let call = 0;
      // 第 1 次按现场格式返回 500（544 tokens > 512），第 2 次成功
      vi.stubGlobal('fetch', vi.fn(async (_url: any, opts: any) => {
        requestBodies.push(JSON.parse(opts.body));
        call++;
        if (call === 1) {
          return {
            ok: false,
            status: 500,
            text: async () => JSON.stringify({
              error: { code: 500, message: 'input (544 tokens) is too large to process. increase the physical batch size (current batch size: 512)', type: 'server_error' },
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ model: 'test-model', data: [{ object: 'embedding', index: 0, embedding: distinctVector(0, 8) }] }),
        };
      }));

      const result = await service.generateBatchEmbeddings(['文'.repeat(1000)]);

      expect(result.success).toBe(true);
      expect(call).toBe(2); // 一次失败 + 一次重试成功
      // 重试请求体的输入比第一次更短
      const firstLen = requestBodies[0].input[0].length;
      const secondLen = requestBodies[1].input[0].length;
      expect(secondLen).toBeLessThan(firstLen);
      expect(result.vectors).toHaveLength(1);
    });

    it('学习到的预算系数对后续调用生效（第二次不再撞 500）', async () => {
      const service = makeService({ ...REMOTE_CONFIG, embeddingMaxInputTokens: 480 });
      let call = 0;
      vi.stubGlobal('fetch', vi.fn(async (_url: any, opts: any) => {
        call++;
        const input: string = JSON.parse(opts.body).input[0];
        // 模拟分词更差的模型：1.4 token/字，超 512 即拒（预算按 1.2 估仍会偏低 → 首次必撞）
        const tokens = Math.ceil(input.length * 1.4);
        if (tokens > 512) {
          return {
            ok: false,
            status: 500,
            text: async () => `{"error":{"message":"input (${tokens} tokens) is too large to process. increase the physical batch size (current batch size: 512)"}}`,
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ model: 'test-model', data: [{ object: 'embedding', index: 0, embedding: distinctVector(0, 8) }] }),
        };
      }));

      // 第一次：撞 500 后自适应收缩并成功
      const first = await service.generateBatchEmbeddings(['甲'.repeat(500)]);
      expect(first.success).toBe(true);
      const callsAfterFirst = call;
      expect(callsAfterFirst).toBe(2);

      // 第二次：已学习到系数，首次请求就直接落在安全长度内 → 零失败重试
      const second = await service.generateBatchEmbeddings(['乙'.repeat(500)]);
      expect(second.success).toBe(true);
      expect(call).toBe(callsAfterFirst + 1); // 只发 1 次，没有失败重试
    });

    it('非超限类 500 错误不重试，直接抛出（不影响原有错误语义）', async () => {
      const service = makeService({ ...REMOTE_CONFIG, embeddingMaxInputTokens: 480 });
      const fetchMock = vi.fn(async () => ({
        ok: false,
        status: 500,
        text: async () => 'internal server error',
      }));
      vi.stubGlobal('fetch', fetchMock);

      const result = await service.generateBatchEmbeddings(['普通文本']);

      expect(result.success).toBe(false);
      expect(result.error).toContain('API 请求失败 (500)');
      expect(fetchMock).toHaveBeenCalledTimes(1); // 无自动重试
    });
  });
});
