/**
 * 生成占位文案与知识库命中提示单测（Spec: show-knowledge-hits-in-generating-label）
 *
 * 覆盖：
 *  - 有命中 → 「查询到 X 条知识库，Generating...」
 *  - 无命中/无检索 → 保持「Generating...」
 *  - reducer：命中数写入目标消息，null 清空
 */

import { describe, it, expect } from 'vitest';
import {
  buildGeneratingLabel,
  distanceFromBottom,
  shouldFollowBottom,
  shouldForceFollowOnNewMessages,
  AUTO_FOLLOW_BOTTOM_THRESHOLD,
} from '../CharacterDialogueChat.utils';
import { chatReducer, initialChatState } from '../chatReducer';
import type { ChatMessage } from '../CharacterDialogueChat.types';

describe('buildGeneratingLabel', () => {
  it('命中 X 条时显示查询结果前缀', () => {
    expect(buildGeneratingLabel(3)).toBe('查询到 3 条知识库，Generating...');
    expect(buildGeneratingLabel(1)).toBe('查询到 1 条知识库，Generating...');
  });

  it('无命中 / 未检索 / 非法值保持原文案', () => {
    expect(buildGeneratingLabel(undefined)).toBe('Generating...');
    expect(buildGeneratingLabel(null)).toBe('Generating...');
    expect(buildGeneratingLabel(0)).toBe('Generating...');
    expect(buildGeneratingLabel(-2)).toBe('Generating...');
    expect(buildGeneratingLabel(Number.NaN)).toBe('Generating...');
  });
});

describe('chatReducer SET_KNOWLEDGE_HITS', () => {
  const baseMessage: ChatMessage = {
    id: 'assistant-1',
    role: 'assistant',
    content: '',
    timestamp: 1,
    status: 'sending',
  };

  it('写入命中数到目标消息', () => {
    const state = { ...initialChatState, messages: [baseMessage] };
    const next = chatReducer(state, { type: 'SET_KNOWLEDGE_HITS', targetMessageId: 'assistant-1', count: 5 });
    expect(next.messages[0].knowledgeHits).toBe(5);
  });

  it('count=null 清空命中数（重试复用消息时复位）', () => {
    const state = { ...initialChatState, messages: [{ ...baseMessage, knowledgeHits: 5 }] };
    const next = chatReducer(state, { type: 'SET_KNOWLEDGE_HITS', targetMessageId: 'assistant-1', count: null });
    expect(next.messages[0].knowledgeHits).toBeUndefined();
  });

  it('非目标消息不受影响', () => {
    const other: ChatMessage = { ...baseMessage, id: 'assistant-2' };
    const state = { ...initialChatState, messages: [baseMessage, other] };
    const next = chatReducer(state, { type: 'SET_KNOWLEDGE_HITS', targetMessageId: 'assistant-1', count: 2 });
    expect(next.messages[1].knowledgeHits).toBeUndefined();
  });
});

/**
 * [2026-12-07] 流式跟随：用户上滑回看历史时不能被强行拉回底部。
 * 这里只测判定纯函数（DOM 滚动行为按 §七 不做视觉验证）。
 */
describe('流式自动跟随判定', () => {
  it('距底距离计算：正常值 / 超滚 / 非有限值', () => {
    expect(distanceFromBottom({ scrollTop: 100, scrollHeight: 1000, clientHeight: 400 })).toBe(500);
    // 已滚过底部（弹性滚动）时不应出现负数
    expect(distanceFromBottom({ scrollTop: 700, scrollHeight: 1000, clientHeight: 400 })).toBe(0);
    expect(distanceFromBottom({ scrollTop: NaN, scrollHeight: 1000, clientHeight: 400 })).toBe(0);
  });

  it('距底 ≤ 阈值继续跟随，超过阈值暂停', () => {
    expect(shouldFollowBottom(0)).toBe(true);
    expect(shouldFollowBottom(AUTO_FOLLOW_BOTTOM_THRESHOLD)).toBe(true);
    expect(shouldFollowBottom(AUTO_FOLLOW_BOTTOM_THRESHOLD + 1)).toBe(false);
    expect(shouldFollowBottom(1200)).toBe(false);
    // 非有限值按“继续跟随”处理，避免计算异常时停止刷新
    expect(shouldFollowBottom(Number.NaN)).toBe(true);
  });

  it('只有新增 user 消息才强制恢复跟随', () => {
    const user = { role: 'user' };
    const assistant = { role: 'assistant' };
    // 用户刚发送：消息数从 2 → 4（user + assistant 占位）
    expect(shouldForceFollowOnNewMessages(2, [assistant, assistant, user, assistant])).toBe(true);
    // 流式更新：消息数不变
    expect(shouldForceFollowOnNewMessages(4, [user, assistant, user, assistant])).toBe(false);
    // 重试替换：数量未增加
    expect(shouldForceFollowOnNewMessages(4, [user, assistant, user])).toBe(false);
    // 仅追加 assistant（历史加载补齐）不强制
    expect(shouldForceFollowOnNewMessages(1, [assistant, assistant])).toBe(false);
  });
});
