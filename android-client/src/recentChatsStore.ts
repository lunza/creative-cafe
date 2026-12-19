/**
 * 最近会话（列表页"继续上次对话"）
 *
 * [2026-12-18] B-02 整改：
 * 原实现把最近 3 个角色的名称、头像路径与最近一条 AI 消息摘要（≤40 字）持久化到 AsyncStorage，
 * 违反「移动端本地仅存储服务器地址与主题，不得持久化任何业务数据」的硬约束。
 * 现改为：
 *  - 本地只保存最近会话的角色 ID 顺序（`@creative_cafe/recent_chat_ids_v1`，最多 3 个，无任何聊天内容）；
 *  - 名称 / 头像来自列表页已拉取的角色列表，摘要与更新时间在加载时向电脑端 LAN 接口实时获取；
 *  - 首次加载清理旧版本遗留的 `@creative_cafe/recent_chats_v1`（其中含聊天摘要）。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchRecentChatSummary } from './api/client';
import type { CharacterSummary } from './types';

export const RECENT_CHAT_IDS_KEY = '@creative_cafe/recent_chat_ids_v1';
/** 旧版本键名（含角色名 / 头像 / 聊天摘要），仅用于一次性清理 */
export const LEGACY_RECENT_CHATS_KEY = '@creative_cafe/recent_chats_v1';
const RECENT_LIMIT = 3;

/** 列表页展示用最近会话（纯内存视图模型，不落本地存储） */
export interface RecentChat {
  /** 角色卡文件 id */
  id: string;
  /** 角色名（来自 LAN 角色列表） */
  name: string;
  /** 头像 URL（相对路径，展示时再拼 baseUrl） */
  avatarUrl?: string;
  /** 最后一句摘要（≤40 字，来自 LAN 会话摘要接口） */
  summary: string;
  /** 会话最后更新时间（来自 LAN；获取失败时为 0，界面不展示时间） */
  updatedAt: number;
}

export interface LoadRecentChatsResult {
  items: RecentChat[];
  /** 因角色卡已删除而被清理的 id（供调用方联动清理阅读进度等） */
  removedIds: string[];
}

async function readIds(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_CHAT_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === 'string' && x.length > 0)
      .slice(0, RECENT_LIMIT);
  } catch {
    return [];
  }
}

async function writeIds(ids: string[]): Promise<void> {
  try {
    await AsyncStorage.setItem(RECENT_CHAT_IDS_KEY, JSON.stringify(ids.slice(0, RECENT_LIMIT)));
  } catch {
    /* 忽略持久化失败 */
  }
}

/** 清理旧版本遗留的最近会话内容（角色名 / 头像 / 聊天摘要） */
async function purgeLegacyRecentChats(): Promise<void> {
  try {
    await AsyncStorage.removeItem(LEGACY_RECENT_CHATS_KEY);
  } catch {
    /* 清理失败忽略，下次启动重试 */
  }
}

/**
 * 读取最近会话（按最近交互倒序）。
 * 角色名称 / 头像由调用方传入的角色列表提供；摘要实时向电脑端拉取，拉取失败降级为占位文案。
 */
export async function loadRecentChats(
  baseUrl: string,
  characters: CharacterSummary[]
): Promise<LoadRecentChatsResult> {
  await purgeLegacyRecentChats();
  const ids = await readIds();
  const map = new Map(characters.map(c => [c.id, c]));
  const validIds = ids.filter(id => map.has(id));
  const removedIds = ids.filter(id => !map.has(id));
  if (removedIds.length > 0) await writeIds(validIds);

  const items = await Promise.all(
    validIds.map(async (id, index) => {
      const c = map.get(id)!;
      let summary = '继续上次对话';
      let updatedAt = 0;
      try {
        const s = await fetchRecentChatSummary(baseUrl, id);
        if (s.summary) summary = s.summary;
        if (typeof s.updatedAt === 'number') updatedAt = s.updatedAt;
      } catch {
        /* 拉取失败：保留占位文案，不影响列表展示 */
      }
      return { id, name: c.name || c.fileName, avatarUrl: c.avatarUrl, summary, updatedAt, index };
    })
  );

  // 有更新时间时按时间倒序；拿不到时间的保持本地记录顺序（最近交互在前）
  items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || a.index - b.index);
  return {
    items: items.map(({ index: _index, ...rest }) => rest),
    removedIds,
  };
}

/** 写入/更新一条最近会话（仅记录角色 id），返回更新后的 id 列表 */
export async function touchRecentChat(id: string): Promise<string[]> {
  if (!id) return readIds();
  const all = await readIds();
  const next = [id, ...all.filter(x => x !== id)].slice(0, RECENT_LIMIT);
  await writeIds(next);
  return next;
}

/** 删除一条最近会话（角色被删除时） */
export async function removeRecentChat(id: string): Promise<string[]> {
  const all = await readIds();
  const next = all.filter(x => x !== id);
  await writeIds(next);
  return next;
}
