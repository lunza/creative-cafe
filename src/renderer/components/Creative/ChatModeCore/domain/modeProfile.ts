/**
 * 三模式（自由群聊 / 剧本 / 跑团）差异收敛点（领域层纯函数，零副作用）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 0.8、阶段 4
 * 依据：`spec.md` 一、1.2「三模式统一」与 十「性能指标与预算」
 * （单轮调用数 = 活跃角色数 + 1，法官调用恒在最后）。
 *
 * 阶段 4 补充设计依据：世界书 / 记忆块由装配层检索后经 `extraBlocks` 注入，
 * 领域层只负责「插在哪」——统一插在场景 / 大纲之后、已知信息之前，
 * 保证三模式块顺序一致且领域层不感知检索来源（不做 IPC）。
 *
 * 设计约束：
 * - 只依赖共享类型，不 import React / electronAPI / zustand / 旧 `trpg/`、`engine/` 目录；
 * - 不做任何 IPC / 存储 / 网络操作，输入纯数据、输出纯数据；
 * - 调用 id 即幂等键（spec 二、2.1 不变量）：同一输入重复计算结果深度相等。
 */
import type {
  ChatMode,
  ChatSessionV3,
  MessagePhase,
  MessageVisibility,
  PromptBlock,
  RoundPhase,
  TurnPlan,
} from '../../../../../shared/types/chatMode.types';
import {
  TRPG_RULE_FIELDS,
  TRPG_RULE_FIELD_PREFIXES,
  isRuleFieldMerged,
  readRuleField,
} from './ruleFields';
import { getScale, stageIndex } from '../../../../../shared/characterState/stageCalc';

/** 席位（过渡期复用 `GroupChatRole`，此处用索引访问避免多余 import）。 */
type CastRole = ChatSessionV3['cast'][number];

/** 构建角色上下文块的入参（纯数据，不做 IPC）。 */
export interface RoleContextInput {
  session: ChatSessionV3;
  roleId: string;
  /** 该角色可见的消息（来自 InfoBroker.buildRoleView），按时间顺序 */
  visibleMessages: ChatSessionV3['messages'];
  /** 当前场景 / 大纲节点提示（可选） */
  sceneHint?: string;
  /**
   * 由装配层注入的世界书 / 记忆块，插在场景之后、已知信息之前。
   * 领域层只负责位置与顺序（保持传入顺序），不感知其检索来源（不做 IPC）。
   */
  extraBlocks?: PromptBlock[];
  /**
   * [2026-11-09] 该角色当前状态值（来自 `characterState.load`，由装配层注入）。
   * 缺失时回退到各状态定义的 `defaultValue`。
   */
  stateValues?: Record<string, number>;
  /**
   * [2026-11-09] 本局跑团规则全文（只有跑团模式传入）。
   *
   * 角色需要知道「这一轮能做什么」：行动点、价格、地点、禁忌、当前期限。
   * 缺失时角色只能围绕情绪写对白，剧情会原地打转（用户实测三轮全是焦虑与拥抱）。
   */
  scenarioRules?: string;
  /** 是否允许绝望类表达（缺省 true） */
  allowDespair?: boolean;
  /**
   * [2026-11-10] 已逐字并入 `scenarioRules` 的全局设定字段名（`trpg.scenarioRuleFields`）。
   * 缺省 / 空 = 未知 → 全部照旧注入（fail-open）。
   */
  mergedRuleFields?: string[];
  /**
   * [2026-11-09] 全局对话设定（新建向导里的场景 / 目标 / 规则 / 边界）。
   * 与 `scenarioRules` 合并注入，保证「只填了向导没填跑团规则」时也有玩法约束。
   */
  globalRules?: {
    scene?: string;
    globalGoal?: string;
    globalRules?: string;
    boundaries?: string;
  };
}

/** 生成本轮调用计划的入参。 */
export interface TurnPlanInput {
  session: ChatSessionV3;
  roundIndex: number;
  /** 本轮缺席（超时/失败）的席位 id，不计入调用 */
  absentRoleIds?: string[];
}

