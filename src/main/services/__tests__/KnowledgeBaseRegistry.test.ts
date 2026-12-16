/**
 * KnowledgeBaseService 向量注册表一致性单元测试
 *
 * 背景（用户报障）：知识库上传小说后，对话配置的「知识库绑定」下拉列表里
 * 完全看不到该文档 → 无法绑定 → 对话永远检索不到小说内容。
 *
 * 根因（两处独立缺陷，均在 createBatchWithVectors）：
 *  1. 注册表登记的 sourceId 用了整条条目 id（`kb_doc:doc_xxx:0`），
 *     而向量实际存储在按 docId（`doc_xxx`）划分的库里。
 *     绑定面板以注册表为准，ScopeIdsSearchStrategy 又用注册表 sourceId 去开库，
 *     两边不一致 → 即使能绑定也检索 0 条。
 *  2. 整段注册包在 `if (vectorizedCount > 0)` 里：一旦本条全部向量化失败（如 v1.44.0
 *     的 500 超限），注册被完全跳过，文档从此不出现在列表中，用户无从感知。
 *
 * 本测试锁定：注册表 sourceId 必须与向量写入时的 sourceId 一致，且失败时也要留痕。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

// ==================== Mock 依赖 ====================

const addedVectors: Array<{ id: string; metadata: Record<string, any> }> = [];
const registeredEntries: Array<Record<string, any>> = [];
const deletedRegistryIds: string[] = [];
/** 模拟「已存在的注册表条目」，供 repairVectorRegistry 自愈测试注入 */
const existingScopes: Array<Record<string, any>> = [];

/**
 * 用 vi.hoisted 提供可变状态：vi.mock 工厂在模块提升阶段求值，
 * 测试体内直接改 mock 实现不可靠，改由工厂读取该开关。
 */
const embedState = vi.hoisted(() => ({ shouldFail: false }));

vi.mock('../storageService', () => ({
  getStorageService: () => ({
    get: () => [],
    set: () => undefined,
    getSettings: () => ({}),
    setSettings: () => undefined,
  }),
}));

vi.mock('../EmbeddingService', () => ({
  embeddingService: {
    generateEmbedding: vi.fn(async () => (
      embedState.shouldFail
        ? { success: false, error: 'API 请求失败 (500): input too large' }
        : { success: true, vector: [0.1, 0.2, 0.3], dimension: 3, model: 'mock-model', mode: 'remote' }
    )),
  },
}));

vi.mock('../VectorStoreService', () => ({
  vectorStoreService: {
    add: vi.fn(async (id: string, _vector: number[], metadata: Record<string, any>) => {
      addedVectors.push({ id, metadata });
    }),
    delete: vi.fn(async () => undefined),
    persist: vi.fn(async () => undefined),
    countByPrefix: vi.fn(async () => 0),
    deleteByPrefix: vi.fn(async () => 0),
    search: vi.fn(async () => []),
    getById: vi.fn(async () => null),
  },
}));

vi.mock('../VectorRegistryService', () => ({
  vectorRegistryService: {
    registerVectorFile: vi.fn(async (entry: Record<string, any>) => {
      registeredEntries.push(entry);
      return 'reg_mock';
    }),
    updateVectorFile: vi.fn(async () => undefined),
    deleteVectorFile: vi.fn(async (id: string) => {
      deletedRegistryIds.push(id);
    }),
    getVectorFilesBySourceId: vi.fn(async () => []),
    getVectorFileById: vi.fn(async () => null),
    getAvailableScopes: vi.fn(async () => existingScopes),
  },
  VectorSourceType: {
    WORLDBOOK: 'worldbook',
    KNOWLEDGE: 'knowledge',
    MANUAL_KNOWLEDGE: 'manual_knowledge',
    CHARACTER_CHAT: 'character_chat',
    TAG_LIBRARY: 'tag_library',
  },
}));

vi.mock('../VectorConfigManager', () => ({
  vectorConfigManager: {
    loadVectorConfig: () => ({ embeddingMode: 'remote' }),
    onDimensionChange: () => () => undefined,
  },
}));

import { KnowledgeBaseService } from '../KnowledgeBaseService';
import type { KnowledgeItem } from '../../types/vectorConfig';

