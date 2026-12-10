/**
 * 记忆检索端口（依赖倒置接口）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 2.1
 * 依据：`spec.md` 一、1.1 四层分层、七、7.3 复用表（「知识库向量」）、
 * 十二、模块对接边界（「领域 ↔ 世界书 / 知识检索」）。
 *
 * 对应既有模块：`src/main/services/memory/`（记忆表格存储）与
 * `src/main/services/VectorStoreService.ts` / `VectorRepository` / `IVectorBackend`
 * 提供的向量检索能力。`MemoryAdapter` 只做检索调用与结果整形。
 *
 * 边界约束（spec 十二「禁止越界」）：
 * - 适配层不得包含业务判断：检索哪些范围、如何排序与去重由领域层决定；
 * - **检索源必须是调用方传入的可见文本**（禁止适配层内部直读全量会话，
 *   否则角色会通过「记忆」绕过信息隔离）。
 * - 本文件为零实现纯接口，不 import 任何既有服务 / React / electronAPI / zustand。
 */

/** 记忆命中结果。 */
export interface MemoryHit {
  id: string;
  content: string;
  score: number;
}

/** 记忆端口：由适配层实现，领域层 / 编排层只依赖此抽象。 */
export interface MemoryPort {
  /** 检索源必须是调用方传入的可见文本（禁止内部直读全量会话） */
  search(input: { chatId: string; query: string; topK: number; visibleText: string }): Promise<MemoryHit[]>;
}
