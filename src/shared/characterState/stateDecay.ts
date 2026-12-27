/**
 * 数值状态自然回落纯函数。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 12.4
 * [2026-12-07] 重做（用户报障：角色状态只升不降、几轮就触顶）：
 *  - 旧实现只在全局开关开启时生效，而开关默认关闭 → 平时完全不会回落；
 *  - 旧实现对本轮 AI 已明确调整的键也照样衰减，与设置说明「未调整某数值时回归」不符；
 *  - 旧实现对所有状态一视同仁，好感度这类关系量也会被拉回默认值。
 *
 * 新规则：
 *  1. 本轮 AI 明确输出过增量的键（含 0）视为“有事件”，不做回落；
 *  2. 未提及的键按状态类型决定是否回落：
 *     - 显式 decayStep 优先（0 = 关闭，允许逐状态覆盖）；
 *     - 瞬时类状态（情欲/愤怒/恐惧/疲惫/压力/理智等）默认每轮回落 3 点；
 *     - 关系类状态（好感/信任/亲密等）默认不回落，避免慢热关系被强行拉回；
 *     - 其他未知状态默认不回落（用户可在状态配置里手动设置）。
 *  3. 全局 stateDecay 开关仍保留：开启后所有键都按 step 回落（显式 decayStep 仍优先），
 *     用于“希望整体随时间淡化”的玩法。
 *  4. 回落目标取 decayTarget，缺省为角色卡初始值 defaultValue。
 */
import { clampStateValue, getScale } from './stageCalc';
import { gateStageChange, resolveStageGate } from './stageGate';

/** 衰减配置 */
export interface DecayConfig {
  /** 是否开启全局回落（对所有键生效） */
  enabled: boolean;
  /** 每轮向默认值回归的步长（点数） */
  step: number;
}

/** 默认衰减配置：全局关闭，步长默认 2（未显式设置的状态按类型自动决定） */
export const DEFAULT_DECAY: DecayConfig = { enabled: false, step: 2 };

/** 瞬时类状态未显式配置时的默认回落步长 */
export const DEFAULT_TRANSIENT_DECAY_STEP = 3;

/** 瞬时/情绪/生理类状态（无相关剧情时应自然回落；理智、淫乱等长期量不在此列，可手动配置） */
const TRANSIENT_STATE_PATTERN = /(情欲|性欲|欲望|发情|兴奋|愤怒|怒气|怒意|恐惧|害怕|惊恐|紧张|焦虑|羞耻|尴尬|疲惫|疲劳|困倦|压力|饥饿|口渴|醉意|醉酒|lust|arousal|desire|anger|rage|fury|fear|panic|anxiety|stress|fatigue|tired|exhaust|hunger|thirst|drunk)/i;

/** 关系/态度类状态（默认不自动回落，避免慢热关系被拉回） */
const RELATION_STATE_PATTERN = /(好感|信任|信赖|爱意|爱恋|依赖|亲密|羁绊|affinity|trust|love|bond|intimacy|relationship)/i;

export interface DecayStateDefLike {
  key: string;
  label?: string;
  defaultValue: number;
  min?: number;
  max?: number;
  /** 显式回落步长（0 = 不回落；缺省按状态类型自动判断） */
  decayStep?: number;
  /** 回落目标值（缺省 defaultValue） */
  decayTarget?: number;
  /** 阶段瓶颈阈值（0=关闭；缺省按阶段宽度一半自动） */
  stageGate?: number;
}

/** 是否瞬时类状态（显式 decayStep 不参与判断） */
export function isTransientStateDef(def: Pick<DecayStateDefLike, 'key' | 'label'> | null | undefined): boolean {
  if (!def) return false;
  const text = `${def.key ?? ''} ${def.label ?? ''}`.trim();
  if (!text) return false;
  if (RELATION_STATE_PATTERN.test(text)) return false;
  return TRANSIENT_STATE_PATTERN.test(text);
}

/**
 * 解析某状态本轮的回落步长。
 * 优先级：显式 decayStep > 全局开关 step > 瞬时类默认步长 > 0（不回落）。
 */
export function resolveDecayStep(
  def: DecayStateDefLike,
  config?: DecayConfig | null
): number {
  if (typeof def?.decayStep === 'number' && Number.isFinite(def.decayStep) && def.decayStep >= 0) {
    return Math.min(def.decayStep, 100);
  }
  if (config?.enabled) {
    return Math.max(0, Math.min(Math.abs(config.step), 100));
  }
  return isTransientStateDef(def) ? DEFAULT_TRANSIENT_DECAY_STEP : 0;
}

/**
 * 应用一轮回落：未在本轮被 AI 调整的键，向 decayTarget/defaultValue 回归。
 *
 * [2026-12-27] 引入统一「阶段瓶颈」：回落同样不能随便跨阶段，必须累计足够的变化量
 * （每跨 1 阶需累计 gate 点）。未攒够时数值停在当前阶段边界，差额记入 pressures 下轮续算；
 * 因此瞬时状态仍能稳步回落，但不会一轮跳好几阶。
 *
 * @param values 当前各键数值
 * @param defs 状态定义列表（提供 defaultValue / decayStep / decayTarget / stageGate）
 * @param config 全局回落配置（可为 null/undefined，此时按状态类型自动判断）
 * @param updatedKeys 本轮 AI 明确调整过的键（这些键不回落）
 * @param pressures 各键已累计但尚未破门的回落压力（上一轮 applyStateDecay 的产物）
 * @returns { values, decayedKeys, pressures }
 */
export function applyStateDecay(
  values: Record<string, number>,
  defs: DecayStateDefLike[],
  config: DecayConfig | null | undefined,
  updatedKeys?: Iterable<string>,
  pressures?: Record<string, number> | null,
): { values: Record<string, number>; decayedKeys: string[]; pressures: Record<string, number> } {
  const next: Record<string, number> = { ...values };
  const decayedKeys: string[] = [];
  const skip = new Set<string>(updatedKeys ?? []);
  const nextPressures: Record<string, number> = {};
  for (const def of defs ?? []) {
    const key = def?.key;
    if (!key) continue;
    const prevPressure = typeof pressures?.[key] === 'number' && Number.isFinite(pressures[key])
      ? (pressures[key] as number)
      : 0;
    if (skip.has(key)) {
      // 本轮 AI 已明确调整该键：回落不生效，累计压力作废
      if (prevPressure !== 0) nextPressures[key] = 0;
      continue;
    }
    const cur = next[key];
    if (!Number.isFinite(cur)) continue;

    const step = resolveDecayStep(def, config);
    if (step <= 0) {
      if (prevPressure !== 0) nextPressures[key] = 0;
      continue;
    }

    const target = typeof def.decayTarget === 'number' && Number.isFinite(def.decayTarget)
      ? def.decayTarget
      : def.defaultValue;
    if (!Number.isFinite(target)) continue;
    const scale = getScale(def);
    const clampedTarget = clampStateValue(target, scale);
    if (cur === clampedTarget) continue;

    const dir = cur > clampedTarget ? -1 : 1;
    const desired = clampStateValue(cur + dir * Math.min(step, Math.abs(cur - clampedTarget)), scale);
    const gated = gateStageChange({
      from: cur,
      to: desired,
      scale,
      gate: resolveStageGate(def, scale),
      carry: prevPressure,
      accumulate: true,
    });
    if (gated.value !== cur) {
      next[key] = gated.value;
      decayedKeys.push(key);
    }
    if (gated.carry !== 0) nextPressures[key] = gated.carry;
  }
  return { values: next, decayedKeys, pressures: nextPressures };
}
