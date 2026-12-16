/**
 * ragProvenance 单元测试
 *
 * 需求：对话结束后用户要看到「本次对话触发了哪些知识库检索」。
 * 本测试锁定按来源文档聚合的语义（自构造数据，不读取任何真实用户数据）。
 */
import { describe, it, expect } from 'vitest';
import {
  summarizeRagHits,
  formatRagBadgeLabel,
  RAG_SOURCE_TYPE_LABEL,
  type RagHitLike,
} from '../ragProvenance';

/** 构造一条知识库文档命中 */
function knowledgeHit(documentId: string, fileName: string, chunkIndex: number, score: number): RagHitLike {
  return {
    source: 'knowledge',
    score,
    content: `第 ${chunkIndex} 段正文`,
    metadata: {
      source: 'knowledge',
      sourceId: documentId,
      documentId,
      fileName,
      chunkIndex,
    },
  };
}

describe('summarizeRagHits 按来源文档聚合', () => {
  it('同一文档多个分块聚合为一行，hitCount 累加，topScore 取最大', () => {
    const result = summarizeRagHits([
      knowledgeHit('doc_a', '小说A.txt', 0, 0.72),
      knowledgeHit('doc_a', '小说A.txt', 3, 0.91),
      knowledgeHit('doc_a', '小说A.txt', 7, 0.55),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('小说A.txt');
    expect(result[0].sourceType).toBe('knowledge');
    expect(result[0].hitCount).toBe(3);
    expect(result[0].topScore).toBeCloseTo(0.91, 5);
    expect(result[0].chunkIndexes).toEqual([0, 3, 7]);
  });

  it('多本文档按 topScore 降序排列', () => {
    const result = summarizeRagHits([
      knowledgeHit('doc_a', '小说A.txt', 0, 0.4),
      knowledgeHit('doc_b', '小说B.txt', 0, 0.9),
      knowledgeHit('doc_c', '小说C.txt', 0, 0.6),
    ]);

    expect(result.map(r => r.name)).toEqual(['小说B.txt', '小说C.txt', '小说A.txt']);
  });

  it('不同文档即使文件名相同也分开统计（以 documentId 为聚合键）', () => {
    const result = summarizeRagHits([
      knowledgeHit('doc_a', '同名.txt', 0, 0.8),
      knowledgeHit('doc_b', '同名.txt', 0, 0.7),
    ]);

    expect(result).toHaveLength(2);
    expect(result.every(r => r.name === '同名.txt')).toBe(true);
  });

  it('世界书条目以 entryUid 聚合，展示条目名', () => {
    const result = summarizeRagHits([
      {
        source: 'worldbook',
        score: 0.8,
        metadata: { source: 'worldbook', entryUid: 12, entryName: '王都设定', sourceId: 'world/设定集.json' },
      },
      {
        source: 'worldbook_keyword',
        score: 0.9,
        metadata: { source: 'worldbook', entryUid: 12, entryName: '王都设定', entryComment: '首都' },
      },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('王都设定');
    expect(result[0].sourceType).toBe('worldbook');
    expect(result[0].hitCount).toBe(2);
    expect(result[0].topScore).toBeCloseTo(0.9, 5);
  });

  it('知识库与世界书混合时按来源类型分别聚合', () => {
    const result = summarizeRagHits([
      knowledgeHit('doc_a', '小说A.txt', 0, 0.6),
      { source: 'worldbook', score: 0.95, metadata: { source: 'worldbook', entryUid: 1, entryName: '世界观' } },
      { source: 'memory', score: 0.5, metadata: { source: 'memory', sourceId: 'mem_123' } },
    ]);

    expect(result).toHaveLength(3);
    expect(result[0].sourceType).toBe('worldbook');
    expect(result[1].sourceType).toBe('knowledge');
    expect(result[2].sourceType).toBe('memory');
  });

  it('chunkIndexes 最多保留 5 个且去重', () => {
    const hits = Array.from({ length: 8 }, (_, i) => knowledgeHit('doc_a', '长篇小说.txt', i, 0.5));
    hits.push(knowledgeHit('doc_a', '长篇小说.txt', 0, 0.5)); // 重复分块 0

    const result = summarizeRagHits(hits);

    expect(result[0].hitCount).toBe(9);
    expect(result[0].chunkIndexes).toHaveLength(5);
    expect(result[0].chunkIndexes).toEqual([0, 1, 2, 3, 4]);
  });

  it('空输入 / null / undefined 返回空数组', () => {
    expect(summarizeRagHits([])).toEqual([]);
    expect(summarizeRagHits(null)).toEqual([]);
    expect(summarizeRagHits(undefined)).toEqual([]);
  });

  it('缺少 metadata 的命中回退为 unknown 来源，不抛错', () => {
    const result = summarizeRagHits([{ source: 'something', score: 0.3 }]);
    expect(result).toHaveLength(1);
    expect(result[0].sourceType).toBe('something');
    expect(result[0].topScore).toBeCloseTo(0.3, 5);
  });

  it('score 缺失或非法时按 0 处理（不产生 NaN）', () => {
    const result = summarizeRagHits([
      { source: 'knowledge', metadata: { documentId: 'doc_x', fileName: 'x.txt' } },
      { source: 'knowledge', metadata: { documentId: 'doc_x', fileName: 'x.txt' }, score: Number.NaN },
    ]);

    expect(result[0].topScore).toBe(0);
    expect(Number.isNaN(result[0].topScore)).toBe(false);
  });
});

describe('formatRagBadgeLabel 徽章文案', () => {
  it('多个来源多命中：显示来源数与总条数', () => {
    const docs = summarizeRagHits([
      knowledgeHit('doc_a', 'A.txt', 0, 0.8),
      knowledgeHit('doc_a', 'A.txt', 1, 0.7),
      knowledgeHit('doc_b', 'B.txt', 0, 0.6),
    ]);

    expect(formatRagBadgeLabel(docs)).toBe('检索 2 个来源 · 3 条');
  });

  it('无命中返回空串（调用方不渲染徽章）', () => {
    expect(formatRagBadgeLabel([])).toBe('');
  });
});

describe('RAG_SOURCE_TYPE_LABEL 来源标签', () => {
  it('覆盖知识库、世界书、对话记忆三类主要来源', () => {
    expect(RAG_SOURCE_TYPE_LABEL.knowledge).toBe('知识库');
    expect(RAG_SOURCE_TYPE_LABEL.worldbook).toBe('世界书');
    expect(RAG_SOURCE_TYPE_LABEL.memory).toBe('对话记忆');
  });
});
