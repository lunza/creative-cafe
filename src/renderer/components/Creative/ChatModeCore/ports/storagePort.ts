/**
 * 会话存储端口（依赖倒置接口）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 2.1
 * 依据：`spec.md` 一、1.1 四层分层、七、7.3 复用表（「会话存储」）、
 * 十二、模块对接边界（「编排 ↔ 存储：`ChatSessionV3` → 原子写」）。
 *
 * 对应既有模块：`src/main/services/groupChat/GroupChatStorageService.ts`
 * （规范化 + `schemaVersion` / `updatedAt` + tmp+rename 原子写，失败回退覆盖并清理）。
 * `StorageAdapter` 只做 v3 schema 包装，**不改内部实现**。
 *
 * 边界约束（spec 十二「禁止越界」）：
 * - 适配层不得包含业务判断：何时保存、保存哪个快照、冲突如何合并由编排层决定；
 *   适配层只做序列化 / 反序列化与原子写调用。
 * - 本文件为零实现纯接口，不 import 任何既有服务 / React / electronAPI / zustand。
 */
import type { ChatMode, ChatSessionV3 } from '@shared/types/chatMode.types';

/** 会话列表摘要（列表页只读，不加载全量消息）。 */
export interface SessionSummaryV3 {
  id: string;
  title: string;
  mode: ChatMode;
  updatedAt: number;
  messageCount: number;
}

/** 会话存储端口：由适配层实现，领域层 / 编排层只依赖此抽象。 */
export interface StoragePort {
  load(sessionId: string): Promise<ChatSessionV3 | null>;
  save(session: ChatSessionV3): Promise<void>;
  list(): Promise<SessionSummaryV3[]>;
  remove(sessionId: string): Promise<void>;
}
