/**
 * 角色记忆设置读写（Spec: improve-mobile-chat-memory-parity）。
 *
 * 记忆表格已下线：只支持 'narrative' | 'off'。
 * 桌面端把「记忆模式 / 自动记录 / 写入档位 / 摘要间隔」保存在角色卡同目录的
 * 同名 `.json`（characterConfig:save，路径规则见 characterHandlers.getConfigFilePath）。
 * 移动端是瘦客户端，记忆设置必须以 PC 这份文件为唯一真源，不能另存一份。
 */

import fs from 'fs/promises';
import path from 'path';

export type MemoryMode = 'narrative' | 'off';
export type MemoryWriteLevel = 'lite' | 'structured';

export interface CharacterMemorySettings {
  memoryMode?: MemoryMode;
  /** 自动记录（叙事模式下每轮让模型输出 <memoryEdit>） */
  memoryTableAutoOrganize?: boolean;
  memoryWriteLevel?: MemoryWriteLevel;
  memoryCompactEveryTurns?: number;
}

const MEMORY_MODES: ReadonlySet<string> = new Set(['narrative', 'off']);
const MEMORY_WRITE_LEVELS: ReadonlySet<string> = new Set(['lite', 'structured']);

/** 角色卡路径 → 角色配置文件路径（与桌面端规则一致：同目录同名 .json） */
export function characterConfigPathOf(cardFilePath: string): string {
  const ext = path.extname(cardFilePath);
  if (!ext) return `${cardFilePath}.json`;
  return `${cardFilePath.slice(0, -ext.length)}.json`;
}

function isMemoryMode(value: unknown): value is MemoryMode {
  return typeof value === 'string' && MEMORY_MODES.has(value);
}

function isMemoryWriteLevel(value: unknown): value is MemoryWriteLevel {
  return typeof value === 'string' && MEMORY_WRITE_LEVELS.has(value);
}

/**
 * 读取角色配置文件中的记忆设置。
 * 文件不存在/损坏/路径非绝对路径时返回空对象（调用方回落 LAN 配置或默认值）。
 * 仅接受 narrative / off 两种取值，其余值忽略。
 */
export async function readCharacterMemorySettings(cardFilePath: string): Promise<CharacterMemorySettings> {
  if (!path.isAbsolute(cardFilePath)) return {};
  try {
    const raw = await fs.readFile(characterConfigPathOf(cardFilePath), 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    const out: CharacterMemorySettings = {};
    if (isMemoryMode(parsed.memoryMode)) out.memoryMode = parsed.memoryMode;
    if (typeof parsed.memoryTableAutoOrganize === 'boolean') {
      out.memoryTableAutoOrganize = parsed.memoryTableAutoOrganize;
    }
    if (isMemoryWriteLevel(parsed.memoryWriteLevel)) out.memoryWriteLevel = parsed.memoryWriteLevel;

    const everyTurns = Number(parsed.memoryCompactEveryTurns);
    if (Number.isInteger(everyTurns) && everyTurns >= 2 && everyTurns <= 50) {
      out.memoryCompactEveryTurns = everyTurns;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * 写回角色配置文件的记忆设置（读-改-写，保留其余字段；原子替换）。
 */
export async function writeCharacterMemorySettings(
  cardFilePath: string,
  patch: Partial<CharacterMemorySettings>
): Promise<void> {
  if (!path.isAbsolute(cardFilePath)) return;

  const file = characterConfigPathOf(cardFilePath);
  let current: Record<string, unknown> = {};
  try {
    const raw = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      current = parsed as Record<string, unknown>;
    }
  } catch {
    /* 文件不存在/损坏：以空配置为基底新建 */
  }

  const next: Record<string, unknown> = { ...current };
  if (patch.memoryMode !== undefined) {
    next.memoryMode = patch.memoryMode;
  }
  if (patch.memoryTableAutoOrganize !== undefined) {
    next.memoryTableAutoOrganize = patch.memoryTableAutoOrganize;
  }
  if (patch.memoryWriteLevel !== undefined) {
    next.memoryWriteLevel = patch.memoryWriteLevel;
  }
  if (patch.memoryCompactEveryTurns !== undefined) {
    next.memoryCompactEveryTurns = patch.memoryCompactEveryTurns;
  }

  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
  await fs.rename(tmp, file);
}

/** 解析有效记忆模式：显式 narrative 才启用，其余一律视为关闭 */
export function resolveMemoryMode(config: { memoryMode?: MemoryMode }): MemoryMode {
  return config.memoryMode === 'narrative' ? 'narrative' : 'off';
}

/**
 * 卷回/重新生成时叙事记忆的截断轮次（与桌面端一致）：
 * 「剩余 user 消息数 + 1」，保留开场事件（cutoffTurn<=0 在 store 内为无操作）。
 */
export function computeNarrativeCutoffTurn(
  messages: Array<{ role?: string }>,
  removedIndex: number
): number {
  const safeIndex = Math.max(0, Math.min(removedIndex, messages.length));
  return messages.slice(0, safeIndex).filter(m => m?.role === 'user').length + 1;
}
