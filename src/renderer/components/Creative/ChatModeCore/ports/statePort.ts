/**
 * 角色运行时状态端口（依赖倒置接口）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 2.1
 * 依据：`spec.md` 一、1.1 四层分层、七、7.3 复用表（「运行时状态存储」）、
 * 八、数据模型（「状态变更事务化」）、十二、模块对接边界（「领域 ↔ 角色卡」）。
 *
 * 对应既有模块：`src/main/services/characterStateService.ts`
 * （per-chatId `data/memories/state/<chatId>.json`、delta 钳制与历史快照），
 * 与写作 / 对话模式共用同一状态文件。
 *
 * 边界约束（spec 十二「禁止越界」）：
 * - 适配层不得包含业务判断：role/key 合法性、delta 夹紧、条数上限由领域层
 *   `EffectValidator` 判定；适配层只做「校验已通过的批量写入」与数据整形。
 * - 事务化语义（先全部校验、再统一提交，任一条非法整批不写）在接口层显式声明，
 *   由适配层借助既有存储能力保证，不是调用方的责任。
 * - 本文件为零实现纯接口，不 import 任何既有服务 / React / electronAPI / zustand。
 */

/** 单条状态变更（角色某状态的增量）。 */
export interface StateEffect {
  roleId: string;
  key: string;
  delta: number;
}

/** 批量写入结果。 */
export interface StateApplyResult {
  applied: number;
  /** 被拒绝的条目（事务化：任一条最终失败则整批不落盘） */
  rejected: Array<{ roleId: string; key: string; reason: string }>;
  committed: boolean;
}

/** 状态端口：由适配层实现，领域层 / 编排层只依赖此抽象。 */
export interface StatePort {
  /** 读单个角色的状态值（键为状态 key） */
  read(chatId: string): Promise<Record<string, number>>;
  /** 批量读（键为 roleId） */
  readMany(chatIds: Record<string, string>): Promise<Record<string, Record<string, number>>>;
  /** 事务化写入：先全部校验，再统一提交；任一条非法则整批不写 */
  apply(input: { effects: StateEffect[]; chatIdOf: (roleId: string) => string }): Promise<StateApplyResult>;
}
