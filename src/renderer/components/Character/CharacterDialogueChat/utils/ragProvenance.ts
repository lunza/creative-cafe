/**
 * 知识库检索溯源（RAG Provenance）汇总工具。
 *
 * 背景（用户需求）：对话结束后，用户需要看到「本次对话触发了哪些知识库检索」——
 * 包括命中了哪几本文档、各命中多少条、相似度如何，而不是只看到一个命中总数。
 *
 * 设计要点：
 *  - 纯函数、无副作用，便于单测（AGENTS.md §七 要求自构造数据单测）；
 *  - 输入为 ContextManager.retrieveWithKeywords 返回的 items（已含 metadata）；
 *  - 按「来源文档」聚合，而非按分块平铺，避免一本文档命中 5 段就刷 5 行；
 *  - 检索来源与对话内容无关时返回空数组（调用方据此不渲染徽章）。
 */

/** 单条检索命中项（与 ContextManager.ContextItem 对齐，仅取展示所需字段） */
export interface RagHitLike {
  source?: string;
  score?: number;
  content?: string;
  metadata?: Record<string, any>;
}

/** 按文档聚合后的检索命中摘要 */
export interface RagDocumentHit {
  /** 聚合键：知识库为 documentId，世界书为 worldBookPath，其它走 source+id 回退 */
  key: string;
  /** 展示名称：文件名 / 世界书名 / 条目名 */
  name: string;
  /** 来源类型：knowledge（知识库文档）/ worldbook（世界书）/ memory（对话记忆）等 */
  sourceType: string;
  /** 该文档本轮命中的分块数 */
  hitCount: number;
  /** 该文档本轮的最高相似度（0~1） */
  topScore: number;
  /** 命中的分块序号（最多保留前 5 个，便于用户定位） */
  chunkIndexes: number[];
}

/** 来源类型 → 中文标签 */
export const RAG_SOURCE_TYPE_LABEL: Record<string, string> = {
  knowledge: '知识库',
  worldbook: '世界书',
  worldbook_keyword: '世界书·关键词',
  memory: '对话记忆',
  character_chat: '角色对话',
  manual_knowledge: '手动知识',
  unknown: '未知来源',
};

/**
 * 从命中项中解析「来源文档」的聚合键与展示名。
 *
 * 各来源的 metadata 形态并不统一（历史原因）：
 *  - 知识库文档：metadata.documentId / metadata.fileName / metadata.chunkIndex
 *  - 世界书向量：metadata.sourceId 或 entryUid / entryName
 *  - 世界书关键词：metadata.entryUid / entryName
 *  - 对话记忆：metadata.sourceId
 */
function resolveDocIdentity(hit: RagHitLike): { key: string; name: string; sourceType: string; chunkIndex?: number } {
  const meta = hit.metadata || {};
  const sourceType = typeof meta.source === 'string' ? meta.source : (hit.source || 'unknown');

  // 知识库文档：documentId 是唯一锚点（与向量存储、注册表一致）
  const documentId = typeof meta.documentId === 'string' ? meta.documentId : '';
  if (documentId) {
    return {
      key: `knowledge:${documentId}`,
      name: typeof meta.fileName === 'string' && meta.fileName ? meta.fileName : documentId,
      sourceType: 'knowledge',
      chunkIndex: typeof meta.chunkIndex === 'number' ? meta.chunkIndex : undefined,
    };
  }

  // 世界书（向量或关键词）：以条目 uid 聚合（同一 uid 可能分别被向量与关键词命中）
  const entryUid = meta.entryUid !== undefined ? String(meta.entryUid) : '';
  if (sourceType === 'worldbook' || sourceType === 'worldbook_keyword' || entryUid) {
    const wbPath = typeof meta.sourceId === 'string' ? meta.sourceId : '';
    const entryName = typeof meta.entryName === 'string' ? meta.entryName : '';
    const comment = typeof meta.entryComment === 'string' ? meta.entryComment : '';
    if (entryUid) {
      // 仅用 uid 作键：向量命中与关键词命中的 metadata 不完全一致（后者常缺 sourceId），
      // 若把世界书路径拼进键，同一条目会被拆成两行。
      return {
        key: `worldbook_entry:${entryUid}`,
        name: entryName || comment || `条目 ${entryUid}`,
        sourceType: 'worldbook',
      };
    }
    return {
      key: `worldbook:${wbPath || 'unknown'}`,
      name: wbPath ? wbPath.split(/[\\/]/).pop() || wbPath : '世界书',
      sourceType: 'worldbook',
    };
  }

  // 其它来源（对话记忆等）：按 sourceId 聚合，名称退回 id
  const sourceId = typeof meta.sourceId === 'string' ? meta.sourceId : '';
  return {
    key: `${sourceType}:${sourceId || 'unknown'}`,
    name: sourceId || (typeof meta.fileName === 'string' ? meta.fileName : RAG_SOURCE_TYPE_LABEL[sourceType] || sourceType),
    sourceType,
  };
}

/**
 * 把逐条命中项按来源文档聚合，按最高相似度降序返回。
 *
 * @param hits 单轮检索命中的全部条目
 * @returns 聚合结果；无命中时为空数组
 */
export function summarizeRagHits(hits: RagHitLike[] | undefined | null): RagDocumentHit[] {
  if (!Array.isArray(hits) || hits.length === 0) return [];

  const grouped = new Map<string, RagDocumentHit>();

  for (const hit of hits) {
    if (!hit) continue;
    const identity = resolveDocIdentity(hit);

    const score = typeof hit.score === 'number' && Number.isFinite(hit.score) ? hit.score : 0;
    const existing = grouped.get(identity.key);
    if (existing) {
      existing.hitCount += 1;
      existing.topScore = Math.max(existing.topScore, score);
      if (identity.chunkIndex !== undefined && existing.chunkIndexes.length < 5 && !existing.chunkIndexes.includes(identity.chunkIndex)) {
        existing.chunkIndexes.push(identity.chunkIndex);
      }
    } else {
      grouped.set(identity.key, {
        key: identity.key,
        name: identity.name,
        sourceType: identity.sourceType,
        hitCount: 1,
        topScore: score,
        chunkIndexes: identity.chunkIndex !== undefined ? [identity.chunkIndex] : [],
      });
    }
  }

  return [...grouped.values()].sort((a, b) => b.topScore - a.topScore || b.hitCount - a.hitCount);
}

/**
 * 生成来源徽章的简短文案：如「检索 2 个来源 · 3 条」。
 *
 * 无命中时返回空串（调用方不渲染徽章）。
 */
export function formatRagBadgeLabel(docs: RagDocumentHit[]): string {
  if (!docs || docs.length === 0) return '';
  const totalHits = docs.reduce((sum, d) => sum + d.hitCount, 0);
  return `检索 ${docs.length} 个来源 · ${totalHits} 条`;
}
