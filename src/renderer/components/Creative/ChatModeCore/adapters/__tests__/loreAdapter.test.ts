import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LoreAdapter } from '../loreAdapter';

/**
 * LoreAdapter 单测。
 *
 * 覆盖：角色只按 visibleText 命中、法官含全量 constant、合并去重、预算裁剪。
 * 默认依赖用 `vi.stubGlobal` 注入 fake `window.electronAPI`（与既有测试一致）。
 */

const BASE_QUERY = {
  sessionId: 'session-1',
  knowledgeBaseIds: ['wb'],
  roleId: 'role-1',
};

describe('LoreAdapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('角色视图只用 visibleText 命中：文本中没有的关键词条目不返回', async () => {
    const matchKeywords = vi.fn(async (text: string) => ({
      success: true,
      count: 2,
      matches: [
        {
          entry: { uid: 1, name: '红龙', content: '红龙盘踞在洞穴深处', order: 80 },
          matchedKeys: text.includes('红龙') ? ['红龙'] : [],
          matchType: 'primary',
          matchScore: 10,
          content: '红龙盘踞在洞穴深处',
          name: '红龙',
        },
        {
          entry: { uid: 2, name: '精灵', content: '精灵女王正在沉睡', order: 99 },
          matchedKeys: text.includes('精灵') ? ['精灵'] : [],
          matchType: 'primary',
          matchScore: 10,
          content: '精灵女王正在沉睡',
          name: '精灵',
        },
      ],
    }));

    vi.stubGlobal('window', {
      electronAPI: {
        worldbook: { matchKeywords },
        embedding: { generate: vi.fn(async () => ({ success: false })) },
        vector: { search: vi.fn() },
      },
    });

    const adapter = new LoreAdapter();
    const result = await adapter.collectForRole({
      ...BASE_QUERY,
      visibleText: '我看见红龙从头顶飞过',
      tokenBudget: 1000,
    });

    expect(result.map((entry) => entry.id)).toEqual(['1']);
    expect(result[0].content).toBe('红龙盘踞在洞穴深处');
    expect(matchKeywords).toHaveBeenCalledWith('我看见红龙从头顶飞过', ['wb'], { maxResults: 50 });
  });

  it('法官视图包含全量 constant 条目，并跳过已禁用的常驻条目', async () => {
    const matchKeywords = vi.fn(async () => ({
      success: true,
      count: 1,
      matches: [
        {
          entry: { uid: 3, name: '暗门', content: '王座后有一道暗门', order: 50 },
          matchedKeys: ['暗门'],
          matchType: 'primary',
          matchScore: 10,
          content: '王座后有一道暗门',
          name: '暗门',
        },
      ],
    }));

    vi.stubGlobal('window', {
      electronAPI: {
        worldbook: { matchKeywords },
        embedding: { generate: vi.fn(async () => ({ success: false })) },
        vector: { search: vi.fn() },
        worldBook: {
          list: vi.fn(async () => [{ path: 'C:/wb/keeper.json', name: 'keeper.json' }]),
          read: vi.fn(async () => ({
            entries: {
              '10': { uid: 10, name: '王都', content: '王都常驻设定', constant: true, order: 120 },
              '11': { uid: 11, content: '已废弃常驻设定', constant: true, disable: true, order: 200 },
              '12': { uid: 12, content: '普通条目', constant: false, order: 300 },
            },
          })),
        },
      },
    });

    const adapter = new LoreAdapter();
    const result = await adapter.collectForJudge({
      sessionId: BASE_QUERY.sessionId,
      // 世界书 scope 用文件主干名匹配 `C:/wb/keeper.json`
      knowledgeBaseIds: ['keeper'],
      visibleText: '我检查王座，寻找暗门',
      tokenBudget: 1000,
    });

    expect(result.map((entry) => entry.id)).toEqual(['10', '3']);
  });

  it('关键词与向量结果按 id 合并去重，并按 priority 降序', async () => {
    const matchKeywords = vi.fn(async () => ({
      success: true,
      count: 1,
      matches: [
        {
          entry: { uid: 1, name: '红龙', content: '关键词命中的红龙', order: 10 },
          matchedKeys: ['红龙'],
          matchType: 'primary',
          matchScore: 10,
          content: '关键词命中的红龙',
          name: '红龙',
        },
      ],
    }));

    const vectorSearch = vi.fn(async () => ({
      success: true,
      results: [
        {
          id: 'wb_wb_1',
          score: 0.9,
          metadata: {
            isEntry: true,
            entryUid: '1',
            entryName: '红龙',
            entryContent: '向量命中的红龙',
            entryOrder: 10,
          },
        },
        {
          id: 'wb_wb_2',
          score: 0.8,
          metadata: {
            isEntry: true,
            entryUid: '2',
            entryName: '古城',
            entryContent: '只有向量能召回',
            entryOrder: 20,
          },
        },
        {
          id: 'wb_wb_0',
          score: 0.99,
          metadata: { isEntry: false, text: '世界书描述 chunk' },
        },
      ],
    }));

    vi.stubGlobal('window', {
      electronAPI: {
        worldbook: { matchKeywords },
        embedding: { generate: vi.fn(async () => ({ success: true, vector: [0.1, 0.2] })) },
        vector: { search: vectorSearch },
      },
    });

    const adapter = new LoreAdapter();
    const result = await adapter.collectForRole({
      ...BASE_QUERY,
      visibleText: '红龙与古城',
      tokenBudget: 1000,
    });

    // priority 20 的古城在前；uid=1 只保留一条（关键词优先，向量命中被去重）
    expect(result.map((entry) => entry.id)).toEqual(['2', '1']);
    expect(result.filter((entry) => entry.id === '1')).toHaveLength(1);
    expect(result.find((entry) => entry.id === '1')?.content).toBe('关键词命中的红龙');
    expect(vectorSearch).toHaveBeenCalledWith([0.1, 0.2], 10, { source: 'worldbook', sourceType: 'entry' }, ['wb']);
  });

  it('按 estimateTokens 裁剪预算，超预算条目被跳过', async () => {
    const search = vi.fn(async () => [
      { id: 'a', content: '汉字汉字汉字汉字', priority: 30 }, // 8 token
      { id: 'b', content: '四处', priority: 20 }, // 2 token
      { id: 'c', content: '五五五五', priority: 10 }, // 4 token
    ]);
    const constants = vi.fn(async () => []);

    const adapter = new LoreAdapter({ search, constants });
    const result = await adapter.collectForRole({
      ...BASE_QUERY,
      visibleText: '任意文本',
      tokenBudget: 11,
    });

    expect(result.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(constants).not.toHaveBeenCalled();
  });
});
