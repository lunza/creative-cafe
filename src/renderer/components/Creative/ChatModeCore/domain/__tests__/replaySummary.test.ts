import { describe, expect, it } from 'vitest';
import type { ChatSessionV3 } from '../../../../../../shared/types/chatMode.types';
import { buildReplaySummary, truncateReplayText } from '../replaySummary';
import type { ChatMessageEnvelope } from '../../../../../../shared/types/chatMode.types';

function message(
  roundIndex: number,
  kind: ChatMessageEnvelope['kind'],
  content: string,
  authorId = 'role-a'
): ChatMessageEnvelope {
  return {
    id: `${roundIndex}:${kind}:${content.slice(0, 4)}`,
    sessionId: 'gc-replay',
    roundIndex,
    phase: 'publication',
    authorId,
    kind,
    visibility: 'public',
    content,
    createdAt: 1,
  };
}

function makeSession(messages: ChatMessageEnvelope[]): ChatSessionV3 {
  return {
    schemaVersion: 3,
    id: 'gc-replay',
    title: '回放测试',
    mode: 'trpg',
    cast: [
      {
        id: 'role-a',
        characterCardId: '',
        characterCardName: 'A',
        displayName: '艾莉',
        color: '#000',
        enabled: true,
        order: 0,
        params: {},
        stateDefs: [],
        memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
        knowledgeBaseIds: [],
        kind: 'player',
      },
      {
        id: 'role-b',
        characterCardId: '',
        characterCardName: 'B',
        displayName: '鲍勃',
        color: '#000',
        enabled: true,
        order: 1,
        params: {},
        stateDefs: [],
        memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
        knowledgeBaseIds: [],
        kind: 'player',
      },
      {
        id: 'judge',
        characterCardId: '',
        characterCardName: 'Judge',
        displayName: '守密人',
        color: '#f59e0b',
        enabled: true,
        order: -1,
        params: {},
        stateDefs: [],
        memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
        knowledgeBaseIds: [],
        kind: 'judge',
      },
    ],
    config: {},
    messages,
    runtime: { status: 'idle', roundIndex: 2, phase: 'ROUND_CLOSE', totalLlmCalls: 0, totalTokens: 0 },
    createdAt: 1,
    updatedAt: 2,
  };
}

describe('buildReplaySummary', () => {
  it('两轮消息产出两条摘要且轮次升序', () => {
    const session = makeSession([
      message(2, 'brief', '第二轮摘要'),
      message(1, 'brief', '第一轮摘要'),
      message(1, 'ruling', '艾莉：翻找抽屉（成功）', 'judge'),
    ]);

    const result = buildReplaySummary(session);

    expect(result.map((item) => item.roundIndex)).toEqual([1, 2]);
    expect(result[0].brief).toBe('第一轮摘要');
    expect(result[1].brief).toBe('第二轮摘要');
    expect(result[0].briefFallback).toBe(false);
  });

  it('缺失 brief 时用裁决摘要兜底', () => {
    const session = makeSession([message(1, 'ruling', '鲍勃：撬开木箱（部分成功）', 'judge')]);

    const result = buildReplaySummary(session);

    expect(result).toHaveLength(1);
    expect(result[0].briefFallback).toBe(true);
    expect(result[0].brief).toContain('撬开木箱');
    expect(result[0].rulingSummary).toContain('撬开木箱');
  });

  it('统计裁决条数与缺席角色（按本轮作者反查）', () => {
    const session = makeSession([
      message(1, 'speak', '我在门口望风', 'role-a'),
      message(1, 'speak', '我翻开账本', 'role-b'),
      message(1, 'ruling', '艾莉：望风（成功）', 'judge'),
      message(1, 'ruling', '鲍勃：撬箱（失败）', 'judge'),
    ]);

    const [roundOne] = buildReplaySummary(session);

    expect(roundOne.effectCount).toBe(2);
    expect(roundOne.absentRoles).toEqual([]);
  });

  it('本轮无消息的参与角色记为缺席，法官席位不计入', () => {
    const session = makeSession([message(1, 'speak', '只有我说话', 'role-a')]);

    const [roundOne] = buildReplaySummary(session);

    expect(roundOne.absentRoles).toEqual(['鲍勃']);
  });

  it('roundIndex = 0 的自由模式消息不产生摘要', () => {
    const session = makeSession([message(0, 'speak', '自由闲聊')]);
    expect(buildReplaySummary(session)).toEqual([]);
  });

  it('裁决摘要截断到 80 字', () => {
    const longText = '长'.repeat(200);
    const session = makeSession([message(1, 'ruling', longText, 'judge')]);

    const [roundOne] = buildReplaySummary(session);

    expect(roundOne.rulingSummary).toHaveLength(81);
    expect(roundOne.rulingSummary?.endsWith('…')).toBe(true);
  });

  it('非法输入不抛异常', () => {
    expect(buildReplaySummary({ messages: null } as unknown as ChatSessionV3)).toEqual([]);
    expect(buildReplaySummary(null as unknown as ChatSessionV3)).toEqual([]);
  });
});

describe('truncateReplayText', () => {
  it('短文本原样返回并去除首尾空白', () => {
    expect(truncateReplayText('  短文本  ')).toBe('短文本');
  });

  it('超长文本按上限截断', () => {
    expect(truncateReplayText('a'.repeat(90), 10)).toBe(`${'a'.repeat(10)}…`);
  });
});
