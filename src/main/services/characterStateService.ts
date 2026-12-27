/**
 * 数值驱动角色状态系统——运行时状态存储服务（主进程）。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 7.2
 *
 * per-chatId 持久化当前数值快照（chatId 与消息存储同源：deriveChatId(characterCardId)）。
 * 存储路径：{userData}/data/memories/state/<chatId>.json（与记忆表格同 data/memories 根）。
 *
 * 职责边界：
 * - load：读取状态；文件不存在/损坏 → 回退角色卡默认值（各 def.defaultValue）
 * - save：持久化完整快照（手动编辑 / 首轮初始化用）
 * - update：对一组 delta 执行【度量衡钳制】后落库并追加历史 —— 度量衡权威执行点，
 *   渲染层无法绕过钳制（spec：防单轮大幅波动 / 短时触顶触底）
 * - reset：清空回退角色卡默认值（新对话 / 清空历史触发）
 * - appendHistory：追加单轮快照（保留近 20 轮，Task 12 趋势折线数据源）
 *
 * 纯数据层（类型 / 钳制 / 阶段计算）统一从 src/shared/characterState 导入，主渲染共用。
 */
import fs from 'fs/promises';
import path from 'path';
import { mkdirSync } from 'fs';
import { getUserDataPath } from '../utils/appPath';
import { clampDeltaForDef } from '../../shared/characterState/deltaClamp';
import { applyStateDecay, DEFAULT_DECAY, DecayConfig } from '../../shared/characterState/stateDecay';
import { gateStageChange, resolveStageGate } from '../../shared/characterState/stageGate';
import { getScale } from '../../shared/characterState/stageCalc';
import { defaultValuesFrom } from '../../shared/characterState/initialValueMatcher';
import {
  RuntimeState,
  StateHistoryEntry,
  CharacterStateDef,
  StateUpdate,
  StateChangeRecord,
} from '../../shared/characterState/types';
import { buildStateChangeRecords } from '../../shared/characterState/stateChanges';
import { getStateVersionService, StateVersionService } from './StateVersionService';

/** 历史快照保留轮数（近 20 轮，趋势折线数据源） */
const HISTORY_LIMIT = 20;

/** 将 chatId 规整为安全文件名（防路径穿越：剥离 / \ 与 .. 序列） */
function sanitizeChatId(chatId: string): string {
  return String(chatId ?? '').replace(/[/\\]/g, '_').replace(/\.\./g, '_').trim() || 'default';
}

export class CharacterStateService {
  private stateDir: string;
  private readonly versionService: StateVersionService;

  /**
   * @param baseDir 可选数据根目录（测试注入临时目录用）；缺省为 Electron userData 路径。
   * @param versionService 可选数值版本服务（测试注入内存 fake）；缺省为全局单例。
   */
  constructor(baseDir?: string, versionService?: StateVersionService) {
    const root = baseDir ?? getUserDataPath();
    this.stateDir = path.join(root, 'data', 'memories', 'state');
    this.versionService = versionService ?? getStateVersionService();
    this.ensureDirectories();
  }

  private ensureDirectories(): void {
    try {
      mkdirSync(this.stateDir, { recursive: true });
    } catch {
      /* 目录创建失败时由后续读写抛出真实错误 */
    }
  }

  private filePath(chatId: string): string {
    return path.join(this.stateDir, `${sanitizeChatId(chatId)}.json`);
  }

  /** 由角色卡状态定义构造默认 values（各 def.defaultValue，统一 clamp 到各自范围） */
  private defaultsFrom(defs: CharacterStateDef[]): Record<string, number> {
    return defaultValuesFrom(defs ?? []);
  }

  /**
   * load：读取 per-chatId 运行时状态。
   * 文件不存在 / JSON 损坏 → 回退角色卡默认值（values = 各 def.defaultValue）。
   * 角色卡后新增的状态键（旧快照缺失）用默认值补齐，已有键以已存值为准。
   */
  async load(chatId: string, defs: CharacterStateDef[]): Promise<RuntimeState> {
    try {
      const raw = await fs.readFile(this.filePath(chatId), 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.values && typeof parsed.values === 'object') {
        const merged: Record<string, number> = { ...this.defaultsFrom(defs), ...parsed.values };
        return {
          chatId: typeof parsed.chatId === 'string' && parsed.chatId ? parsed.chatId : chatId,
          values: merged,
          updatedAt: Number.isFinite(parsed.updatedAt) ? (parsed.updatedAt as number) : Date.now(),
          history: Array.isArray(parsed.history) ? (parsed.history as StateHistoryEntry[]) : undefined,
          pressures: parsed.pressures && typeof parsed.pressures === 'object' && !Array.isArray(parsed.pressures)
            ? (parsed.pressures as Record<string, number>)
            : undefined,
        };
      }
    } catch {
      /* 不存在或损坏 → 走默认回退 */
    }
    return { chatId, values: this.defaultsFrom(defs), updatedAt: Date.now() };
  }

