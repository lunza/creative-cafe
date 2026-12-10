/**
 * 最近会话（Spec: refactor-mobile-bedside-chat-ux / Task 8）
 * [2026-10-22] 新增：列表页"继续上次对话"数据源。
 *
 * 纯本地持久化，最多 3 条，按 updatedAt 倒序；不参与服务端收藏/排序。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { splitThink } from './utils/think';

export const RECENT_CHATS_KEY = '@creative_cafe/recent_chats_v1';
const RECENT_LIMIT = 3;

export interface RecentChat {
  /** 角色卡文件 id */
  id: string;
  /** 角色名 */
  name: string;
  /** 头像 URL（相对路径，展示时再拼 baseUrl） */
  avatarUrl?: string;
  /** 最后一句摘要（≤40 字） */
  summary: string;
  updatedAt: number;
}

async function readAll(): Promise<RecentChat[]> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_CHATS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is RecentChat =>
        !!x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.summary === 'string',
    );
  } catch {
    return [];
  }
}

async function writeAll(list: RecentChat[]): Promise<void> {
  try {
    await AsyncStorage.setItem(RECENT_CHATS_KEY, JSON.stringify(list.slice(0, RECENT_LIMIT)));
  } catch {
    /* 忽略持久化失败 */
  }
}

/** 读取最近会话（已按时间倒序） */
export async function loadRecentChats(): Promise<RecentChat[]> {
  const list = await readAll();
  return list.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT_LIMIT);
}

/** 写入/更新一条最近会话，返回更新后的列表 */
export async function touchRecentChat(
  entry: Omit<RecentChat, 'updatedAt'> & { updatedAt?: number },
): Promise<RecentChat[]> {
  const all = await readAll();
  const next: RecentChat[] = [
    { ...entry, updatedAt: entry.updatedAt ?? Date.now() },
    ...all.filter(x => x.id !== entry.id),
  ].slice(0, RECENT_LIMIT);
  await writeAll(next);
  return next;
}

/** 删除一条最近会话（角色被删除时） */
export async function removeRecentChat(id: string): Promise<RecentChat[]> {
  const all = await readAll();
  const next = all.filter(x => x.id !== id);
  await writeAll(next);
  return next;
}

/**
 * 把 AI 消息正文压成一句摘要：剥离 think、Markdown 符号与多余空白，截断 40 字。
 */
export function summarizeMessage(content: string): string {
  const body = splitThink(String(content || '')).body;
  const plain = body
    .replace(/<[^>]+>/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[`*#>\-_~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return '（暂无内容）';
  return plain.length > 40 ? `${plain.slice(0, 40)}…` : plain;
}