/** 单模式差异描述（spec 一、1.2：差异全部收敛于此）。 */
export interface ModeProfile {
  id: ChatMode;
  /** 是否必须有法官席位 */
  requiresJudge: boolean;
  /** 该模式的阶段序列（free / script 为无法官流程的最小集） */
  phases: readonly RoundPhase[];
  /** 生成本轮 LLM 调用计划 */
  buildTurnPlan(input: TurnPlanInput): TurnPlan;
  /** 组装角色上下文块（按重要性给 priority） */
  buildRoleContext(input: RoleContextInput): PromptBlock[];
  /** 解析一条消息的最终可见性 */
  resolveVisibility(
    input: { authorId: string; phase: MessagePhase; isDeclaration?: boolean },
    session: ChatSessionV3
  ): MessageVisibility;
}

/** 跑团：完整回合制阶段序列（申报 → 裁决 → 发布）。 */
const TRPG_PHASES: readonly RoundPhase[] = [
  'IDLE',
  'SETUP',
  'ROUND_OPEN',
  'DECLARING',
  'ADJUDICATING',
  'PUBLISHING',
  'ROUND_CLOSE',
  'ENDED',
  'INTERRUPTED',
  'FAILED',
];

/** 自由 / 剧本：无裁决与发布环节的最小阶段集。 */
const SIMPLE_PHASES: readonly RoundPhase[] = [
  'IDLE',
  'ROUND_OPEN',
  'ROUND_CLOSE',
  'ENDED',
  'INTERRUPTED',
  'FAILED',
];

/** 提示词块常量优先级：人设 > 剧本目标 > 当前场景 > 角色状态 > 已知信息。 */
const PRIORITY_PERSONA = 100;
const PRIORITY_OUTLINE = 95;
const PRIORITY_SCENE = 90;
/** [2026-11-09] 角色状态：高于历史（AI 需先知道"我现在是什么状态"再演绎），低于场景。 */
const PRIORITY_STATE = 85;
/** [2026-11-09] 本局规则：低于状态（规则是背景，状态是当下），高于世界书/记忆。 */
const PRIORITY_SCENARIO = 88;
const PRIORITY_HISTORY = 50;

/** 参与发言调度的席位：启用、非法官、且未缺席，按 `order` 升序。 */
function playingRoles(session: ChatSessionV3, absentRoleIds: readonly string[] = []): CastRole[] {
  const absent = new Set(absentRoleIds);
  return session.cast
    .filter((role) => role.enabled && role.kind !== 'judge' && !absent.has(role.id))
    .sort((a, b) => a.order - b.order);
}

/** 消息作者 id 对应的展示名（`user` / `judge` / `system` 走固定称呼）。 */
function resolveAuthorName(session: ChatSessionV3, authorId: string): string {
  if (authorId === 'user') return '用户';
  if (authorId === 'judge') return session.config.trpg?.judgeName || '法官';
  if (authorId === 'system') return '系统';
  const role = session.cast.find((item) => item.id === authorId);
  return role?.displayName || role?.characterCardName || authorId;
}

/** 最后一条「作者属于 cast」的消息作者 id（用于避免同一角色连续发言）。 */
function lastCastSpeakerId(session: ChatSessionV3): string | undefined {
  for (let index = session.messages.length - 1; index >= 0; index -= 1) {
    const { authorId } = session.messages[index];
    if (session.cast.some((role) => role.id === authorId)) return authorId;
  }
  return undefined;
}

/** 构造角色调用条目。 */
function roleCall(roundIndex: number, roleId: string, order: number): TurnPlan['calls'][number] {
  return { id: `round:${roundIndex}:role:${roleId}`, kind: 'role', roleId, order };
}

/** 人设块：角色名 + `system_prompt` / `personality` / `scenario` 中非空项。 */
function buildPersonaBlock(input: RoleContextInput): PromptBlock {
  const role = input.session.cast.find((item) => item.id === input.roleId);
  const name = role?.displayName || role?.characterCardName || input.roleId;

  const lines: string[] = [`角色：${name}`];
  if (role?.system_prompt?.trim()) lines.push(`设定：${role.system_prompt.trim()}`);
  if (role?.personality?.trim()) lines.push(`性格：${role.personality.trim()}`);
  if (role?.scenario?.trim()) lines.push(`背景：${role.scenario.trim()}`);

  return {
    id: 'persona',
    title: '角色设定',
    content: lines.join('\n'),
    priority: PRIORITY_PERSONA,
    role: 'system',
  };
}

