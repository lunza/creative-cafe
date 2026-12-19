// [2026-12-16] 向量共享类型统一从 shared 单一真源 re-export（本文件仅保留渲染层 UI 类型）
export type {
  EmbeddingMode,
  VectorConfig,
  EmbeddingResult,
  BatchEmbeddingResult,
  ConnectionTestResult,
  ModeInfo,
  ModeSetResult,
} from '../../shared/types/vector.types';

export interface VectorDefaults {
  remoteModel?: string;
  remoteApiUrl?: string;
  remoteApiKey?: string;
  remoteApiKeyTransmission?: 'header' | 'body';
  localModel?: string;
  /** 向量维度：任意正整数。模型探查（probeModel）会按所选模型的真实输出维度自动匹配 */
  dimension?: number;
  cacheEnabled: boolean;
  cacheL1Size: number;
  cacheL1TTL: number;
  cacheL2TTL: number;
  defaultTopK: number;
  minSimilarityScore: number;
  contextWindowTokens: number;
  autoVectorizeWorldBook: boolean;
  autoVectorizeKnowledge: boolean;
  /** Embedding 模型单次输入的最大 token 预算（超长文本向量化前截断，避免被模型 500 拒收） */
  embeddingMaxInputTokens?: number;
}

export interface VectorConfigGroup {
  common: {
    title: string;
    fields: string[];
  };
  remote: {
    title: string;
    icon: React.ReactNode;
    fields: string[];
  };
  local: {
    title: string;
    icon: React.ReactNode;
    fields: string[];
  };
  retrieval: {
    title: string;
    fields: string[];
  };
  automation: {
    title: string;
    fields: string[];
  };
}
