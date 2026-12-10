import { describe, it, expect } from 'vitest';
import { selectNextSpeaker, extractMentionedRoleIds } from '../speakerSelector';
import { makeSession } from './fixtures';
import type { GroupChatMessage } from '../../../../../../shared/types/groupChat.types';

function msg(speakerId: string, speakerName: string, content: string, role: 'user' | 'assistant' = 'assistant'): GroupChatMessage {
  return { id: `m-${Date.now()}-${Math.random()}`, role, speakerId, speakerName, content, timestamp: 1 };
}

describe('speakerSelector', () => {
  it('用户 @ 某角色时由其优先承接', () => {
    const session = makeSession();
    const selection = selectNextSpeaker({
      roles: session.cast,
      messages: [msg('user', 'User', '@乙 你怎么看？', 'user')],
      lastSpeakerId: 'user',
      avoidSameSpeakerTwice: true,
    });
    expect(selection?.roleId).toBe('role-b');
    expect(selection?.reason).toBe('mention');
  });

  it('上一条角色消息点名他人时，被点名者承接', () => {
    const session = makeSession();
    const selection = selectNextSpeaker({
      roles: session.cast,
      messages: [msg('role-a', '甲', '丙，你说呢？')],
      lastSpeakerId: 'role-a',
      avoidSameSpeakerTwice: true,
    });
    expect(selection?.roleId).toBe('role-c');
  });

  it('无点名时按大纲首选角色', () => {
    const session = makeSession();
    const selection = selectNextSpeaker({
      roles: session.cast,
      messages: [msg('role-a', '甲', '……')],
      lastSpeakerId: 'role-a',
      avoidSameSpeakerTwice: true,
      outlineNode: {
        id: 'n1',
        title: '节点',
        goal: '目标',
        keyEvents: [],
        branchOptions: [],
        preferredSpeakerIds: ['role-b'],
        status: 'active',
      },
    });
    expect(selection?.roleId).toBe('role-b');
    expect(selection?.reason).toBe('outline');
  });

  it('无点名无大纲时选择最久未发言的角色', () => {
    const session = makeSession();
    const messages = [
      msg('role-a', '甲', '第一句'),
      msg('role-b', '乙', '第二句'),
      msg('role-a', '甲', '第三句'),
    ];
    const selection = selectNextSpeaker({
      roles: session.cast,
      messages,
      lastSpeakerId: 'role-a',
      avoidSameSpeakerTwice: true,
    });
    expect(selection?.roleId).toBe('role-c');
  });

  it('avoidSameSpeakerTwice 时排除上一轮发言者', () => {
    const session = makeSession();
    const messages = [msg('role-a', '甲', '第一句'), msg('role-b', '乙', '第二句')];
    const selection = selectNextSpeaker({
      roles: session.cast,
      messages,
      lastSpeakerId: 'role-b',
      avoidSameSpeakerTwice: true,
    });
    expect(selection?.roleId).not.toBe('role-b');
  });

  it('忽略已禁用的席位', () => {
    const session = makeSession();
    session.cast[1].enabled = false;
    const selection = selectNextSpeaker({
      roles: session.cast,
      messages: [],
      avoidSameSpeakerTwice: false,
    });
    expect(selection?.roleId).toBe('role-a');
  });

  it('点名解析排除发言者自身', () => {
    const session = makeSession();
    const ids = extractMentionedRoleIds('甲和乙都在', session.cast, 'role-a');
    expect(ids).toEqual(['role-b']);
  });
});
