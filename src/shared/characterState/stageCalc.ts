/**
 * 数值驱动角色状态系统——阶段计算纯函数。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 6.3
 * 位置：src/shared/characterState/ —— 主进程与渲染进程共用的单一事实来源。
 *
 * 数值范围分两类（均由 min/max 决定，20 档位驱动）：
 * - 对称型（默认，min=-100/max=100）：好感度/信任度等双极态度。
 *   阶段公式 stage = clamp(floor((v+100)/10), 0, 19) + 1
 *   - v=-100 → floor(0/10)=0 → 阶段 1（极度憎恨锚点）
 *   - v=-90  → floor(10/10)=1 → 阶段 2（憎恨锚点）
 *   - v=+100 → floor(200/10)=20 → clamp 到 19 → 阶段 20
 * - 绝对型（min=0/max=200）：理智/健康等单极量。
 *   阶段公式 stage = clamp(floor(v/10), 0, 19) + 1
 *   - v=0 → 阶段 1，v=190~200 → 阶段 20
 *
 * 统一为通用公式 stage = clamp(floor((v-min)/width), 0, 19) + 1，width=(max-min)/20。
 * 所有函数新增可选 scale 参数，缺省回退对称型 DEFAULT_SCALE（向后兼容旧角色卡与既有测试）。
 */
import { StageDef } from './types';

export const STAGE_COUNT = 20;
/** 默认（对称型）下界，保留导出以兼容既有引用 */
export const STATE_MIN = -100;
/** 默认（对称型）上界，保留导出以兼容既有引用 */
export const STATE_MAX = 100;

/** 数值范围配置（决定 20 档位的锚点分布与 clamp 边界） */
export interface StateScale {
  /** 数值下界 */
  min: number;
  /** 数值上界 */
  max: number;
  /** 单档宽度 (max-min)/20 */
  width: number;
}

/** 默认对称型范围（-100~100），旧角色卡 / 未指定 min/max 时的回退 */
export const DEFAULT_SCALE: StateScale = { min: STATE_MIN, max: STATE_MAX, width: 10 };

/** 由状态定义取数值范围；min/max 缺失或非法（max<=min）→ 回退对称型 DEFAULT_SCALE */
export function getScale(def?: { min?: number; max?: number } | null): StateScale {
  if (def && Number.isFinite(def.min) && Number.isFinite(def.max) && (def.max as number) > (def.min as number)) {
    const min = def.min as number;
    const max = def.max as number;
    return { min, max, width: (max - min) / STAGE_COUNT };
  }
  return DEFAULT_SCALE;
}

/** 计算数值对应的 1-based 阶段索引（越界值先 clamp 再计算） */
export function stageIndex(value: number, scale: StateScale = DEFAULT_SCALE): number {
  const v = clampStateValue(value, scale);
  const raw = Math.floor((v - scale.min) / scale.width);
  return Math.min(Math.max(raw, 0), STAGE_COUNT - 1) + 1;
}

/** 数值 clamp 到 [scale.min, scale.max]（非有限数值回退 0 夹入范围——对称型/绝对型均得 0） */
export function clampStateValue(value: number, scale: StateScale = DEFAULT_SCALE): number {
  if (!Number.isFinite(value)) return Math.min(Math.max(0, scale.min), scale.max);
  return Math.min(Math.max(value, scale.min), scale.max);
}

/** 阶段锚点值（阶段下界）：anchor(i) = min + (i-1)*width */
export function anchorForIndex(index: number, scale: StateScale = DEFAULT_SCALE): number {
  return scale.min + (index - 1) * scale.width;
}

/** 根据数值取对应阶段定义（stages 数组必须含 20 项，缺失时回退最近可用阶段） */
export function stageOf(value: number, stages: StageDef[], scale: StateScale = DEFAULT_SCALE): StageDef | null {
  if (!stages || stages.length === 0) return null;
  const idx = stageIndex(value, scale);
  const exact = stages.find(s => s.index === idx);
  if (exact) return exact;
  // 自定义态阶段定义可能不完整：回退到最接近的阶段（防止 undefined 注入提示词）
  const sorted = [...stages].sort((a, b) => a.index - b.index);
  return idx <= sorted[0].index ? sorted[0] : sorted[sorted.length - 1];
}
