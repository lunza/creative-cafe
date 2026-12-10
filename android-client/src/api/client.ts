/**
 * LAN API 客户端（Spec: add-android-chat-client / R3 R6）
 *
 * - 统一 baseURL（仅保存服务器地址，无任何功能配置）
 * - 连接/请求超时（默认 5s）
 * - 幂等 GET 网络类失败自动重试 1 次
 * - 错误分类：unreachable（不可达）/ timeout（超时）/ http（服务端错误）/ parse（响应异常）
 */

export type ApiErrorKind = 'unreachable' | 'timeout' | 'http' | 'parse';

export class ApiError extends Error {
  kind: ApiErrorKind;
  code?: string;
  status?: number;
  /** 图片生成等接口失败时，服务端错误响应体附带的错误态数据（如 imageAttachment） */
  attachment?: unknown;

  constructor(kind: ApiErrorKind, message: string, code?: string, status?: number) {
    super(message);
    this.kind = kind;
    this.code = code;
    this.status = status;
  }
}

const DEFAULT_TIMEOUT = 5000;
const SLOW_TIMEOUT = 15000; // 历史/列表等一次性较大响应

/** 规范化服务器地址：去除协议前缀与尾部斜杠，校验 host[:port] 格式 */
export function normalizeServerAddress(input: string): string {
  let s = input.trim();
  s = s.replace(/^https?:\/\//i, '');
  s = s.replace(/\/+$/, '');
  if (!s) {
    throw new ApiError('parse', '服务器地址不能为空');
  }
  if (!/^[a-zA-Z0-9._-]+(:\d{1,5})?$/.test(s)) {
    throw new ApiError('parse', '地址格式无效，应为 host:port（例如 192.168.1.100:8787）');
  }
  // [2026-12-07] 常见误填：0.0.0.0 是电脑端「监听所有网卡」的占位地址，不是可连接地址；
  // localhost / 127.0.0.1 在手机上指向手机自己。二者都会表现为「连接超时/不可达」。
  const host = s.split(':')[0].toLowerCase();
  if (host === '0.0.0.0') {
    throw new ApiError(
      'parse',
      '0.0.0.0 是电脑端监听地址，手机无法连接；请填写电脑的局域网 IP（如 192.168.1.100），可在电脑端启动日志「手机端请填写」处查看'
    );
  }
  if (host === 'localhost' || host === '127.0.0.1') {
    throw new ApiError(
      'parse',
      'localhost / 127.0.0.1 在手机上指向手机自身；请填写电脑的局域网 IP（如 192.168.1.100）'
    );
  }
  return s;
}

function withTimeout(ms: number): { signal: AbortSignal; cancel: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, cancel: () => clearTimeout(timer) };
}

function classifyNetworkError(err: unknown): ApiError {
  const msg = err instanceof Error ? err.message : String(err);
  if (err instanceof ApiError) {
    return err;
  }
  const name = (err as { name?: string })?.name || '';
  if (name === 'AbortError' || /abort/i.test(msg)) {
    return new ApiError('timeout', '连接超时，请确认服务端已启动且在同一局域网');
  }
  return new ApiError('unreachable', '无法连接到服务器，请检查地址与网络（需与电脑同一 WiFi）');
}

async function requestOnce<T>(
  baseUrl: string,
  path: string,
  init: RequestInit & { timeoutMs: number }
): Promise<T> {
  const { timeoutMs, ...rest } = init;
  const { signal, cancel } = withTimeout(timeoutMs);
  let res: Response;
  try {
    res = await fetch(`http://${baseUrl}${path}`, { ...rest, signal });
  } catch (err) {
    throw classifyNetworkError(err);
  } finally {
    cancel();
  }

  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      /* 非 JSON 响应 */
    }
  }

  if (!res.ok) {
    const errBody = (body as { error?: { code?: string; message?: string } } | null)?.error;
    const apiErr = new ApiError(
      'http',
      errBody?.message || `服务端错误 HTTP ${res.status}`,
      errBody?.code,
      res.status
    );
    // 错误响应体附带的业务数据透出（如图片生成失败的 error 态 imageAttachment）
    const extra = body as { imageAttachment?: unknown } | null;
    if (extra?.imageAttachment) {
      apiErr.attachment = extra.imageAttachment;
    }
    throw apiErr;
  }
  return body as T;
}