/** 当前场景块：优先用 `sceneHint`，否则回退到剧本当前大纲节点。 */
function buildSceneBlock(input: RoleContextInput): PromptBlock {
  let content = input.sceneHint?.trim() ?? '';
  if (!content) {
    const outline = input.session.outline;
    const node =
      outline?.nodes.find((item) => item.id === outline.currentNodeId) ||
      outline?.nodes.find((item) => item.status === 'active') ||
      outline?.nodes.find((item) => item.status === 'pending');
    if (node) content = node.goal ? `${node.title}：${node.goal}` : node.title;
  }

  return {
    id: 'scene',
    title: '当前场景',
    content,
    priority: PRIORITY_SCENE,
    role: 'system',
  };
}

/** 剧本目标块：内容取 `sceneHint`，为空时由调用方跳过该块。 */
function buildOutlineBlock(input: RoleContextInput): PromptBlock {
  return {
    id: 'outline',
    title: '剧本目标',
    content: input.sceneHint?.trim() ?? '',
    priority: PRIORITY_OUTLINE,
    role: 'system',
  };
}

/** 已知信息块：把可见消息拼成 `作者：内容` 行。 */
function buildHistoryBlock(input: RoleContextInput): PromptBlock {
  const content = input.visibleMessages
    .filter((message) => message.content?.trim())
    .map((message) => `${resolveAuthorName(input.session, message.authorId)}：${message.content.trim()}`)
    .join('\n');

  return {
    id: 'history',
    title: '已知信息',
    content,
    priority: PRIORITY_HISTORY,
    role: 'user',
  };
}

/** 跑团：活跃角色各 1 次，最后追加 1 次法官裁决（调用数 = 活跃角色数 + 1）。 */
function buildTrpgTurnPlan(input: TurnPlanInput): TurnPlan {
  const roles = playingRoles(input.session, input.absentRoleIds);
  const calls = roles.map((role, index) => roleCall(input.roundIndex, role.id, index));
  calls.push({ id: `round:${input.roundIndex}:judge`, kind: 'judge', order: roles.length });
  return { roundIndex: input.roundIndex, calls };
}

/** 剧本：所有启用且未缺席的角色各 1 次，无裁决调用。 */
function buildScriptTurnPlan(input: TurnPlanInput): TurnPlan {
  const roles = playingRoles(input.session, input.absentRoleIds);
  return {
    roundIndex: input.roundIndex,
    calls: roles.map((role, index) => roleCall(input.roundIndex, role.id, index)),
  };
}

/**
 * 自由群聊：本轮只生成 1 个调用。
 * - `ai-director`：生成占位调用（首个可用角色），由编排层替换为导演选定者；
 * - `heuristic`（缺省）：按席位顺序取首个可用角色，`avoidSameSpeakerTwice` 为真时排除上一轮最后发言者。
 */
function buildFreeTurnPlan(input: TurnPlanInput): TurnPlan {
  const pool = playingRoles(input.session, input.absentRoleIds);
  if (pool.length === 0) return { roundIndex: input.roundIndex, calls: [] };

  const config = input.session.config.free;
  if (config?.speakerStrategy === 'ai-director') {
    const picked = pool[0];
    return {
      roundIndex: input.roundIndex,
      calls: [
        {
          id: `free:${input.roundIndex}:director-pick`,
          kind: 'role',
          roleId: picked.id,
          order: 0,
        },
      ],
    };
  }

  let candidates = pool;
  if ((config?.avoidSameSpeakerTwice ?? true) && pool.length > 1) {
    const lastSpeakerId = lastCastSpeakerId(input.session);
    const filtered = lastSpeakerId ? pool.filter((role) => role.id !== lastSpeakerId) : pool;
    if (filtered.length > 0) candidates = filtered;
  }

  const picked = candidates[0];
  return {
    roundIndex: input.roundIndex,
    calls: [{ id: `round:${input.roundIndex}:role:${picked.id}`, kind: 'role', roleId: picked.id, order: 0 }],
  };
}

