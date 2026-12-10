import { describe, it, expect, afterEach, vi } from 'vitest';
import { StorageAdapter, type GroupChatIpcApi } from '../storageAdapter';
import type { ChatSessionV3 } from '../../../../../../shared/types/chatMode.types';

/**
 * StorageAdapter 单测。
 *
 * 覆盖：load（v3 直通 / v2 走迁移器 / 迁移器缺失返回 null / 失败返回 null）、
 * save、list 映射、remove 的 IPC 参数与返回值整形，以及未接线报错。
 */

function makeV3(overrides: Partial<ChatSessionV3> = {}): ChatSessionV3 {
  return {
    schemaVersion: 3,
    id: 'gc-1',
    title: '酒馆夜谈',
    mode: 'trpg',
    cast: [],
    config: {},
    messages: [],
    runtime: { status: 'idle', roundIndex: 0, phase: 'IDLE', totalLlmCalls: 0, totalTokens: 0 },
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

function makeApi(overrides: Partial<GroupChatIpcApi> = {}): GroupChatIpcApi {
  return {
    listSessions: vi.fn(async () => ({ success: true, sessions: [] })),
    loadSession: vi.fn(async () => ({ success: false })),
    saveSession: vi.fn(async () => ({ success: true, updatedAt: 9 })),
    deleteSession: vi.fn(async () => ({ success: true })),
    ...overrides,
  };
}

function stubApi(api: GroupChatIpcApi): void {
  vi.stubGlobal('window', { electronAPI: { groupChat: api } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('StorageAdapter · load', () => {
  it('载入结果已是 v3 时原样返回，并以 sessionId 调用 loadSession', async () => {
    const session = makeV3();
    const api = makeApi({ loadSession: vi.fn(async () => ({ success: true, session })) as any });
    stubApi(api);

    const loaded = await new StorageAdapter().load('gc-1');

    expect(loaded).toBe(session);
    expect(api.loadSession).toHaveBeenCalledWith('gc-1');
  });

  it('载入 v2 会话时调用注入的 migrateV2ToV3', async () => {
    const rawV2 = { schemaVersion: 2, id: 'gc-2', title: '旧会话', cast: [], messages: [] };
    const migrated = makeV3({ id: 'gc-2', title: '旧会话', mode: 'free' });
    const api = makeApi({ loadSession: vi.fn(async () => ({ success: true, session: rawV2 })) as any });
    const migrate = vi.fn(() => migrated);
    stubApi(api);

    const loaded = await new StorageAdapter({ migrate }).load('gc-2');

    expect(loaded).toBe(migrated);
    expect(migrate).toHaveBeenCalledWith(rawV2);
  });

  it('v2 会话且未注入迁移器时返回 null 并告警', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const api = makeApi({
      loadSession: vi.fn(async () => ({ success: true, session: { schemaVersion: 2, id: 'gc-3' } })) as any,
    });
    stubApi(api);

    await expect(new StorageAdapter().load('gc-3')).resolves.toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it('载入失败 / 空 id 时返回 null', async () => {
    const api = makeApi({ loadSession: vi.fn(async () => ({ success: false, error: '不存在' })) });
    stubApi(api);

    await expect(new StorageAdapter().load('gc-x')).resolves.toBeNull();
    await expect(new StorageAdapter().load('  ')).resolves.toBeNull();
    expect(api.loadSession).toHaveBeenCalledTimes(1);
  });
});

describe('StorageAdapter · save / list / remove', () => {
  it('save 把 v3 会话原样交给 saveSession', async () => {
    const session = makeV3();
    const api = makeApi();
    stubApi(api);

    await new StorageAdapter().save(session);

    expect(api.saveSession).toHaveBeenCalledWith(session);
  });

  it('save / remove 失败时抛出主进程错误信息', async () => {
    stubApi(
      makeApi({
        saveSession: vi.fn(async () => ({ success: false, error: '磁盘已满' })),
        deleteSession: vi.fn(async () => ({ success: false, error: '会话不存在' })),
      })
    );

    await expect(new StorageAdapter().save(makeV3())).rejects.toThrow('磁盘已满');
    await expect(new StorageAdapter().remove('gc-1')).rejects.toThrow('会话不存在');
  });

  it('list 把会话摘要映射为 SessionSummaryV3', async () => {
    const api = makeApi({
      listSessions: vi.fn(async () => ({
        success: true,
        sessions: [
          {
            id: 'gc-1',
            title: '酒馆夜谈',
            createdAt: 1,
            updatedAt: 5,
            castNames: ['艾莉'],
            messageCount: 12,
            avatarDataUrls: [],
            lastMessagePreview: '艾莉: 你好',
            mode: 'trpg' as const,
            judgeName: '法官',
          },
        ],
      })),
    });
    stubApi(api);

    const list = await new StorageAdapter().list();

    expect(list).toEqual([{ id: 'gc-1', title: '酒馆夜谈', mode: 'trpg', updatedAt: 5, messageCount: 12 }]);
  });

  it('list 失败时返回空数组', async () => {
    stubApi(makeApi({ listSessions: vi.fn(async () => ({ success: false, sessions: [], error: '读目录失败' })) }));

    await expect(new StorageAdapter().list()).resolves.toEqual([]);
  });

  it('remove 以 sessionId 调用 deleteSession', async () => {
    const api = makeApi();
    stubApi(api);

    await new StorageAdapter().remove('gc-9');

    expect(api.deleteSession).toHaveBeenCalledWith('gc-9');
  });

  it('未接线（无 window.electronAPI.groupChat）时抛出「未接入」错误', async () => {
    vi.stubGlobal('window', {});
    await expect(new StorageAdapter().list()).rejects.toThrow('未接入');
  });
});