/** 自构造一条"小说分块"知识条目（模拟文档上传产出的结构） */
function makeDocChunk(docId: string, index: number): KnowledgeItem {
  return {
    id: `kb_doc:${docId}:${index}`,
    title: `我的小说.txt - 第 ${index + 1} 段`,
    content: `这是第 ${index + 1} 段正文内容，用于验证向量注册表与存储路径的一致性。`,
    source: 'document_upload',
    category: ['文档知识'],
    tags: ['我的小说'],
    relatedCharacterIds: [],
    relatedWorldBookPaths: [],
    // 上传链路会预计算向量后传入（DocumentProcessorService → createBatchWithVectors）
    vector: [0.1, 0.2, 0.3],
    metadata: {
      documentId: docId,
      fileName: '我的小说.txt',
      chunkIndex: index,
      totalChunks: 2,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      createdBy: 'document_upload',
    },
  };
}

describe('KnowledgeBaseService 向量注册表一致性', () => {
  beforeEach(() => {
    addedVectors.length = 0;
    registeredEntries.length = 0;
    deletedRegistryIds.length = 0;
    existingScopes.length = 0;
    embedState.shouldFail = false;
    vi.clearAllMocks();
  });

  it('注册表 sourceId 必须等于向量实际写入的 sourceId（否则绑定后检索 0 条）', async () => {
    const service = new KnowledgeBaseService();
    const docId = 'doc_1765000000000_abc123';

    await service.createBatchWithVectors([makeDocChunk(docId, 0), makeDocChunk(docId, 1)]);

    // 向量写入：sourceId 为 docId（documentId）
    expect(addedVectors.length).toBe(2);
    const storedSourceIds = new Set(addedVectors.map(v => v.metadata.sourceId));
    expect(storedSourceIds.size).toBe(1);
    const storedSourceId = [...storedSourceIds][0];
    expect(storedSourceId).toBe(docId);

    // 注册表登记：必须与存储侧一致，否则 ScopeIdsSearchStrategy 会打开空库
    expect(registeredEntries.length).toBe(1);
    expect(registeredEntries[0].sourceId).toBe(storedSourceId);
    expect(registeredEntries[0].sourceType).toBe('knowledge');
    expect(registeredEntries[0].vectorCount).toBe(2);
    expect(registeredEntries[0].sourceName).toBe('我的小说.txt');
  });

  it('注册表 vectorFileId 与列表展示去重：多分块只登记一条，且以 docId 标识', async () => {
    const service = new KnowledgeBaseService();
    const docId = 'doc_1765000000001_def456';

    await service.createBatchWithVectors([
      makeDocChunk(docId, 0),
      makeDocChunk(docId, 1),
      makeDocChunk(docId, 2),
    ]);

    expect(registeredEntries.length).toBe(1);
    // 3 个分块 → 一条注册（绑定面板上一本文档只出现一次）
    expect(registeredEntries[0].vectorCount).toBe(3);
    expect(addedVectors.length).toBe(3);
  });

  it('全部向量化失败时仍要登记（vectorCount=0），否则文档在绑定列表彻底消失', async () => {
    const service = new KnowledgeBaseService();
    const docId = 'doc_1765000000002_ghi789';

    // 不带预计算向量 → 走 vectorizeItem；让 embedding 失败模拟 v1.44.0 的 500
    const chunks = [makeDocChunk(docId, 0), makeDocChunk(docId, 1)].map(c => ({ ...c, vector: undefined }));
    embedState.shouldFail = true;

    await service.createBatchWithVectors(chunks);

    // 关键：失败也必须留痕，让用户在绑定面板看到「未向量化」并知道需要重试
    expect(registeredEntries.length).toBe(1);
    expect(registeredEntries[0].sourceId).toBe(docId);
    expect(registeredEntries[0].vectorCount).toBe(0);
    expect(registeredEntries[0].sourceName).toBe('我的小说.txt');
    // 失败时不应写入任何向量
    expect(addedVectors.length).toBe(0);
  });

  it('vectorizeItem 写入的 sourceId 与注册表一致（手动新增条目路径同样可检索）', async () => {
    const service = new KnowledgeBaseService();
    const docId = 'doc_1765000000003_jkl012';

    // 不带向量 → 走 vectorizeItem（embedding 成功）
    const chunks = [makeDocChunk(docId, 0)].map(c => ({ ...c, vector: undefined }));
    await service.createBatchWithVectors(chunks);

    expect(addedVectors.length).toBe(1);
    // 两条路径（预计算向量 / 实时向量化）必须落到同一个 sourceId
    expect(addedVectors[0].metadata.sourceId).toBe(docId);
    expect(registeredEntries[0].sourceId).toBe(docId);
  });
});

