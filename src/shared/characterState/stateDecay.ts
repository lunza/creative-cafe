/**
 * 数值状态可选衰减纯函数。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 12.4
 * 位置：src/shared/characterState/ —— 主进程 service 与测试共用的单一事实来源。
 *
 * 规则：全局设置开启后，每轮 AI 更新时各数值向角色卡默认值回归固定步长（默认 2 点）。
 * 衰减在 delta 应用之后执行（先剧情增量、后自然回归），已到达默认值的键不衰减。
 */
import { clampStateValue, getScale } from './stageCalc';

/** 衰减配置 */
export interface DecayConfig {
  /** 是否开启衰减 */
  enabled: boolean;
  /** 每轮向默认值回归的步长（点数） */
  step: number;
}

/** 默认衰减配置：开启关闭由全局设置决定，步长默认 2 */
export const DEFAULT_DECAY: DecayConfig = { enabled: false, step: 2 };

/**
 * 应用一轮衰减：各数值向默认值回归 step 点（不足 step 时一步到位）。
 *
 * @param values 当前各键数值
 * @param defs 角色状态定义列表（提供 defaultValue）
 * @param config 衰减配置；enabled=false 时原样返回（无副作用）
 * @returns { values: 衰减后的数值映射; decayedKeys: 发生衰减的键列表 }
 */
export function applyStateDecay(
  values: Record<string, number>,
  defs: { key: string; defaultValue: number; min?: number; max?: number }[],
  config: DecayConfig | null | undefined,
): { values: Record<string, number>; decayedKeys: string[] } {
  const next: Record<string, number> = { ...values };
  const decayedKeys: string[] = [];
  if (!config || !config.enabled) return { values: next, decayedKeys };
  const step = Math.max(0, Math.min(Math.abs(config.step), 100));
  if (step === 0) return { values: next, decayedKeys };
  for (const def of defs ?? []) {
    const key = def?.key;
    if (!key) continue;
    const cur = next[key];
    if (!Number.isFinite(cur)) continue;
    const target = def.defaultValue;
    if (!Number.isFinite(target)) continue;
    if (cur === target) continue;
    const dir = cur > target ? -1 : 1;
    const newValue = clampStateValue(cur + dir * Math.min(step, Math.abs(cur - target)), getScale(def));
    if (newValue !== cur) {
      next[key] = newValue;
      decayedKeys.push(key);
    }
  }
  return { values: next, decayedKeys };
}
