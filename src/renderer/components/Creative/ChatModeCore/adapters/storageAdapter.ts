/**
 * 会话存储适配器（`StoragePort` 的薄实现）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 2.2（SubTask 2.2.5）
 * 依据：`spec.md` 七、7.3 复用表（「会话存储：规范化 + `schemaVersion`/`updatedAt` +
 * tmp+rename 原子写」）、十二、模块对接边界（「编排 ↔ 存储」）。
 *
 * 实际接入方式（全部为既有 IPC，未新增通道）：
 * - `load(sessionId)` → `window.electronAPI.groupChat.loadSession(id)`
 *   （`groupChat:loadSession` → `GroupChatStorageService.loadSession`）。
 * - `save(session)` → `window.electronAPI.groupChat.saveSession(session)`
 *   （`groupChat:saveSession`，原子写 tmp+rename 由主进程保证）。
 * - `list()` → `window.electronAPI.groupChat.listSessions()`
 *   映射 `GroupChatSessionSummary` → `SessionSummaryV3`（只取 id/title/mode/updatedAt/messageCount）。
 * - `remove(sessionId)` → `window.electronAPI.groupChat.deleteSession(id)`。
 *
 * v2 → v3 迁移：`migrate` 默认接到 Task 2.3 的 `migrateV2ToV3(raw).session`，也可由构造参数覆盖。
 * `load` 先按 `schemaVersion` 分流：已是 v3 直接返回（**不再迁移一次**），否则交给迁移器；
 * 迁移失败返回 null 并打印告警（不抛异常、不伪造 v3 数据）。
 *
 * 主进程侧（Task 2.4）：`GroupChatStorageService` 对 v3 会话已直通落盘/读取，
 * `mode`、`schemaVersion: 3` 与消息信封字段不再被 `normalizeGroupChatSession` 收窄。
 *
 * 边界：只做序列化 / 反序列化与转发，不含「何时保存 / 冲突合并」等业务判断。
 */
import type { ChatSessionV3 } from '../../../../../shared/types/chatMode.types';
import type {
  GroupChatDeleteResult,
  GroupChatListResult,
  GroupChatLoadResult,
  GroupChatSaveResult,
} from '../../../../../shared/types/groupChat.types';
import type { SessionSummaryV3, StoragePort } from '../ports/storagePort';
import { migrateV2ToV3, normalizeSessionTrpgBudget } from './migrateV2ToV3';

/** v2 → v3 迁移函数（适配 `migrateV2ToV3(raw).session`；迁移失败返回 null）。 */
export type ChatSessionMigrator = (raw: unknown) => ChatSessionV3 | null;

/** 群聊 IPC 面（形状以 `preload.ts:1471-1478`、`groupChatHandlers.ts` 为准）。 */
export interface GroupChatIpcApi {
  listSessions: () => Promise<GroupChatListResult>;
  loadSession: (id: string) => Promise<GroupChatLoadResult>;
  saveSession: (session: unknown) => Promise<GroupChatSaveResult>;
  deleteSession: (id: string) => Promise<GroupChatDeleteResult>;
}

/** 适配器可注入依赖（缺省走既有 IPC）。 */
export interface StorageAdapterDeps {
  /** 群聊 IPC 面（默认取 `window.electronAPI.groupChat`） */
  api?: GroupChatIpcApi;
  /** v2 → v3 迁移器（缺省接 `migrateV2ToV3`，测试或装配需要时可覆盖） */
  migrate?: ChatSessionMigrator;
}

/** 取渲染进程 groupChat API；缺失即视为装配未接线。 */
function requireGroupChatApi(): GroupChatIpcApi {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  const groupChat = api?.groupChat;
  if (!groupChat) {
    throw new Error('[StorageAdapter] 未接入：window.electronAPI.groupChat 不可用（仅渲染进程可用）');
  }
  // preload 中 saveSession 的入参为 unknown，渲染层类型声明更窄，此处按真实运行面收口
  return groupChat as unknown as GroupChatIpcApi;
}

/** 会话存储适配器：v3 schema 包装，不改变主进程存储实现。 */
export class StorageAdapter implements StoragePort {
  private readonly injectedApi?: GroupChatIpcApi;
  private readonly migrate?: ChatSessionMigrator;

  constructor(deps: StorageAdapterDeps = {}) {
    this.injectedApi = deps.api;
    // 默认接上 Task 2.3 的迁移器；返回 { session, warnings, alreadyCurrent }，取 session 即可
    this.migrate = deps.migrate ?? ((raw) => migrateV2ToV3(raw).session);
  }

  private api(): GroupChatIpcApi {
    return this.injectedApi ?? requireGroupChatApi();
  }

  /** 载入会话：已是 v3 直接返回（不重复迁移）；v2 交给迁移器；迁移失败返回 null。 */
  async load(sessionId: string): Promise<ChatSessionV3 | null> {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') return null;
    const result = await this.api().loadSession(sessionId);
    if (!result?.success || !result.session) return null;

    const raw: unknown = result.session;
    // 主进程已对 v3 直通，这里按 schemaVersion 分流，避免把 v3 再迁移一次
    if ((raw as { schemaVersion?: number }).schemaVersion === 3) {
      // [2026-11-10] v3 直通也要过一遍「旧预算归一」：老会话里写死的
      // 4000 / 12000 token、60s / 120s 在这里升级为 0（不设上限 / 不设总时长）。
      return normalizeSessionTrpgBudget(raw as ChatSessionV3);
    }

    const migrated = this.migrate ? this.migrate(raw) : null;
    if (!migrated) {
      console.warn('[StorageAdapter] v2→v3 迁移失败或未接入迁移器，无法载入会话:', sessionId);
      return null;
    }
    return migrated;
  }

  /** 保存会话（写入失败抛出，由编排层决定重试 / 降级）。 */
  async save(session: ChatSessionV3): Promise<void> {
    const result = await this.api().saveSession(session);
    if (!result?.success) {
      const error = result?.error || '会话保存失败';
      // 失败时带上会话形状，便于定位「v3 被归一化成 v2 空消息」这类落盘丢失
      console.warn('[StorageAdapter] 保存失败', {
        sessionId: session.id,
        mode: session.mode,
        schemaVersion: session.schemaVersion,
        messages: Array.isArray(session.messages) ? session.messages.length : 0,
        error,
      });
      throw new Error(error);
    }
  }

  /** 列出会话摘要（失败返回空数组，与主进程 handler 的容错行为一致）。 */
  async list(): Promise<SessionSummaryV3[]> {
    const result = await this.api().listSessions();
    if (!result?.success || !Array.isArray(result.sessions)) return [];
    return result.sessions.map((item) => ({
      id: item.id,
      title: item.title,
      mode: item.mode,
      updatedAt: item.updatedAt,
      messageCount: item.messageCount,
    }));
  }

  /** 删除会话（失败抛出）。 */
  async remove(sessionId: string): Promise<void> {
    const result = await this.api().deleteSession(sessionId);
    if (!result?.success) {
      throw new Error(result?.error || '会话删除失败');
    }
  }
}
