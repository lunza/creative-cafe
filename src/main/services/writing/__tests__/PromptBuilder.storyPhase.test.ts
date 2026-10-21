/**
 * PromptBuilder 剧情阶段约束注入集成测试。
 *
 * 验证目标（Spec: optimize-dialogue-state-system-and-coordination / Task 11.2/11.4）：
 * 1. buildContentPrompt / buildShardContentPrompt 传入 storyArc + 章节位置 → 注入阶段约束
 * 2. 非高潮阶段（铺垫/发展/收尾）注入"禁用"极端词清单
 * 3. 高潮阶段注入"至多 N 次"克制约束
 * 4. storyArc 缺失 → 不注入阶段约束（不阻断生成）
 */

import { describe, it, expect } from 'vitest';
import { promptBuilder } from '../PromptBuilder';
import type { ShardOutline } from '../../../../shared/types/writing.types';

const ARC = {
  beginning: '主角登场',
  development: '冲突升级',
  climax: '核心对决',
  resolution: '结局收束',
};

const CHAPTER_INFO = {
  index: 13, // 第 14 章（0 起，pos 0.65）→ 20 章全书的高潮阶段
  title: '第十四章：风暴之眼',
  outline: '主角与反派展开正面对决。',
  characters: ['主角', '反派'],
  scenes: ['废墟之巅'],
};

const BASE_PARAMS = { targetWordCount: 3000, style: '严肃', perspective: '第三人称' };

describe('buildContentPrompt 阶段约束注入', () => {
  it('高潮章节：注入"当前章节剧情阶段：高潮阶段" + 克制约束', () => {
    const p = promptBuilder.buildContentPrompt(
      CHAPTER_INFO,
      { resourceContext: '', recentChapters: '', chapterSummaries: '', longTermContext: '', continuityConstraints: '' },
      { ...BASE_PARAMS, storyArc: ARC, chapterIndexForPhase: 13, totalChaptersForPhase: 20 }
    );
    expect(p).toContain('当前章节剧情阶段：高潮阶段');
    expect(p).toContain('至多 2 次');
  });

  it('铺垫章节：注入"禁用"极端词清单', () => {
    const p = promptBuilder.buildContentPrompt(
      { ...CHAPTER_INFO, index: 0 },
      { resourceContext: '', recentChapters: '', chapterSummaries: '', longTermContext: '', continuityConstraints: '' },
      { ...BASE_PARAMS, storyArc: ARC, chapterIndexForPhase: 0, totalChaptersForPhase: 20 }
    );
    expect(p).toContain('当前章节剧情阶段：铺垫阶段');
    expect(p).toContain('禁用');
    expect(p).toContain('最终');
    expect(p).toContain('绝望');
  });

  it('storyArc 缺失：不注入阶段约束段落', () => {
    const p = promptBuilder.buildContentPrompt(
      CHAPTER_INFO,
      { resourceContext: '', recentChapters: '', chapterSummaries: '', longTermContext: '', continuityConstraints: '' },
      BASE_PARAMS
    );
    expect(p).not.toContain('当前章节剧情阶段');
    expect(p).not.toContain('禁用');
  });
});

describe('buildShardContentPrompt 阶段约束注入', () => {
  const SHARD_OUTLINE: ShardOutline = {
    index: 0,
    title: '分片1：对决开端',
    summary: '双方交锋，主角占据上风。',
    targetWordCount: 1500,
  };

  it('高潮章节分片：注入阶段约束', () => {
    const p = promptBuilder.buildShardContentPrompt(
      SHARD_OUTLINE,
      0,
      2,
      '',
      CHAPTER_INFO,
      { ...BASE_PARAMS, storyArc: ARC, chapterIndexForPhase: 13, totalChaptersForPhase: 20 },
      { resourceContext: '' }
    );
    expect(p).toContain('当前章节剧情阶段：高潮阶段');
    expect(p).toContain('至多 2 次');
  });

  it('铺垫章节分片：注入禁极端词约束', () => {
    const p = promptBuilder.buildShardContentPrompt(
      SHARD_OUTLINE,
      0,
      2,
      '',
      { ...CHAPTER_INFO, index: 0 },
      { ...BASE_PARAMS, storyArc: ARC, chapterIndexForPhase: 0, totalChaptersForPhase: 20 },
      { resourceContext: '' }
    );
    expect(p).toContain('当前章节剧情阶段：铺垫阶段');
    expect(p).toContain('禁用');
  });

  it('storyArc 缺失：不注入阶段约束', () => {
    const p = promptBuilder.buildShardContentPrompt(
      SHARD_OUTLINE,
      0,
      2,
      '',
      CHAPTER_INFO,
      BASE_PARAMS,
      { resourceContext: '' }
    );
    expect(p).not.toContain('当前章节剧情阶段');
  });
});
