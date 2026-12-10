import { describe, it, expect } from 'vitest';
import { getActiveOutlineNode, advanceOutline, summarizeOutline } from '../outlineDirector';
import { shouldGenerateImage, buildGroupImagePrompt } from '../imageTrigger';
import { makeSession } from './fixtures';
import {
  createDefaultGroupChatImageConfig,
  type GroupOutlineNode,
} from '../../../../../../shared/types/groupChat.types';

function node(id: string, status: GroupOutlineNode['status']): GroupOutlineNode {
  return {
    id,
    title: `节点-${id}`,
    goal: '目标',
    keyEvents: [],
    branchOptions: [],
    preferredSpeakerIds: [],
    status,
  };
}

describe('outlineDirector', () => {
  it('禁用大纲时不返回焦点节点', () => {
    const session = makeSession();
    session.outline = { enabled: false, nodes: [node('n1', 'active')], autoAdvance: true, updatedAt: 1 };
    expect(getActiveOutlineNode(session.outline)).toBeNull();
  });

  it('取 currentNodeId 对应的节点，完成后回退到 active', () => {
    const outline = {
      enabled: true,
      nodes: [node('n1', 'done'), node('n2', 'active')],
      currentNodeId: 'n1',
      autoAdvance: true,
      updatedAt: 1,
    };
    expect(getActiveOutlineNode(outline)?.id).toBe('n2');
  });

  it('完成当前节点后推进到下一节点', () => {
    const outline = {
      enabled: true,
      nodes: [node('n1', 'active'), node('n2', 'pending')],
      currentNodeId: 'n1',
      autoAdvance: true,
      updatedAt: 1,
    };
    const result = advanceOutline(outline, ['n1'], 2);
    expect(result.exhausted).toBe(false);
    expect(result.outline.nodes.find((item) => item.id === 'n1')?.status).toBe('done');
    expect(result.outline.nodes.find((item) => item.id === 'n2')?.status).toBe('active');
    expect(result.outline.currentNodeId).toBe('n2');
  });

  it('全部节点完成时返回 exhausted=true', () => {
    const outline = {
      enabled: true,
      nodes: [node('n1', 'active')],
      currentNodeId: 'n1',
      autoAdvance: true,
      updatedAt: 1,
    };
    const result = advanceOutline(outline, ['n1'], 2);
    expect(result.exhausted).toBe(true);
    expect(result.outline.currentNodeId).toBeUndefined();
  });

  it('禁用大纲时推进为幂等空操作', () => {
    const outline = {
      enabled: false,
      nodes: [node('n1', 'active')],
      currentNodeId: 'n1',
      autoAdvance: true,
      updatedAt: 1,
    };
    const result = advanceOutline(outline, ['n1'], 2);
    expect(result.outline).toBe(outline);
    expect(result.exhausted).toBe(false);
  });

  it('进度摘要统计完成数', () => {
    const outline = {
      enabled: true,
      nodes: [node('n1', 'done'), node('n2', 'active')],
      currentNodeId: 'n2',
      autoAdvance: true,
      updatedAt: 1,
    };
    expect(summarizeOutline(outline)).toMatchObject({ enabled: true, total: 2, done: 1, activeTitle: '节点-n2' });
  });
});

describe('imageTrigger', () => {
  it('关闭 / off / manual 均不自动生成', () => {
    const config = createDefaultGroupChatImageConfig();
    expect(shouldGenerateImage({ config, turnCount: 3, message: { content: '' } }).generate).toBe(false);

    const off = { ...config, enabled: true, trigger: 'off' as const };
    expect(shouldGenerateImage({ config: off, turnCount: 3, message: { content: '' } }).generate).toBe(false);

    const manual = { ...config, enabled: true, trigger: 'manual' as const };
    expect(shouldGenerateImage({ config: manual, turnCount: 3, message: { content: '' } }).generate).toBe(false);
  });

  it('every-n 仅在整数倍轮次触发', () => {
    const config = { ...createDefaultGroupChatImageConfig(), enabled: true, trigger: 'every-n' as const, everyN: 3 };
    expect(shouldGenerateImage({ config, turnCount: 3, message: { content: '' } }).generate).toBe(true);
    expect(shouldGenerateImage({ config, turnCount: 4, message: { content: '' } }).generate).toBe(false);
  });

  it('keyword 命中消息内容时触发', () => {
    const config = {
      ...createDefaultGroupChatImageConfig(),
      enabled: true,
      trigger: 'keyword' as const,
      keywords: ['月光', '雨'],
    };
    expect(shouldGenerateImage({ config, turnCount: 1, message: { content: '窗外的雨更大了' } }).generate).toBe(true);
    expect(shouldGenerateImage({ config, turnCount: 1, message: { content: '我们继续' } }).generate).toBe(false);
  });

  it('组装提示词包含场景、角色与风格补充', () => {
    const session = makeSession();
    session.config.image = {
      ...createDefaultGroupChatImageConfig(),
      enabled: true,
      stylePrompt: 'cinematic lighting',
      width: 832,
      height: 1216,
    };
    const result = buildGroupImagePrompt({
      role: session.cast[0],
      message: { content: '她推开门，雨水打湿了肩膀' },
      config: session.config,
    });

    expect(result.prompt).toContain('雨夜的咖啡馆');
    expect(result.prompt).toContain('cinematic lighting');
    expect(result.prompt).toContain('甲');
    expect(result.width).toBe(832);
    expect(result.height).toBe(1216);
    expect(result.negativePrompt).toContain('lowres');
  });
});
