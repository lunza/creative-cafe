/**
 * 角色适配器（`CharacterPort` + `StatePort` 的薄实现）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 2.2（SubTask 2.2.1）
 * 依据：`spec.md` 七、7.3 复用表（角色卡 / 运行时状态）、十二、模块对接边界
 * （「领域 ↔ 角色卡」）。
 *
 * 实际接入方式（全部为既有 IPC，未新增通道）：
 * - 角色卡读取：`window.electronAPI.character.read(path)` →
 *   `character:read` → `characterService.readCharacter`（返回 specV3 结构
 *   `{ spec, spec_version, data }`，PNG tEXt 解析在主进程，适配层不复制）。
 * - 状态定义：`window.electronAPI.character.getCharacterState(path)` →
 *   `character:getCharacterState` → `characterService.getCharacterState`。
 * - 运行时状态读取：`window.electronAPI.characterState.load(chatId, [])` →
 *   `characterState:load` → `characterStateService.load`（传空定义即「按已存快照原样读」）。
 * - 运行时状态写入：`window.electronAPI.characterState.save(state)` →
 *   `characterState:save` → `characterStateService.save`（整快照写入）。
 *   `apply` 不使用 `characterState:update`：该通道要求同时传入角色卡 `defs`，而适配层
 *   不持有 roleId → 角色卡的映射（且 delta 夹紧按 spec 已由领域层 `EffectValidator` 完成）。
 *   因此采用「读取现有值 → 合并 → 一次整快照写入」，仍满足「全成或全不成」语义。
 *
 * 依赖注入：上述委托函数均可由 `CharacterAdapterDeps` 覆盖（单测 / 后续换用主进程
 * 聚合接口时使用）；默认实现依赖 `window.electronAPI`，不可用时抛出「未接入」错误，
 * 便于装配层立刻暴露漏接线，而不是静默返回空数据。
 *
 * 边界：只做数据整形与转发，不做可见性 / 裁决 / 预算等业务判断。
 */
import type { CharacterStateDef, RuntimeState } from '../../../../../shared/characterState/types';
import type { CharacterCardRef, CharacterPort } from '../ports/characterPort';
import type { StateApplyResult, StateEffect, StatePort } from '../ports/statePort';

/** 判断是否为非数组普通对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 取路径最后一段（去掉扩展名），作为角色名兜底。 */
function fileNameOf(ref: string): string {
  const normalized = ref.replace(/\\/g, '/');
  const base = normalized.slice(normalized.lastIndexOf('/') + 1);
  return base.replace(/\.[^.]+$/, '') || ref;
}

/** 取渲染进程 electronAPI；缺失即视为装配未接线。 */
function requireApi() {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  if (!api) {
    throw new Error('[CharacterAdapter] 未接入：window.electronAPI 不可用（仅渲染进程可用）');
  }
  return api;
}

/** 默认角色卡读取（character:read）。 */
async function defaultReadCard(ref: string): Promise<unknown> {
  const character = requireApi().character;
  if (!character || typeof character.read !== 'function') {
    throw new Error('[CharacterAdapter] 未接入：character.read 不可用');
  }
  return character.read(ref);
}

/** 默认状态定义读取（character:getCharacterState）。 */
async function defaultReadStateDefs(ref: string): Promise<CharacterStateDef[]> {
  const character = requireApi().character;
  if (!character || typeof character.getCharacterState !== 'function') {
    throw new Error('[CharacterAdapter] 未接入：character.getCharacterState 不可用');
  }
  return character.getCharacterState(ref);
}

/** 默认运行时状态读取（characterState:load）。 */
async function defaultLoadState(chatId: string): Promise<RuntimeState> {
  const characterState = requireApi().characterState;
  if (!characterState || typeof characterState.load !== 'function') {
    throw new Error('[CharacterAdapter] 未接入：characterState.load 不可用');
  }
  return characterState.load(chatId, []);
}

/** 默认运行时状态写入（characterState:save）。 */
async function defaultSaveState(state: RuntimeState): Promise<RuntimeState> {
  const characterState = requireApi().characterState;
  if (!characterState || typeof characterState.save !== 'function') {
    throw new Error('[CharacterAdapter] 未接入：characterState.save 不可用');
  }
  return characterState.save(state);
}

