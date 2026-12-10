import { describe, it, expect } from 'vitest';
import {
  buildGroupSystemPrompt,
  buildGroupStopSequences,
  extractOutlineProgress,
} from '../groupPromptBuilder';
import { makeSession } from './fixtures';
import type { GroupOutlineNode } from '../../../../../../shared/types/groupChat.types';

const node: GroupOutlineNode = {
  id: 'node-1',
  title: '初次相遇',
  goal: '让三位角色意识到店长失踪',
  keyEvents: ['发现柜台上的血迹（隐喻）', '有人提出报警'],
  branchOptions: [{ id: 'b1', label: '相信陌生人', hint: '与陌生人合作' }],
  preferredSpeakerIds: ['role-b'],
  status: 'active',
};

describe('groupPromptBuilder', () => {
  it('注入全局场景、目标、规则与边界', () => {
    const session = makeSession();
    const prompt = buildGroupSystemPrompt({ role: session.cast[0], session });

    expect(prompt).toContain('雨夜的咖啡馆');
    expect(prompt).toContain('找出失踪的店长');
    expect(prompt).toContain('不得使用枪械');
    expect(prompt).toContain('禁止出现血腥描写');
    expect(prompt).toContain('<group_scene>');
    expect(prompt).toContain('<global_rules>');
  });

  it('只展开当前角色的详细设定，其他角色仅公开人设', () => {
    const session = makeSession();
    const prompt = buildGroupSystemPrompt({ role: session.cast[0], session });

    expect(prompt).toContain('甲 的详细设定');
    expect(prompt).not.toContain('乙 的详细设定');
    expect(prompt).toContain('乙 的公开人设');
  });

  it('反 OOC 硬约束与只扮演自己', () => {
    const session = makeSession();
    const prompt = buildGroupSystemPrompt({ role: session.cast[0], session });

    expect(prompt).toContain('只扮演');
    expect(prompt).toContain('不得代替其他角色发言');
    expect(prompt).toContain('不得猜测或描写其他角色的内心活动');
  });

  it('启用大纲时注入节点与进度标记说明', () => {
    const session = makeSession();
    session.outline = {
      enabled: true,
      nodes: [node],
      currentNodeId: 'node-1',
      autoAdvance: true,
      updatedAt: 1,
    };
    const prompt = buildGroupSystemPrompt({ role: session.cast[0], session });

    expect(prompt).toContain('<outline_focus>');
    expect(prompt).toContain('初次相遇');
    expect(prompt).toContain('<<<OUTLINE_DONE:node-1>>>');
    expect(prompt).toContain('发现柜台上的血迹');
  });

  it('禁用大纲时不注入任何节点内容', () => {
    const session = makeSession();
    session.outline = {
      enabled: false,
      nodes: [node],
      currentNodeId: 'node-1',
      autoAdvance: true,
      updatedAt: 1,
    };
    const prompt = buildGroupSystemPrompt({ role: session.cast[0], session });

    expect(prompt).not.toContain('<outline_focus>');
    expect(prompt).not.toContain('初次相遇');
  });

  it('注入角色状态与只读记忆/知识', () => {
    const session = makeSession();
    const prompt = buildGroupSystemPrompt({
      role: session.cast[0],
      session,
      stateBehavior: '当前阶段：警惕，好感度 40',
      memory: {
        tableText: '| 好感度 | 40 |',
        knowledgeItems: [{ title: '店长档案', content: '店长姓林' }],
      },
    });

    expect(prompt).toContain('<role_state>');
    expect(prompt).toContain('好感度 40');
    expect(prompt).toContain('<reference_materials readonly>');
    expect(prompt).toContain('店长姓林');
  });

  it('停止序列排除当前角色，包含其他角色名', () => {
    const session = makeSession();
    const stops = buildGroupStopSequences(session, 'role-a');
    expect(stops.some((item) => item.includes('乙'))).toBe(true);
    expect(stops.some((item) => item.includes('丙'))).toBe(true);
    expect(stops.some((item) => item.includes('甲'))).toBe(false);
  });

  it('解析并剥离大纲进度标记', () => {
    const result = extractOutlineProgress('我明白了。<<<OUTLINE_DONE:node-1>>>');
    expect(result.doneNodeIds).toEqual(['node-1']);
    expect(result.text).toBe('我明白了。');
  });
});