/**
 * [2026-11-09] 状态定义的最小只读结构（`CharacterStateDef` 的子集，避免领域层依赖角色卡模块）。
 */
export interface StateDefLike {
  key: string;
  label?: string;
  defaultValue?: number;
  min?: number;
  max?: number;
  stages?: Array<{ index: number; name?: string; behavior?: string }>;
  /** [2026-12-23] 数值增减条件（角色卡状态配置，说明何时增加/何时减少） */
  adjustRule?: string;
  /** [2026-12-24] 增减条件的条件变更（阈值/变故后规则变化甚至反转） */
  adjustRuleVariants?: Array<{ condition: string; rule: string }>;
}

/**
 * [2026-12-27] 状态值域：统一委托共享层 `getScale`（单一事实来源），
 * 避免领域层自算 min/max/宽度与角色卡系统漂移。
 */
export function resolveStateRange(def: StateDefLike): { min: number; max: number } {
  const scale = getScale(def);
  return { min: scale.min, max: scale.max };
}

/** 状态当前值：运行时值优先，其次 `defaultValue`，再缺省取 0。 */
export function resolveStateValue(def: StateDefLike, stateValues?: Record<string, number>): number {
  const stored = stateValues?.[def.key];
  if (typeof stored === 'number' && Number.isFinite(stored)) return stored;
  if (typeof def.defaultValue === 'number' && Number.isFinite(def.defaultValue)) return def.defaultValue;
  return 0;
}

/**
 * 当前值所属的阶段（20 档；阶段定义缺失时返回 undefined）。
 * [2026-12-27] 阶段索引统一委托共享层 `stageIndex`，与主进程/角色卡面板同源。
 */
export function resolveStateStage(
  def: StateDefLike,
  value: number,
): { index: number; name?: string; behavior?: string } | undefined {
  const stages = def.stages;
  if (!Array.isArray(stages) || stages.length === 0) return undefined;
  const index = stageIndex(value, getScale(def));
  return stages.find((stage) => stage.index === index) ?? stages[Math.min(stages.length, index) - 1];
}

/**
 * 角色状态块（注入角色提示词，优先级高于场景、低于人设）。
 *
 * [2026-11-09] 用户要求「做出角色状态栏，根据状态结算」：角色必须知道自己**当前**处在哪个数值与阶段，
 * 提示词才可能按阶段行为演绎；此前 `stateValues` 虽被读入却从未渲染，等于状态系统对角色不可见。
 * 有状态定义才出块，无定义返回 null（不产生空块）。
 */
export function buildStateBlock(input: RoleContextInput): PromptBlock | null {
  const role = input.session.cast.find((item) => item.id === input.roleId);
  const defs = Array.isArray((role as { stateDefs?: StateDefLike[] } | undefined)?.stateDefs)
    ? ((role as { stateDefs?: StateDefLike[] }).stateDefs as StateDefLike[])
    : [];
  if (defs.length === 0) return null;

  const lines = defs
    .filter((def) => def && typeof def.key === 'string' && def.key)
    .map((def) => {
      const value = resolveStateValue(def, input.stateValues);
      const { min, max } = resolveStateRange(def);
      const stage = resolveStateStage(def, value);
      const label = def.label || def.key;
      const stageText = stage ? `，当前阶段「${stage.name || `第 ${stage.index} 阶段`}」` : '';
      const base = `${label}（${def.key}）：${value}（范围 ${min}~${max}${stageText}）`;
      const behavior = stage?.behavior?.trim();
      const adjustRule = typeof def.adjustRule === 'string' ? def.adjustRule.replace(/\s+/g, ' ').trim() : '';
      const behaviorLine = behavior ? `\n  该阶段的表现要求：${behavior}` : '';
      const adjustLine = adjustRule ? `\n  数值增减条件：${adjustRule}` : '';
      const variantLines = (Array.isArray(def.adjustRuleVariants) ? def.adjustRuleVariants : [])
        .map((v) => {
          const cond = typeof v?.condition === 'string' ? v.condition.replace(/\s+/g, ' ').trim() : '';
          const rule = typeof v?.rule === 'string' ? v.rule.replace(/\s+/g, ' ').trim() : '';
          return cond && rule ? `\n  条件变更：当【${cond}】成立时，改为 ${rule}` : '';
        })
        .filter(Boolean)
        .join('');
      return `${base}${behaviorLine}${adjustLine}${variantLines}`;
    });

  if (lines.length === 0) return null;

  const content = [
    '【你的当前状态】以下数值由系统结算，不要自行编造或改写数值本身；你的言行应与所处阶段一致：',
    ...lines,
  ].join('\n');

  return {
    id: 'state',
    title: '角色状态',
    content,
    priority: PRIORITY_STATE,
    role: 'user',
  };
}

