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

export async function apiDelete<T>(
  baseUrl: string,
  path: string,
  opts: { timeoutMs?: number } = {}
): Promise<T> {
  return requestOnce<T>(baseUrl, path, {
    method: 'DELETE',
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

// ==================== [2026-12-27] 对话多会话（与桌面端共用同一份会话索引） ====================

export interface DialogueSessionMetaView {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  preview: string;
  /** 该会话对应的 chatId（状态 / 记忆 / 版本统一键，服务端派生） */
  chatId: string;
  /** 默认会话（承载存量数据，不可删除） */
  isDefault: boolean;
}

export interface DialogueSessionList {
  activeSessionId: string;
  sessions: DialogueSessionMetaView[];
}

function sessionsPath(characterId: string): string {
  return `/api/chats/${encodeURIComponent(characterId)}/sessions`;
}

export function fetchDialogueSessions(baseUrl: string, characterId: string): Promise<DialogueSessionList> {
  return apiGet<DialogueSessionList & { success?: boolean }>(baseUrl, sessionsPath(characterId)).then(r => ({
    activeSessionId: r.activeSessionId,
    sessions: r.sessions || [],
  }));
}

export function createDialogueSession(
  baseUrl: string,
  characterId: string,
  title?: string
): Promise<DialogueSessionList> {
  return apiPost<DialogueSessionList & { success?: boolean }>(baseUrl, sessionsPath(characterId), title ? { title } : {}).then(r => ({
    activeSessionId: r.activeSessionId,
    sessions: r.sessions || [],
  }));
}

export function activateDialogueSession(
  baseUrl: string,
  characterId: string,
  sessionId: string
): Promise<DialogueSessionList> {
  return apiPost<DialogueSessionList & { success?: boolean }>(
    baseUrl,
    `${sessionsPath(characterId)}/${encodeURIComponent(sessionId)}/activate`
  ).then(r => ({
    activeSessionId: r.activeSessionId,
    sessions: r.sessions || [],
  }));
}

export function renameDialogueSession(
  baseUrl: string,
  characterId: string,
  sessionId: string,
  title: string
): Promise<DialogueSessionList> {
  return apiPost<DialogueSessionList & { success?: boolean }>(
    baseUrl,
    `${sessionsPath(characterId)}/${encodeURIComponent(sessionId)}/rename`,
    { title }
  ).then(r => ({
    activeSessionId: r.activeSessionId,
    sessions: r.sessions || [],
  }));
}

export function deleteDialogueSession(
  baseUrl: string,
  characterId: string,
  sessionId: string
): Promise<DialogueSessionList> {
  return apiDelete<DialogueSessionList & { success?: boolean }>(
    baseUrl,
    `${sessionsPath(characterId)}/${encodeURIComponent(sessionId)}`
  ).then(r => ({
    activeSessionId: r.activeSessionId,
    sessions: r.sessions || [],
  }));
}

/** 首轮初始化结果（[2026-12-19 v2.5.0] 对齐桌面端首轮流程） */
export interface FirstRoundInitResult {
  success: boolean;
  kind: 'conflict' | 'compatible' | 'neutral';
  values: Record<string, number>;
  firstMessage: { id: string; role: 'assistant'; content: string; timestamp: number } | null;
  greetingSource: 'card' | 'generated' | 'none';
  warnings: string[];
}

/**
 * 首轮初始化（对齐桌面端 handleFirstRoundPersonaSelected）：
 * 选定人设 → AI 定义初始值/人设匹配 → 写入角色初始状态 → 载入或生成开场白（含开场记忆）。
 * personaId = null 表示使用通用设定。
 */
export function initFirstRound(
  baseUrl: string,
  characterId: string,
  personaId: string | null
): Promise<FirstRoundInitResult> {
  return apiPost<FirstRoundInitResult>(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/first-round`,
    { personaId },
    { timeoutMs: 300000 }
  );
}

// ==================== [2026-12-19 v2.6.0] 对话模式对齐桌面端：状态 / AI 代写 / 润色 / 导出 ====================

export interface StateStageView {
  index: number;
  anchorValue: number;
  name: string;
}

export interface StateDefView {
  key: string;
  label: string;
  defaultValue: number;
  min: number;
  max: number;
  stages: StateStageView[];
}

export interface StateSnapshot {
  defs: StateDefView[];
  runtime: {
    chatId: string;
    values: Record<string, number>;
    updatedAt: number;
    history?: Array<{ timestamp: number; values: Record<string, number> }>;
  };
  stages: Record<string, { name: string; behavior: string } | null>;
}

/** 读取角色状态快照（数值 + 阶段 + 定义） */
export function fetchCharacterState(baseUrl: string, characterId: string): Promise<StateSnapshot> {
  return apiGet<StateSnapshot>(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/state`);
}

/** 手动调整角色状态数值（服务端按状态 min/max 钳制并落库） */
export function updateCharacterState(
  baseUrl: string,
  characterId: string,
  values: Record<string, number>
): Promise<StateSnapshot> {
  return apiPut<StateSnapshot>(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/state`, { values });
}

/** 重置角色状态为角色卡默认值 */
export function resetCharacterState(baseUrl: string, characterId: string): Promise<StateSnapshot> {
  return apiPost<StateSnapshot>(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/state/reset`);
}

/** AI 代写用户回复（返回文本填入输入框，不自动发送） */
export function generateUserReply(
  baseUrl: string,
  characterId: string,
  body: { instruction?: string; person?: 'first' | 'second' | 'third' }
): Promise<{ success: boolean; content: string }> {
  return apiPost(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/user-reply`, body, { timeoutMs: 120000 });
}

/** 润色输入框文本 */
export function polishInput(
  baseUrl: string,
  characterId: string,
  body: { text: string; person?: 'first' | 'second' | 'third' }
): Promise<{ success: boolean; content: string }> {
  return apiPost(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/polish`, body, { timeoutMs: 120000 });
}

/** 导出对话记录（markdown / json 文本） */
export function exportChat(
  baseUrl: string,
  characterId: string,
  format: 'md' | 'json'
): Promise<{ format: 'md' | 'json'; filename: string; content: string }> {
  return apiGet(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/export?format=${format}`);
}

// ==================== [2026-12-19 v2.7.0] 对话模式全量对齐桌面端 ====================

/** 保存会话配置（对齐桌面端 ConfigPanel：AI 参数 / 记忆 / 知识库绑定 / Token 管理 / 图片生成等） */
export function updateSessionConfig(
  baseUrl: string,
  characterId: string,
  patch: Partial<SessionConfig>
): Promise<SessionConfig> {
  return apiPut<{ config: SessionConfig }>(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/session-config`,
    patch
  ).then(r => r.config);
}

// ---- [2026-12-19 v2.8.0] AI 引擎列表（只读）与切换已有引擎（不可增删改） ----

export interface AIEngineSummary {
  id: string;
  name: string;
  modelName: string;
  provider?: string;
  isActive: boolean;
}

export interface AIEnginesResponse {
  activeEngineId: string | null;
  engines: AIEngineSummary[];
}

/** 获取电脑端已配置的 AI 引擎（只读；不含任何密钥） */
export function fetchAIEngines(baseUrl: string): Promise<AIEnginesResponse> {
  return apiGet<AIEnginesResponse>(baseUrl, '/api/engines');
}

/** 切换当前激活引擎：仅允许切换到已有引擎 id（不修改/新增/删除引擎配置） */
export function switchActiveEngine(
  baseUrl: string,
  engineId: string
): Promise<{ success: boolean; activeEngineId: string | null; engines: AIEngineSummary[] }> {
  return apiPost(baseUrl, '/api/engines/active', { id: engineId });
}

export interface KnowledgeScope {
  id: string;
  label: string;
  sourceType?: string;
  sourceName?: string;
  vectorCount?: number;
}

/** 知识库作用域清单（供记忆与知识库绑定选择） */
export function fetchKnowledgeScopes(baseUrl: string): Promise<KnowledgeScope[]> {
  return apiGet<{ scopes: KnowledgeScope[] }>(baseUrl, '/api/knowledge-scopes', {
    timeoutMs: SLOW_TIMEOUT,
  }).then(r => r.scopes || []);
}

export interface TokenUsageView {
  used: number;
  total: number;
  remaining: number;
  percent: number;
  threshold: number;
  needsCompact: boolean;
  messageCount: number;
  enabled: boolean;
}

/** Token 使用量（Token 使用条 / 上下文压缩判定） */
export function fetchTokenUsage(baseUrl: string, characterId: string): Promise<TokenUsageView> {
  return apiGet<TokenUsageView>(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/token-usage`);
}

export interface CompressResult {
  success: boolean;
  noop?: boolean;
  message: string;
  before?: number;
  after?: number;
  usedBefore?: number;
  usedAfter?: number;
  total?: number;
  summary?: string;
}

/** 手动压缩上下文（较早消息 AI 摘要 + 保留最近 10 轮） */
export function compressContext(baseUrl: string, characterId: string): Promise<CompressResult> {
  return apiPost<CompressResult>(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/compress`,
    {},
    { timeoutMs: 180000 }
  );
}

/** 编辑消息内容（对齐 PC editMessage） */
export function editMessage(
  baseUrl: string,
  characterId: string,
  messageId: string,
  content: string
): Promise<{ success: boolean; message: ChatMessage }> {
  return apiPut<{ success: boolean; message: ChatMessage }>(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/messages/${encodeURIComponent(messageId)}`,
    { content }
  );
}

export interface ChatVersionView {
  id: string;
  sequenceNumber: number;
  timestamp: number;
  messageCount: number;
  description?: string;
  triggerType?: string;
}

export function fetchChatVersions(baseUrl: string, characterId: string): Promise<ChatVersionView[]> {
  return apiGet<{ versions: ChatVersionView[] }>(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/versions`,
    { timeoutMs: SLOW_TIMEOUT }
  ).then(r => r.versions || []);
}

export function createChatVersion(
  baseUrl: string,
  characterId: string,
  remark?: string
): Promise<{ success: boolean; version?: ChatVersionView }> {
  return apiPost(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/versions`, { remark });
}

export function restoreChatVersion(
  baseUrl: string,
  characterId: string,
  versionId: string
): Promise<{ success: boolean; messages: ChatMessage[]; messageCount: number }> {
  return apiPost(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/versions/${encodeURIComponent(versionId)}/restore`,
    {}
  );
}

export function deleteChatVersion(
  baseUrl: string,
  characterId: string,
  versionId: string
): Promise<{ success: boolean }> {
  return apiDelete(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/versions/${encodeURIComponent(versionId)}`);
}

// ---- 对话质量检查 ----

export interface DialogueQualityIssue {
  id: string;
  dimension: string;
  severity: string;
  title: string;
  description?: string;
  quote?: string;
  suggestion?: string;
  fixable?: boolean;
  messageIds?: string[];
}

export interface DialogueQualityReport {
  overallScore: number;
  dimensions?: Record<string, number> | Array<{ dimension: string; score: number; comment?: string }>;
  issues?: DialogueQualityIssue[];
  summary?: string;
  [key: string]: unknown;
}

export interface DialogueQualityHistoryEntry {
  timestamp?: number;
  overallScore?: number;
  score?: number;
  [key: string]: unknown;
}

export function runQualityCheck(
  baseUrl: string,
  characterId: string
): Promise<{ success: boolean; report?: DialogueQualityReport; error?: string }> {
  return apiPost(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/quality-check`,
    {},
    { timeoutMs: 180000 }
  );
}

export function fetchQualityHistory(
  baseUrl: string,
  characterId: string
): Promise<DialogueQualityHistoryEntry[]> {
  return apiGet<{ history: DialogueQualityHistoryEntry[] }>(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/quality-history`
  ).then(r => r.history || []);
}

export function clearQualityHistory(
  baseUrl: string,
  characterId: string
): Promise<{ success: boolean }> {
  return apiDelete(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/quality-history`);
}

export function fixQualityIssue(
  baseUrl: string,
  characterId: string,
  issue: DialogueQualityIssue,
  targetMessageId?: string
): Promise<{ success: boolean; fixedContent?: string; error?: string }> {
  return apiPost(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/quality-fix`,
    { issue, targetMessageId },
    { timeoutMs: 180000 }
  );
}

// ---- 角色风格学习 ----

export interface CharacterStyleProfile {
  speakingStyle?: string;
  emotionalExpression?: string;
  vocabulary?: string[];
  sentencePatterns?: string[];
  signaturePhrases?: string[];
  tabooPatterns?: string[];
  fullReport?: string;
  [key: string]: unknown;
}

export interface CharacterStyleResource {
  status?: string;
  error?: string;
  createdAt?: number;
  messageCount?: number;
  profile?: CharacterStyleProfile;
  [key: string]: unknown;
}

export function fetchCharacterStyle(
  baseUrl: string,
  characterId: string
): Promise<{ success: boolean; style: CharacterStyleResource | null }> {
  return apiGet(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/style`);
}

export function learnCharacterStyle(
  baseUrl: string,
  characterId: string
): Promise<{ success: boolean; resource?: CharacterStyleResource; error?: string }> {
  return apiPost(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/style/learn`,
    {},
    { timeoutMs: 300000 }
  );
}

export function deleteCharacterStyle(
  baseUrl: string,
  characterId: string
): Promise<{ success: boolean }> {
  return apiDelete(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/style`);
}

// ---- 素材信息（表情 / 特征 / 素材库） ----

export interface CharacterAssetsInfo {
  emotions: Array<{ key: string; label: string; type: string }>;
  traits: Array<{ id?: string; text?: string; categoryId?: string; weight?: number; [key: string]: unknown }>;
  assets: Record<string, Array<{ id: string; createdAt?: string; slot?: string }>>;
}

export function fetchCharacterAssetsInfo(
  baseUrl: string,
  characterId: string
): Promise<CharacterAssetsInfo> {
  return apiGet(baseUrl, `/api/chats/${encodeURIComponent(characterId)}/assets-info`);
}

/**
 * 最近会话摘要（[2026-12-18] B-02：移动端不再本地持久化聊天内容，
 * 列表页"继续上次对话"的名称 / 头像 / 摘要全部实时从电脑端拉取）
 */
export function fetchRecentChatSummary(
  baseUrl: string,
  characterId: string
): Promise<{ summary: string; updatedAt?: number }> {
  return apiGet<{ summary: string; updatedAt?: number }>(
    baseUrl,
    `/api/chats/${encodeURIComponent(characterId)}/summary`,
    { timeoutMs: SLOW_TIMEOUT }
  );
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