  /** _persist：仅写 JSON 落盘（不记录版本）。供 appendHistory / reset / save 内部复用，避免重复记录。 */
  private async _persist(state: RuntimeState): Promise<RuntimeState> {
    const next: RuntimeState = {
      chatId: state.chatId,
      values: { ...state.values },
      updatedAt: Date.now(),
      history: state.history,
      pressures: state.pressures,
    };
    this.ensureDirectories();
    await fs.writeFile(this.filePath(next.chatId), JSON.stringify(next, null, 2), 'utf-8');
    return next;
  }

  /** save：持久化完整运行时状态（刷新 updatedAt）+ 旁路记录版本（手动编辑 / 首轮初始化 / 回退写回）。 */
  async save(state: RuntimeState, triggerType: 'manual' | 'init' | 'rollback' = 'manual'): Promise<RuntimeState> {
    const next = await this._persist(state);
    await this.versionService.recordVersion(state.chatId, { values: next.values, triggerType });
    return next;
  }

  /**
   * update：对当前状态应用一组 delta，经度量衡钳制后落库并追加历史。
   * @param deltas AI 标签解析出的原始增量（未钳制）
   * @param maxDelta 单轮最大变动幅度（默认 10，用户可调 5/10/15/20）
   * @param decay 可选衰减配置（Task 12.4）：开启后 delta 应用完毕，各数值向角色卡默认值回归固定步长
   * @returns { state: 更新后的运行时状态; logs: 各键钳制日志（供 addLog 展示） }
   */
  async update(
    chatId: string,
    defs: CharacterStateDef[],
    deltas: StateUpdate[],
    maxDelta: number = 10,
    decay?: DecayConfig | null
  ): Promise<{ state: RuntimeState; logs: string[]; previousValues: Record<string, number>; changes: StateChangeRecord[] }> {
    const current = await this.load(chatId, defs);
    const safeDefs = defs ?? [];
    const defByKey = new Map(safeDefs.map(d => [d.key, d]));
    // [2026-12-27] 气泡展示：收集 AI 给出的变更理由（key → 理由），供本轮变更记录使用
    const reasons: Record<string, string> = {};
    // [2026-10-20] AI 有时把 STATE_UPDATE 标签写成中文标签（如"理智值"）而非键名，此前一律落入
    // "忽略未知键"，数值永远不变（表现为"对话轮数值不动"）。此处允许按 label 反查键（key 优先，label 兜底）。
    const defByLabel = new Map(
      safeDefs.filter(d => typeof d.label === 'string' && d.label.trim()).map(d => [d.label.trim(), d])
    );
    const logs: string[] = [];
    const values: Record<string, number> = { ...current.values };
    // [2026-12-07] 本轮 AI 明确调整过的键不参与自然回落（回落只作用于“未被提及”的状态）
    const updatedKeys = new Set<string>();
    for (const upd of deltas ?? []) {
      if (!upd || typeof upd.key !== 'string') {
        logs.push(`忽略未知键 ${upd ? String(upd.key) : 'null'}`);
        continue;
      }
      // 按该键的定义取数值范围（对称型 -100~100 / 绝对型 0~200），触顶触底与 clamp 各按自身范围
      const def = defByKey.get(upd.key) ?? defByLabel.get(upd.key.trim());
      if (!def) {
        logs.push(`忽略未知键 ${upd.key}`);
        continue;
      }
      const r = clampDeltaForDef(def, values[def.key] ?? 0, upd.delta, maxDelta);
      // [2026-12-27] 阶段瓶颈：跨阶段需要单轮足够大的剧情变化（升与降同一规则）。
      // AI 剧情增减不累积压力（accumulate=false），避免连续小增量磨穿阶段。
      const scale = getScale(def);
      const gated = gateStageChange({
        from: values[def.key] ?? 0,
        to: r.newValue,
        scale,
        gate: resolveStageGate(def, scale),
        accumulate: false,
      });
      values[def.key] = gated.value;
      updatedKeys.add(def.key);
      // [2026-12-27] 记录 AI 给出的变更理由（同键多条取最后一条），供气泡展示
      if (upd.reason && upd.reason.trim()) reasons[def.key] = upd.reason.trim().slice(0, 80);
      if (gated.gated) {
        logs.push(`${def.key}: ${r.log}（阶段瓶颈：跨阶段需单轮变化 ≥ ${resolveStageGate(def, scale)}，本轮停在阶段边界 ${gated.boundary}）`);
      } else {
        logs.push(`${def.key}: ${r.log}`);
      }
    }
    // 自然回落：先剧情增量、后回归；本轮已调整的键跳过（updatedKeys）
    // [2026-12-27] 回落同样受阶段瓶颈约束，未破门的变化量记入 pressures 下轮续算
    const decayResult = applyStateDecay(
      values,
      defs,
      decay ?? DEFAULT_DECAY,
      updatedKeys,
      current.pressures ?? null,
    );
    const finalValues = decayResult.values;
    for (const key of decayResult.decayedKeys) {
      logs.push(`${key}: 衰减 → ${finalValues[key]}`);
    }
    const state = await this.appendHistory({
      ...current,
      values: finalValues,
      chatId,
      pressures: decayResult.pressures,
    });
    // 旁路记录数值版本（triggerType='ai'，携带本轮原始 deltas 供审计/回退），失败不影响返回值
    await this.versionService.recordVersion(chatId, { values: finalValues, deltas, triggerType: 'ai' });
    // [2026-12-27] 本轮变更记录：前后快照对比 + AI 理由，挂到 assistant 气泡展示（PC / 移动端共用）
    // aiUpdatedKeys 用于区分「AI 调整但旧格式没写理由」与「自然回落」，避免把前者误标成回落
    const changes = buildStateChangeRecords(safeDefs, current.values, finalValues, reasons, updatedKeys);
    return { state, logs, previousValues: { ...current.values }, changes };
  }

