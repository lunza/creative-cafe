import { describe, it, expect, afterEach, vi } from 'vitest';
import { CharacterAdapter } from '../characterAdapter';
import type { CharacterStateDef, RuntimeState } from '../../../../../../shared/characterState/types';

/**
 * CharacterAdapter 单测。
 *
 * 覆盖：读卡成功 / 失败、loadMany 保序、状态读取的 chatId 传参、
 * apply 全合法提交、含 1 条非法整批不写、写入失败回滚、未接线报错。
 * fake 注入方式与既有测试一致：`vi.stubGlobal('window', { electronAPI })`。
 */

interface FakeElectronAPI {
  character: {
    read: (path: string) => Promise<unknown>;
    getCharacterState: (path: string) => Promise<CharacterStateDef[]>;
  };
  characterState: {
    load: (chatId: string, defs: CharacterStateDef[]) => Promise<RuntimeState>;
    save: (state: RuntimeState) => Promise<RuntimeState>;
  };
}

function makeDef(key: string, label = '好感度'): CharacterStateDef {
  return {
    key,
    label,
    defaultValue: 0,
    isBuiltin: true,
    stages: [],
    min: -100,
    max: 100,
  };
}

function stubApi(api: FakeElectronAPI): void {
  vi.stubGlobal('window', { electronAPI: api });
}

