import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryAdapter } from '../memoryAdapter';

/**
 * MemoryAdapter 单测。
 *
 * 覆盖：topK 夹紧到 10、按 score 降序、失败返回空数组且不抛、检索源只用
 * visibleText / query（不读会话全量消息）。
 */

describe('MemoryAdapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('topK 超过 10 时夹紧，并按 score 降序截断', async () => {
    const agentMemorySearch = vi.fn(async () => ({
      success: true,
      entries: Array.from({ length: 15 }, (_, index) => ({
        id: `m${index}`,
        type: 'lore',
        content: `内容 ${index}`,
        source: 'worldBook:test',
        score: index,
        timestamp: index,
      })),
    }));
    vi.stubGlobal('window', { electronAPI: { agentMemory: { search: agentMemorySearch } } });

    const adapter = new MemoryAdapter();
    const result = await adapter.search({
      chatId: 'chat-1',
      query: '红龙',
      topK: 50,
      visibleText: '红龙出现在山谷',
    });

    expect(agentMemorySearch).toHaveBeenCalledWith({ query: '红龙', limit: 10, sessionId: 'chat-1' });
    expect(result).toHaveLength(10);
    expect(result.map((hit) => hit.score)).toEqual([14, 13, 12, 11, 10, 9, 8, 7, 6, 5]);
  });

  it('topK 小于 1 时夹紧为 1', async () => {
    const agentMemorySearch = vi.fn(async () => ({
      success: true,
      entries: [{ id: 'm1', type: 'lore', content: '唯一命中', source: 'a', score: 0.3, timestamp: 0 }],
    }));
    vi.stubGlobal('window', { electronAPI: { agentMemory: { search: agentMemorySearch } } });

    const adapter = new MemoryAdapter();
    const result = await adapter.search({ chatId: 'chat-1', query: '红龙', topK: 0, visibleText: '' });

    expect(agentMemorySearch).toHaveBeenCalledWith({ query: '红龙', limit: 1, sessionId: 'chat-1' });
    expect(result).toHaveLength(1);
  });

  it('query 为空时退回 visibleText 作为检索源（二者都由调用方提供）', async () => {
    const agentMemorySearch = vi.fn(async () => ({ success: true, entries: [] }));
    vi.stubGlobal('window', { electronAPI: { agentMemory: { search: agentMemorySearch } } });

    const adapter = new MemoryAdapter();
    await adapter.search({ chatId: 'chat-1', query: '   ', topK: 3, visibleText: '角色只看得见这片营地' });

    expect(agentMemorySearch).toHaveBeenCalledWith({
      query: '角色只看得见这片营地',
      limit: 3,
      sessionId: 'chat-1',
    });
  });

  it('检索失败时返回空数组并 warn，不抛异常', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('window', {
      electronAPI: {
        agentMemory: {
          search: vi.fn(async () => {
            throw new Error('sqlite unavailable');
          }),
        },
      },
    });

    const adapter = new MemoryAdapter();
    await expect(
      adapter.search({ chatId: 'chat-1', query: '红龙', topK: 5, visibleText: '' })
    ).resolves.toEqual([]);
    expect(warnSpy).toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it('注入的 search 返回结果时按 score 降序且只取 topK', async () => {
    const search = vi.fn(async () => [
      { id: 'a', content: 'A', score: 0.1 },
      { id: 'b', content: 'B', score: 0.9 },
      { id: 'c', content: 'C', score: 0.5 },
    ]);

    const adapter = new MemoryAdapter({ search });
    const result = await adapter.search({ chatId: 'chat-1', query: 'q', topK: 2, visibleText: 'v' });

    expect(result.map((hit) => hit.id)).toEqual(['b', 'c']);
    expect(search).toHaveBeenCalledWith({ chatId: 'chat-1', query: 'q', topK: 2, visibleText: 'v' });
  });
});
