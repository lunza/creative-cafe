/**
 * 世界书 / 知识注入适配器（`LorePort` 的薄实现）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 2.2.2
 * 依据：`spec.md` 七、7.3 复用表（「世界书条目与匹配」「知识库向量」）、
 * 十二、模块对接边界（「领域 ↔ 世界书：可见消息文本」）。
 *
 * 职责边界（只做数据整形与转发）：
 * - **不**读取会话消息：`search` 的唯一检索依据是调用方传入的 `visibleText`；
 * - **不**决定可见性 / 裁决 / 谁该看到什么：角色与法官的差异由调用方选择
 *   `collectForRole` / `collectForJudge` 表达；
 * - 只做「合并去重 → 按 priority 降序 → 按 token 预算裁剪」这三步整形。
 *
 * 真实接入（默认依赖，全部为既有 IPC，无新增通道）：
 * - 关键词命中：`worldbook:matchKeywords`
 *   （webui `worldBookService.matchKeywords` + `WorldBookKeywordMatcher` 的
 *    Aho-Corasick 索引，常驻条目也会被返回，故这里按 `matchedKeys` 过滤，
 *    常驻条目交给 `constants` 单独提供）；
 * - 向量召回：`embedding:generate` 生成查询向量 → `vector:search`
 *   （filter `source=worldbook` / `sourceType=entry`，与
 *   `worldBookService.searchWorldBookEntriesByVector` 的检索口径一致）；
 * - 常驻条目全量：`worldBook:list` + `worldBook:read`，取 `constant === true`
 *   且未禁用的条目。
 *
 * 任一默认依赖失败时只记录 warn 并返回已取到的部分（不阻断回合）。
 * 若运行环境没有 `window.electronAPI`（如单测 / 纯 Node），默认依赖会抛出
 * 「未接入」错误；此时请通过构造函数注入 `search` / `constants` 委托。
 */

import type { LoreEntry, LorePort, LoreQuery } from '../ports/lorePort';
import { estimateTokens } from '../domain/contextBudgeter';

/** 检索输入（适配层内部契约，供默认实现与注入实现共用）。 */
export interface LoreSearchInput {
  sessionId: string;
  /** 唯一检索依据：角色可见文本 / 法官可见全文 */
  visibleText: string;
  /** 绑定的世界书 scope id（世界书路径或向量注册表 id） */
  knowledgeBaseIds: string[];
  /** 角色检索时传入的角色 id（仅转发，不据此做额外过滤） */
  roleId?: string;
}

/**
 * 适配器依赖。
 *
 * - `search`：按 `visibleText` 返回「关键词 + 向量」候选条目（未去重排序）；
 * - `constants`：返回全量常驻（constant）条目，仅法官视图使用。
 *
 * 两者默认实现走既有 IPC；调用方可整体替换为自定义委托（例如主进程侧直连）。
 */
export interface LoreAdapterDeps {
  search: (input: LoreSearchInput) => Promise<LoreEntry[]>;
  constants: (knowledgeBaseIds: string[]) => Promise<LoreEntry[]>;
}

/** 既有世界书条目的最小只读结构（`WorldBookEntry` 的子集，避免跨层复制类型）。 */
interface RawWorldBookEntry {
  uid?: string | number;
  name?: string;
  comment?: string;
  content?: string;
  position?: number;
  depth?: number;
  order?: number;
  constant?: boolean;
  disable?: boolean;
  enabled?: boolean;
}

/** 向量检索命中里的世界书条目元数据字段名（见 `worldBookService.vectorizeWorldBook`）。 */
const VECTOR_META = {
  entryUid: 'entryUid',
  entryName: 'entryName',
  entryContent: 'entryContent',
  entryOrder: 'entryOrder',
  entryDepth: 'entryDepth',
  entryPosition: 'entryPosition',
  text: 'text',
  isEntry: 'isEntry',
} as const;

/**
 * [2026-11-09] 会话是否绑定了世界书。
 *
 * 空绑定必须视为「不注入」而不是「注入全部」：`listWorldBooks([])` 会返回全部世界书，
 * 曾导致法官提示词被无关设定灌满（用户实测 11220 字符里约 11000 是噪声）。
 * 同时过滤纯空白 id，避免 `['']` 这类脏数据被当成「有绑定」。
 */
function hasBoundKnowledgeBase(knowledgeBaseIds: readonly string[] | undefined): boolean {
  return Array.isArray(knowledgeBaseIds) && knowledgeBaseIds.some((id) => typeof id === 'string' && id.trim() !== '');
}

/** 世界书检索适配器。 */
export class LoreAdapter implements LorePort {
  private readonly deps: LoreAdapterDeps;

  /**
   * @param deps 可选依赖覆盖；缺省项使用既有 IPC 的默认实现。
   *             在没有 `window.electronAPI` 的环境中必须注入，否则默认实现抛「未接入」。
   */
  constructor(deps?: Partial<LoreAdapterDeps>) {
    const defaults = createDefaultLoreDeps();
    this.deps = {
      search: deps?.search ?? defaults.search,
      constants: deps?.constants ?? defaults.constants,
    };
  }

