/**
 * 数值驱动角色状态系统——阶段瓶颈（Stage Gate）纯函数。
 *
 * [2026-12-27] 统一数值「跨阶段」门槛，替代此前分散的临时补丁：
 *  - 问题：好感度等关系类只升不降，模型每轮随手 +1，几十轮就顶满，阶段失去意义；
 *  - 方案：把「阶段」当作数值体系的骨架。每跨过 1 个阶段边界，都需要本轮（或累计）
 *    变化量 ≥ gate 点；不足时数值停在当前阶段边界内侧，**升与降一视同仁**。
 *
 * 语义：
 *  - gate 缺省 = ceil(单阶段宽度 / 2)：对称型 -100~100（宽 10）→ 5；绝对型 0~200（宽 10）→ 5；
 *  - gate = 0 → 该状态关闭瓶颈（旧行为，任何增减立即生效）；
 *  - 跨 n 阶需要 n × gate 的变化量，因此单轮大事件（表白/背叛）仍可一次跨多阶；
 *  - `accumulate=true` 时未破门的变化量记入 carry 下轮续算（仅自然回落使用，
 *    AI 剧情增减不累积，避免「连续多轮 +1」磨穿瓶颈）。
 *
 * 本模块是主进程与渲染进程共用的单一事实来源，不依赖任何运行时环境。
 */
import { clampStateValue, stageIndex, StateScale } from './stageCalc';

/** 阶段瓶颈解析：0 = 关闭；正数 = 每跨 1 阶所需变化量；缺省按阶段宽度一半自动计算 */
export function resolveStageGate(
  def: { stageGate?: number } | null | undefined,
  scale: StateScale
): number {
  const raw = def?.stageGate;
  if (raw === 0) return 0;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  return Math.max(1, Math.ceil(scale.width / 2));
}

export interface StageGateResult {
  /** 瓶颈后的最终数值（未破门时停在当前阶段边界内侧） */
  value: number;
  /** 未破门时剩余的变化量（带方向符号；0 表示无残留压力） */
  carry: number;
  /** 是否被瓶颈拦住（本轮的跨阶段被抑制） */
  gated: boolean;
  /** 实际跨过的阶段数（0 = 未跨阶段） */
  crossedStages: number;
  /** 被拦住时停靠的阶段边界值（供日志/提示使用，未拦住为 null） */
  boundary: number | null;
}

export interface StageGateParams {
  /** 变化前数值 */
  from: number;
  /** 期望变化后数值（已经过 maxDelta 与范围 clamp） */
  to: number;
  /** 该状态的数值范围 */
  scale: StateScale;
  /** 每跨 1 阶所需的最小变化量（resolveStageGate 的产物；≤0 表示不设限） */
  gate: number;
  /** 上轮累计的未破门变化量（带方向符号） */
  carry?: number;
  /** 是否累积未破门变化量（自然回落 true；AI 剧情增减 false） */
  accumulate?: boolean;
}

/**
 * 对一次「从 from 到 to」的数值变化施加阶段瓶颈。
 *
 * 判定流程：
 * 1. 计算 from/to 各自所属阶段；未跨阶段 → 直接放行；
 * 2. 跨 n 阶时要求可用变化量 ≥ n × gate；
 * 3. 不满足 → 数值停在边界内侧（升：下一阶下界 - 1；降：当前阶下界），
 *    剩余未用部分按方向记入 carry（accumulate=true 时）。
 */
export function gateStageChange(params: StageGateParams): StageGateResult {
  const { scale } = params;
  const gate = Number.isFinite(params.gate) ? params.gate : 0;
  const from = clampStateValue(params.from, scale);
  const to = clampStateValue(params.to, scale);
  const passThrough: StageGateResult = { value: to, carry: 0, gated: false, crossedStages: 0, boundary: null };

  if (gate <= 0 || to === from || scale.width <= 0) return passThrough;

  const fromStage = stageIndex(from, scale);
  const toStage = stageIndex(to, scale);
  const stages = Math.abs(toStage - fromStage);
  if (stages === 0) return passThrough;

  const dir = to > from ? 1 : -1;
  const magnitude = Math.abs(to - from);
  const prevCarry = params.accumulate && typeof params.carry === 'number' && Math.sign(params.carry) === dir
    ? Math.abs(params.carry)
    : 0;
  const available = magnitude + prevCarry;
  const required = gate * stages;

  // 变化量足够：放行（一次跨多阶也允许，因为剧情量足够大）
  if (available >= required) {
    return { value: to, carry: 0, gated: false, crossedStages: stages, boundary: null };
  }

  // 变化量不足：停在当前阶段边界内侧
  const boundaryRaw = dir > 0
    ? scale.min + fromStage * scale.width // 下一阶段下界（= 当前阶段上界）
    : scale.min + (fromStage - 1) * scale.width; // 当前阶段下界
  const boundary = clampStateValue(boundaryRaw, scale);
  const edge = dir > 0 ? Math.ceil(boundary) - 1 : Math.ceil(boundary);
  const value = dir > 0
    ? Math.min(to, Math.max(edge, from))
    : Math.max(to, Math.min(edge, from));
  const applied = Math.abs(value - from);
  const remaining = Math.max(0, available - applied);

  return {
    value,
    carry: params.accumulate && remaining > 0 ? remaining * dir : 0,
    gated: true,
    crossedStages: 0,
    boundary,
  };
}
