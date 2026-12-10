/**
 * 法官裁决有界校验器（L2「部分采纳」的判定核心）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 0.4
 * 依据：`.trae/specs/redesign-trpg-optimal-architecture/spec.md` 四、4.1 输出契约 /
 * 4.2 有界校验 / 4.3 失败三级降级。
 *
 * 职责：
 * - 把法官的不可信 JSON 输出规范化为 `JudgeReportV3`；
 * - 丢弃非法条目并记录可定位的 `rejected` 列表（供 L1 回灌重试使用）；
 * - 给出 `degradedLevel`：none（全合法）/ partial（部分采纳）/ full（无可用内容，走 L3 全文旁白）。
 *
 * 约束：领域层零副作用，不依赖 React / Electron / zustand。
 */
import type { CharacterStateDef } from '../../../../../shared/characterState/types';
import type {
  ChatSessionV3,
  TrpgRolePermissionV3,
} from '../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../shared/types/groupChat.types';

/** 裁决结果三值枚举（spec 4.1）。 */
export type JudgeOutcome = 'success' | 'partial' | 'failure';

/** 单条状态变更效果：`角色 + 状态 key + 增量`。 */
export interface JudgeEffect {
  roleId: string;
  key: string;
  delta: number;
}

/** 单条角色裁决。 */
export interface JudgeRuling {
  roleId: string;
  actionId?: string;
  outcome: JudgeOutcome;
  summary: string;
  effects: JudgeEffect[];
}

/** 定向消息：仅发送给 `to` 中的席位。 */
export interface JudgeDirected {
  to: string[];
  content: string;
}

/** 法官一轮裁决的规范化产物（spec 4.1 输出契约）。 */
export interface JudgeReportV3 {
  narration: string[];
  rulings: JudgeRuling[];
  directed: JudgeDirected[];
  hidden: string[];
  nextPhase: 'next_round' | 'ended';
  roundBrief: string;
  /**
   * [2026-11-09] 本轮结算表（用户要求「用表格更直观地输出结算」）。
   *
   * 结构已由 `judgeProtocol.parseJudgeReport` 归一化，这里只承载、不做业务校验：
   * 结算表是展示层产物，任何非法行都已在解析阶段丢弃，不影响 rulings 的严格校验。
   */
  settlement?: Array<{ item: string; value: string; change: string; note?: string }>;
}

/** 被丢弃 / 截断的条目，`path` 采用 `rulings[0].effects[1].key` 这类可定位格式。 */
export interface RejectedItem {
  path: string;
  reason: string;
}

/** 校验选项。 */
export interface ValidationOptions {
  /** 各角色当前状态值，用于 delta 夹紧后不越出 min/max（缺省不做数值边界夹紧） */
  stateValues?: Record<string, Record<string, number>>;
}

/** 校验结果。 */
export interface ValidationResult {
  /** 是否至少保留了一条可用内容（narration / ruling / directed / hidden 任一） */
  accepted: boolean;
  /** 规范化后的裁决（accepted=false 时为 undefined） */
  report?: JudgeReportV3;
  rejected: RejectedItem[];
  /** none=全合法；partial=丢弃了部分非法条目；full=无任何可用内容，需走 L3 全文旁白 */
  degradedLevel: 'none' | 'partial' | 'full';
  /**
   * [2026-11-10] 旁白来源计数：用来区分「模型写得太碎」与「定向消息被降级」，
   * 由调用方（执行器）写进日志与判官尝试记录。
   */
  narrationStats?: {
    /** 模型写的 narration 条数（原始） */
    modelNarration: number;
    /** 定向消息降级来的公开旁白条数（原始） */
    degradedDirected: number;
    /** 最终进入 report.narration 的条数 */
    keptNarration: number;
  };
  /**
   * [2026-11-10] 状态结算统计：用来在**发布阶段**审计「模型给了 effects，但一条都没通过校验」。
   *
   * 背景：本局角色卡 `stateDefs=[]`（无状态定义）时，`effects[].key` 白名单为空，
   * 法官的每条 effect 都会被拒；但 `accepted` 只看 narration/rulings/directed/hidden，
   * 于是整轮**仍然 accepted**、结算表照发，而状态一个都没落库——用户完全看不出来。
   */
  effectsStats?: {
    /** 模型给出的 effects 条数（原始，仅统计已通过裁决校验的 rulings） */
    modelEffects: number;
    /** 最终保留的 effects 条数 */
    keptEffects: number;
    /** 是否「给了 effects 但全被拒」 */
    droppedAllEffects: boolean;
  };
}

