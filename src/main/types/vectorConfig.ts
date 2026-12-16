export type EmbeddingMode = 'remote' | 'local' | 'disabled';
export type VectorStoreMode = 'sqlite-vec';

/**
 * 向量源类型枚举 — 严格对应 vector_registry.json 的 sourceType 字段
 * 可扩展设计：新增类型时只需在此处添加枚举值
 */
export enum VectorSourceType {
  /** 世界书向量化 */
  WORLDBOOK = 'worldbook',
  /** 知识库-文档上传（PDF/Word/Excel/TXT/MD） */
  KNOWLEDGE = 'knowledge',
  /** 知识库-手动新增知识条目（存储于 default 目录） */
  MANUAL_KNOWLEDGE = 'manual_knowledge',
  /** 角色卡聊天记录（预留接口） */
  CHARACTER_CHAT = 'character_chat',
  /** RAG 标签库（Danbooru/e621 标签向量化，用于 AI 生成特征时语义检索参考） */
  TAG_LIBRARY = 'tag_library',
}

/** 源类型中文标签字典 */
export const VectorSourceTypeLabel: Record<VectorSourceType, string> = {
  [VectorSourceType.WORLDBOOK]: '世界书',
  [VectorSourceType.KNOWLEDGE]: '知识库文档',
  [VectorSourceType.MANUAL_KNOWLEDGE]: '手动知识',
  [VectorSourceType.CHARACTER_CHAT]: '角色聊天记录',
  [VectorSourceType.TAG_LIBRARY]: '标签库 RAG',
};

/** 源类型描述字典 */
export const VectorSourceTypeDescription: Record<VectorSourceType, string> = {
  [VectorSourceType.WORLDBOOK]: '世界书文件向量化生成的向量数据',
  [VectorSourceType.KNOWLEDGE]: '通过文档上传功能处理的 PDF/Word/Excel/TXT/MD 文件向量化数据',
  [VectorSourceType.MANUAL_KNOWLEDGE]: '用户手动创建的知识条目向量化数据，存储于 default 目录',
  [VectorSourceType.CHARACTER_CHAT]: '角色卡聊天记录向量化数据',
  [VectorSourceType.TAG_LIBRARY]: 'Danbooru/e621 标签库向量化数据，用于 AI 生成特征时语义检索参考',
};

/**
 * 验证 sourceType 是否合法
 * @param type 待验证的类型字符串
 * @returns 是否为合法的 VectorSourceType
 */
export function isValidVectorSourceType(type: string): type is VectorSourceType {
  return Object.values(VectorSourceType).includes(type as VectorSourceType);
}

/**
 * 获取所有可用的向量源类型（排除预留但未实现的类型）
 * @param includeUnimplemented 是否包含尚未实现的类型（默认 false）
 */
export function getAvailableVectorSourceTypes(includeUnimplemented = false): VectorSourceType[] {
  if (includeUnimplemented) {
    return Object.values(VectorSourceType);
  }
  // 当前已实现所有类型
  return Object.values(VectorSourceType);
}

/** 获取源类型的默认存储路径配置 */
export interface SourceTypeStorageConfig {
  /** 存储目录名（相对于 vectors/ 目录） */
  storageDir: string;
  /** 是否为每个条目创建独立子目录 */
  perEntrySubdir: boolean;
  /** 默认文件名前缀 */
  filePrefix: string;
}

export const VectorSourceTypeStorageConfig: Record<VectorSourceType, SourceTypeStorageConfig> = {
  [VectorSourceType.WORLDBOOK]: {
    storageDir: 'worldbook',
    perEntrySubdir: true,
    filePrefix: 'wb',
  },
  [VectorSourceType.KNOWLEDGE]: {
    storageDir: 'knowledge',
    perEntrySubdir: true,
    filePrefix: 'kb',
  },
  [VectorSourceType.MANUAL_KNOWLEDGE]: {
    storageDir: 'default',
    perEntrySubdir: true,
    filePrefix: 'manual',
  },
  [VectorSourceType.CHARACTER_CHAT]: {
    storageDir: 'character_chat',
    perEntrySubdir: true,
    filePrefix: 'chat',
  },
  [VectorSourceType.TAG_LIBRARY]: {
    storageDir: 'tag_library',
    perEntrySubdir: true, // sourceId = csvHash，支持多 CSV 切换
    filePrefix: 'tag',
  },
};

/**
 * 向量配置接口 - 仅包含配置参数，不包含向量数据
 * 
 * 重要说明：
 * - 此接口用于存储向量化的配置参数（模型、API、缓存等设置）
 * - 向量数据（vector arrays）必须存储在独立的 vectors.db 文件中
 * - 严禁在此配置中包含 vectors、embeddings、items 等数据字段
 * - 配置大小应保持在 10KB 以下
 */
