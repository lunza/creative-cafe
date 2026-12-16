/**
 * chatReducer SET_RAG_SOURCES 单元测试
 *
 * 需求：对话结束后用户要看到「本次对话触发了哪些知识库检索」。
 * reducer 负责把聚合后的溯源明细写回目标 assistant 消息；
 * 本测试锁定：写入 / 清空 / 不影响其它消息 三条语义（自构造数据）。
 */
import { describe, it, expect } from 'vitest';
import { chatReducer, initialChatState } from '../chatReducer';
import type { ChatMessage } from '../CharacterDialogueChat.types';
import type { RagDocumentHit } from '../utils/ragProvenance';

function makeMessage(id: string, role: 'user' | 'assistant'): ChatMessage {
  return { id, role, content: `内容-${id}`, timestamp: 1700000000000 };
}

const sources: RagDocumentHit[] = [
  {
    key: 'knowledge:doc_a',
    name: '小说A.txt',
    sourceType: 'knowledge',
    hitCount: 3,
    topScore: 0.91,
    chunkIndexes: [0, 3, 7],
  },
];

describe('chatReducer SET_RAG_SOURCES', () => {
  it('把溯源明细写入目标消息，其它消息不受影响', () => {
    const state = {
      ...initialChatState,
      messages: [makeMessage('u1', 'user'), makeMessage('a1', 'assistant'), makeMessage('a2', 'assistant')],
    };

    const next = chatReducer(state, { type: 'SET_RAG_SOURCES', targetMessageId: 'a1', sources });

    expect(next.messages[0].ragSources).toBeUndefined();
    expect(next.messages[1].ragSources).toEqual(sources);
    expect(next.messages[2].ragSources).toBeUndefined();
  });

  it('传 null 时清空溯源（重新生成场景复用同一条消息）', () => {
    const state = {
      ...initialChatState,
      messages: [{ ...makeMessage('a1', 'assistant'), ragSources: sources }],
    };

    const next = chatReducer(state, { type: 'SET_RAG_SOURCES', targetMessageId: 'a1', sources: null });

    expect(next.messages[0].ragSources).toBeUndefined();
  });

  it('传空数组时同样清空（本轮零命中不应残留上一轮明细）', () => {
    const state = {
      ...initialChatState,
      messages: [{ ...makeMessage('a1', 'assistant'), ragSources: sources }],
    };

    const next = chatReducer(state, { type: 'SET_RAG_SOURCES', targetMessageId: 'a1', sources: [] });

    expect(next.messages[0].ragSources).toBeUndefined();
  });

  it('目标消息不存在时状态保持不变', () => {
    const state = {
      ...initialChatState,
      messages: [makeMessage('a1', 'assistant')],
    };

    const next = chatReducer(state, { type: 'SET_RAG_SOURCES', targetMessageId: 'not-exist', sources });

    expect(next.messages).toEqual(state.messages);
  });
});