describe('KnowledgeBaseService 注册表自愈（历史坏数据修复）', () => {
  beforeEach(() => {
    addedVectors.length = 0;
    registeredEntries.length = 0;
    deletedRegistryIds.length = 0;
    existingScopes.length = 0;
    embedState.shouldFail = false;
    vi.clearAllMocks();
  });

  it('缺失注册项 → 按 documentId 补齐（用户无需重新上传）', async () => {
    const service = new KnowledgeBaseService();
    const docId = 'doc_1765000000010_missing';

    // 模拟"旧代码下上传完成但注册被跳过"：条目已在知识库，注册表为空
    (service as any).items = new Map([
      [`kb_doc:${docId}:0`, makeDocChunk(docId, 0)],
      [`kb_doc:${docId}:1`, makeDocChunk(docId, 1)],
    ]);
    (service as any).initialized = true;

    const result = await service.repairVectorRegistry();

    expect(result.repaired).toBe(1);
    expect(registeredEntries.length).toBe(1);
    expect(registeredEntries[0].sourceId).toBe(docId);
    expect(registeredEntries[0].vectorFileId).toBe(docId);
    expect(registeredEntries[0].vectorCount).toBe(2);
    expect(registeredEntries[0].sourceName).toBe('我的小说.txt');
  });

  it('旧格式 sourceId（kb_doc:doc_xxx:0）→ 重建为 docId 并清理旧条目', async () => {
    const service = new KnowledgeBaseService();
    const docId = 'doc_1765000000011_legacy';

    (service as any).items = new Map([
      [`kb_doc:${docId}:0`, makeDocChunk(docId, 0)],
    ]);
    (service as any).initialized = true;

    // 旧 bug 产物：注册项 sourceId 是整条条目 id
    existingScopes.push({
      id: 'reg_legacy_1',
      sourceType: 'knowledge',
      sourceId: `kb_doc:${docId}:0`,
      sourceName: '我的小说.txt',
      vectorCount: 2,
    });

    const result = await service.repairVectorRegistry();

    expect(result.repaired).toBe(1);
    // 新建了 docId 正确格式的条目
    expect(registeredEntries.length).toBe(1);
    expect(registeredEntries[0].sourceId).toBe(docId);
    expect(registeredEntries[0].vectorCount).toBe(1);
    // 旧格式条目被清理，避免列表出现重复行
    expect(deletedRegistryIds).toContain('reg_legacy_1');
  });

  it('注册项已正确时幂等：不重复登记、不写盘', async () => {
    const service = new KnowledgeBaseService();
    const docId = 'doc_1765000000012_ok';

    (service as any).items = new Map([
      [`kb_doc:${docId}:0`, makeDocChunk(docId, 0)],
    ]);
    (service as any).initialized = true;

    existingScopes.push({
      id: 'reg_ok_1',
      sourceType: 'knowledge',
      sourceId: docId,
      sourceName: '我的小说.txt',
      vectorCount: 1, // 与条目的实际向量数一致
    });

    const result = await service.repairVectorRegistry();

    expect(result.repaired).toBe(0);
    expect(registeredEntries.length).toBe(0);
    expect(deletedRegistryIds.length).toBe(0);
  });

  it('worldbook 来源条目与无 documentId 条目不参与自愈', async () => {
    const service = new KnowledgeBaseService();
    (service as any).items = new Map([
      ['wb_some_entry', {
        id: 'wb_some_entry',
        title: '世界书条目',
        content: '内容',
        source: 'worldbook',
        category: [],
        tags: [],
        relatedCharacterIds: [],
        relatedWorldBookPaths: [],
        metadata: { documentId: 'doc_should_ignore', createdAt: Date.now() },
      }],
      ['kb_manual_1', {
        id: 'kb_manual_1',
        title: '手动知识',
        content: '内容',
        source: 'manual',
        category: [],
        tags: [],
        relatedCharacterIds: [],
        relatedWorldBookPaths: [],
        metadata: {},
      }],
    ]);
    (service as any).initialized = true;

    const result = await service.repairVectorRegistry();

    expect(result.repaired).toBe(0);
    expect(registeredEntries.length).toBe(0);
  });
});