  /**
   * 角色视图：只用 `query.visibleText` 命中，不含全量常驻条目。
   *
   * 常驻条目（蓝灯）在法官视图由 `collectForJudge` 的全量 `constants` 提供，
   * 角色视图是否有权看到由领域层的可见文本与调用方决定。
   *
   * [2026-11-09] 会话未绑定任何世界书（`knowledgeBaseIds` 为空）时直接返回空：
   * 用户实测跑团时法官提示词被灌入 1.1 万字符的精灵球 / 神界原罪等无关设定，
   * 角色侧同样被「死灵学派」等无关条目带偏剧情。默认不注入 = 用户可预期的行为。
   */
  async collectForRole(query: LoreQuery & { roleId: string }): Promise<LoreEntry[]> {
    if (!hasBoundKnowledgeBase(query.knowledgeBaseIds)) return [];
    const entries = await this.deps.search({
      sessionId: query.sessionId,
      visibleText: query.visibleText,
      knowledgeBaseIds: query.knowledgeBaseIds,
      roleId: query.roleId,
    });
    return this.fitToBudget(entries, query.tokenBudget);
  }

  /**
   * 法官视图：全量 `constant` 条目 + 全量命中。
   *
   * 预算由调用方传入（法官视图通常显著大于角色视图），本方法不做预算放大判断。
   *
   * [2026-11-09] 与 `collectForRole` 同理：未绑定世界书 → 不注入任何条目。
   * 这同时修掉了「`knowledgeBaseIds` 为空把全部世界书当常驻全量注入」的缺陷
   * （`listWorldBooks` 在空数组时返回全部书籍）。
   */
  async collectForJudge(query: LoreQuery): Promise<LoreEntry[]> {
    if (!hasBoundKnowledgeBase(query.knowledgeBaseIds)) return [];
    const [constants, hits] = await Promise.all([
      this.deps.constants(query.knowledgeBaseIds),
      this.deps.search({
        sessionId: query.sessionId,
        visibleText: query.visibleText,
        knowledgeBaseIds: query.knowledgeBaseIds,
      }),
    ]);
    return this.fitToBudget([...constants, ...hits], query.tokenBudget);
  }

  /**
   * 合并去重 → priority 降序 → 预算裁剪。
   *
   * - 重复 id 保留 priority 更高的一条（关键字 / 向量同一 uid 会命中两次）；
   * - 预算不够时跳过该条并继续尝试更小的条目（与 `trimToBudget` 的口径一致），
   *   `tokenBudget <= 0` 时返回空数组；
   * - token 估算复用领域层 `estimateTokens`，不在此重写。
   */
  private fitToBudget(entries: LoreEntry[], tokenBudget: number): LoreEntry[] {
    const deduped = new Map<string, LoreEntry>();
    for (const entry of [...entries].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))) {
      if (!deduped.has(entry.id)) deduped.set(entry.id, entry);
    }

    const budget = Number.isFinite(tokenBudget) ? Math.floor(tokenBudget) : 0;
    const kept: LoreEntry[] = [];
    let used = 0;
    for (const entry of deduped.values()) {
      const cost = estimateTokens(entry.content);
      if (used + cost > budget) continue;
      kept.push(entry);
      used += cost;
    }
    return kept;
  }
}

/**
 * 默认依赖：全部走既有 IPC（见文件头「真实接入」）。
 *
 * 缺少 `window.electronAPI` 时抛出「未接入」——不静默返回空，避免把
 * 「没有接线」误判成「没有命中」。
 */
function createDefaultLoreDeps(): LoreAdapterDeps {
  return {
    search: async (input) => {
      if (!input.visibleText.trim()) return [];
      const api = getElectronAPI();
      const [keywordEntries, vectorEntries] = await Promise.all([
        searchByKeyword(api, input),
        searchByVector(api, input),
      ]);
      return [...keywordEntries, ...vectorEntries];
    },
    constants: async (knowledgeBaseIds) => {
      const api = getElectronAPI();
      return collectConstants(api, knowledgeBaseIds);
    },
  };
}

/** 取得 IPC 桥；缺失时抛「未接入」（禁止发明通道，只能由调用方注入委托）。 */
function getElectronAPI(): typeof window.electronAPI {
  if (typeof window === 'undefined' || !window.electronAPI) {
    throw new Error('LoreAdapter 未接入：缺少 window.electronAPI（请注入 search / constants 委托）');
  }
  return window.electronAPI;
}

