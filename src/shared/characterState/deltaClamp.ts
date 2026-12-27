/**
 * 数值驱动角色状态系统——加减度量衡钳制。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 6.5
 * 位置：src/shared/characterState/ —— 主进程（update 落库前的度量衡权威执行点）
 * 与渲染进程（预览/展示）共用的单一事实来源。
 *
 * 解决当前 AI 对参数调整幅度把控不准的问题（异常：单轮数值大幅波动、
 * 短时间触顶触底）。钳制规则：
 * 1. |delta| > maxDelta → 截断到 ±maxDelta（默认 10，用户可调 5/10/15/20）
 * 2. 触顶（value=100 且 delta>0）/ 触底（value=-100 且 delta<0）→ 忽略同向 delta（newValue=原值）
 * 3. 反向 delta 在触顶触底时正常生效（100 时 delta=-5 照常扣减）
 * 4. 每次钳制记录日志（reason），供调试与 Task 9 的 addLog 展示
 *
 * 度量衡四级（Task 9.2 注入提示词，约束 AI 的原始输出幅度；
 * [2026-12-07] 档位收紧以抑制“只升不降、几轮触顶”，运行时 maxDelta 硬钳制不变）：
 * - 微调 ±0~1：日常寒暄、轻微态度波动（日常正向最多 +1）
 * - 中等 ±2~4：明显的态度变化（一次真诚的帮助/一次冒犯）
 * - 重大 ±5~10：关键剧情事件（表白、背叛、救命之恩）
 * - 极端 至多 ±15：颠覆性事件（且单轮至多一个状态触发极端档）
 */
import { clampStateValue, getScale, StateScale, DEFAULT_SCALE } from './stageCalc';
import type { CharacterStateDef } from './types';

export interface ClampResult {
  /** 钳制后的实际变动量（触顶触底同向忽略时为 0） */
  delta: number;
  /** 应用 delta 后的新数值（已 clamp 到 [-100, 100]） */
  newValue: number;
  /** 是否被 maxDelta 截断 */
  wasTruncated: boolean;
  /** 是否因触顶触底被忽略 */
  wasIgnored: boolean;
  /** 日志记录（人类可读，供 addLog / 调试） */
  log: string;
}

/**
 * 对单键 delta 执行度量衡钳制。
 * @param value 当前数值
 * @param delta AI 输出的原始变动量（未经钳制）
 * @param maxDelta 单轮最大变动幅度（默认 10）
 * @param scale 数值范围（决定触顶触底边界与 clamp）；缺省对称型 [-100,100]
 */
export function clampDelta(value: number, delta: number, maxDelta: number = 10, scale: StateScale = DEFAULT_SCALE): ClampResult {
  const current = clampStateValue(value, scale);
  const safeMaxDelta = Number.isFinite(maxDelta) && maxDelta > 0 ? maxDelta : 10;

  // 规则 1：超范围截断
  let effectiveDelta = delta;
  let wasTruncated = false;
  if (Math.abs(delta) > safeMaxDelta) {
    effectiveDelta = delta > 0 ? safeMaxDelta : -safeMaxDelta;
    wasTruncated = true;
  }

  // 规则 2：触顶触底同向忽略
  const atCeiling = current >= scale.max && effectiveDelta > 0;
  const atFloor = current <= scale.min && effectiveDelta < 0;
  const wasIgnored = atCeiling || atFloor;
  if (wasIgnored) {
    const reason = atCeiling ? `已触顶(${scale.max})，同向增量忽略` : `已触底(${scale.min})，同向减量忽略`;
    return {
      delta: 0,
      newValue: current,
      wasTruncated,
      wasIgnored: true,
      log: `${reason}（原 delta=${delta}${wasTruncated ? `，已截断为 ${effectiveDelta}` : ''}）`,
    };
  }

  // 阶段瓶颈（跨阶段需足够大的单轮变化）在 characterStateService 中经 stageGate 统一执行，
  // 本函数只负责「截断 + 触顶触底」两道度量衡。
  const newValue = clampStateValue(current + effectiveDelta, scale);
  let log = `${current} ${effectiveDelta >= 0 ? '+' : ''}${effectiveDelta} → ${newValue}`;
  if (wasTruncated) log += `（截断 |${delta}|→±${safeMaxDelta}）`;

  return {
    delta: effectiveDelta,
    newValue,
    wasTruncated,
    wasIgnored: false,
    log,
  };
}

/**
 * 按状态定义对单键 delta 执行度量衡钳制（取该 def 的 min/max 作为范围）。
 * 主进程运行时更新入口：每个键可能有自己的范围（对称型/绝对型）。
 */
export function clampDeltaForDef(def: CharacterStateDef | undefined, value: number, delta: number, maxDelta: number = 10): ClampResult {
  return clampDelta(value, delta, maxDelta, getScale(def));
}