/** 适配器可注入的委托函数（缺省走既有 IPC）。 */
export interface CharacterAdapterDeps {
  /** 读取角色卡原始结构（默认 `character.read`） */
  readCard?: (ref: string) => Promise<unknown>;
  /** 读取角色卡状态定义（默认 `character.getCharacterState`） */
  readStateDefs?: (ref: string) => Promise<CharacterStateDef[]>;
  /** 读取 per-chatId 运行时状态（默认 `characterState.load(chatId, [])`） */
  loadState?: (chatId: string) => Promise<RuntimeState>;
  /** 整快照写入运行时状态（默认 `characterState.save`） */
  saveState?: (state: RuntimeState) => Promise<RuntimeState>;
}

/** 把主进程返回的 specV3 角色卡整形为端口视图；非法结构返回 null。 */
function toCharacterCardRef(ref: string, raw: unknown): CharacterCardRef | null {
  if (!isRecord(raw)) return null;
  const data = isRecord(raw.data) ? raw.data : raw;
  const rawName = typeof data.name === 'string' ? data.name.trim() : '';
  const card: CharacterCardRef = {
    id: ref,
    name: rawName || fileNameOf(ref),
    stateDefs: [],
  };
  if (typeof data.avatar === 'string' && data.avatar) {
    card.avatarPath = data.avatar;
  }
  if (typeof data.description === 'string' && data.description) {
    card.description = data.description;
  }
  return card;
}

/** 状态定义整形（只保留端口声明的字段，透传数值边界）。 */
function toStateDefs(defs: unknown): CharacterCardRef['stateDefs'] {
  if (!Array.isArray(defs)) return [];
  const result: CharacterCardRef['stateDefs'] = [];
  for (const def of defs) {
    if (!isRecord(def) || typeof def.key !== 'string' || !def.key) continue;
    const item: CharacterCardRef['stateDefs'][number] = { key: def.key };
    if (typeof def.label === 'string') item.label = def.label;
    if (typeof def.min === 'number') item.min = def.min;
    if (typeof def.max === 'number') item.max = def.max;
    if (typeof def.defaultValue === 'number') item.defaultValue = def.defaultValue;
    result.push(item);
  }
  return result;
}

/** 角色适配器：同时实现角色卡读取端口与运行时状态端口。 */
export class CharacterAdapter implements CharacterPort, StatePort {
  private readonly readCard: (ref: string) => Promise<unknown>;
  private readonly readStateDefs: (ref: string) => Promise<CharacterStateDef[]>;
  private readonly loadState: (chatId: string) => Promise<RuntimeState>;
  private readonly saveState: (state: RuntimeState) => Promise<RuntimeState>;

  constructor(deps: CharacterAdapterDeps = {}) {
    this.readCard = deps.readCard ?? defaultReadCard;
    this.readStateDefs = deps.readStateDefs ?? defaultReadStateDefs;
    this.loadState = deps.loadState ?? defaultLoadState;
    this.saveState = deps.saveState ?? defaultSaveState;
  }

  /** 读取单个角色卡；主进程读卡失败（返回 null）时本方法也返回 null。 */
  async load(ref: string): Promise<CharacterCardRef | null> {
    if (typeof ref !== 'string' || ref.trim() === '') return null;
    const raw = await this.readCard(ref);
    const card = toCharacterCardRef(ref, raw);
    if (!card) return null;

    try {
      card.stateDefs = toStateDefs(await this.readStateDefs(ref));
    } catch (error) {
      // 状态定义属于附加信息：读取失败不阻塞角色卡可用性
      console.warn('[CharacterAdapter] 读取角色状态定义失败:', ref, error);
    }
    return card;
  }

  /** 批量读取（保序，跳过读取失败的条目）。 */
  async loadMany(refs: string[]): Promise<CharacterCardRef[]> {
    if (!Array.isArray(refs) || refs.length === 0) return [];
    const cards = await Promise.all(refs.map((ref) => this.load(ref)));
    return cards.filter((card): card is CharacterCardRef => card !== null);
  }

  /** 读取单个 chatId 的状态值；IPC 异常原样抛出，由编排层记录。 */
  async read(chatId: string): Promise<Record<string, number>> {
    if (typeof chatId !== 'string' || chatId.trim() === '') return {};
    const state = await this.loadState(chatId);
    return { ...(state?.values ?? {}) };
  }

