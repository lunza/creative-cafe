import { describe, expect, it } from 'vitest';
import {
  auditLeaks,
  type AuditCandidate,
  type AuditSecret,
} from '../leakAuditor';

/** 构造一条待发布的 public 消息 */
function publicMessage(id: string, content: string): AuditCandidate {
  return { id, content, visibility: 'public' };
}

describe('auditLeaks', () => {
  it('hidden 幕后笔记的原句出现在 public 消息里时命中并进入 degradeIds', () => {
    const secrets: AuditSecret[] = [{ source: 'hidden', content: '保险柜的密码是 8848' }];
    const candidates = [publicMessage('m1', '法官低声说：保险柜的密码是 8848。')];

    const result = auditLeaks(candidates, secrets);

    expect(result.degradeIds).toEqual(['m1']);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({ messageId: 'm1', source: 'hidden' });
    // 片段必须是秘密原文的一部分，供法官日志追溯
    expect(secrets[0].content).toContain(result.events[0].fragment);
  });

  it('秘密与 public 消息无交集时返回空结果', () => {
    const secrets: AuditSecret[] = [{ source: 'hidden', content: '地窖里藏着失踪的商人' }];
    const candidates = [publicMessage('m1', '清晨的集市很热闹，没有人提起昨晚的大雨')];

    expect(auditLeaks(candidates, secrets)).toEqual({ events: [], degradeIds: [] });
  });

  it('directed / private 来源同样能命中', () => {
    const secrets: AuditSecret[] = [
      { source: 'directed', content: '钟楼的暗门在雕像后面' },
      { source: 'private', content: '我其实是被通缉的盗贼' },
    ];
    const candidates = [
      publicMessage('m2', '他告诉我们钟楼的暗门在雕像后面很安全'),
      publicMessage('m3', '公告板上写着我其实是被通缉的盗贼'),
    ];

    const result = auditLeaks(candidates, secrets);

    expect(result.degradeIds).toEqual(['m2', 'm3']);
    expect(result.events.map((event) => [event.messageId, event.source])).toEqual([
      ['m2', 'directed'],
      ['m3', 'private'],
    ]);
  });

  it('已固化的已知局限：同义改写不命中', () => {
    // 语义完全一致：钥匙 → 开锁的东西、花盆 → 陶土盆
    const secrets: AuditSecret[] = [{ source: 'hidden', content: '钥匙藏在花盆底下' }];
    const candidates = [publicMessage('m1', '开锁的物件埋在陶土盆中')];

    expect(auditLeaks(candidates, secrets)).toEqual({ events: [], degradeIds: [] });
  });

  it('短于 minFragmentLength 的秘密片段不参与比对', () => {
    const secrets: AuditSecret[] = [{ source: 'hidden', content: '钥匙' }];
    const candidates = [publicMessage('m1', '他手里拿着钥匙')];
    expect(auditLeaks(candidates, secrets)).toEqual({ events: [], degradeIds: [] });

    // 默认 4 能命中，显式抬高到 8 后 6 字秘密被丢弃
    const longer: AuditSecret[] = [{ source: 'hidden', content: '暗号是紫罗兰' }];
    const hit = [publicMessage('m2', '今晚的暗号是紫罗兰')];
    expect(auditLeaks(hit, longer).degradeIds).toEqual(['m2']);
    expect(auditLeaks(hit, longer, { minFragmentLength: 8 })).toEqual({
      events: [],
      degradeIds: [],
    });
  });

  it('judge / private / directed 候选消息不被审计', () => {
    const secrets: AuditSecret[] = [{ source: 'hidden', content: '保险柜的密码是 8848' }];
    const candidates: AuditCandidate[] = [
      { id: 'c-judge', content: '保险柜的密码是 8848', visibility: 'judge' },
      { id: 'c-private', content: '保险柜的密码是 8848', visibility: 'private' },
      { id: 'c-directed', content: '保险柜的密码是 8848', visibility: 'directed' },
    ];

    expect(auditLeaks(candidates, secrets)).toEqual({ events: [], degradeIds: [] });
  });

  it('同一消息命中多来源时每个来源各记一条事件，degradeIds 只出现一次', () => {
    const secrets: AuditSecret[] = [
      { source: 'hidden', content: '保险柜的密码是 8848' },
      { source: 'directed', content: '钟楼的暗门在雕像后面' },
      { source: 'private', content: '我其实是被通缉的盗贼' },
    ];
    const candidates = [
      publicMessage(
        'm9',
        '他大声说：保险柜的密码是 8848，钟楼的暗门在雕像后面，我其实是被通缉的盗贼。'
      ),
    ];

    const result = auditLeaks(candidates, secrets);

    expect(result.degradeIds).toEqual(['m9']);
    expect(result.events).toHaveLength(3);
    expect(result.events.every((event) => event.messageId === 'm9')).toBe(true);
    expect(result.events.map((event) => event.source).sort()).toEqual([
      'directed',
      'hidden',
      'private',
    ]);
  });

  it('200 条消息 × 20 条秘密的单轮耗时 < 200ms', () => {
    const pool = '甲乙丙丁戊己庚辛壬癸春夏秋冬东南西北金木水火土风雷山泽雨雪';
    const fill = (seed: number, length: number): string => {
      let text = '';
      for (let i = 0; i < length; i += 1) {
        text += pool[(seed * 13 + i * 7) % pool.length];
      }
      return text;
    };
    const sources: AuditSecret['source'][] = ['hidden', 'directed', 'private'];

    const secrets: AuditSecret[] = Array.from({ length: 20 }, (_item, i) => ({
      source: sources[i % sources.length],
      content: fill(i + 1, 120),
    }));
    const candidates: AuditCandidate[] = Array.from({ length: 200 }, (_item, i) =>
      publicMessage(`perf-${i}`, fill(i + 100, 120))
    );

    const startedAt = performance.now();
    const result = auditLeaks(candidates, secrets);
    const elapsed = performance.now() - startedAt;

    expect(Array.isArray(result.degradeIds)).toBe(true);
    expect(elapsed).toBeLessThan(200);
  });

  // checklist 五3 硬指标：单轮泄漏审计 ≤ 50ms（不得放宽阈值）
  it('checklist 五3：≈300 条消息 / 隐藏片段 2000 字 / 公开内容 60000 字的单轮审计 < 50ms', () => {
    const pool = '甲乙丙丁戊己庚辛壬癸春夏秋冬东南西北金木水火土风雷山泽雨雪云雾霜露';
    const fill = (seed: number, length: number): string => {
      let text = '';
      for (let i = 0; i < length; i += 1) {
        text += pool[(seed * 17 + i * 5) % pool.length];
      }
      return text;
    };
    const sources: AuditSecret['source'][] = ['hidden', 'directed', 'private'];

    // 隐藏片段总长 ≈2000 字（10 条 × 200 字），覆盖 hidden / directed / private 三种来源
    const secrets: AuditSecret[] = Array.from({ length: 10 }, (_item, i) => ({
      source: sources[i % sources.length],
      content: fill(i + 1, 200),
    }));
    // 公开内容总长 ≈60000 字（300 条 × 200 字）
    const candidates: AuditCandidate[] = Array.from({ length: 300 }, (_item, i) =>
      publicMessage(`leak-perf-${i}`, fill(i + 1000, 200))
    );

    const startedAt = performance.now();
    const result = auditLeaks(candidates, secrets);
    const elapsed = performance.now() - startedAt;

    expect(Array.isArray(result.degradeIds)).toBe(true);
    expect(secrets.reduce((total, item) => total + item.content.length, 0)).toBe(2000);
    expect(candidates.reduce((total, item) => total + item.content.length, 0)).toBe(60000);
    expect(elapsed).toBeLessThan(50);
  });
});
