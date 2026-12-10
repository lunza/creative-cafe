/**
 * 「AI 定义角色初始值」共享纯逻辑（提示词构造 / 输出解析 / 是否未配置判定）。
 *
 * [2026-10-24 新增] 从 CharacterStateConfigPanel.handleDefineInitialValues 抽出：
 * 状态配置面板的「AI 定义角色初始值」按钮与首轮对话的「自动补全初始值」必须
 * 走同一套提示词与解析规则（用户要求「方法不变，只添加一次调用」）。
 * 位置：src/shared/characterState/ —— 渲染进程两处调用 + 单测共用。
 */
import { getScale, STAGE_COUNT } from './stageCalc';
import type { CharacterStateDef } from './types';

/** 出厂默认值：对称型（-100~100，双极态度）为 0；绝对型（0~200 等单极量）为满值 max */
export function factoryDefaultValue(def: CharacterStateDef): number {
  const scale = getScale(def);
  return scale.min === -100 && scale.max === 100 ? 0 : scale.max;
}

/**
 * 是否「用户忘记设置角色初始值」：任一状态的默认值仍等于该范围的出厂默认值。
 * 出厂默认由状态配置面板写入（对称型默认 0 / 绝对型默认满值），用户若真去配置过，
 * 至少会让其中某一个键偏离出厂默认。
 */
export function hasUnsetInitialValues(defs: CharacterStateDef[]): boolean {
  if (!Array.isArray(defs) || defs.length === 0) return false;
  return defs.some(def => Number.isFinite(def.defaultValue) && Math.abs(def.defaultValue - factoryDefaultValue(def)) < 1e-9);
}

/** 解析结果：各键初始值 + 各键 AI 给出的理由（[2026-10-29] 理由用于面板展示） */
export interface InitialValuesParseResult {
  values: Record<string, number>;
  reasons: Record<string, string>;
}

/**
 * 容错解析 AI 输出的初始值 JSON 对象，钳制进各状态范围并取整。
 * 值支持两种形态（兼容旧提示词/弱模型）：
 * - 纯数字：{ "affinity": -20 }
 * - 带理由对象：{ "affinity": { "value": -20, "reason": "她刚搬来，对陌生人保持警惕" } }
 * 只返回能匹配到已有状态键且为有限数字的项。
 */
export function parseInitialValueResults(raw: string, defs: CharacterStateDef[]): InitialValuesParseResult | null {
  if (!raw) return null;
  const stripped = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(stripped.slice(start, end + 1));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const values: Record<string, number> = {};
    const reasons: Record<string, string> = {};
    for (const def of defs) {
      const sc = getScale(def);
      const rawValue = obj[def.key];
      const v = typeof rawValue === 'number'
        ? rawValue
        : rawValue && typeof rawValue === 'object' ? (rawValue as { value?: unknown }).value : undefined;
      if (typeof v === 'number' && Number.isFinite(v)) {
        values[def.key] = Math.max(sc.min, Math.min(sc.max, Math.round(v)));
        const reason = rawValue && typeof rawValue === 'object' ? (rawValue as { reason?: unknown }).reason : undefined;
        if (typeof reason === 'string' && reason.trim()) reasons[def.key] = reason.trim();
      }
    }
    return Object.keys(values).length > 0 ? { values, reasons } : null;
  } catch {
    return null;
  }
}

/** 兼容入口：只取初始值（忽略理由） */
export function parseInitialValues(raw: string, defs: CharacterStateDef[]): Record<string, number> | null {
  return parseInitialValueResults(raw, defs)?.values ?? null;
}

/**
 * 构造「AI 定义角色初始值」的 system/user 提示词。
 * 提示词内容与状态配置面板完全一致——两处调用必须同一方法。
 */
export function buildDefineInitialValuesPrompt(
  characterCardContext: string,
  defs: CharacterStateDef[]
): { system: string; user: string } {
  const stateLines = defs.map(def => {
    const sc = getScale(def);
    const s1 = def.stages[0]?.name ?? '（未定义）';
    const s20 = def.stages[STAGE_COUNT - 1]?.name ?? '（未定义）';
    return `- ${def.key}（${def.label}）：范围 ${sc.min}~${sc.max}，阶段 1 =「${s1}」，阶段 ${STAGE_COUNT} =「${s20}」`;
  }).join('\n');
  return {
    system: `你是角色扮演平台的角色数值状态设计师。用户给出一个角色卡的内容，以及它的全部数值状态（每个状态的名称、数值范围、最低阶段与最高阶段的含义）。你要结合这个角色的性格、身份、背景与初始处境，为【每一个】数值状态设定一个符合该角色设定的初始值（必须落在该状态范围内，取整）。不同角色因设定不同，初始值应各不相同——请基于这个角色此刻的真实状态合理推断，不要一律给 0 或中间值。
每个状态除初始值外，还要用一句话说明为什么该角色此刻是这个数值（结合角色卡中的性格、身份、背景或初始处境，说明具体依据，不要泛泛而谈"因为这是初始值"）。
只输出严格 JSON 对象，键为状态标识键，值为形如 { "value": 初始值数字, "reason": "一句话理由" } 的对象，例如 { "affinity": { "value": -20, "reason": "她刚搬来，对陌生邻居保持警惕" }, "hunger": { "value": 60, "reason": "刚吃过半顿饭，还有些饿" } }。不要输出任何多余文字、解释、markdown 或代码块标记。`,
    user: `角色卡内容：\n${characterCardContext}\n\n该角色的数值状态：\n${stateLines}\n\n请为每个状态设定符合该角色设定的初始值，并说明理由。`,
  };
}
