/**
 * 向量类型兼容出口（主进程侧）
 *
 * [2026-12-16] 向量相关类型已全部收口到 `src/shared/types/vector.types.ts`（单一真源）；
 * 本文件仅 re-export，保留既有 `../types/vectorConfig` 引用路径，不再重复声明任何类型。
 */
export type {
  EmbeddingMode,
  VectorStoreMode,
  SourceTypeStorageConfig,
  VectorConfig,
  EmbeddingResult,
  BatchEmbeddingResult,
  ConnectionTestResult,
  ModeInfo,
  ModeSetResult,
  VectorItem,
  VectorMetadata,
  SearchResult,
  KnowledgeItem,
  KnowledgeMetadata,
  CharacterWorldBookRelation,
  RetrieveOptions,
  ContextItem,
  SearchOptions,
  DeleteOptions,
} from '../../shared/types/vector.types';
export { VectorSourceType, VectorSourceTypeStorageConfig } from '../../shared/types/vector.types';
