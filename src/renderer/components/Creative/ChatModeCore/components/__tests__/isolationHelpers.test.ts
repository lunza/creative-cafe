import { describe, expect, it } from 'vitest';
import {
  buildInspectableText,
  describeAuditEvent,
  type AuditEventItem,
  type RoleViewSummary,
} from '../IsolationInspector';

/** 构造角色视图摘要（默认 2 条被隔离）。 */
function roleView(visibleMessages: RoleViewSummary['visibleMessages']): RoleViewSummary {
  return {
    roleId: 'r1',
    visibleCount: visibleMessages.length,
    excludedCount: 2,
    visibleMessages,
    stateValues: {},
  };
}

/** 构造审计事件（默认为降级事件）。 */
function auditEvent(patch: Partial<AuditEventItem> & { id: string }): AuditEventItem {
  return { type: 'degraded', at: 1_700_000_000_000, ...patch };
}

describe('buildInspectableText', () => {
  it('空可见列表返回空串', () => {
    expect(buildInspectableText(roleView([]))).toBe('');
  });

  it('多条按「作者：内容」逐行拼接', () => {
    const view = roleView([
      { id: 'm1', authorName: '甲', content: '我调查书柜', visibility: 'public' },
      { id: 'm2', authorName: '法官', content: '书柜后有一道暗门', visibility: 'directed' },
    ]);

    expect(buildInspectableText(view)).toBe('甲：我调查书柜\n法官：书柜后有一道暗门');
  });

  it('保持原顺序（不做排序或去重）', () => {
    const view = roleView([
      { id: 'm3', authorName: '丙', content: '第三句', visibility: 'public' },
      { id: 'm1', authorName: '甲', content: '第一句', visibility: 'public' },
      { id: 'm2', authorName: '乙', content: '第二句', visibility: 'private' },
    ]);

    expect(buildInspectableText(view).split('\n')).toEqual([
      '丙：第三句',
      '甲：第一句',
      '乙：第二句',
    ]);
  });
});

describe('describeAuditEvent', () => {
  it('三种类型的中文描述互不相同', () => {
    const descriptions = [
      describeAuditEvent(auditEvent({ id: 'e1', type: 'leak_suspected' })),
      describeAuditEvent(auditEvent({ id: 'e2', type: 'degraded' })),
      describeAuditEvent(auditEvent({ id: 'e3', type: 'judge_attempt' })),
    ];

    expect(new Set(descriptions).size).toBe(3);
    descriptions.forEach((description) => expect(description.length).toBeGreaterThan(0));
  });

  it('有 messageId 时附带在描述中', () => {
    const description = describeAuditEvent(
      auditEvent({ id: 'e1', type: 'leak_suspected', messageId: 'm-9' }),
    );

    expect(description).toContain('m-9');
  });

  it('无 messageId 时不出现「消息」字样', () => {
    expect(describeAuditEvent(auditEvent({ id: 'e1', type: 'degraded' }))).not.toContain('消息');
  });
});
