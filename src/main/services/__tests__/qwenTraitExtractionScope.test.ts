/**
 * [2026-10-23] 回归守护：Qwen 模式的特征提取收窄契约。
 *
 * 用户实测结论：「Qwen 模式下不携带角色特征的提示词更好，
 * 因为角色卡的内容和角色卡图片的内容不一定完全一致。」
 *
 * 新规则：
 *  - 不提取角色特征（basic / head / body）—— 外观完全来自参考图
 *  - 提取角色衣物（top / bottom / underwear，裸体开关可关闭）
 *  - 提取角色饰品（accessories）
 *  - 动作 / 表情 / 背景由用户自行决定，也不提取
 *
 * 本文件守护两件事：
 *  1. 共享分类常量的语义正确（主进程与渲染层同源，防止两侧漂移）；
 *  2. 主进程的后置过滤真的会丢弃外观标签 —— 不能只靠提示词要求 LLM 听话。
 */
import { describe, it, expect } from 'vitest';
import {
  QWEN_EXTRACT_TRAIT_CATEGORY_IDS,
  QWEN_PROMPT_TRAIT_CATEGORY_IDS,
  APPEARANCE_TRAIT_CATEGORY_IDS,
  CLOTHING_TRAIT_CATEGORY_IDS,
  ACCESSORY_TRAIT_CATEGORY_IDS,
} from '../../../shared/types/characterTrait.types';

describe('[2026-10-23] Qwen 提取分类常量', () => {
  it('提取范围 = 衣物 + 饰品（不含外观）', () => {
    expect([...QWEN_EXTRACT_TRAIT_CATEGORY_IDS].sort()).toEqual(
      ['accessories', 'bottom', 'top', 'underwear'],
    );
  });

  it('提取范围绝不含外观类（basic/head/body）', () => {
    for (const id of APPEARANCE_TRAIT_CATEGORY_IDS) {
      expect(QWEN_EXTRACT_TRAIT_CATEGORY_IDS).not.toContain(id);
    }
  });

  it('提取范围不含动作/表情/背景（这些由用户决定，不由 AI 提取）', () => {
    for (const id of ['pose', 'expression', 'background']) {
      expect(QWEN_EXTRACT_TRAIT_CATEGORY_IDS).not.toContain(id);
    }
  });

  it('提示词允许分类包含衣物/饰品与用户自填项，但不含外观类', () => {
    for (const id of [...CLOTHING_TRAIT_CATEGORY_IDS, ...ACCESSORY_TRAIT_CATEGORY_IDS]) {
      expect(QWEN_PROMPT_TRAIT_CATEGORY_IDS).toContain(id);
    }
    for (const id of ['pose', 'expression', 'background']) {
      expect(QWEN_PROMPT_TRAIT_CATEGORY_IDS).toContain(id);
    }
    for (const id of APPEARANCE_TRAIT_CATEGORY_IDS) {
      expect(QWEN_PROMPT_TRAIT_CATEGORY_IDS).not.toContain(id);
    }
  });

  it('分类集合无重复项', () => {
    expect(new Set(QWEN_EXTRACT_TRAIT_CATEGORY_IDS).size).toBe(QWEN_EXTRACT_TRAIT_CATEGORY_IDS.length);
    expect(new Set(QWEN_PROMPT_TRAIT_CATEGORY_IDS).size).toBe(QWEN_PROMPT_TRAIT_CATEGORY_IDS.length);
  });
});

describe('[2026-10-23] 提取后置过滤逻辑（与主进程同一套判据）', () => {
  /**
   * 复刻主进程 `generateCharacterTraits` 的过滤：
   *   finalTraits = traits.filter(t => allowed.has(t.categoryId))
   * 这里验证判据本身，防止有人放宽常量导致外观标签回流。
   */
  const filterLikeMain = (traits: Array<{ text: string; categoryId: string }>) => {
    const allowed = new Set(QWEN_EXTRACT_TRAIT_CATEGORY_IDS);
    return traits.filter((t) => allowed.has(t.categoryId));
  };

  it('外观标签被丢弃，衣物/饰品保留', () => {
    const kept = filterLikeMain([
      { text: 'furry', categoryId: 'basic' },
      { text: 'golden_hair', categoryId: 'head' },
      { text: 'athletic', categoryId: 'body' },
      { text: 'black_dress', categoryId: 'top' },
      { text: 'glasses', categoryId: 'accessories' },
    ]);
    expect(kept.map((t) => t.text)).toEqual(['black_dress', 'glasses']);
  });

  it('动作/表情/背景被丢弃（用户自己决定，不该由 AI 污染）', () => {
    const kept = filterLikeMain([
      { text: 'standing', categoryId: 'pose' },
      { text: 'smiling', categoryId: 'expression' },
      { text: 'forest', categoryId: 'background' },
    ]);
    expect(kept).toEqual([]);
  });

  it('未分类（无 categoryId 兜底值）被丢弃', () => {
    const kept = filterLikeMain([{ text: 'mystery', categoryId: 'uncategorized' }]);
    expect(kept).toEqual([]);
  });
});