/** JSON GET：幂等 → 网络类失败（不可达/超时）自动重试 1 次 */
export async function apiGet<T>(
  baseUrl: string,
  path: string,
  opts: { timeoutMs?: number } = {}
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT;
  try {
    return await requestOnce<T>(baseUrl, path, { method: 'GET', timeoutMs });
  } catch (err) {
    if (err instanceof ApiError && (err.kind === 'unreachable' || err.kind === 'timeout')) {
      return await requestOnce<T>(baseUrl, path, { method: 'GET', timeoutMs });
    }
    throw err;
  }
}

export async function apiPost<T>(
  baseUrl: string,
  path: string,
  body?: unknown,
  opts: { timeoutMs?: number } = {}
): Promise<T> {
  return requestOnce<T>(baseUrl, path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    timeoutMs: opts.timeoutMs ?? SLOW_TIMEOUT,
  });
}

export async function apiPut<T>(
  baseUrl: string,
  path: string,
  body?: unknown,
  opts: { timeoutMs?: number } = {}
): Promise<T> {
  return requestOnce<T>(baseUrl, path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    timeoutMs: opts.timeoutMs ?? SLOW_TIMEOUT,
  });
}

// ==================== 业务接口封装 ====================

import type {
  CharacterSummary,
  ChatMessage,
  ExpressionEntry,
  SessionConfig,
  PersonaSummary,
  ImageGenResponse,
  MemoryTableData,
  NarrativeMemoryData,
} from '../types';

export interface HealthInfo {
  status: string;
  service: string;
  version: string;
  time: number;
}

export function checkHealth(baseUrl: string): Promise<HealthInfo> {
  return apiGet<HealthInfo>(baseUrl, '/api/health');
}

export function fetchCharacters(baseUrl: string): Promise<CharacterSummary[]> {
  return apiGet<{ characters: CharacterSummary[] }>(baseUrl, '/api/characters', {
    timeoutMs: SLOW_TIMEOUT,
  }).then(r => r.characters);
}

/** 收藏项（name = 角色卡文件名，与 PC 端共用服务端同一份持久化数据） */
export interface FavoriteItem {
  fileName: string;
  addedAt: number;
}

/** 获取收藏列表（与 PC 端 favoritesStore 数据互通） */
export function fetchFavorites(baseUrl: string): Promise<FavoriteItem[]> {
  return apiGet<{ favorites: Array<{ name: string; addedAt: number }> }>(baseUrl, '/api/favorites')
    .then(r => (r.favorites || []).map(f => ({ fileName: f.name, addedAt: f.addedAt })));
}

/** 全量替换收藏列表（服务端持久化，PC 端下次同步生效） */
export function saveFavorites(baseUrl: string, favorites: FavoriteItem[]): Promise<FavoriteItem[]> {
  return apiPut<{ favorites: Array<{ name: string; addedAt: number }> }>(
    baseUrl,
    '/api/favorites',
    { favorites: favorites.map(f => ({ fileName: f.fileName, addedAt: f.addedAt })) }
  ).then(r => (r.favorites || []).map(f => ({ fileName: f.name, addedAt: f.addedAt })));
}

export function fetchExpressions(baseUrl: string, characterId: string): Promise<ExpressionEntry[]> {
  return apiGet<{ emotions: ExpressionEntry[] }>(
    baseUrl,
    `/api/characters/${encodeURIComponent(characterId)}/expressions`
  ).then(r => r.emotions);
}