/**
 * [2026-11-09] 角色状态展示项（角色状态栏数据源）。
 *
 * 与提示词侧的 `buildStateBlock` 同源同口径：运行时值 → 缺省 `defaultValue` → 缺省 0，
 * 值域缺省对称型 [-100, 100]，阶段 = 落到哪一档（1~20）。
 * 无状态定义返回空数组（UI 不渲染状态栏）。
 */
export function buildCastStateValues(
  defs: StateDefLike[] | undefined,
  values: Record<string, number> | undefined,
): Array<{ key: string; label: string; value: number; min: number; max: number; stageName?: string }> {
  if (!Array.isArray(defs) || defs.length === 0) return [];
  return defs
    .filter((def) => def && typeof def.key === 'string' && def.key)
    .map((def) => {
      const value = resolveStateValue(def, values);
      const { min, max } = resolveStateRange(def);
      const stage = resolveStateStage(def, value);
      return {
        key: def.key,
        label: def.label || def.key,
        value,
        min,
        max,
        ...(stage?.name ? { stageName: stage.name } : {}),
      };
    });
}

/**
 * [2026-11-09] 角色侧「本局规则与行动须知」块（仅跑团模式，需要 `scenarioRules`）。
 *
 * 用户实测三轮剧情全是「焦虑 → 对白 → 拥抱 → 再焦虑」，因为角色拿到的世界里只有
 * 角色卡那两句设定：不知道有行动点、不知道价格、不知道期限、不知道可以做什么。
 * 本块把规则原文交给角色，并给出「这一轮必须推进」的行为约束。
 *
 * 有规则才出块；无规则返回 null（不产生空块，保持既有行为）。
 */
export function buildScenarioBlock(input: RoleContextInput): PromptBlock | null {
  const rules = input.scenarioRules?.trim() ?? '';
  const global = input.globalRules;
  const globalLines: string[] = [];
  // [2026-11-10] 已逐字并入 scenarioRules 的字段不再重复注入；
  // 台账缺失 / 规则全文被改写过 → 照旧注入（fail-open，绝不静默丢设定）。
  for (const field of TRPG_RULE_FIELDS) {
    const value = readRuleField(global, field);
    if (!value) continue;
    const merged = isRuleFieldMerged({
      field,
      rules: global,
      mergedFields: input.mergedRuleFields,
      scenarioRules: rules,
    });
    if (merged) continue;
    globalLines.push(`${TRPG_RULE_FIELD_PREFIXES[field]}：${value}`);
  }

  // 规则与全局设定都没有 → 不产生空块（保持既有行为）
  if (!rules && globalLines.length === 0) return null;

  const lines: string[] = [];
  if (rules) {
    lines.push('【本局设定与规则（用户原文）】', rules, '');
  }
  if (globalLines.length > 0) {
    lines.push('【全局设定（来自新建向导）】', ...globalLines, '');
  }
  lines.push(
    '【你的行动要求】',
    '- 你的申报必须是一次**具体行动**：写清做什么、花多少时间/行动点/金钱、在哪里、和谁，并给出可被裁决的结果；',
    '- 只能决定**你自己**的行动，绝对不能替其他角色做决定、说话或描写其内心；',
    '- 数值、价格、概率、期限一律按上面规则执行，不要自行加价或发明规则；',
  );
  if (input.allowDespair === false) {
    lines.push('- 禁止使用「绝望 / 走投无路 / 彻底崩溃 / 没有希望 / 认命」这类表达：困境照写，但要给出可行动的下一步。');
  }
  // [2026-11-09] 通用表述：不点名任何具体剧本的桥段（拥抱/流泪只是个别题材的产物）
  lines.push('- 每个阶段推进「一件新的事」，不要重复上一轮已经写过的表达方式。');

  return {
    id: 'scenario',
    title: '本局规则',
    content: lines.join('\n'),
    priority: PRIORITY_SCENARIO,
    role: 'user',
  };
}

