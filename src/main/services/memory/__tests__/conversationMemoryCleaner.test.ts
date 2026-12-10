/**
 * 对话范围记忆清理单测（Spec: fix-clear-chat-does-not-clear-memory）
 *
 * 覆盖：
 *  - 清空对话时同时清理记忆表格与叙事记忆；
 *  - 单套清理失败不阻断另一套，并返回错误信息。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../chatLogService', () => ({
  chatLogService: { clearTableData: vi.fn() },
}));
vi.mock('../NarrativeMemoryStore', () => ({
  narrativeMemoryStore: { clear: vi.fn() },
}));

import { clearConversationMemory } from '../conversationMemoryCleaner';
import { chatLogService } from '../chatLogService';
import { narrativeMemoryStore } from '../NarrativeMemoryStore';

const tableClear = chatLogService.clearTableData as unknown as ReturnType<typeof vi.fn>;
const narrativeClear = narrativeMemoryStore.clear as unknown as ReturnType<typeof vi.fn>;

describe('clearConversationMemory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('同时清空记忆表格与叙事记忆，使用同一 chatId', () => {
    const result = clearConversationMemory('角色A');
    expect(tableClear).toHaveBeenCalledWith('角色A');
    expect(narrativeClear).toHaveBeenCalledWith('角色A');
    expect(result).toEqual({ tableCleared: true, narrativeCleared: true, errors: [] });
  });

  it('表格清理失败不阻断叙事记忆清理，并返回错误', () => {
    tableClear.mockImplementationOnce(() => {
      throw new Error('disk locked');
    });
    const result = clearConversationMemory('角色B');
    expect(result.tableCleared).toBe(false);
    expect(result.narrativeCleared).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('记忆表格清理失败');
    expect(result.errors[0]).toContain('disk locked');
    expect(narrativeClear).toHaveBeenCalledWith('角色B');
  });

  it('叙事记忆清理失败不阻断表格清理', () => {
    narrativeClear.mockImplementationOnce(() => {
      throw new Error('db unavailable');
    });
    const result = clearConversationMemory('角色C');
    expect(result.tableCleared).toBe(true);
    expect(result.narrativeCleared).toBe(false);
    expect(result.errors[0]).toContain('叙事记忆清理失败');
    expect(result.errors[0]).toContain('db unavailable');
  });
});
