/**
 * 世界书 / 知识注入端口（依赖倒置接口）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 2.1
 * 依据：`spec.md` 一、1.1 四层分层、七、7.3 复用表（「世界书条目与匹配」）、
 * 十二、模块对接边界（「领域 ↔ 世界书：可见消息文本」）。
 *
 * 对应既有模块：`src/main/services/worldBookService.ts`（条目标准化、向量检索）
 * 与 `WorldBookKeywordMatcher`（Aho-Corasick + 倒排索引 + `matchEntry`）。
 * `LoreAdapter` 只做条目整形与调用转发，**不复制解析逻辑**。
 *
 * 边界约束（spec 十二「禁止越界」）：
 * - 适配层不得包含业务判断：命中哪些条目、按什么预算裁剪、谁可见，
 *   由领域层依据 `visibleText` 决定；适配层只按传入文本执行匹配。
 * - 角色与法官的差异（角色只按可见文本命中；法官取全量 constant + 全量命中）
 *   在本接口以两个方法显式表达，调用方负责传入正确的可见文本。
 * - 本文件为零实现纯接口，不 import 任何既有服务 / React / electronAPI / zustand。
 */

/** 世界书条目（最小结构，沿用既有世界书的 position / depth / priority 语义）。 */
export interface LoreEntry {
  id: string;
  title?: string;
  content: string;
  /** 注入位置（before_system / after_system / before_history 等，沿用世界书语义） */
  position?: string;
  /** 插入深度 */
  depth?: number;
  /** 优先级（越大越先保留） */
  priority?: number;
}

/** 检索查询。 */
export interface LoreQuery {
  sessionId: string;
  /** 检索依据文本（角色：RoleView 可见文本；法官：全量） */
  visibleText: string;
  /** 绑定的世界书 / 知识库 id */
  knowledgeBaseIds: string[];
  /** 该次注入的 token 预算 */
  tokenBudget: number;
}

/** 世界书端口：由适配层实现，领域层 / 编排层只依赖此抽象。 */
export interface LorePort {
  /** 角色：只按该角色可见文本命中 */
  collectForRole(query: LoreQuery & { roleId: string }): Promise<LoreEntry[]>;
  /** 法官：全量 constant + 全量命中 */
  collectForJudge(query: LoreQuery): Promise<LoreEntry[]>;
}