export function fetchChatHistory(baseUrl: string, characterId: string): Promise<ChatMessage[]> {
  // 服务端持久化字段为 options（dialogue.ts assistantMessage），客户端渲染字段为 suggestedOptions——此处映射
  return apiGet<{ messages: Array<ChatMessage & { options?: unknown }> }>(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}`,
    { timeoutMs: SLOW_TIMEOUT }
  ).then(r =>
    (r.messages || []).map(({ options, ...rest }) => ({
      ...rest,
      suggestedOptions:
        Array.isArray(options) && options.every(x => typeof x === 'string') && options.length > 0
          ? (options as string[])
          : rest.suggestedOptions,
    }))
  );
}

export function clearChat(baseUrl: string, characterId: string): Promise<void> {
  return apiPost(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/clear`);
}

/**
 * 卷回消息（Spec: fix-android-chat-interaction-parity / Task 3）
 * 删除 messageId（须为 user 消息）及其后全部消息并持久化，返回被卷回内容。
 */
export function rollbackChat(
  baseUrl: string,
  characterId: string,
  messageId: string
): Promise<{
  success: boolean;
  content: string;
  removedCount: number;
  /** 叙事记忆回退结果（记忆模式为 narrative 时返回；Spec: improve-mobile-chat-memory-parity） */
  memoryRollback?: {
    deletedEvents: number;
    restoredFacts: number;
    removedFacts: number;
    deletedArcs: number;
  };
}> {
  return apiPost<{
    success: boolean;
    content: string;
    removedCount: number;
    memoryRollback?: {
      deletedEvents: number;
      restoredFacts: number;
      removedFacts: number;
      deletedArcs: number;
    };
  }>(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/rollback`,
    { messageId }
  );
}

/** 二进制资源（头像/立绘）绝对 URL */
export function assetUrl(baseUrl: string, relativeUrl: string): string {
  return `http://${baseUrl}${relativeUrl}`;
}

// ==================== 会话配置 / 人设 / 图片 / 表格（Spec: fix-android-chat-feature-parity / Task 6） ====================

/** 读取会话配置（手机端只读：仅用于驱动渲染，不再写入） */
export function getSessionConfig(baseUrl: string, characterId: string): Promise<SessionConfig> {
  return apiGet<{ config: SessionConfig }>(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/session-config`
  ).then(r => r.config);
}

export function fetchPersonas(baseUrl: string): Promise<PersonaSummary[]> {
  return apiGet<{ personas: PersonaSummary[] }>(baseUrl, '/api/personas', {
    timeoutMs: SLOW_TIMEOUT,
  }).then(r => r.personas || []);
}

/**
 * 触发消息图片生成（SD 生成为长耗时操作，超时 5 分钟对齐服务端请求空闲上限）。
 * HTTP 非 2xx（SD 未配置/不可用/生成失败）时抛 ApiError，
 * 错误响应体中的 imageAttachment（status='error') 挂在 err.attachment 供 UI 渲染。
 */
export function generateImage(
  baseUrl: string,
  characterId: string,
  messageId: string,
  regenerate: boolean
): Promise<ImageGenResponse> {
  return apiPost<ImageGenResponse>(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/messages/${encodeURIComponent(messageId)}/image`,
    { regenerate },
    { timeoutMs: 300000 }
  );
}

/** 对话图片素材绝对 URL（assetId 为磁盘 ID；data: URL 原样返回供 <Image> 直接使用） */
export function conversationImageUrl(baseUrl: string, characterId: string, assetId: string): string {
  if (assetId.startsWith('data:')) return assetId;
  return `http://${baseUrl}/api/assets/${encodeURIComponent(characterId)}/${encodeURIComponent(assetId)}`;
}

export function fetchMemoryTable(baseUrl: string, characterId: string): Promise<MemoryTableData> {
  return apiGet<MemoryTableData>(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/memory-table`,
    { timeoutMs: SLOW_TIMEOUT }
  );
}

/**
 * 叙事记忆只读预览（Spec: improve-mobile-chat-memory-parity）
 * 返回事件时间线 / 分层摘要 / 事实档案 / 统计；数据全部来自 PC 端 SQLite。
 */
export function fetchNarrativeMemory(
  baseUrl: string,
  characterId: string
): Promise<NarrativeMemoryData> {
  return apiGet<NarrativeMemoryData>(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/memory-narrative`,
    { timeoutMs: SLOW_TIMEOUT }
  );
}