export interface VectorConfig {
  embeddingMode: EmbeddingMode;
  remoteModel: string;
  remoteApiUrl: string;
  remoteApiKey: string;
  /**
   * 远程 Embedding API Key 传递方式：
   *  - 'header'（默认）：通过 Authorization: Bearer <key> 头部传递
   *  - 'body'：通过请求体 api_key 字段传递
   *
   * 该字段由 storageService 持久化、ConfigCleanupService 清理，
   * 此前未在接口声明导致 EmbeddingService 中 TS 报错（运行时可用）。
   */
  remoteApiKeyTransmission?: 'header' | 'body';
  localModel: string;
  cacheEnabled: boolean;
  cacheL1Size: number;
  cacheL1TTL: number;
  cacheL2TTL: number;
  defaultTopK: number;
  minSimilarityScore: number;
  contextWindowTokens: number;
  autoVectorizeWorldBook: boolean;
  autoVectorizeKnowledge: boolean;
  dimension?: number;
  /**
   * Embedding 模型单次输入的最大 token 预算（超长文本在 generateEmbedding 内截断）。
   *
   * 不同嵌入模型输入上限差异大：EmbeddingGemma-440M=512、bge-m3=8192。
   * 默认 480（为 512 上限模型留余量）。世界书等长条目整段向量化时，
   * 超过模型上限会被服务端 500 拒收（"input too large"），截断后全部条目均可向量化。
   * 注意：完整内容仍存于向量元数据供注入，截断仅影响用于检索的 embedding 文本。
   */
  embeddingMaxInputTokens?: number;
  
  // 禁止字段说明（以下字段不应出现在此配置中）：
  // - vectors: number[][] - 向量数组，应存储在 vectors.db
  // - vectorData: any[] - 向量数据，应存储在 vectors.db
  // - embeddings: any[] - 嵌入向量，应存储在 vectors.db
  // - items: VectorItem[] - 向量项，应存储在 vectors.db
  // - records: any[] - 记录数据，应存储在 vectors.db
}

export interface EmbeddingResult {
  success: boolean;
  vector?: number[];
  error?: string;
  dimension?: number;
  model?: string;
  mode?: string;
}

export interface BatchEmbeddingResult {
  success: boolean;
  vectors?: number[][];
  error?: string;
  /** 缓存命中条数（embedWithCache 管线统计；调用方可选读） */
  cacheHits?: number;
}

export interface ConnectionTestResult {
  success: boolean;
  mode: string;
  dimension: number;
  error?: string;
  details?: string;
  model?: string;
}

export interface ModeInfo {
  success: boolean;
  mode: string;
  dimension: number;
}

export interface ModeSetResult {
  success: boolean;
  mode?: string;
  error?: string;
}

export interface VectorItem {
  id: string;
  vector: number[];
  metadata: VectorMetadata;
}

export interface VectorMetadata {
  text: string;
  source: string;
  sourceId: string;
  entryUid?: string;
  characterId?: string;
  worldBookPath?: string;
  tags?: string[];
  createdAt: number;
  updatedAt: number;
  [key: string]: any;
}

export interface SearchResult {
  id: string;
  score: number;
  metadata: Record<string, any>;
}

export interface KnowledgeItem {
  id: string;
  title: string;
  content: string;
  source: string;
  category: string[];
  tags: string[];
  relatedCharacterIds: string[];
  relatedWorldBookPaths: string[];
  vector?: number[];
  metadata: KnowledgeMetadata;
}

export interface KnowledgeMetadata {
  createdAt: number;
  updatedAt: number;
  createdBy: string;
  embeddingMode: EmbeddingMode;
  embeddingModel: string;
  tokenCount: number;
  /**
   * 【重点标记·bug修复】文档上传链路实际使用的字段。
   *
   * 此前接口未声明，但运行时大量读写（KnowledgeBaseDocumentService / DocumentProcessorService
   * / KnowledgeBaseService 的向量注册表登记），导致新代码报 TS2339。
   * 其中 documentId 是「知识条目 ↔ 向量存储 sourceId ↔ 注册表 sourceId」的唯一锚点，
   * 三处必须一致，否则对话知识库绑定后检索为空。
   */
  documentId?: string;
  fileName?: string;
  worldBookEntryUid?: string;
  worldBookEntryName?: string;
  worldBookEntryKey?: string[];
  worldBookEntryKeySecondary?: string[];
  worldBookEntryComment?: string;
  worldBookEntryContent?: string;
  worldBookDescription?: string;
  chunkIndex?: number;
  totalChunks?: number;
  uploadedAt?: number;
  processedAt?: number;
  processingTime?: number;
  /** 条目归属的向量源类型（知识库文档 / 手动知识 / 世界书等） */
  sourceType?: VectorSourceType;
  entryOrder?: number;
  entryPosition?: number;
  entryProbability?: number;
  entryGroup?: string;
  isWorldBookEntry?: boolean;
}

export interface CharacterWorldBookRelation {
  characterId: string;
  worldBookPath: string;
  enabled: boolean;
  priority: number;
  filterTags?: string[];
}

export interface RetrieveOptions {
  topK: number;
  sources: string[];
  minScore: number;
  filter?: Record<string, any>;
  scopeIds?: string[];
}

export interface ContextItem {
  id: string;
  source: string;
  content: string;
  score: number;
  metadata: Record<string, any>;
}

export interface SearchOptions {
  topK: number;
  minScore: number;
  categories?: string[];
  tags?: string[];
  sources?: string[];
  characterId?: string;
  sourceType?: string;  // 指定搜索的源类型
  aggregate?: boolean;  // 是否聚合所有源的搜索结果
}

export interface DeleteOptions {
  sourceType?: string;  // 指定删除的源类型
}