/** delta 的硬性绝对值上限（spec 4.2）。 */
const MAX_DELTA = 100;
/** 单角色单轮 effects 条数上限（spec 4.2）。 */
const MAX_EFFECTS_PER_ROLE = 5;
/**
 * **模型亲手写的**公开旁白条数上限（spec 4.2）。
 *
 * [2026-11-10] 唯一真源：`judgeProtocol` 的硬上限提示词与这里的校验共用本常量，
 * 不再各写一份（此前两处都是 8，改一处就会「提示词说 8 条、校验按 6 条截断」）。
 *
 * 注意：本上限**只约束模型写的 narration**。「定向消息找不到目标、降级成的公开旁白」
 * 不占这个名额（见 `NarrationEntry.source`），否则收敛碎片会把定向信息静默砍掉。
 */
export const MAX_NARRATION_ITEMS = 2;
/** 公开旁白合计字数上限（spec 4.2）。 */
const MAX_NARRATION_CHARS = 1200;
/**
 * [2026-11-10] 定向消息降级旁白的**预留**字数额度（从 `MAX_NARRATION_CHARS` 里划出）。
 *
 * 理由：降级旁白是「定向信息的最后一条生路」，与模型旁白共用单一额度时，
 * 模型只要写满 1200 字就必然把它挤掉（实测：1200 字模型旁白 + 1 条降级定向 → 降级条目被丢）。
 * 预留一份独立额度，既保证它活下来，也不让模型旁白膨胀——**总额度仍是 1200**。
 */
const MAX_DEGRADED_NARRATION_CHARS = 400;
/** 定向消息降级为公开旁白时的前缀。 */
const PUBLIC_PREFIX = '（公开）';

/** 合并后的旁白条目，保留来源路径以便记录截断位置。 */
interface NarrationEntry {
  text: string;
  path: string;
  /**
   * [2026-11-10] 来源：`model` = 模型写的 narration；
   * `degraded_directed` = 定向消息找不到合法目标、降级成的公开旁白。
   * 两者共用总字数上限，但只有 `model` 受条数上限约束。
   */
  source: 'model' | 'degraded_directed';
}

/** 判断是否为非数组的普通对象。 */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 数值夹紧（容忍 lower > upper 的非法配置）。 */
function clamp(value: number, lower: number, upper: number): number {
  const lo = Math.min(lower, upper);
  const hi = Math.max(lower, upper);
  return Math.min(Math.max(value, lo), hi);
}

/** 读取顶层数组字段；字段缺失按空数组处理，类型错误记录 rejected 后按空数组处理。 */
function readArray(
  raw: Record<string, unknown>,
  key: string,
  rejected: RejectedItem[],
): unknown[] {
  const value = raw[key];
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    rejected.push({ path: key, reason: `字段 ${key} 不是数组，已忽略` });
    return [];
  }
  return value;
}

/** 读取某角色当前状态值（运行时数据异常时按缺省处理）。 */
function readRoleStateValues(
  options: ValidationOptions | undefined,
  roleId: string,
): Record<string, unknown> | undefined {
  const values: unknown = options?.stateValues?.[roleId];
  return isPlainRecord(values) ? values : undefined;
}

/** 判断目标角色是否允许接收定向消息（未配置权限时视为允许）。 */
function canReceiveDirected(
  roleId: string,
  permissions: Record<string, TrpgRolePermissionV3> | undefined,
): boolean {
  const permission = permissions?.[roleId];
  return permission ? permission.canReceiveDirected !== false : true;
}

