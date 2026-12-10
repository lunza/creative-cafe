/**
 * 记忆检索适配器（`MemoryPort` 的薄实现）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 2.2.4
 * 依据：`spec.md` 七、7.3 复用表（「知识库向量」）、
 * 十二、模块对接边界（「领域 ↔ 世界书 / 知识检索」）。
 *
 * 职责边界：
 * - 检索源只能是调用方传入的 `visibleText` / `query`，**禁止**内部读取全量会话消息，
 *   否则角色会通过「记忆」绕过信息隔离；
 * - 只做「topK 夹紧 → 按 score 降序截断」的整形，不做可见性或相关性裁决；
 * - 失败返回空数组并 warn，不抛异常（记忆缺失不应阻断回合）。
 *
 * 真实接入：`memory:search`（`agentHandlers.ts:627` → `MemoryStore.search`，
 * 返回 `{ id, content, score? }`），`chatId` 作为 `sessionId` 传入。
 * 无 `window.electronAPI` 时默认依赖抛「未接入」，请通过构造函数注入 `search`。
 */

import type { MemoryHit, MemoryPort } from '../ports/memoryPort';

/** 端口检索输入（逐字段同名，便于注入实现直接复用）。 */
export interface MemorySearchInput {
  chatId: string;
  query: string;
  topK: number;
  visibleText: string;
}

/** 适配器依赖。 */
export interface MemoryAdapterDeps {
  /** 语义 / 关键词检索；实现方只允许使用传入的 query 与 visibleText */
  search: (input: MemorySearchInput) => Promise<MemoryHit[]>;
}

/** 记忆检索 topK 上限（超出夹紧，避免记忆挤占上下文预算）。 */
const MAX_TOP_K = 10;

/** 记忆检索适配器。 */
export class MemoryAdapter implements MemoryPort {
  private readonly deps: MemoryAdapterDeps;

  /**
   * @param deps 可选依赖覆盖；缺省走既有 `memory:search` 通道。
   *             在没有 `window.electronAPI` 的环境中必须注入，否则默认实现抛「未接入」。
   */
  constructor(deps?: Partial<MemoryAdapterDeps>) {
    this.deps = { search: deps?.search ?? defaultSearch };
  }

  /**
   * 检索记忆。
   *
   * - `topK` 夹紧到 `[1, 10]`；
   * - 结果按 `score` 降序截断到 `topK`（同分保持原顺序）；
   * - 任一失败返回 `[]` 并 warn，绝不抛异常。
   */
  async search(input: { chatId: string; query: string; topK: number; visibleText: string }): Promise<MemoryHit[]> {
    const topK = clampTopK(input.topK);
    try {
      const hits = await this.deps.search({
        chatId: input.chatId,
        query: input.query,
        topK,
        visibleText: input.visibleText,
      });
      if (!Array.isArray(hits)) return [];
      return [...hits].sort((a, b) => b.score - a.score).slice(0, topK);
    } catch (error) {
      console.warn('[MemoryAdapter] 记忆检索失败，降级为空结果:', errorMessage(error));
      return [];
    }
  }
}

/**
 * 默认实现：`memory:search`。
 *
 * 检索文本优先用调用方传入的 `query`（通常由 `buildRoleView()` 的可见消息构造），
 * 为空时退回 `visibleText`；两者都来自调用方，绝不读取会话全量消息。
 */
async function defaultSearch(input: MemorySearchInput): Promise<MemoryHit[]> {
  const retrievalQuery = input.query.trim() || input.visibleText.trim();
  if (!retrievalQuery) return [];

  const api = getElectronAPI();
  const result = await api.agentMemory.search({
    query: retrievalQuery,
    limit: input.topK,
    sessionId: input.chatId,
  });
  if (!result?.success || !Array.isArray(result.entries)) return [];

  return result.entries.map((entry) => ({
    id: entry.id,
    content: entry.content,
    score: typeof entry.score === 'number' && Number.isFinite(entry.score) ? entry.score : 0,
  }));
}

/** 取得 IPC 桥；缺失时抛「未接入」（禁止发明通道，只能由调用方注入委托）。 */
function getElectronAPI(): typeof window.electronAPI {
  if (typeof window === 'undefined' || !window.electronAPI) {
    throw new Error('MemoryAdapter 未接入：缺少 window.electronAPI.agentMemory.search');
  }
  return window.electronAPI;
}

/** topK 夹紧到 `[1, MAX_TOP_K]`；非有限数字按 1 处理。 */
function clampTopK(topK: number): number {
  if (!Number.isFinite(topK)) return 1;
  return Math.min(MAX_TOP_K, Math.max(1, Math.floor(topK)));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