/**
 * [2026-11-09] 从跑团规则原文里提取「受限表达」词表（通用，不绑定任何剧本）。
 *
 * 规则里常见两种写法：
 * - 否定式：「禁止绝望等相关文字」「不要出现血腥」「不得描写 x 类用语」→ 核心词进黑名单；
 * - 声明式：「禁用词：绝望 / 摆烂 / 下跪」→ 冒号后的词逐个进黑名单。
 *
 * 之所以在代码里做，是因为只靠提示词不可靠（用户实测三轮仍反复出现被禁词汇）。
 * 返回值去重、去空白，最多 20 个，避免误伤过长句子。
 *
 * 匹配结构：动词 → 可选动词（描写/出现/使用/提及/带/有）→ 目标词 → 可选后缀（相关文字/等/词/的字样…）。
 * 关键点：目标词必须**紧贴**动词，且后缀单独匹配——否则惰性量词会把整句吞进来
 * （实测曾提取成「描写血腥场面」而不是「血腥」）。
 */
const BANNED_VERB = '(?:禁止|不得|不要|不许|严禁|禁用)';
const BANNED_LEAD = '(?:出现|描写|使用|提及|包含|带有|涉及|写出|说)';
const BANNED_SUFFIX = '(?:等相关文字|等相关内容|等相关|之类的字眼|这样的字眼|等字眼|的字眼|等词语|等词|相关文字|相关字样|等|字样|词)';
const BANNED_PATTERN = new RegExp(
  `${BANNED_VERB}(?:${BANNED_LEAD})?([\\u4e00-\\u9fa5]{2,6}?)(?:${BANNED_SUFFIX})?(?=[，。；;、\\n]|$)`,
  'g',
);
const BANNED_LIST_PATTERN = /(?:禁用词|禁用词语|黑名单)\s*[：:]\s*([^\n。]{1,80})/g;

/**
 * 提取到的目标词再做一次名词后缀剥离：只保留核心表达词。
 * 例：「血腥场面」→「血腥」、「绝望之词」→「绝望」。
 */
function trimTermSuffix(term: string): string {
  let result = term;
  for (const suffix of ['场面', '情节', '内容', '描写', '画面', '之词', '的字样', '文字']) {
    if (result.length > suffix.length + 1 && result.endsWith(suffix)) {
      result = result.slice(0, result.length - suffix.length);
    }
  }
  return result;
}

export function extractRestrictedTerms(rules: string | undefined): string[] {
  const text = typeof rules === 'string' ? rules : '';
  if (!text.trim()) return [];

  const terms = new Set<string>();
  for (const match of text.matchAll(BANNED_LIST_PATTERN)) {
    for (const piece of match[1].split(/[、,，/|；;\s]+/)) {
      const term = trimTermSuffix(piece.trim());
      if (term.length >= 2 && term.length <= 6) terms.add(term);
    }
  }
  for (const match of text.matchAll(BANNED_PATTERN)) {
    const term = trimTermSuffix(match[1].trim());
    if (term.length >= 2 && term.length <= 6) terms.add(term);
  }
  return Array.from(terms).slice(0, 20);
}

/**
 * 情绪类受限词的「近义扩展」：规则只写「禁止绝望」时，同义情绪词也应一并受限。
 *
 * 依据：用户在规则里写的是「禁止绝望**等相关文字**」，意图覆盖整类情绪判决词，
 * 而不是只匹配字面那两个字。只对情绪类核心词扩展，避免把「血腥」扩展成全品类误伤。
 */