  /** 批量读取（键为 roleId，值为该角色的状态表；保持输入 roleId 的键集）。 */
  async readMany(chatIds: Record<string, string>): Promise<Record<string, Record<string, number>>> {
    const entries = Object.entries(chatIds ?? {});
    const values = await Promise.all(entries.map(([, chatId]) => this.read(chatId)));
    const result: Record<string, Record<string, number>> = {};
    entries.forEach(([roleId], index) => {
      result[roleId] = values[index];
    });
    return result;
  }

  /**
   * 事务化写入：先全量校验（chatIdOf 可解析 / key 非空 / delta 有限数字），
   * 任一条非法则整批不写；全部合法才按 chatId 合并后逐条整快照写入，
   * 写入中途失败时尽力把已写 chatId 还原为原快照，仍返回 committed=false。
   */
  async apply(input: {
    effects: StateEffect[];
    chatIdOf: (roleId: string) => string;
  }): Promise<StateApplyResult> {
    const effects = Array.isArray(input?.effects) ? input.effects : [];
    const rejected: StateApplyResult['rejected'] = [];
    const accepted: Array<{ effect: StateEffect; chatId: string }> = [];

    for (const effect of effects) {
      const roleId = typeof effect?.roleId === 'string' ? effect.roleId : '';
      const key = typeof effect?.key === 'string' ? effect.key.trim() : '';
      let chatId = '';
      try {
        chatId = String(input.chatIdOf(roleId) ?? '').trim();
      } catch {
        chatId = '';
      }

      let reason = '';
      if (!roleId) {
        reason = 'roleId 为空';
      } else if (!chatId) {
        reason = 'chatIdOf 无法解析出有效 chatId';
      } else if (!key) {
        reason = 'key 为空';
      } else if (!Number.isFinite(effect.delta)) {
        reason = 'delta 不是有限数字';
      }

      if (reason) {
        rejected.push({ roleId, key, reason });
        continue;
      }
      accepted.push({ effect: { roleId, key, delta: effect.delta }, chatId });
    }

    // 任一条非法 → 整批不写
    if (rejected.length > 0) {
      return { applied: 0, rejected, committed: false };
    }
    if (accepted.length === 0) {
      return { applied: 0, rejected: [], committed: true };
    }

    // 按 chatId 归并，读取现有快照并合并 delta
    const grouped = new Map<string, StateEffect[]>();
    for (const { effect, chatId } of accepted) {
      const list = grouped.get(chatId) ?? [];
      list.push(effect);
      grouped.set(chatId, list);
    }

    const snapshots: RuntimeState[] = [];
    const commits: RuntimeState[] = [];
    try {
      for (const [chatId, list] of grouped) {
        const loaded = await this.loadState(chatId);
        const current: RuntimeState = loaded ?? { chatId, values: {}, updatedAt: Date.now() };
        snapshots.push(current);

        const values: Record<string, number> = { ...current.values };
        for (const effect of list) {
          const base = typeof values[effect.key] === 'number' && Number.isFinite(values[effect.key])
            ? values[effect.key]
            : 0;
          values[effect.key] = base + effect.delta;
        }
        commits.push({
          chatId,
          values,
          updatedAt: Date.now(),
          history: current.history,
        });
      }
    } catch (error) {
      const reason = `读取现有状态失败：${error instanceof Error ? error.message : String(error)}`;
      return {
        applied: 0,
        rejected: accepted.map(({ effect }) => ({ roleId: effect.roleId, key: effect.key, reason })),
        committed: false,
      };
    }

    const written: RuntimeState[] = [];
    try {
      for (const next of commits) {
        await this.saveState(next);
        written.push(next);
      }
    } catch (error) {
      // 补偿：按写入顺序逆序还原已落盘的 chatId，尽量保证「全成或全不成」
      for (let index = written.length - 1; index >= 0; index -= 1) {
        try {
          await this.saveState(snapshots[index]);
        } catch (restoreError) {
          console.error('[CharacterAdapter] 状态回滚失败:', snapshots[index]?.chatId, restoreError);
        }
      }
      const reason = `写入失败：${error instanceof Error ? error.message : String(error)}`;
      return {
        applied: 0,
        rejected: accepted.map(({ effect }) => ({ roleId: effect.roleId, key: effect.key, reason })),
        committed: false,
      };
    }

    return { applied: accepted.length, rejected: [], committed: true };
  }
}