/**
 * 【v1.45.3 现场回归】「向量化知识库无法删除」
 *
 * 根因：document:delete 只处理 meta 与部分向量，且删除前缀用 `doc:{id}:`
 * 而实际条目 id 是 `kb_doc:{id}:{i}` → 前缀不匹配 → 一条向量都删不掉，
 * 知识库条目（knowledgeBase）也从未被清理。
 */
describe('KnowledgeBaseService.deleteByDocumentId（文档删除链路）', () => {
  beforeEach(() => {
    addedVectors.length = 0;
    registeredEntries.length = 0;
    deletedRegistryIds.length = 0;
    existingScopes.length = 0;
    embedState.shouldFail = false;
    vi.clearAllMocks();
  });

  it('按 documentId 删除该文档全部分块条目，不误删其它文档', async () => {
    const service = new KnowledgeBaseService();
    const targetDoc = 'doc_1765000000100_del';
    const otherDoc = 'doc_1765000000101_keep';

    (service as any).items = new Map([
      [`kb_doc:${targetDoc}:0`, makeDocChunk(targetDoc, 0)],
      [`kb_doc:${targetDoc}:1`, makeDocChunk(targetDoc, 1)],
      [`kb_doc:${otherDoc}:0`, makeDocChunk(otherDoc, 0)],
    ]);
    (service as any).initialized = true;

    const removed = await service.deleteByDocumentId(targetDoc);

    expect(removed).toBe(2);
    const remainingIds = [...(service as any).items.keys()];
    expect(remainingIds).toHaveLength(1);
    expect(remainingIds[0]).toBe(`kb_doc:${otherDoc}:0`);
  });

  it('同时清理注册表中该文档的登记项（含旧 bug 的 kb_doc: 形式）', async () => {
    const service = new KnowledgeBaseService();
    const docId = 'doc_1765000000102_reg';

    (service as any).items = new Map([[`kb_doc:${docId}:0`, makeDocChunk(docId, 0)]]);
    (service as any).initialized = true;

    existingScopes.push(
      { id: 'reg_correct', sourceType: 'knowledge', sourceId: docId, sourceName: 'A.txt', vectorCount: 1 },
      { id: 'reg_legacy', sourceType: 'knowledge', sourceId: `kb_doc:${docId}:0`, sourceName: 'A.txt', vectorCount: 1 },
      { id: 'reg_other', sourceType: 'knowledge', sourceId: 'doc_other_doc', sourceName: 'B.txt', vectorCount: 1 },
    );

    await service.deleteByDocumentId(docId);

    expect(deletedRegistryIds).toContain('reg_correct');
    expect(deletedRegistryIds).toContain('reg_legacy');
    // 其它文档的注册项不能被误删
    expect(deletedRegistryIds).not.toContain('reg_other');
  });

  it('文档不存在时返回 0 且不报错', async () => {
    const service = new KnowledgeBaseService();
    (service as any).items = new Map();
    (service as any).initialized = true;

    const removed = await service.deleteByDocumentId('doc_not_exist');

    expect(removed).toBe(0);
    expect(deletedRegistryIds).toHaveLength(0);
  });

  it('空 documentId 直接返回 0（防御性，避免误删全部）', async () => {
    const service = new KnowledgeBaseService();
    (service as any).items = new Map([['kb_doc:doc_x:0', makeDocChunk('doc_x', 0)]]);
    (service as any).initialized = true;

    const removed = await service.deleteByDocumentId('');

    expect(removed).toBe(0);
    expect((service as any).items.size).toBe(1);
  });

  it('单条向量删除失败不阻塞其余条目与注册表清理', async () => {
    const service = new KnowledgeBaseService();
    const docId = 'doc_1765000000103_partial';

    (service as any).items = new Map([
      [`kb_doc:${docId}:0`, makeDocChunk(docId, 0)],
      [`kb_doc:${docId}:1`, makeDocChunk(docId, 1)],
    ]);
    (service as any).initialized = true;

    // 第一个条目删除抛错，第二个正常
    const { vectorStoreService } = await import('../VectorStoreService');
    const deleteMock = (vectorStoreService as any).delete as ReturnType<typeof vi.fn>;
    deleteMock.mockRejectedValueOnce(new Error('mock delete failure'));

    await expect(service.deleteByDocumentId(docId)).resolves.toBe(2);
    // 条目本身仍被清理（向量删除失败只告警）
    expect((service as any).items.size).toBe(0);
  });
});