const EMOTION_FAMILY: Record<string, string[]> = {
  绝望: ['走投无路', '万念俱灰', '没有希望', '毫无希望', '听天由命', '认命'],
  摆烂: ['躺平'],
  血腥: ['血肉模糊', '鲜血淋漓'],
};

/** 把提取到的词按近义族展开（去重，保持首次出现顺序）。 */
function expandTermFamilies(terms: string[]): string[] {
  const out: string[] = [];
  for (const term of terms) {
    if (!out.includes(term)) out.push(term);
    for (const alias of EMOTION_FAMILY[term] ?? []) {
      if (!out.includes(alias)) out.push(alias);
    }
  }
  return out;
}

const NEUTRAL_REPLACEMENTS: Record<string, string> = {
  绝望: '被压力压得喘不过气',
  走投无路: '暂时看不到现成的出路',
  万念俱灰: '有些提不起劲',
  没有希望: '眼下还看不到现成办法',
  毫无希望: '眼下还看不到现成办法',
  听天由命: '暂时没有别的办法',
  认命: '暂时没有别的办法',
  躺平: '停下来歇一歇',
  血腥: '强烈冲突',
  血肉模糊: '伤得不轻',
  鲜血淋漓: '伤得不轻',
  残忍: '不留情面',
};

/**
 * 按规则词表清洗文本（纯函数）。
 *
 * 词表 = 显式词表 + 规则自动提取 + 近义扩展（+ `allowDespair === false` 时的通用情绪词）。
 * 命中词替换为中性表述，保留句子结构，不切断叙事。
 *
 * @returns 清洗后的文本、命中次数与命中的词（用于审计与日志）
 */
export function sanitizeRestrictedTerms(
  content: string,
  options: { allowDespair?: boolean; rules?: string; extraTerms?: readonly string[] },
): { content: string; hits: number; terms: string[] } {
  if (typeof content !== 'string' || content.trim() === '') {
    return { content: content ?? '', hits: 0, terms: [] };
  }

  const base = new Set<string>(options.extraTerms ?? []);
  for (const term of extractRestrictedTerms(options.rules)) base.add(term);
  if (options.allowDespair === false) {
    for (const term of ['绝望', '走投无路', '万念俱灰', '认命']) base.add(term);
  }
  // 近义扩展：规则只写「禁止绝望」时，同义情绪词一并受限（用户写的是「等相关文字」）
  const terms = expandTermFamilies(Array.from(base));

  let result = content;
  let hits = 0;
  const applied: string[] = [];
  for (const term of terms) {
    if (!term) continue;
    const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
    if (!pattern.test(result)) continue;
    const replacement = NEUTRAL_REPLACEMENTS[term] ?? '（此处已按本局规则调整措辞）';
    pattern.lastIndex = 0;
    result = result.replace(pattern, () => {
      hits += 1;
      return replacement;
    });
    applied.push(term);
  }

  return { content: result, hits, terms: applied };
}

/** 跑团上下文：人设 + 场景 + 规则 + 状态 + 额外块（世界书 / 记忆）+ 已知信息。 */
function buildTrpgRoleContext(input: RoleContextInput): PromptBlock[] {
  const stateBlock = buildStateBlock(input);
  const scenarioBlock = buildScenarioBlock(input);
  return [
    buildPersonaBlock(input),
    buildSceneBlock(input),
    ...(scenarioBlock ? [scenarioBlock] : []),
    ...(stateBlock ? [stateBlock] : []),
    ...(input.extraBlocks ?? []),
    buildHistoryBlock(input),
  ];
}

/** 剧本上下文：人设 + 剧本目标（有内容时）+ 场景 + 状态 + 额外块（世界书 / 记忆）+ 已知信息。 */
function buildScriptRoleContext(input: RoleContextInput): PromptBlock[] {
  const blocks: PromptBlock[] = [buildPersonaBlock(input)];
  const outline = buildOutlineBlock(input);
  if (outline.content) blocks.push(outline);
  const stateBlock = buildStateBlock(input);
  blocks.push(buildSceneBlock(input), ...(stateBlock ? [stateBlock] : []), ...(input.extraBlocks ?? []), buildHistoryBlock(input));
  return blocks;
}

