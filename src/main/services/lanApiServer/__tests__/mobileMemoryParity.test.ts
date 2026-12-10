/**
 * 移动端对话记忆对齐单测（Spec: improve-mobile-chat-memory-parity）
 *
 * 覆盖（全部使用测试自建的临时目录与自造数据，不读取任何用户真实角色卡/聊天记录）：
 *  - 记忆字段校验：memoryMode / 自动记录 / 写入档位 / 摘要间隔
 *  - 角色配置文件读写：保留其余字段、同步旧 memoryTableEnabled、非法值忽略
 *  - LAN 会话配置以 PC 角色配置为记忆真源，并在保存时写回 PC
 *  - 卷回截断轮次推导（剩余 user 消息数 + 1）
 *  - 叙事写入服务：事件 + 事实落库、统计返回
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import path from 'path';
import fs from 'fs/promises';

const { TMP_ROOT } = vi.hoisted(() => {
  const base = process.env.TEMP || process.env.TMP || '.';
  return { TMP_ROOT: `${base}/cc-lan-memory-${process.pid}` };
});

vi.mock('electron', () => ({
  app: { getPath: () => TMP_ROOT },
}));

import {
  characterConfigPathOf,
  computeNarrativeCutoffTurn,
  readCharacterMemorySettings,
  resolveMemoryMode,
  writeCharacterMemorySettings,
} from '../characterMemorySettings';
import { sessionConfigStore, validateAndNormalizeSessionConfig } from '../sessionConfigStore';
import { NarrativeMemoryStore } from '../../memory/NarrativeMemoryStore';
import { ingestNarrativeMemory } from '../../memory/narrativeIngest';

async function writeCardConfig(cardPath: string, config: Record<string, unknown>): Promise<void> {
  const file = characterConfigPathOf(cardPath);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(config, null, 2), 'utf8');
}

async function readCardConfig(cardPath: string): Promise<Record<string, unknown>> {
  return JSON.parse(await fs.readFile(characterConfigPathOf(cardPath), 'utf8'));
}

beforeAll(async () => {
  await fs.mkdir(TMP_ROOT, { recursive: true });
});

describe('会话配置校验：记忆模式字段', () => {
  it('合法字段全部通过', () => {
    const { issues, normalized } = validateAndNormalizeSessionConfig({
      memoryMode: 'narrative',
      memoryTableAutoOrganize: true,
      memoryWriteLevel: 'structured',
      memoryCompactEveryTurns: 8,
    });
    expect(issues).toEqual([]);
    expect(normalized).toMatchObject({
      memoryMode: 'narrative',
      memoryTableAutoOrganize: true,
      memoryWriteLevel: 'structured',
      memoryCompactEveryTurns: 8,
    });
  });

  it('非法枚举与越界间隔被拒绝', () => {
    const { issues, normalized } = validateAndNormalizeSessionConfig({
      memoryMode: 'timeline',
      memoryWriteLevel: 'full',
      memoryCompactEveryTurns: 1,
    });
    expect(normalized).toBeNull();
    expect(issues.map(i => i.field).sort()).toEqual(
      ['memoryCompactEveryTurns', 'memoryMode', 'memoryWriteLevel'].sort()
    );
  });

  it('旧表格开关缺失时按 memoryTableEnabled 回落', () => {
    expect(resolveMemoryMode({})).toBe('off');
    expect(resolveMemoryMode({ memoryTableEnabled: true })).toBe('table');
    expect(resolveMemoryMode({ memoryMode: 'narrative', memoryTableEnabled: true })).toBe('narrative');
  });
});

describe('角色配置文件读写（PC 单一真源）', () => {
  it('写入记忆字段时保留其余字段并同步旧开关', async () => {
    const cardPath = path.join(TMP_ROOT, 'characters', 'TesterA.png');
    await writeCardConfig(cardPath, {
      selectedPersonaId: 'persona-1',
      customParameters: { temperature: 0.7 },
      memoryTableEnabled: true,
    });

    await writeCharacterMemorySettings(cardPath, {
      memoryMode: 'narrative',
      memoryTableAutoOrganize: true,
      memoryWriteLevel: 'structured',
      memoryCompactEveryTurns: 6,
    });

    const raw = await readCardConfig(cardPath);
    expect(raw.selectedPersonaId).toBe('persona-1');
    expect(raw.customParameters).toEqual({ temperature: 0.7 });
    expect(raw.memoryMode).toBe('narrative');
    expect(raw.memoryTableEnabled).toBe(false);

    const settings = await readCharacterMemorySettings(cardPath);
    expect(settings).toEqual({
      memoryMode: 'narrative',
      memoryTableEnabled: false,
      memoryTableAutoOrganize: true,
      memoryWriteLevel: 'structured',
      memoryCompactEveryTurns: 6,
    });
  });

  it('非法记忆字段被忽略（不污染读取结果）', async () => {
    const cardPath = path.join(TMP_ROOT, 'characters', 'TesterB.png');
    await writeCardConfig(cardPath, {
      memoryMode: 'timeline',
      memoryCompactEveryTurns: 999,
      memoryWriteLevel: 'full',
    });
    expect(await readCharacterMemorySettings(cardPath)).toEqual({});
  });

  it('配置文件不存在时返回空对象', async () => {
    const cardPath = path.join(TMP_ROOT, 'characters', 'Missing.png');
    expect(await readCharacterMemorySettings(cardPath)).toEqual({});
  });
});

describe('LAN 会话配置与 PC 角色配置合并 / 写回', () => {
  it('load 优先采用 PC 记忆设置，save 把移动端修改写回 PC', async () => {
    const cardPath = path.join(TMP_ROOT, 'characters', 'TesterC.png');
    await writeCardConfig(cardPath, {
      memoryMode: 'narrative',
      memoryTableEnabled: false,
      memoryTableAutoOrganize: true,
      memoryWriteLevel: 'structured',
      memoryCompactEveryTurns: 5,
    });

    const loaded = await sessionConfigStore.load(cardPath);
    expect(loaded.memoryMode).toBe('narrative');
    expect(loaded.memoryTableEnabled).toBe(false);
    expect(loaded.memoryTableAutoOrganize).toBe(true);
    expect(loaded.memoryWriteLevel).toBe('structured');
    expect(loaded.memoryCompactEveryTurns).toBe(5);

    await sessionConfigStore.save(cardPath, {
      ...loaded,
      memoryMode: 'off',
      memoryTableAutoOrganize: false,
      memoryWriteLevel: 'lite',
      memoryCompactEveryTurns: 10,
    });

    // 写回 PC：再次 load 读到的是移动端保存后的值
    const reloaded = await sessionConfigStore.load(cardPath);
    expect(reloaded.memoryMode).toBe('off');
    expect(reloaded.memoryTableAutoOrganize).toBe(false);
    expect(reloaded.memoryWriteLevel).toBe('lite');
    expect(reloaded.memoryCompactEveryTurns).toBe(10);
    expect((await readCardConfig(cardPath)).memoryMode).toBe('off');
  });

  it('PC 配置缺失时沿用 LAN 配置默认值', async () => {
    const cardPath = path.join(TMP_ROOT, 'characters', 'TesterD.png');
    const loaded = await sessionConfigStore.load(cardPath);
    expect(loaded.memoryMode).toBeUndefined();
    expect(resolveMemoryMode(loaded)).toBe('off');
    expect(loaded.memoryTableAutoOrganize).toBe(false);
    expect(loaded.memoryWriteLevel).toBe('lite');
    expect(loaded.memoryCompactEveryTurns).toBe(10);
  });

  it('PC 只有旧表格开关时仍按表格模式（老配置不被误关）', async () => {
    const cardPath = path.join(TMP_ROOT, 'characters', 'TesterE.png');
    await writeCardConfig(cardPath, { memoryTableEnabled: true });
    const loaded = await sessionConfigStore.load(cardPath);
    expect(loaded.memoryMode).toBeUndefined();
    expect(loaded.memoryTableEnabled).toBe(true);
    expect(resolveMemoryMode(loaded)).toBe('table');
  });
});

describe('卷回截断轮次推导', () => {
  it('剩余 user 消息数 + 1', () => {
    const messages = [
      { role: 'assistant' },
      { role: 'user' },
      { role: 'assistant' },
      { role: 'user' },
      { role: 'assistant' },
    ];
    // 从 index 3（第二条 user）卷回：前面只剩 1 条 user → cutoff=2
    expect(computeNarrativeCutoffTurn(messages, 3)).toBe(2);
    // 从 index 1（第一条 user）卷回：前面 0 条 user → cutoff=1（保留开场事件）
    expect(computeNarrativeCutoffTurn(messages, 1)).toBe(1);
    // 空历史与越界索引安全
    expect(computeNarrativeCutoffTurn([], 0)).toBe(1);
    expect(computeNarrativeCutoffTurn(messages, 99)).toBe(3);
  });
});

describe('叙事写入服务（IPC 与 LAN 共用）', () => {
  it('解析载荷并写入事件 + 事实，返回统计', () => {
    const store = new NarrativeMemoryStore({ forceMemory: true });
    const result = ingestNarrativeMemory(
      'chat-test',
      2,
      JSON.stringify({
        events: [{ summary: '雨夜，莱西在仓库把钥匙交给尼克', participants: ['莱西', '尼克'] }],
        facts: [{ entity: '莱西', field: '关系', value: '暂时同盟' }],
      }),
      'structured',
      10,
      store
    );

    expect(result.success).toBe(true);
    expect(result.insertedEvents).toBe(1);
    expect(result.upsertedFacts).toBe(1);
    expect(result.stats.events).toBe(1);
    expect(result.stats.facts).toBe(1);
    expect(store.getFacts('chat-test')[0]).toMatchObject({
      entity: '莱西',
      field: '关系',
      value: '暂时同盟',
      updatedTurn: 2,
    });
  });

  it('无法解析的载荷返回失败且不写入', () => {
    const store = new NarrativeMemoryStore({ forceMemory: true });
    const result = ingestNarrativeMemory('chat-test', 1, '没有 JSON 的普通文本', 'lite', 10, store);
    expect(result.success).toBe(false);
    expect(result.stats.events).toBe(0);
  });
});