  /** appendHistory：追加一轮快照（保留近 20 轮）并落库。用 _persist 避免触发版本记录（版本由 update 单独记 'ai'）。 */
  async appendHistory(state: RuntimeState): Promise<RuntimeState> {
    const snapshot: StateHistoryEntry = { timestamp: Date.now(), values: { ...state.values } };
    const history = [...(state.history ?? []), snapshot].slice(-HISTORY_LIMIT);
    const next: RuntimeState = { ...state, history, updatedAt: Date.now() };
    await this._persist(next);
    return next;
  }

  /** [2026-12-27] 彻底删除某会话的状态快照与版本（删除对话会话时级联清理）。 */
  async delete(chatId: string): Promise<void> {
    try {
      await fs.unlink(this.filePath(chatId));
    } catch {
      /* 不存在则忽略 */
    }
    try {
      await this.versionService.deleteAll(chatId);
    } catch {
      /* 版本清理失败不影响主流程 */
    }
  }

  /** reset：清空运行时状态，回退角色卡默认值（新对话 / 清空历史触发）+ 旁路记录版本（'reset'）。 */
  async reset(chatId: string, defs: CharacterStateDef[]): Promise<RuntimeState> {
    try {
      await fs.unlink(this.filePath(chatId));
    } catch {
      /* 不存在则忽略 */
    }
    const next = await this._persist({ chatId, values: this.defaultsFrom(defs), updatedAt: Date.now() });
    await this.versionService.recordVersion(chatId, { values: next.values, triggerType: 'reset' });
    return next;
  }

  /**
   * [2026-12-18] 会话标识迁移：把旧 chatId 的状态文件改挂到新 chatId。
   * - 同步改写文件内 chatId 字段（否则 load 会拿到旧 chatId 并写回旧路径）；
   * - 目标文件已存在时不覆盖，返回 false。
   */
  async renameChat(oldChatId: string, newChatId: string): Promise<boolean> {
    if (!oldChatId || !newChatId || oldChatId === newChatId) return false;
    const src = this.filePath(oldChatId);
    const dest = this.filePath(newChatId);
    if (src === dest) return false;
    try {
      await fs.access(src);
    } catch {
      return false;
    }
    try {
      await fs.access(dest);
      return false;
    } catch {
      /* 目标不存在 → 继续迁移 */
    }
    try {
      const raw = await fs.readFile(src, 'utf-8');
      let parsed: any = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
      if (parsed && typeof parsed === 'object') {
        await fs.writeFile(dest, JSON.stringify({ ...parsed, chatId: newChatId }, null, 2), 'utf-8');
        await fs.unlink(src);
      } else {
        await fs.rename(src, dest);
      }
      return true;
    } catch (err) {
      console.warn('[CharacterState] renameChat failed:', oldChatId, '→', newChatId, err instanceof Error ? err.message : String(err));
      return false;
    }
  }
}

/** 惰性单例（避免模块顶层副作用；主进程 IPC 使用）。 */
let _instance: CharacterStateService | null = null;
export function getCharacterStateService(): CharacterStateService {
  if (!_instance) _instance = new CharacterStateService();
  return _instance;
}