/** 关键词命中：`worldbook:matchKeywords`。常驻条目（matchedKeys 为空）不在此返回。 */
async function searchByKeyword(
  api: typeof window.electronAPI,
  input: LoreSearchInput
): Promise<LoreEntry[]> {
  try {
    const result = await api.worldbook.matchKeywords(input.visibleText, input.knowledgeBaseIds, {
      maxResults: 50,
    });
    if (!result?.success || !Array.isArray(result.matches)) return [];
    return result.matches
      .filter((match) => Array.isArray(match.matchedKeys) && match.matchedKeys.length > 0)
      .map((match) => toLoreEntry(match.entry as RawWorldBookEntry | undefined, match.name || match.comment || ''));
  } catch (error) {
    console.warn('[LoreAdapter] 关键词检索失败，已跳过:', errorMessage(error));
    return [];
  }
}

/**
 * 向量召回：`embedding:generate` → `vector:search`。
 *
 * 与主进程 `searchWorldBookEntriesByVector` 同口径：只检索 `sourceType=entry`
 * 的世界书条目（排除描述 chunk）。
 */
async function searchByVector(
  api: typeof window.electronAPI,
  input: LoreSearchInput
): Promise<LoreEntry[]> {
  try {
    const embedding = await api.embedding.generate(input.visibleText);
    if (!embedding?.success || !embedding.vector?.length) return [];

    const scopeIds = input.knowledgeBaseIds.length > 0 ? input.knowledgeBaseIds : undefined;
    const result = await api.vector.search(
      embedding.vector,
      10,
      { source: 'worldbook', sourceType: 'entry' },
      scopeIds
    );
    if (!result?.success || !Array.isArray(result.results)) return [];

    return result.results
      .map((hit) => fromVectorResult(hit.id, hit.metadata))
      .filter((entry): entry is LoreEntry => entry !== null);
  } catch (error) {
    console.warn('[LoreAdapter] 向量检索失败，已跳过:', errorMessage(error));
    return [];
  }
}

/** 全量常驻条目：`worldBook:list` → `worldBook:read`，按 knowledgeBaseIds 收窄范围。 */
async function collectConstants(
  api: typeof window.electronAPI,
  knowledgeBaseIds: string[]
): Promise<LoreEntry[]> {
  try {
    const books = await listWorldBooks(api, knowledgeBaseIds);
    const results: LoreEntry[] = [];

    for (const book of books) {
      const data = (await api.worldBook.read(book.path)) as
        | { entries?: Record<string, RawWorldBookEntry> }
        | null
        | undefined;
      if (!data?.entries) continue;

      for (const [key, raw] of Object.entries(data.entries)) {
        if (raw?.constant !== true) continue;
        if (raw.disable === true || raw.enabled === false) continue;
        results.push(toLoreEntry(raw, key));
      }
    }
    return results;
  } catch (error) {
    console.warn('[LoreAdapter] 常驻条目读取失败，已跳过:', errorMessage(error));
    return [];
  }
}

/** 世界书列表；给了 scope 时按路径 / 文件名（去扩展名）匹配。 */
async function listWorldBooks(
  api: typeof window.electronAPI,
  knowledgeBaseIds: string[]
): Promise<Array<{ path: string }>> {
  const rawList = (await api.worldBook.list()) as Array<{ path?: string; name?: string }> | null;
  if (!Array.isArray(rawList)) return [];

  const books = rawList.filter(
    (book): book is { path: string; name?: string } => typeof book?.path === 'string'
  );
  if (knowledgeBaseIds.length === 0) return books;

  const wanted = new Set(knowledgeBaseIds.map((id) => id.trim()).filter(Boolean));
  return books.filter((book) => {
    const fileName = book.path.split(/[\\/]/).pop() ?? '';
    const stem = fileName.replace(/\.(json5?|JSON5?)$/, '');
    return [...wanted].some((id) => id === book.path || id === fileName || id === stem);
  });
}

/** 世界书条目 → 端口条目（priority 取既有 `order`）。 */
function toLoreEntry(raw: RawWorldBookEntry | undefined, fallbackId: string): LoreEntry {
  const id = raw?.uid !== undefined && raw.uid !== null ? String(raw.uid) : fallbackId;
  return {
    id,
    title: raw?.name || raw?.comment || undefined,
    content: raw?.content ?? '',
    position: raw?.position !== undefined ? String(raw.position) : undefined,
    depth: raw?.depth,
    priority: raw?.order,
  };
}

/** 向量命中 → 端口条目；非条目 chunk（描述 / 无内容）返回 null。 */
function fromVectorResult(vectorId: string, metadata: Record<string, unknown>): LoreEntry | null {
  if (metadata[VECTOR_META.isEntry] !== true) return null;

  const content = readString(metadata, VECTOR_META.entryContent) ?? readString(metadata, VECTOR_META.text);
  if (!content) return null;

  const uid = readString(metadata, VECTOR_META.entryUid);
  return {
    id: uid ?? vectorId,
    title: readString(metadata, VECTOR_META.entryName),
    content,
    position: readNumber(metadata, VECTOR_META.entryPosition)?.toString(),
    depth: readNumber(metadata, VECTOR_META.entryDepth),
    priority: readNumber(metadata, VECTOR_META.entryOrder),
  };
}

function readString(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function readNumber(source: Record<string, unknown>, key: string): number | undefined {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
