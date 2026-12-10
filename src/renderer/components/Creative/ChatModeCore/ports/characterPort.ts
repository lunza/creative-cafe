/**
 * 角色卡读取端口（依赖倒置接口）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 2.2（SubTask 2.2.1）
 * 依据：`spec.md` 七、7.3 复用表（「角色卡 + 状态定义：`CharacterAdapter` 只读；
 * 不复制解析逻辑」）、十二、模块对接边界（「领域 ↔ 角色卡：`roleId` + `chatId` →
 * `character.read`；`character.getCharacterState`；`characterStateService` 读写」）。
 *
 * 对应既有模块：`src/main/services/characterService.ts`
 * （PNG tEXt `chara`/`ccv3` 解析全部在主进程完成；`getCharacterState` 读取角色卡
 * `character_state` 字段，旧卡回退内置好感度态）。
 *
 * 边界约束：
 * - 本文件为零实现纯接口，不 import React / zustand / electronAPI / 既有服务。
 * - `ref` 的语义（角色卡绝对路径 or 角色 id）由装配层决定，端口不做判定。
 */

/** 角色卡引用（领域层可用的最小只读视图）。 */
export interface CharacterCardRef {
  id: string;
  name: string;
  avatarPath?: string;
  description?: string;
  /** 角色状态定义（来自角色卡 character_state） */
  stateDefs: Array<{ key: string; label?: string; min?: number; max?: number; defaultValue?: number }>;
}

/** 角色卡读取端口：由适配层实现，领域层 / 编排层只依赖此抽象。 */
export interface CharacterPort {
  /** 读取单个角色卡（角色卡路径或 id，由装配层决定语义） */
  load(ref: string): Promise<CharacterCardRef | null>;
  loadMany(refs: string[]): Promise<CharacterCardRef[]>;
}