/** 自由群聊上下文：人设 + 状态 + 额外块（世界书 / 记忆）+ 已知信息（无场景注入、无剧本目标）。 */
function buildFreeRoleContext(input: RoleContextInput): PromptBlock[] {
  const stateBlock = buildStateBlock(input);
  return [
    buildPersonaBlock(input),
    ...(stateBlock ? [stateBlock] : []),
    ...(input.extraBlocks ?? []),
    buildHistoryBlock(input),
  ];
}

/**
 * 跑团可见性：申报消息按会话配置（缺省「仅作者 + 法官」），其余公开。
 *
 * [2026-11-10] 非公开分支由 `'judge'` 改为 `'private'`。
 *
 * 原因：`InfoBroker.isVisibleToRole` 对 `visibility==='judge'` 是**连作者本人也过滤掉**
 * （这是 spec 三不变量 1 的硬要求），于是「申报设为仅法官」会让角色下一轮看不到自己
 * 上一轮申报 → `ownMessages` 为空 → 反重复提醒与连续性一起失效。
 * `'private'` 的语义恰好是「作者本人可见 + 其他角色不可见」，而法官视图本来就拥有
 * 全量视野（`buildJudgeView` 不做可见性过滤），因此 `'private'` = 作者 + 法官，
 * 正是「私密申报」需要的行为。
 */
function resolveTrpgVisibility(
  input: { authorId: string; phase: MessagePhase; isDeclaration?: boolean },
  session: ChatSessionV3
): MessageVisibility {
  if (input.isDeclaration === true) {
    return session.config.trpg?.defaultDeclarationVisibility === 'public' ? 'public' : 'private';
  }
  return 'public';
}

/** 剧本与自由群聊：一律公开。 */
function resolvePublicVisibility(): MessageVisibility {
  return 'public';
}

const TRPG_PROFILE: ModeProfile = {
  id: 'trpg',
  requiresJudge: true,
  phases: TRPG_PHASES,
  buildTurnPlan: buildTrpgTurnPlan,
  buildRoleContext: buildTrpgRoleContext,
  resolveVisibility: resolveTrpgVisibility,
};

const SCRIPT_PROFILE: ModeProfile = {
  id: 'script',
  requiresJudge: false,
  phases: SIMPLE_PHASES,
  buildTurnPlan: buildScriptTurnPlan,
  buildRoleContext: buildScriptRoleContext,
  resolveVisibility: resolvePublicVisibility,
};

const FREE_PROFILE: ModeProfile = {
  id: 'free',
  requiresJudge: false,
  phases: SIMPLE_PHASES,
  buildTurnPlan: buildFreeTurnPlan,
  buildRoleContext: buildFreeRoleContext,
  resolveVisibility: resolvePublicVisibility,
};

/** 模式 → profile 的唯一注册表。 */
const PROFILES: Record<ChatMode, ModeProfile> = {
  free: FREE_PROFILE,
  script: SCRIPT_PROFILE,
  trpg: TRPG_PROFILE,
};

/**
 * 取得模式 profile。
 *
 * 未知模式**抛错**而非回退到 `free`：静默降级会让跑团会话在无法官、
 * 无隔离的状态下继续跑，破坏 spec 二、2.1 的强隔离不变量，
 * 属于比崩溃更危险的「看起来正常」故障，故一律显式失败。
 */
export function getModeProfile(mode: ChatMode): ModeProfile {
  const profile = (PROFILES as Record<string, ModeProfile | undefined>)[mode];
  if (!profile) {
    throw new Error(`未知的会话模式：${String(mode)}；ModeProfile 不做静默降级`);
  }
  return profile;
}

/** `getModeProfile(...).buildTurnPlan(...)` 的便捷包装。 */
export function planTurn(mode: ChatMode, input: TurnPlanInput): TurnPlan {
  return getModeProfile(mode).buildTurnPlan(input);
}
