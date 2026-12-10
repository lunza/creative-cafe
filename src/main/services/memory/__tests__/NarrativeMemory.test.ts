/**
 * 叙事记忆三件套单测（Spec: refactor-memory-table-to-narrative-timeline / Task 1-3）
 *
 * 覆盖：
 *  - NarrativeMemoryStore：事件幂等/序号连续、事实覆盖、摘要、检索、快照恢复、清理
 *  - memoryWriteParser：lite/structured、代码块/标签/对话夹杂、中文字段名、畸形输入
 *  - memoryContextBuilder：预算裁剪、无半句截断、关键事件优先、空数据不注入
 *
 * 说明：better-sqlite3 为 Electron ABI 原生模块，纯 node vitest 无法加载，
 * 故存储层用 `forceMemory: true` 测业务逻辑；SQL 语句在应用运行时验证。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { NarrativeMemoryStore, normalizeSummary, buildDedupeKey } from '../NarrativeMemoryStore';
import { parseMemoryWritePayload, extractJsonCandidate, buildMemoryWriteInstruction } from '../memoryWriteParser';
import { renderMemoryContext, resolveMemoryBudget, MAX_MEMORY_BUDGET } from '../memoryContextBuilder';
import type { NarrativeEvent, NarrativeFact, NarrativeArc } from '../NarrativeMemoryStore';

describe('NarrativeMemoryStore', () => {
  let store: NarrativeMemoryStore;
  const chatId = 'chat1';

  beforeEach(() => {
    store = new NarrativeMemoryStore({ forceMemory: true });
  });

  it('追加事件：序号连续，重复事件被幂等去重', () => {
    const first = store.appendEvents(chatId, [
      { summary: '雨夜，莱西在仓库把钥匙交给了尼克' },
      { summary: '尼克收下钥匙后离开仓库' },
    ], 1);
    expect(first.inserted).toBe(2);
    expect(first.events.map((e) => e.seq)).toEqual([1, 2]);

    // 同一轮、仅标点/空格不同 → 归一化后同 key，应被跳过
    const dup = store.appendEvents(chatId, [
      { summary: '雨夜，莱西在仓库把钥匙交给了尼克。' },
    ], 1);
    expect(dup.inserted).toBe(0);
    expect(dup.skipped).toBe(1);

    const next = store.appendEvents(chatId, [{ summary: '第二天清晨，两人在码头碰面' }], 2);
    expect(next.events[0].seq).toBe(3);
  });

  it('写入时把摘要里的时间点持久化为 storyTime', () => {
    const res = store.appendEvents(chatId, [
      { summary: '深夜，她在厨房倒了一杯水' },
      { summary: '两人在码头碰面', storyTime: '次日清晨' },
    ], 1);
    expect(res.events[0].storyTime).toBe('深夜');
    expect(res.events[1].storyTime).toBe('次日清晨');
    expect(store.getRecentEvents(chatId)[0].storyTime).toBe('深夜');
  });

  it('压缩摘要保留时间跨度', () => {
    store.appendEvents(chatId, [
      { summary: '两人出发', storyTime: '清晨' },
      { summary: '抵达港口', storyTime: '中午' },
      { summary: '返回仓库', storyTime: '深夜' },
    ], 1);
    const arc = store.compactOldest(chatId, 3);
    expect(arc).not.toBeNull();
    expect(arc!.summary).toContain('（时间：清晨→深夜）');
  });

  it('事实按 (entity, field) 覆盖，保留最新值', () => {
    store.upsertFacts(chatId, [{ entity: '莱西', field: '关系', value: '互相利用' }], 1);
    store.upsertFacts(chatId, [{ entity: '莱西', field: '关系', value: '暂时同盟' }], 5);
    const facts = store.getFacts(chatId);
    expect(facts).toHaveLength(1);
    expect(facts[0].value).toBe('暂时同盟');
    expect(facts[0].updatedTurn).toBe(5);
  });

  it('分层摘要：未摘要事件按 seq 过滤', () => {
    store.appendEvents(chatId, Array.from({ length: 6 }, (_, i) => ({ summary: `事件${i + 1}` })), 1);
    store.appendArc(chatId, 1, 1, 4, '前四件事的摘要');
    const rest = store.getUnsummarizedEvents(chatId);
    expect(rest.map((e) => e.seq)).toEqual([5, 6]);
    expect(store.stats(chatId).lastArcSeq).toBe(4);
  });

  it('检索：按参与人/关键词/轮次过滤', () => {
    store.appendEvents(chatId, [
      { summary: '莱西在仓库交出钥匙', participants: ['莱西', '尼克'], location: '仓库' },
      { summary: '两人在码头争吵', participants: ['莱西', '尼克'], location: '码头' },
      { summary: '朱迪在警局汇报', participants: ['朱迪'], location: '警局' },
    ], 1);
    expect(store.searchEvents(chatId, { entity: '朱迪' })).toHaveLength(1);
    expect(store.searchEvents(chatId, { keywords: '仓库' })).toHaveLength(1);
    expect(store.searchEvents(chatId, { fromTurn: 2, toTurn: 4 })).toHaveLength(0);
  });

  it('快照恢复：清空后按快照完整还原', () => {
    store.appendEvents(chatId, [{ summary: '甲' }, { summary: '乙' }], 1);
    store.upsertFacts(chatId, [{ entity: '甲', field: '位置', value: '仓库' }], 1);
    store.appendArc(chatId, 1, 1, 1, '摘要');

    const snap = store.snapshot(chatId);
    store.clear(chatId);
    expect(store.stats(chatId).events).toBe(0);

    store.restoreSnapshot(chatId, snap);
    expect(store.stats(chatId)).toMatchObject({ events: 2, facts: 1, arcs: 1, maxSeq: 2 });
    expect(store.getRecentEvents(chatId)[0].summary).toBe('甲');
  });

  it('摘要归一化忽略标点与空白差异', () => {
    expect(normalizeSummary('雨夜，莱西')).toBe(normalizeSummary('雨夜 莱西。'));
    expect(buildDedupeKey('chat1', 1, 'A')).not.toBe(buildDedupeKey('chat1', 2, 'A'));
  });

  it('按轮次压缩：保留最近 N 轮，只压更早事件', () => {
    for (let turn = 1; turn <= 12; turn++) {
      store.appendEvents(chatId, [
        { summary: `第${turn}轮事件A` },
        { summary: `第${turn}轮事件B` },
        { summary: `第${turn}轮事件C` },
      ], turn);
    }
    // 最近 10 轮保留 → 只压 turn<=2 的 6 条
    const arc = store.compactIfNeeded(chatId, 10, 6);
    expect(arc).not.toBeNull();
    expect(arc!.toSeq).toBe(6);
    const rest = store.getUnsummarizedEvents(chatId, 100);
    expect(rest[0].turn).toBe(3);
    expect(store.stats(chatId).lastArcSeq).toBe(6);
  });

  it('轮次不足时不压缩', () => {
    for (let turn = 1; turn <= 8; turn++) {
      store.appendEvents(chatId, [{ summary: `事件${turn}` }], turn);
    }
    expect(store.compactIfNeeded(chatId, 10, 1)).toBeNull();
    expect(store.stats(chatId).arcs).toBe(0);
  });

  it('迁移场景可无条件压缩最旧事件（compactOldest）', () => {
    store.appendEvents(chatId, Array.from({ length: 10 }, (_, i) => ({ summary: `迁移事件${i + 1}` })), 0);
    const arc = store.compactOldest(chatId, 4);
    expect(arc).not.toBeNull();
    expect(arc!.toSeq).toBe(4);
    expect(store.stats(chatId).lastArcSeq).toBe(4);
  });

  it('卷回：删除该轮及之后的事件，保留更早事件', () => {
    store.appendEvents(chatId, [{ summary: '第一轮：莱西进入仓库' }], 1);
    store.appendEvents(chatId, [{ summary: '第二轮：尼克出现' }], 2);
    store.appendEvents(chatId, [{ summary: '第三轮：两人离开' }], 3);

    const result = store.rollbackToTurn(chatId, 2);
    expect(result.deletedEvents).toBe(2);
    expect(store.getUnsummarizedEvents(chatId, 10).map((e) => e.turn)).toEqual([1]);
  });

  it('卷回：事实按历史恢复旧值，当轮新建的事实被删除', () => {
    store.upsertFacts(chatId, [{ entity: '莱西', field: '持有物', value: '仓库钥匙' }], 1);
    store.upsertFacts(chatId, [{ entity: '莱西', field: '持有物', value: '仓库钥匙（已交给尼克）' }], 2);
    store.upsertFacts(chatId, [{ entity: '尼克', field: '位置', value: '码头' }], 2);

    const result = store.rollbackToTurn(chatId, 2);
    expect(result.restoredFacts).toBe(2);
    expect(result.removedFacts).toBe(0);

    const facts = store.getFacts(chatId, 10);
    const lacy = facts.find((f) => f.entity === '莱西' && f.field === '持有物');
    expect(lacy?.value).toBe('仓库钥匙');
    expect(facts.find((f) => f.entity === '尼克')).toBeUndefined();
  });

  it('卷回：覆盖被删事件的摘要一并删除，剩余事件重新变为未摘要', () => {
    store.appendEvents(chatId, [{ summary: '第一轮事件' }], 1);
    store.appendEvents(chatId, [{ summary: '第二轮事件' }], 2);
    store.appendEvents(chatId, [{ summary: '第三轮事件' }], 3);
    store.appendArc(chatId, 1, 1, 3, '三轮摘要');

    const result = store.rollbackToTurn(chatId, 2);
    expect(result.deletedArcs).toBe(1);
    expect(store.stats(chatId).lastArcSeq).toBe(0);
    expect(store.getUnsummarizedEvents(chatId, 10).map((e) => e.turn)).toEqual([1]);
  });

  it('卷回：cutoffTurn <= 0 时不动作（保护开场事件）', () => {
    store.appendEvents(chatId, [{ summary: '开场：雨夜' }], 0);
    const result = store.rollbackToTurn(chatId, 0);
    expect(result.deletedEvents).toBe(0);
    expect(store.stats(chatId).events).toBe(1);
  });
});

describe('memoryWriteParser', () => {
  it('lite：解析代码块中的事件，忽略 facts', () => {
    const text = `好的，继续。
\`\`\`json
{"events":[{"summary":"雨夜，莱西在仓库把钥匙交给了尼克"}],"facts":[{"entity":"莱西","field":"持有物","value":"钥匙"}]}
\`\`\``;
    const r = parseMemoryWritePayload(text, 'lite');
    expect(r.ok).toBe(true);
    expect(r.events).toHaveLength(1);
    expect(r.events[0].summary).toContain('钥匙');
    expect(r.facts).toHaveLength(0);
  });

  it('lite：when 缺失时从摘要兜底推断时间点', () => {
    const r = parseMemoryWritePayload('{"events":[{"summary":"深夜，她把灯关掉了"}]}', 'lite');
    expect(r.events[0].storyTime).toBe('深夜');
  });

  it('lite：显式 when 优先于摘要推断', () => {
    const r = parseMemoryWritePayload(
      '{"events":[{"summary":"她想起早上的事","when":"深夜"}]}',
      'lite'
    );
    expect(r.events[0].storyTime).toBe('深夜');
  });

  it('structured：支持中文字段名与 who 数组', () => {
    const text = `<memoryEdit>
{"事件":[{"摘要":"两人在码头碰面","参与人":["莱西","尼克"],"地点":"码头","时间":"清晨","重要度":"关键"}],
 "事实":[{"实体":"莱西","字段":"位置","值":"码头"}]}
</memoryEdit>`;
    const r = parseMemoryWritePayload(text, 'structured');
    expect(r.events[0]).toMatchObject({
      summary: '两人在码头碰面',
      participants: ['莱西', '尼克'],
      location: '码头',
      storyTime: '清晨',
      importance: 2,
    });
    expect(r.facts[0]).toEqual({ entity: '莱西', field: '位置', value: '码头' });
  });

  it('根节点为数组时视为事件列表', () => {
    const r = parseMemoryWritePayload('[{"summary":"甲"},{"summary":"乙"}]', 'lite');
    expect(r.events.map((e) => e.summary)).toEqual(['甲', '乙']);
  });

  it('单对象 events 归一为数组', () => {
    const r = parseMemoryWritePayload('{"events":{"summary":"只有一件事"}}', 'lite');
    expect(r.events).toHaveLength(1);
  });

  it('畸形输入不产生半截数据', () => {
    const bad = [
      '没有任何 JSON',
      '{"events":[{"summary":}]}',
      '{"events":[]}',
      '{"foo":"bar"}',
      '',
    ];
    for (const text of bad) {
      const r = parseMemoryWritePayload(text, 'lite');
      expect(r.ok).toBe(false);
      expect(r.events).toHaveLength(0);
      expect(r.errors.length).toBeGreaterThan(0);
    }
  });

  it('对话正文里的普通花括号不会被误当 JSON', () => {
    const text = '她笑了笑 {这不算 JSON}，然后说："好。"';
    expect(extractJsonCandidate(text)).toBeNull();
  });

  it('缺摘要的事件被跳过，其余事件保留', () => {
    const r = parseMemoryWritePayload('{"events":[{"who":["甲"]},{"summary":"有效事件"}]}', 'lite');
    expect(r.events).toHaveLength(1);
    expect(r.events[0].summary).toBe('有效事件');
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it('写入指令不含任何数字索引协议', () => {
    for (const level of ['lite', 'structured'] as const) {
      const text = buildMemoryWriteInstruction(level);
      expect(text).toContain('<memoryEdit>');
      expect(text).toContain('when');
      expect(text).toContain('当前剧情时间');
      expect(text).not.toContain('insertRow');
      expect(text).not.toContain('updateRow');
      expect(text).not.toContain('表格索引');
    }
  });
});

describe('memoryContextBuilder', () => {
  const countTokens = (t: string) => Math.ceil(t.length / 2); // 确定性近似计数

  function makeEvent(seq: number, importance = 0): NarrativeEvent {
    return {
      seq,
      turn: seq,
      summary: `第${seq}轮发生的事件内容`,
      participants: [],
      importance,
      dedupeKey: `k${seq}`,
      createdAt: 0,
    };
  }

  it('空数据不注入', () => {
    const r = renderMemoryContext({ events: [], arcs: [], facts: [], budgetTokens: 300, countTokens });
    expect(r.text).toContain('<memory>');
    expect(r.includedEvents).toBe(0);
  });

  it('预算内保留最近事件，超出时从最旧开始丢且不截断半句', () => {
    const events = Array.from({ length: 40 }, (_, i) => makeEvent(i + 1));
    const r = renderMemoryContext({ events, arcs: [], facts: [], budgetTokens: 120, countTokens });
    expect(r.tokens).toBeLessThanOrEqual(120);
    expect(r.truncated).toBe(true);
    const lines = r.text.split('\n').filter((l) => l.startsWith('- ['));
    expect(lines.length).toBeGreaterThan(0);
    // 最新一条必须在，最旧一条应被丢弃
    expect(r.text).toContain('第40轮');
    expect(r.text).not.toContain('第1轮]');
    // 每行都以完整事件结尾，没有半句
    for (const line of lines) expect(line.endsWith('事件内容')).toBe(true);
  });

  it('关键事件即使很旧也优先保留', () => {
    const events = [makeEvent(1, 2), ...Array.from({ length: 30 }, (_, i) => makeEvent(i + 2))];
    const r = renderMemoryContext({
      events,
      arcs: [],
      facts: [],
      budgetTokens: 200,
      countTokens,
    });
    expect(r.text).toContain('第1轮发生的事件内容');
  });

  it('事实优先保留，并在预算内', () => {
    const facts: NarrativeFact[] = Array.from({ length: 10 }, (_, i) => ({
      entity: `角色${i}`,
      field: '关系',
      value: '同盟',
      updatedTurn: i,
      sourceTurn: i,
      updatedAt: i,
    }));
    const r = renderMemoryContext({ events: [makeEvent(1)], arcs: [], facts, budgetTokens: 300, countTokens });
    expect(r.includedFacts).toBeGreaterThan(0);
    expect(r.text).toContain('【当前档案】');
    expect(r.tokens).toBeLessThanOrEqual(300);
  });

  it('注入最近时间点作为当前剧情时间', () => {
    const events: NarrativeEvent[] = [
      { ...makeEvent(1), summary: '深夜，她关掉灯', storyTime: '深夜' },
      { ...makeEvent(2), summary: '两人继续聊天' },
    ];
    const r = renderMemoryContext({ events, arcs: [], facts: [], budgetTokens: 400, countTokens });
    expect(r.currentStoryTime).toBe('深夜');
    expect(r.text).toContain('【当前剧情时间】深夜');
    expect(r.text).toContain('本轮必须从这个时间点自然延续');
  });

  it('历史事件缺少 storyTime 时从摘要推断并注入', () => {
    const events: NarrativeEvent[] = [
      { ...makeEvent(1), summary: '清晨，雨停了' },
      { ...makeEvent(2), summary: '两人出门' },
    ];
    const r = renderMemoryContext({ events, arcs: [], facts: [], budgetTokens: 400, countTokens });
    expect(r.currentStoryTime).toBe('清晨');
    expect(r.text).toContain('[第1轮·清晨]');
  });

  it('完全没有时间点时给出未记录提示', () => {
    const r = renderMemoryContext({ events: [makeEvent(1)], arcs: [], facts: [], budgetTokens: 300, countTokens });
    expect(r.currentStoryTime).toBeUndefined();
    expect(r.text).toContain('【当前剧情时间】未记录');
  });

  it('最近时间点距今过远时不再当作当前时间', () => {
    const events: NarrativeEvent[] = [
      { ...makeEvent(1), summary: '清晨，雨停了' },
      ...Array.from({ length: 8 }, (_, i) => makeEvent(i + 2)),
    ];
    const r = renderMemoryContext({ events, arcs: [], facts: [], budgetTokens: 800, countTokens });
    expect(r.currentStoryTime).toBeUndefined();
    expect(r.text).toContain('最近记录：第 1 轮 清晨');
    expect(r.text).toContain('不能直接当作当前时间');
  });

  it('摘要按时间正序渲染', () => {
    const arcs: NarrativeArc[] = [
      { level: 1, fromSeq: 1, toSeq: 10, summary: '前期摘要', createdAt: 0 },
      { level: 1, fromSeq: 11, toSeq: 20, summary: '中期摘要', createdAt: 0 },
    ];
    const r = renderMemoryContext({ events: [], arcs, facts: [], budgetTokens: 500, countTokens });
    expect(r.text.indexOf('前期摘要')).toBeLessThan(r.text.indexOf('中期摘要'));
  });

  it('预算解析：4% 且收敛到 [200,1200]', () => {
    expect(resolveMemoryBudget(undefined)).toBe(900);
    expect(resolveMemoryBudget(1000)).toBe(200);
    expect(resolveMemoryBudget(10000)).toBe(400);
    expect(resolveMemoryBudget(1000000)).toBe(MAX_MEMORY_BUDGET);
  });
});