function makeApi(
  overrides: {
    character?: Partial<FakeElectronAPI['character']>;
    characterState?: Partial<FakeElectronAPI['characterState']>;
  } = {}
): FakeElectronAPI {
  return {
    character: {
      read: vi.fn(async () => null),
      getCharacterState: vi.fn(async () => []),
      ...(overrides.character ?? {}),
    },
    characterState: {
      load: vi.fn(async (chatId: string) => ({ chatId, values: {}, updatedAt: 1 })),
      save: vi.fn(async (state: RuntimeState) => state),
      ...(overrides.characterState ?? {}),
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('CharacterAdapter · 角色卡读取', () => {
  it('读取 specV3 结构并整形姓名 / 描述 / 头像 / 状态定义', async () => {
    const read = vi.fn(async () => ({
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: { name: '艾莉', description: '冷静的机械师', avatar: 'assets/elly.png' },
    }));
    const getCharacterState = vi.fn(async () => [makeDef('affinity')]);
    stubApi(makeApi({ character: { read, getCharacterState } }));

    const card = await new CharacterAdapter().load('G:/cards/elly.png');

    expect(card).toEqual({
      id: 'G:/cards/elly.png',
      name: '艾莉',
      description: '冷静的机械师',
      avatarPath: 'assets/elly.png',
      stateDefs: [{ key: 'affinity', label: '好感度', min: -100, max: 100, defaultValue: 0 }],
    });
    expect(read).toHaveBeenCalledWith('G:/cards/elly.png');
    expect(getCharacterState).toHaveBeenCalledWith('G:/cards/elly.png');
  });

  it('主进程读卡返回 null / 非对象时返回 null', async () => {
    stubApi(makeApi({ character: { read: vi.fn(async () => null) } }));
    await expect(new CharacterAdapter().load('bad.png')).resolves.toBeNull();

    stubApi(makeApi({ character: { read: vi.fn(async () => 'oops') } }));
    await expect(new CharacterAdapter().load('bad.png')).resolves.toBeNull();
  });

  it('loadMany 保持入参顺序并跳过失败条目', async () => {
    const read = vi.fn(async (path: string) =>
      path === 'b.png' ? null : { spec: 'chara_card_v3', data: { name: path.toUpperCase() } }
    );
    stubApi(makeApi({ character: { read, getCharacterState: vi.fn(async () => []) } }));

    const cards = await new CharacterAdapter().loadMany(['a.png', 'b.png', 'c.png']);

    expect(cards.map((card) => card.name)).toEqual(['A.PNG', 'C.PNG']);
  });

  it('未接线（无 window.electronAPI）时抛出「未接入」错误', async () => {
    vi.stubGlobal('window', {});
    await expect(new CharacterAdapter().load('a.png')).rejects.toThrow('未接入');
  });
});

describe('CharacterAdapter · 运行时状态读取', () => {
  it('read 以 chatId + 空定义调用 characterState.load，并返回值表', async () => {
    const load = vi.fn(async (chatId: string) => ({
      chatId,
      values: { affinity: 12 },
      updatedAt: 1,
    }));
    stubApi(makeApi({ characterState: { load, save: vi.fn(async (s: RuntimeState) => s) } }));

    const values = await new CharacterAdapter().read('group:s1:r1');

    expect(values).toEqual({ affinity: 12 });
    expect(load).toHaveBeenCalledWith('group:s1:r1', []);
  });

  it('readMany 按 roleId 保留键并逐个读取对应 chatId', async () => {
    const load = vi.fn(async (chatId: string) => ({
      chatId,
      values: { affinity: chatId === 'c1' ? 1 : 2 },
      updatedAt: 1,
    }));
    stubApi(makeApi({ characterState: { load, save: vi.fn(async (s: RuntimeState) => s) } }));

    const result = await new CharacterAdapter().readMany({ r1: 'c1', r2: 'c2' });

    expect(result).toEqual({ r1: { affinity: 1 }, r2: { affinity: 2 } });
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('CharacterAdapter · 事务化写入', () => {
  it('全部合法时按 chatId 合并后写入并返回 committed', async () => {
    const load = vi.fn(async (chatId: string) => ({
      chatId,
      values: { affinity: 10 },
      updatedAt: 1,
    }));
    const save = vi.fn(async (state: RuntimeState) => state);
    stubApi(makeApi({ characterState: { load, save } }));

    const result = await new CharacterAdapter().apply({
      effects: [
        { roleId: 'r1', key: 'affinity', delta: 5 },
        { roleId: 'r1', key: 'trust', delta: -2 },
        { roleId: 'r2', key: 'affinity', delta: 1 },
      ],
      chatIdOf: (roleId) => `chat-${roleId}`,
    });

    expect(result).toEqual({ applied: 3, rejected: [], committed: true });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0][0]).toMatchObject({
      chatId: 'chat-r1',
      values: { affinity: 15, trust: -2 },
    });
    expect(save.mock.calls[1][0]).toMatchObject({
      chatId: 'chat-r2',
      values: { affinity: 11 },
    });
  });

  it('含 1 条非法（空 key / NaN delta / chatId 不可解析）则整批不写', async () => {
    const save = vi.fn(async (state: RuntimeState) => state);
    stubApi(makeApi({ characterState: { load: vi.fn(async (chatId: string) => ({ chatId, values: {}, updatedAt: 1 })), save } }));
    const adapter = new CharacterAdapter();

    const emptyKey = await adapter.apply({
      effects: [
        { roleId: 'r1', key: '  ', delta: 1 },
        { roleId: 'r1', key: 'affinity', delta: 2 },
      ],
      chatIdOf: () => 'c1',
    });
    expect(emptyKey).toMatchObject({ applied: 0, committed: false });
    expect(emptyKey.rejected).toHaveLength(1);

    const nanDelta = await adapter.apply({
      effects: [
        { roleId: 'r1', key: 'affinity', delta: Number.NaN },
        { roleId: 'r1', key: 'affinity', delta: 2 },
      ],
      chatIdOf: () => 'c1',
    });
    expect(nanDelta).toMatchObject({ applied: 0, committed: false });
    expect(nanDelta.rejected).toHaveLength(1);

    const badChatId = await adapter.apply({
      effects: [
        { roleId: 'r1', key: 'affinity', delta: 1 },
        { roleId: 'r2', key: 'affinity', delta: 1 },
      ],
      chatIdOf: () => {
        throw new Error('无映射');
      },
    });
    expect(badChatId).toMatchObject({ applied: 0, committed: false });
    expect(badChatId.rejected).toHaveLength(2);

    expect(save).not.toHaveBeenCalled();
  });

  it('中途写入失败时回滚已写 chatId 并返回 committed=false', async () => {
    const load = vi.fn(async (chatId: string) => ({
      chatId,
      values: { affinity: 10 },
      updatedAt: 1,
    }));
    let call = 0;
    const save = vi.fn(async (state: RuntimeState) => {
      call += 1;
      if (call === 2) throw new Error('磁盘错误');
      return state;
    });
    stubApi(makeApi({ characterState: { load, save } }));

    const result = await new CharacterAdapter().apply({
      effects: [
        { roleId: 'r1', key: 'affinity', delta: 5 },
        { roleId: 'r2', key: 'affinity', delta: 5 },
      ],
      chatIdOf: (roleId) => `chat-${roleId}`,
    });

    expect(result).toMatchObject({ applied: 0, committed: false });
    expect(result.rejected).toHaveLength(2);
    // 第一次写入成功、第二次失败、第三次是还原第一次的快照
    expect(save).toHaveBeenCalledTimes(3);
    expect(save.mock.calls[2][0]).toMatchObject({ chatId: 'chat-r1', values: { affinity: 10 } });
  });
});