/** 校验单条效果：key 白名单 + delta 有限性 + 双重夹紧。 */
function validateEffect(
  rawEffect: unknown,
  effectIndex: number,
  rulingPath: string,
  roleId: string,
  defByKey: Map<string, CharacterStateDef>,
  roleValues: Record<string, unknown> | undefined,
  rejected: RejectedItem[],
): JudgeEffect | undefined {
  const path = `${rulingPath}.effects[${effectIndex}]`;
  if (!isPlainRecord(rawEffect)) {
    rejected.push({ path, reason: '效果条目不是对象，已丢弃' });
    return undefined;
  }
  const key = rawEffect.key;
  if (typeof key !== 'string') {
    rejected.push({ path: `${path}.key`, reason: 'key 不是字符串，已丢弃该效果' });
    return undefined;
  }
  const def = defByKey.get(key);
  if (!def) {
    rejected.push({
      path: `${path}.key`,
      reason: '状态 key 不在该角色 stateDefs 白名单内，已丢弃该效果',
    });
    return undefined;
  }
  const rawDelta = rawEffect.delta;
  if (typeof rawDelta !== 'number' || !Number.isFinite(rawDelta)) {
    rejected.push({ path: `${path}.delta`, reason: 'delta 不是有限数字，已丢弃该效果' });
    return undefined;
  }

  let delta = clamp(rawDelta, -MAX_DELTA, MAX_DELTA);
  const current = roleValues?.[key];
  if (typeof current === 'number' && Number.isFinite(current)) {
    const lower = typeof def.min === 'number' && Number.isFinite(def.min) ? def.min : -MAX_DELTA;
    const upper = typeof def.max === 'number' && Number.isFinite(def.max) ? def.max : MAX_DELTA;
    delta = clamp(current + delta, lower, upper) - current;
  }
  return { roleId, key, delta };
}

/** 校验单条裁决：角色存在且启用 + outcome 枚举 + effects 条数与逐条校验。 */
function validateRuling(
  rawRuling: unknown,
  rulingIndex: number,
  roleById: Map<string, GroupChatRole>,
  options: ValidationOptions | undefined,
  rejected: RejectedItem[],
  /** [2026-11-10] effects 计数累加器（跨 rulings 汇总，供发布阶段审计） */
  effectsCounter?: { model: number; kept: number },
): JudgeRuling | undefined {
  const path = `rulings[${rulingIndex}]`;
  if (!isPlainRecord(rawRuling)) {
    rejected.push({ path, reason: '裁决条目不是对象，已丢弃' });
    return undefined;
  }

  const roleId = typeof rawRuling.roleId === 'string' ? rawRuling.roleId : '';
  const role = roleById.get(roleId);
  if (!role) {
    rejected.push({ path: `${path}.roleId`, reason: '角色不存在或未启用，整条裁决已丢弃' });
    return undefined;
  }

  const outcomeValue = rawRuling.outcome;
  if (outcomeValue !== 'success' && outcomeValue !== 'partial' && outcomeValue !== 'failure') {
    rejected.push({
      path: `${path}.outcome`,
      reason: 'outcome 非法（应为 success | partial | failure），整条裁决已丢弃',
    });
    return undefined;
  }
  const outcome: JudgeOutcome = outcomeValue;
  const summary = typeof rawRuling.summary === 'string' ? rawRuling.summary.trim() : '';

  const stateDefs: CharacterStateDef[] = Array.isArray(role.stateDefs) ? role.stateDefs : [];
  const defByKey = new Map<string, CharacterStateDef>();
  for (const def of stateDefs) {
    if (def && typeof def.key === 'string') defByKey.set(def.key, def);
  }
  const roleValues = readRoleStateValues(options, roleId);

  let rawEffects: unknown[] = [];
  if (Array.isArray(rawRuling.effects)) {
    rawEffects = rawRuling.effects;
  } else if (rawRuling.effects !== undefined) {
    rejected.push({ path: `${path}.effects`, reason: 'effects 不是数组，已忽略' });
  }

  if (rawEffects.length > MAX_EFFECTS_PER_ROLE) {
    rejected.push({
      path: `${path}.effects`,
      reason: `单角色 effects 超出上限 ${MAX_EFFECTS_PER_ROLE} 条，已截断`,
    });
    rawEffects = rawEffects.slice(0, MAX_EFFECTS_PER_ROLE);
  }

  const effects: JudgeEffect[] = [];
  rawEffects.forEach((rawEffect, effectIndex) => {
    const effect = validateEffect(
      rawEffect,
      effectIndex,
      path,
      roleId,
      defByKey,
      roleValues,
      rejected,
    );
    if (effect) effects.push(effect);
  });

  // [2026-11-10] 记录「模型给了多少条 / 留下多少条」，用于发布阶段审计「全被拒」
  if (effectsCounter) {
    effectsCounter.model += rawEffects.length;
    effectsCounter.kept += effects.length;
  }

  const ruling: JudgeRuling = { roleId, outcome, summary, effects };
  if (typeof rawRuling.actionId === 'string' && rawRuling.actionId.length > 0) {
    ruling.actionId = rawRuling.actionId;
  }
  return ruling;
}

