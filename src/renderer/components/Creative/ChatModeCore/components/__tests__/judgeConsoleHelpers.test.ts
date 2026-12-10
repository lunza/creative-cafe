import { describe, expect, it } from 'vitest';
import {
  getDeclarationStatus,
  summarizePreview,
  type DeclarationCard,
  type PublishPreviewMessage,
} from '../JudgeConsole';

/** 构造申报卡片（默认为「已申报」状态）。 */
function card(patch: Partial<DeclarationCard> = {}): DeclarationCard {
  return { roleId: 'r1', roleName: '甲', content: '我调查书柜', ...patch };
}

/** 构造预览消息（默认为公开旁白）。 */
function preview(id: string, patch: Partial<PublishPreviewMessage> = {}): PublishPreviewMessage {
  return { id, authorId: 'judge', kind: 'narration', visibility: 'public', content: `内容${id}`, ...patch };
}

describe('getDeclarationStatus', () => {
  it('content 为 null（缺席）时显示「本轮未申报」', () => {
    expect(getDeclarationStatus(card({ content: null }))).toEqual({
      text: '本轮未申报',
      color: 'default',
    });
  });

  it('absent 标记优先于内容，同样显示「本轮未申报」', () => {
    expect(getDeclarationStatus(card({ absent: true, content: '迟到的申报' }))).toEqual({
      text: '本轮未申报',
      color: 'default',
    });
  });

  it('空串 / 纯空白视为「空申报」', () => {
    expect(getDeclarationStatus(card({ content: '' })).text).toBe('空申报');
    expect(getDeclarationStatus(card({ content: '   ' })).text).toBe('空申报');
  });

  it('有内容时显示「已申报」', () => {
    expect(getDeclarationStatus(card())).toEqual({ text: '已申报', color: 'green' });
  });

  it('三态文案互不相同', () => {
    const texts = [
      getDeclarationStatus(card({ content: null })).text,
      getDeclarationStatus(card({ content: '' })).text,
      getDeclarationStatus(card()).text,
    ];
    expect(new Set(texts).size).toBe(3);
  });
});

describe('summarizePreview', () => {
  it('null 时全部计数为 0', () => {
    expect(summarizePreview(null)).toEqual({
      total: 0,
      publicCount: 0,
      hiddenCount: 0,
      disabledCount: 0,
    });
  });

  it('全公开时 publicCount 等于总数、hiddenCount 为 0', () => {
    expect(summarizePreview([preview('m1'), preview('m2')])).toEqual({
      total: 2,
      publicCount: 2,
      hiddenCount: 0,
      disabledCount: 0,
    });
  });

  it('含 hidden（judge 可见）与 directed 时计入 hiddenCount', () => {
    const list = [
      preview('m1'),
      preview('m2', { kind: 'hidden', visibility: 'judge' }),
      preview('m3', { kind: 'directed', visibility: 'directed', visibleTo: ['r1'] }),
    ];

    expect(summarizePreview(list)).toEqual({
      total: 3,
      publicCount: 1,
      hiddenCount: 2,
      disabledCount: 0,
    });
  });

  it('disabled 为 true 时计入 disabledCount', () => {
    const list = [
      preview('m1', { disabled: true }),
      preview('m2'),
      preview('m3', { kind: 'ruling', disabled: true }),
    ];

    expect(summarizePreview(list)).toEqual({
      total: 3,
      publicCount: 3,
      hiddenCount: 0,
      disabledCount: 2,
    });
  });

  it('publicCount 与 hiddenCount 之和等于 total', () => {
    const list = [
      preview('m1'),
      preview('m2', { visibility: 'private' }),
      preview('m3', { visibility: 'judge' }),
    ];
    const stats = summarizePreview(list);
    expect(stats.publicCount + stats.hiddenCount).toBe(stats.total);
  });
});
