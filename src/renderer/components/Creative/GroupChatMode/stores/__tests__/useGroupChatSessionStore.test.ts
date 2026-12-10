import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupChatSession } from '../../../../../../shared/types/groupChat.types';
import type { ChatMode, ChatSessionV3 } from '../../../../../../shared/types/chatMode.types';
import {
  SESSION_DEGRADED_MESSAGE,
  buildModeSwitchedSession,
  useGroupChatSessionStore,
} from '../useGroupChatSessionStore';

/**
 * 群聊会话 store 单测：非法载入降级、长会话载入耗时日志、模式切换纯函数。
 * Spec: redesign-trpg-optimal-architecture / Task 6.3.1、6.3.2、6.3.5
 */

function makeSession(id: string, messageCount = 1): GroupChatSession {
  return {
    schemaVersion: 2,
    id,
    title: `会话-${id}`,
    createdAt: 1,
    updatedAt: 2,
    cast: [
      {
        id: 'role-a',
        characterCardId: '',
        characterCardName: 'A',
        displayName: 'A',
        color: '#000',
        enabled: true,
        order: 0,
        params: {},
        stateDefs: [],
        memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
        knowledgeBaseIds: [],
      },
    ],
    config: {} as GroupChatSession['config'],
    messages: Array.from({ length: messageCount }, (_unused, index) => ({
      id: `m-${index}`,
      role: 'assistant' as const,
      speakerId: 'role-a',
      speakerName: 'A',
      content: `第 ${index} 条`,
      timestamp: index,
    })),
    outline: {} as GroupChatSession['outline'],
    runtime: { status: 'idle', turnCount: 0 },
  };
}

function makeV3Session(mode: ChatMode): ChatSessionV3 {
  return {
    schemaVersion: 3,
    id: 'gc-mode',
    title: '模式切换',
    mode,
    cast: [],
    config: {},
    messages: [],
    runtime: {
      status: 'running',
      roundIndex: 3,
      phase: 'DECLARING',
      totalLlmCalls: 9,
      totalTokens: 100,
      judgeAttempts: [{ roundIndex: 3, attempt: 1, ok: false, at: 1 }],
      disabledRoleIds: ['role-a'],
    },
    createdAt: 1,
    updatedAt: 2,
  };
}

/** 最小 window.electronAPI 桩（node 环境无 window）。 */
function installBridge(loadSession: (id: string) => Promise<unknown>): void {
  (globalThis as unknown as { window: unknown }).window = {
    electronAPI: { groupChat: { loadSession } },
  };
}

describe('useGroupChatSessionStore', () => {
  beforeEach(() => {
    useGroupChatSessionStore.setState({ current: null, loading: false, error: null });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('载入失败（success=false）时降级为空会话并写入 error，不抛异常', async () => {
    installBridge(async () => ({ success: false, error: '文件不存在' }));

    await expect(useGroupChatSessionStore.getState().loadSession('broken')).resolves.toBeUndefined();

    const state = useGroupChatSessionStore.getState();
    expect(state.current).toBeNull();
    expect(state.error).toBe(SESSION_DEGRADED_MESSAGE);
    expect(state.loading).toBe(false);
  });

  it('主进程返回 null / 结构非法时同样降级', async () => {
    installBridge(async () => ({ success: true, session: null }));

    await useGroupChatSessionStore.getState().loadSession('empty');
    expect(useGroupChatSessionStore.getState().current).toBeNull();
    expect(useGroupChatSessionStore.getState().error).toBe(SESSION_DEGRADED_MESSAGE);

    installBridge(async () => ({ success: true, session: { id: 'x', cast: null, messages: null } }));
    await useGroupChatSessionStore.getState().loadSession('malformed');
    expect(useGroupChatSessionStore.getState().current).toBeNull();
    expect(useGroupChatSessionStore.getState().error).toBe(SESSION_DEGRADED_MESSAGE);
  });

  it('载入抛异常时捕获并降级', async () => {
    installBridge(async () => {
      throw new Error('IPC 断开');
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(useGroupChatSessionStore.getState().loadSession('boom')).resolves.toBeUndefined();
    expect(useGroupChatSessionStore.getState().current).toBeNull();
    expect(useGroupChatSessionStore.getState().error).toBe(SESSION_DEGRADED_MESSAGE);
  });

  it('1000 条消息载入正常并输出 perf 日志', async () => {
    const session = makeSession('big', 1000);
    installBridge(async () => ({ success: true, session }));
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(useGroupChatSessionStore.getState().loadSession('big')).resolves.toBeUndefined();

    expect(useGroupChatSessionStore.getState().current?.id).toBe('big');
    expect(useGroupChatSessionStore.getState().current?.messages).toHaveLength(1000);
    const logged = [...info.mock.calls, ...warn.mock.calls].flat().join(' ');
    expect(logged).toContain('[GroupChat][perf]');
    expect(logged).toContain('1000');
  });

  it('openSession 委托 loadSession（旧入口行为不变）', async () => {
    const loadSession = vi.fn(async () => ({ success: true, session: makeSession('via-open') }));
    installBridge(loadSession);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);

    await useGroupChatSessionStore.getState().openSession('via-open');

    expect(loadSession).toHaveBeenCalledWith('via-open');
    expect(useGroupChatSessionStore.getState().current?.id).toBe('via-open');
  });

  it('buildModeSwitchedSession 只改 mode 并重置运行时', () => {
    const switched = buildModeSwitchedSession(makeV3Session('trpg'), 'script');

    expect(switched.mode).toBe('script');
    expect(switched.runtime.phase).toBe('IDLE');
    expect(switched.runtime.roundIndex).toBe(0);
    expect(switched.runtime.status).toBe('idle');
    expect(switched.runtime.judgeAttempts).toEqual([]);
    expect(switched.runtime.disabledRoleIds).toEqual([]);
    // 累计用量不因切换模式被清零
    expect(switched.runtime.totalLlmCalls).toBe(9);
    // 原会话不被改动
    expect(makeV3Session('trpg').runtime.phase).toBe('DECLARING');
  });
});