/**
 * 对法官原始输出执行有界校验并规范化。
 *
 * 全程容错：任何字段缺失 / 类型错误都只会被记录或忽略，不会抛出异常。
 */
export function validateReport(
  raw: unknown,
  session: ChatSessionV3,
  options?: ValidationOptions,
): ValidationResult {
  const rejected: RejectedItem[] = [];
  if (!isPlainRecord(raw)) {
    return { accepted: false, rejected, degradedLevel: 'full' };
  }

  const cast: GroupChatRole[] = Array.isArray(session?.cast) ? session.cast : [];
  const roleById = new Map<string, GroupChatRole>();
  for (const role of cast) {
    if (role && role.enabled === true && typeof role.id === 'string') {
      roleById.set(role.id, role);
    }
  }
  const activePlayerCount = cast.filter(
    (role) => role && role.enabled === true && role.kind !== 'judge',
  ).length;
  const permissions = session?.config?.trpg?.rolePermissions;

  // 规则 5：rulings 条数不超过活跃玩家数，超出截断。
  const rawRulings = readArray(raw, 'rulings', rejected);
  let rulingsToCheck = rawRulings;
  if (rawRulings.length > activePlayerCount) {
    rulingsToCheck = rawRulings.slice(0, activePlayerCount);
    rejected.push({
      path: 'rulings',
      reason: `裁决条数超出活跃玩家数上限（${activePlayerCount} 条），已截断`,
    });
  }

  const rulings: JudgeRuling[] = [];
  const effectsCounter = { model: 0, kept: 0 };
  rulingsToCheck.forEach((rawRuling, rulingIndex) => {
    const ruling = validateRuling(
      rawRuling,
      rulingIndex,
      roleById,
      options,
      rejected,
      effectsCounter,
    );
    if (ruling) rulings.push(ruling);
  });

  // 规则 6 / 8：旁白先收集（含 directed 降级追加），再统一做条数与总字数截断。
  const narrationEntries: NarrationEntry[] = [];
  readArray(raw, 'narration', rejected).forEach((item, index) => {
    if (typeof item !== 'string') {
      rejected.push({ path: `narration[${index}]`, reason: '旁白条目不是字符串，已丢弃' });
      return;
    }
    const text = item.trim();
    if (text.length === 0) return;
    narrationEntries.push({ text, path: `narration[${index}]`, source: 'model' });
  });

  // 规则 7：directed 目标必须存在且启用；全部非法时降级为公开旁白。
  const directed: JudgeDirected[] = [];
  readArray(raw, 'directed', rejected).forEach((item, index) => {
    const path = `directed[${index}]`;
    if (!isPlainRecord(item)) {
      rejected.push({ path, reason: '定向消息条目不是对象，已丢弃' });
      return;
    }
    const content = typeof item.content === 'string' ? item.content.trim() : '';
    if (content.length === 0) {
      rejected.push({ path: `${path}.content`, reason: '定向消息内容为空，已丢弃' });
      return;
    }

    const targets: string[] = [];
    if (Array.isArray(item.to)) {
      for (const target of item.to) {
        if (typeof target !== 'string') continue;
        if (!roleById.has(target)) continue;
        if (!canReceiveDirected(target, permissions)) continue;
        if (!targets.includes(target)) targets.push(target);
      }
    }

    if (targets.length === 0) {
      narrationEntries.push({
        text: `${PUBLIC_PREFIX}${content}`,
        path: `${path}.to`,
        source: 'degraded_directed',
      });
      rejected.push({
        path: `${path}.to`,
        reason: '定向目标不存在或未启用，已降级为公开旁白',
      });
      return;
    }
    directed.push({ to: targets, content });
  });

  // [2026-11-10] 双计数：条数上限只约束**模型写的** narration；
  // 「定向消息降级成的公开旁白」是信息兜底，被条数上限砍掉等于静默丢一条定向信息，
  // 因此它单独计量、只受下面的总字数上限约束。
  const modelNarrations = narrationEntries.filter((entry) => entry.source === 'model');
  const degradedNarrations = narrationEntries.filter(
    (entry) => entry.source === 'degraded_directed',
  );
  for (let index = MAX_NARRATION_ITEMS; index < modelNarrations.length; index += 1) {
    rejected.push({
      path: modelNarrations[index].path,
      reason: `模型旁白条数超出上限 ${MAX_NARRATION_ITEMS} 条，已截断（定向降级旁白不计入本上限）`,
    });
  }
  const modelCapped = modelNarrations.slice(0, MAX_NARRATION_ITEMS);

  // [2026-11-10] 字数额度分两段消费：先给降级定向**预留**，剩余才给模型旁白。
  //
  // 旧实现两者按顺序共用 1200 字 → 模型写满就把降级条目挤掉（条数维度修好了、字数维度没修）。
  // 现在：降级定向最多吃 MAX_DEGRADED_NARRATION_CHARS；模型旁白吃剩下的额度。
  // 总额度仍是 MAX_NARRATION_CHARS，故模型旁白只会更紧、不会膨胀。
  const consumeEntries = (
    entries: NarrationEntry[],
    quota: number,
    scope: string,
  ): { texts: string[]; used: number } => {
    const texts: string[] = [];
    let remaining = quota;
    for (const entry of entries) {
      if (remaining <= 0) {
        rejected.push({ path: entry.path, reason: `${scope}字数超出可用额度 ${quota} 字，已丢弃` });
        continue;
      }
      if (entry.text.length > remaining) {
        texts.push(entry.text.slice(0, remaining));
        rejected.push({
          path: entry.path,
          reason: `${scope}字数超出可用额度 ${quota} 字，已截断到 ${remaining} 字`,
        });
        remaining = 0;
        continue;
      }
      texts.push(entry.text);
      remaining -= entry.text.length;
    }
    return { texts, used: quota - remaining };
  };

  const degradedPart = consumeEntries(
    degradedNarrations,
    Math.min(MAX_DEGRADED_NARRATION_CHARS, MAX_NARRATION_CHARS),
    '定向降级旁白',
  );
  const modelPart = consumeEntries(
    modelCapped,
    Math.max(0, MAX_NARRATION_CHARS - degradedPart.used),
    '旁白',
  );
  // 输出顺序保持「模型旁白在前、降级定向在后」（与消息时间线一致）
  const narration: string[] = [...modelPart.texts, ...degradedPart.texts];

  // 规则 12：hidden 缺失取空数组；非字符串条目容错丢弃。
  const hidden: string[] = [];
  readArray(raw, 'hidden', rejected).forEach((item, index) => {
    if (typeof item !== 'string') {
      rejected.push({ path: `hidden[${index}]`, reason: 'hidden 条目不是字符串，已丢弃' });
      return;
    }
    const text = item.trim();
    if (text.length > 0) hidden.push(text);
  });

  // 规则 10：nextPhase 枚举非法时回退 next_round 并记录。
  let nextPhase: JudgeReportV3['nextPhase'] = 'next_round';
  if (raw.nextPhase === 'ended') {
    nextPhase = 'ended';
  } else if (raw.nextPhase !== 'next_round') {
    rejected.push({
      path: 'nextPhase',
      reason: "nextPhase 非法（应为 next_round | ended），已回退为 next_round",
    });
  }

  const roundBrief = typeof raw.roundBrief === 'string' ? raw.roundBrief.trim() : '';

  // [2026-11-09] 结算表：解析阶段已归一化，这里只做结构过滤（展示层产物，不参与 accepted 判定）
  const settlement = Array.isArray(raw.settlement)
    ? (raw.settlement as JudgeReportV3['settlement'])
    : undefined;

  const accepted =
    narration.length > 0 || rulings.length > 0 || directed.length > 0 || hidden.length > 0;
  if (!accepted) {
    return { accepted: false, rejected, degradedLevel: 'full' };
  }

  // [2026-11-10] 「模型给了 effects 但一条都没留下」= 状态结算整体失效（本局 stateDefs 为空时的实际表现）。
  // 此前 accepted=true 且 degradedLevel 只看 rejected.length，一旦 rejected 恰好为空就会显示 'none'，
  // 发布阶段完全无感。这里显式抬到 partial，并交出可消费的计数供审计。
  const droppedAllEffects = effectsCounter.model > 0 && effectsCounter.kept === 0;
  const degradedLevel: 'none' | 'partial' =
    droppedAllEffects || rejected.length > 0 ? 'partial' : 'none';

  return {
    accepted: true,
    report: { narration, rulings, directed, hidden, nextPhase, roundBrief, settlement },
    rejected,
    degradedLevel,
    narrationStats: {
      modelNarration: modelNarrations.length,
      degradedDirected: degradedNarrations.length,
      keptNarration: narration.length,
    },
    effectsStats: {
      modelEffects: effectsCounter.model,
      keptEffects: effectsCounter.kept,
      droppedAllEffects,
    },
  };
}
