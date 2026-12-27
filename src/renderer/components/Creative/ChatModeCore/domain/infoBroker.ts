/**
 * 三视图信息中介（spec 三、三视图 / 信息隔离）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 0.3
 * 依据：`spec.md` 三、三轮视图（信息隔离）——`RoleView` / `JudgeView` / `UserView`
 * 与三条硬不变量；以及 WorldSeed `perceiver.py` 的 per-observer 感知过滤。
 *
 * 设计约束（领域层零副作用）：
 * - 只依赖共享类型，不 import React / electronAPI / zustand / 旧 `trpg/` 目录 / fs / path；
 * - 状态值、状态摘要一律由装配层（读 `characterState` 后）注入，本模块不做 IPC；
 * - 可见性判定**只有** `isVisibleToRole` 一个实现，本文件所有视图构建函数都必须复用它，
 *   禁止出现第二套过滤逻辑（spec 三「过滤必须在提示词组装之前，且是唯一入口」）。
 *
 * 三条硬不变量（spec 三，单测强制，违反即失败）：
 * 1. `RoleView.visibleMessages` 中不存在 `visibility === 'judge'` 的消息；
 * 2. 不存在 `visibility === 'private'` 且 `authorId !== roleId` 的消息；
 * 3. 不存在 `visibility === 'directed'` 且 `visibleTo` 不含 `roleId` 的消息。
 *
 * 可见性优先级（与不变量 1 的硬要求一致）：
 * `judge` 判定**最先**执行且对作者本人同样成立——`judge` 语义是「仅法官与用户可见」
 * （见 `MessageVisibility` 注释），若对作者放行会直接破坏不变量 1，故「自己的消息可见」
 * 只适用于 `public` / `directed` / `private` 三档。
 */
import type { ChatMessageEnvelope, ChatSessionV3 } from '../../../../../shared/types/chatMode.types';
import { getScale } from '../../../../../shared/characterState/stageCalc';

/** 默认公开场景摘要取最近多少条 public 消息 */
const DEFAULT_PUBLIC_SCENE_LIMIT = 12;

/** 公开场景摘要单条内容的最大字数（spec：`内容前200字`） */
const PUBLIC_SCENE_CONTENT_LIMIT = 200;

/** 无公开消息时的占位文案 */
const EMPTY_PUBLIC_SCENE = '（尚无公开场景信息）';

/** 用户席位的固定作者 id（`ChatMessageEnvelope.authorId` 约定值之一） */
const USER_AUTHOR_ID = 'user';

/** 角色视图（spec 三：公开消息 + 定向给自己的 + 自己产生的 + 自己的状态值）。 */
export interface RoleView {
  roleId: string;
  roleName: string;
  /** 该角色本轮提示词可使用的全部消息（已过滤，保持原时间顺序） */
  visibleMessages: ChatMessageEnvelope[];
  publicMessages: ChatMessageEnvelope[];
  directedMessages: ChatMessageEnvelope[];
  ownMessages: ChatMessageEnvelope[];
  roundIndex: number;
  /** 被隔离掉的消息条数（诊断用，不含内容） */
  excludedCount: number;
  /** 该角色当前状态值（由装配层读 characterState 后传入；纯函数不做 IPC） */
  stateValues: Record<string, number>;
}

/** 法官视图中的玩家席位快照（状态摘要 + 本轮申报）。 */
export interface RoleSnapshot {
  roleId: string;
  roleName: string;
  enabled: boolean;
  /** 状态行文摘要（由装配层传入） */
  stateSummary: string;
  /**
   * [2026-11-09] 该角色可结算的状态 key 与当前值（法官据此输出合法的 `effects`）。
   * 键必须与角色卡 `stateDefs[].key` 逐字一致，否则 `effectValidator` 会整条丢弃。
   */
  stateFields?: Array<{
    key: string;
    label?: string;
    value: number;
    min: number;
    max: number;
    adjustRule?: string;
    adjustRuleVariants?: Array<{ condition: string; rule: string }>;
  }>;
  /** 本轮该角色的申报消息 */
  declarations: ChatMessageEnvelope[];
  /** 本轮是否缺申报 */
  missingDeclaration: boolean;
}

/** 法官视图（spec 三：全部消息 + 全部状态 + 全部申报 + 隐藏笔记）。 */
export interface JudgeView {
  judgeRoleId: string;
  judgeName: string;
  roundIndex: number;
  /** 全量消息（public / directed / private / judge 全含） */
  allMessages: ChatMessageEnvelope[];
  /** 隐藏信息（judge + private） */
  hiddenNotes: ChatMessageEnvelope[];
  /** 玩家席位快照（不含法官席位） */
  roles: RoleSnapshot[];
  /** 公开场景摘要文本 */
  publicScene: string;
  /** 全部角色状态值 */
  stateValues: Record<string, Record<string, number>>;
}

/**
 * [2026-11-09] 状态定义的最小只读结构（与 `CharacterStateDef` 结构兼容）。
 * 领域层只读、不依赖角色卡模块，避免 IPC 与循环依赖。
 */
export interface StateDefSnapshot {
  key: string;
  label?: string;
  defaultValue?: number;
  min?: number;
  max?: number;
  /** [2026-12-23] 数值增减条件（角色卡状态配置） */
  adjustRule?: string;
  /** [2026-12-24] 增减条件的条件变更（阈值/变故后规则变化甚至反转） */
  adjustRuleVariants?: Array<{ condition: string; rule: string }>;
}

/** 状态值域：统一委托共享层 `getScale`（单一事实来源）。 */
function stateRange(def: StateDefSnapshot): { min: number; max: number } {
  const scale = getScale(def);
  return { min: scale.min, max: scale.max };
}

/**
 * [2026-11-09] 把角色卡状态定义 + 当前值压成法官可结算的字段表。
 * 数值缺省时取 `defaultValue`（再缺省 0），保证法官看到的「当前值」与真实结算起点一致。
 */
export function toStateFields(
  defs: StateDefSnapshot[] | undefined,
  values: Record<string, number> | undefined,
): NonNullable<RoleSnapshot['stateFields']> {
  if (!Array.isArray(defs)) return [];
  return defs
    .filter((def) => def && typeof def.key === 'string' && def.key)
    .map((def) => {
      const { min, max } = stateRange(def);
      const stored = values?.[def.key];
      const value =
        typeof stored === 'number' && Number.isFinite(stored)
          ? stored
          : typeof def.defaultValue === 'number' && Number.isFinite(def.defaultValue)
            ? def.defaultValue
            : 0;
      const adjustRule = typeof def.adjustRule === 'string' ? def.adjustRule.replace(/\s+/g, ' ').trim() : '';
      const variants = (Array.isArray(def.adjustRuleVariants) ? def.adjustRuleVariants : [])
        .map((v) => {
          const condition = typeof v?.condition === 'string' ? v.condition.replace(/\s+/g, ' ').trim() : '';
          const rule = typeof v?.rule === 'string' ? v.rule.replace(/\s+/g, ' ').trim() : '';
          return condition && rule ? { condition, rule } : null;
        })
        .filter((v): v is { condition: string; rule: string } => !!v);
      return {
        key: def.key,
        label: def.label,
        value,
        min,
        max,
        ...(adjustRule ? { adjustRule } : {}),
        ...(variants.length > 0 ? { adjustRuleVariants: variants } : {}),
      };
    });
}

/** 用户（上帝视角）视图（spec 三：用户可见全部消息，可开关）。 */
export interface UserView {
  roundIndex: number;
  /** godMode=true 时含全部；false 时只含 public + 自己的消息 */
  visibleMessages: ChatMessageEnvelope[];
  hiddenNotes: ChatMessageEnvelope[];
  godMode: boolean;
}

/** `buildRoleView` 的可选注入项（均由装配层提供，缺省值见各字段注释）。 */
export interface RoleViewOptions {
  stateValues?: Record<string, number>;
  /** 缺省取 session.config.trpg?.rolePermissions?.[roleId]?.canReceiveDirected ?? true */
  canReceiveDirected?: boolean;
  /** 本轮轮次，缺省取 session.runtime.roundIndex */
  roundIndex?: number;
}

/**
 * 角色可见性判定（**唯一实现**，spec 三）。
 *
 * 判定顺序：
 * 1. `visibility === 'judge'` → 不可见（对作者本人同样成立，见文件头「可见性优先级」）；
 * 2. `authorId === roleId` → 可见（自己的申报 / 私密都可见）；
 * 3. `public` → 可见；
 * 4. `directed` → `visibleTo` 含 roleId **且** `canReceiveDirected` 为 true；
 *    `visibleTo` 缺失或为空一律视为无人可见（不退化成公开）；
 * 5. `private` / 未知可见性 → 不可见。
 *
 * 不变量：本函数是三条硬不变量的唯一保障点，任何视图构建都必须经由此函数。
 */
function isVisibleToRole(
  message: ChatMessageEnvelope,
  roleId: string,
  canReceiveDirected: boolean
): boolean {
  if (message.visibility === 'judge') return false;
  if (message.authorId === roleId) return true;

  switch (message.visibility) {
    case 'public':
      return true;
    case 'directed':
      return (
        canReceiveDirected &&
        Array.isArray(message.visibleTo) &&
        message.visibleTo.length > 0 &&
        message.visibleTo.includes(roleId)
      );
    case 'private':
      return false;
    default:
      return false;
  }
}

/**
 * 构建角色的可见视图（spec 三 `RoleView`）。
 *
 * 依据 spec 三：角色提示词、角色历史、角色知识检索**全部**只取本函数的输出。
 * 不变量 1 / 2 / 3 在此全部成立：`visibleMessages` 由 `isVisibleToRole` 逐条过滤，
 * 故不含任何 `judge` 消息、不含他人 `private`、不含 `visibleTo` 不含自己的 `directed`。
 *
 * 空 cast / 空 messages / 找不到 roleId 时不抛异常，返回空结构（`roleId` 原样回填）。
 *
 * @param session v3 会话快照（只读）
 * @param roleId 席位 id（不会是法官席位；法官请用 `buildJudgeView`）
 * @param options 状态值 / 定向接收权限 / 轮次（均由装配层注入）
 */
export function buildRoleView(
  session: ChatSessionV3,
  roleId: string,
  options: RoleViewOptions = {}
): RoleView {
  const cast = getCast(session);
  const messages = getMessages(session);
  const role = cast.find((item) => item.id === roleId);

  const canReceiveDirected = resolveCanReceiveDirected(session, roleId, options.canReceiveDirected);
  const roundIndex = resolveRoundIndex(session, options.roundIndex);

  const visibleMessages = messages.filter((message) =>
    isVisibleToRole(message, roleId, canReceiveDirected)
  );

  return {
    roleId,
    roleName: role ? resolveRoleName(role) : roleId,
    visibleMessages,
    publicMessages: visibleMessages.filter((message) => message.visibility === 'public'),
    // 可见的定向消息（不变量 3 的等价表述：每条都必然 visibleTo 含自己或由自己发出）
    directedMessages: visibleMessages.filter((message) => message.visibility === 'directed'),
    ownMessages: visibleMessages.filter((message) => message.authorId === roleId),
    roundIndex,
    excludedCount: messages.length - visibleMessages.length,
    stateValues: { ...(options.stateValues ?? {}) },
  };
}

/**
 * 构建法官全量视图（spec 三 `JudgeView`）。
 *
 * 依据 spec 三：法官拥有 `admin` 级视野——`allMessages` 不做任何可见性过滤，
 * `hiddenNotes` 收拢 `judge` + `private` 两类隐藏信息；`roles` 只含非法官席位，
 * `declarations` 只取该角色本轮 `kind === 'declare'` 的消息（含 `visibility='judge'` 的隐藏申报）。
 *
 * 不变量：本函数产物只进法官提示词 / 法官控制台，**禁止**用于角色提示词组装。
 *
 * @param session v3 会话快照（只读）
 * @param options 轮次 / 全部角色状态值 / 各角色状态摘要（装配层注入，纯函数不做 IPC）
 */
export function buildJudgeView(
  session: ChatSessionV3,
  options: {
    roundIndex?: number;
    stateValues?: Record<string, Record<string, number>>;
    stateSummaries?: Record<string, string>;
  } = {}
): JudgeView {
  const cast = getCast(session);
  const messages = getMessages(session);
  const roundIndex = resolveRoundIndex(session, options.roundIndex);
  const stateSummaries = options.stateSummaries ?? {};
  const stateValues = options.stateValues ?? {};

  const judge = cast.find((role) => role.kind === 'judge');
  const trpgConfig = session.config?.trpg;

  const roles: RoleSnapshot[] = cast
    .filter((role) => role.kind !== 'judge')
    .map((role) => {
      const enabled = role.enabled !== false;
      const declarations = messages.filter(
        (message) =>
          message.authorId === role.id &&
          message.kind === 'declare' &&
          message.roundIndex === roundIndex
      );

      return {
        roleId: role.id,
        roleName: resolveRoleName(role),
        enabled,
        stateSummary: stateSummaries[role.id] ?? '',
        // [2026-11-09] 带上可结算的状态 key 与当前值，否则法官无法产出合法 effects
        stateFields: toStateFields(
          (role as { stateDefs?: StateDefSnapshot[] }).stateDefs,
          stateValues[role.id],
        ),
        declarations,
        missingDeclaration: enabled && declarations.length === 0,
      };
    });

  return {
    judgeRoleId: judge?.id ?? trpgConfig?.judgeRoleId ?? '',
    judgeName: judge ? resolveRoleName(judge) : trpgConfig?.judgeName || '法官',
    roundIndex,
    allMessages: messages,
    hiddenNotes: messages.filter(isHiddenMessage),
    roles,
    publicScene: summarizePublicScene(session),
    stateValues: { ...stateValues },
  };
}

/**
 * 构建用户视图（spec 三 `UserView`，用户是上帝视角，可开关）。
 *
 * 依据 spec 三：`godMode=true`（默认）返回全部消息；`godMode=false` 时只保留
 * `visibility === 'public'` / `'private'` 与 `authorId === 'user'` 的消息。
 *
 * [2026-11-10] `private` 必须保留 —— 角色申报改为「作者 + 法官」可见后，
 * 若这里继续只放 `public`，`godMode=false`（UI 默认值）会让**整条角色申报从时间线消失**，
 * 用户完全不知道少了什么（本项目已踩过的「整条消失」坑）。
 * 因此 `godMode` 开关只控制「法官幕后笔记（`judge`）」，不再吞掉角色私密内容；
 * 时间线对 `private` 已有「私密」徽标（`TimelineView.getVisibilityBadge`）。
 *
 * `hiddenNotes` 恒为可见集合中的 `judge` + `private`，供 UI 以徽标渲染。
 */
export function buildUserView(session: ChatSessionV3, godMode = true): UserView {
  const messages = getMessages(session);
  const visibleMessages = godMode
    ? messages
    : messages.filter(
        (message) =>
          message.visibility === 'public' ||
          message.visibility === 'private' ||
          message.authorId === USER_AUTHOR_ID
      );

  return {
    roundIndex: resolveRoundIndex(session),
    visibleMessages,
    hiddenNotes: visibleMessages.filter(isHiddenMessage),
    godMode,
  };
}

/**
 * 公开场景摘要（spec 三：`publicScene` 供法官与角色判断局势）。
 *
 * 依据 spec 三：只取 `visibility === 'public'` 的最近 `limit` 条（默认 12），
 * 格式为 `作者名：内容前200字`；无消息返回 `（尚无公开场景信息）`。
 * 作者名按 `session.cast` 的 `authorId` 解析，解析不到用 `authorId`；
 * `'user'` 固定显示为 `'用户'`（`config` 无 userName 字段）。
 *
 * @param session v3 会话快照（只读）
 * @param limit 取最近多少条，非正数 / 非法值按无消息处理
 */
export function summarizePublicScene(session: ChatSessionV3, limit = DEFAULT_PUBLIC_SCENE_LIMIT): string {
  const messages = getMessages(session);
  const maxCount = Math.max(
    0,
    Math.floor(Number.isFinite(limit) ? limit : DEFAULT_PUBLIC_SCENE_LIMIT)
  );
  if (maxCount === 0) return EMPTY_PUBLIC_SCENE;

  const publicMessages = messages
    .filter((message) => message.visibility === 'public')
    .slice(-maxCount);
  if (publicMessages.length === 0) return EMPTY_PUBLIC_SCENE;

  const cast = getCast(session);
  return publicMessages
    .map((message) => {
      const authorName = resolveAuthorName(cast, message.authorId);
      const content = message.content.replace(/\s+/g, ' ').trim().slice(0, PUBLIC_SCENE_CONTENT_LIMIT);
      return `${authorName}：${content}`;
    })
    .join('\n');
}

/** 隐藏信息判定：`judge`（仅法官与用户）或 `private`（仅作者） */
function isHiddenMessage(message: ChatMessageEnvelope): boolean {
  return message.visibility === 'judge' || message.visibility === 'private';
}

/**
 * [2026-11-09] 角色越界描写自己的结果（供装配层记审计用）。
 */
export interface OtherRoleSpeechHit {
  /** 被替写的角色名 */
  name: string;
  /** 命中片段（截断后，便于日志核对） */
  snippet: string;
}

/**
 * [2026-11-09] 检测并剥离「替其他角色发言」的内容。
 *
 * 用户实测：克莱尔那一轮把保罗的台词整段写了出来（「你说什么？！克莱尔，你疯了！」），
 * 这是角色扮演里最典型的越界——会直接剥夺另一个角色的行动权。
 *
 * 判定口径（保守，误伤优先压低）：
 * - 只匹配**其他角色自己的名字 + 冒号 + 引号**（`保罗：“…”`、`克莱尔：「…」`），
 *   这是最明确的分段台词标记；叙述里的「看着保罗」不会命中；
 * - 命中段从该名字起、到该段台词结束为止整段剔除；
 * - 剔除后内容为空则视为整条无效（交由调用方判缺席）。
 *
 * 纯函数：不读 store、不做 IPC，输入文本返回文本。
 */
export function stripOtherRoleSpeeches(
  content: string,
  selfName: string,
  otherNames: readonly string[],
): { content: string; hits: OtherRoleSpeechHit[] } {
  if (typeof content !== 'string' || content.trim() === '') {
    return { content: content ?? '', hits: [] };
  }

  const names = otherNames
    .map((name) => (typeof name === 'string' ? name.trim() : ''))
    .filter((name) => name !== '' && name !== selfName);
  if (names.length === 0) return { content, hits: [] };

  const stripped: OtherRoleSpeechHit[] = [];
  let result = content;

  for (const name of names) {
    // 名字 + 可选空白 + 冒号，其后紧跟引号台词（中英文引号都算）
    const pattern = new RegExp(
      `${escapeRegExp(name)}\\s*[:：]\\s*[“"「『']([^”"」』']{1,800})[”"」』']`,
      'g',
    );
    result = result.replace(pattern, (matched: string) => {
      stripped.push({ name, snippet: matched.slice(0, 60) });
      // 保留一句占位，避免上下文出现无主语的断句
      return `（此处已移除替「${name}」代写的台词）`;
    });
  }

  if (stripped.length === 0) return { content, hits: [] };

  // 只有占位、没有任何自述内容 → 视为无效输出
  const meaningful = result.replace(/（此处已移除替「[^」]+」代写的台词）/g, '').replace(/\s+/g, '');
  return { content: meaningful ? result : '', hits: stripped };
}

/** 正则转义（角色名可能含正则元字符）。 */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * [2026-11-09] 检测「原地打转」：本轮申报与最近几轮高度重复。
 *
 * 用户实测三轮都是「焦虑 → 对白 → 拥抱 → 再焦虑」，没有任何一次行动点消耗或数值变动，
 * 剧情零推进。判定用角色三元组（bigram）重合率，避免逐字比较过于严格。
 *
 * @returns 最大重合率（0~1）；无历史时返回 0
 */
export function findRepetitionRatio(content: string, history: readonly string[]): number {
  const current = normalizeForCompare(content);
  if (current.length < 20) return 0;

  let max = 0;
  for (const previous of history) {
    const other = normalizeForCompare(previous);
    if (other.length < 20) continue;
    const a = bigrams(current);
    const b = bigrams(other);
    if (a.size === 0 || b.size === 0) continue;
    let common = 0;
    for (const gram of a) if (b.has(gram)) common += 1;
    max = Math.max(max, common / Math.min(a.size, b.size));
  }
  return max;
}

/** 比较用归一化：去掉空白与标点，只留文字本身。 */
function normalizeForCompare(text: string): string {
  return String(text ?? '')
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .slice(0, 600);
}

/** 字符二元组集合。 */
function bigrams(text: string): Set<string> {
  const set = new Set<string>();
  for (let i = 0; i < text.length - 1; i += 1) set.add(text.slice(i, i + 2));
  return set;
}

/**
 * [2026-11-09] 剥离「系统引导 / 操作手册」式旁白污染。
 *
 * 用户实测：克莱尔那一轮的申报整段变成了
 * 「（检测到你选择了扮演**克莱尔**。现在我将由NPC身份转化为**系统引导角色**…）」
 * + 「### ⚙️ 系统引导：克莱尔的操作手册」+「**现在，请开始你的表演。**」
 * ——这是模型被角色卡里「若玩家扮演保罗，你则转化为系统引导角色」的写法带偏，
 * 把玩家角色当成 GM 来主持。对跑团而言这是明确的出戏内容，必须剔除。
 *
 * 判定口径（保守）：只命中明确的「系统/引导/操作手册」标记行与问句式收尾，
 * 不碰正常叙事里出现的「系统」二字（例如「门禁系统」）。
 */
const META_TAG_MARKERS = [
  '检测到你选择了扮演',
  '系统引导角色',
  '操作手册',
  '现在，请开始你的表演',
  '请开始你的表演',
  '当前场景切入',
  '核心逻辑提醒',
  '当前逻辑预警',
  '状态监控与逻辑提示',
  '【当前逻辑预警】',
  '系统引导：',
  // [2026-11-09] 实测补充：模型把玩家角色写成 GM 时，还会输出这些第二人称主持语
  '你的状态快照',
  '你的每次选择都将影响',
  '你的每一次选择都将影响',
  '请记住，你的',
  '**你的状态',
  '状态快照：',
];

/**
 * [2026-11-09] 整段式为「GM 主持语」的段落判定（仅在**首段**生效）。
 *
 * 实测污染样本里，模型把整篇写成第二人称主持：
 * 「你好，克莱尔。你现在正处于…请记住，你的每一次选择都将影响你的数值状态。」
 * 但后续段落又夹带正常场景描写与关键信息，无法按标记整段删。
 *
 * 判定必须**同时**满足三点，避免误伤角色正常打招呼（「你好，我叫保罗。」）：
 * ① 首段以「你好，<名>。」开场；
 * ② 段内出现主持口吻（你正处于 / 你将 / 请记住 / 请选择 / 你的状态）；
 * ③ 段内没有动作描写括号（（…））—— 有括号说明是真在演角色。
 */
const GM_OPENING_PATTERN = /^(?:\*\*\*|\*{1,3})?\s*你好[，,]\s*\S{1,12}[。！,，]/;
const GM_HOST_TONE_PATTERN = /你正处于|你现在|你将面临|请记住|请选择|你的状态|你的每一次选择|每一次选择都将/;

function isGmOpeningParagraph(paragraph: string, index: number): boolean {
  if (index !== 0) return false;
  const text = paragraph.trim();
  if (!GM_OPENING_PATTERN.test(text)) return false;
  if (!GM_HOST_TONE_PATTERN.test(text)) return false;
  // 含动作/神态描写括号 → 视为正常扮演
  if (/[（(]/.test(text)) return false;
  return true;
}

export function stripMetaGuidance(content: string): { content: string; removed: string[] } {
  if (typeof content !== 'string' || content.trim() === '') {
    return { content: content ?? '', removed: [] };
  }

  const removed: string[] = [];
  // 按空行分段，整段命中标记则整段剔除（保留其余叙事段）
  const paragraphs = content.split(/\n{2,}/);
  const kept = paragraphs.filter((paragraph, index) => {
    const hit = META_TAG_MARKERS.find((marker) => paragraph.includes(marker));
    if (hit) {
      removed.push(paragraph.trim().slice(0, 60));
      return false;
    }
    // 首段且是「你好，<角色>」式主持开场 → 剔除
    if (isGmOpeningParagraph(paragraph, index)) {
      removed.push(paragraph.trim().slice(0, 60));
      return false;
    }
    return true;
  });

  if (removed.length === 0) return { content, removed: [] };

  // 剥离 markdown 标题行里残留的「系统引导 / 操作手册」小标题
  const cleaned = kept
    .map((paragraph) =>
      paragraph
        .split('\n')
        .filter((line) => !/^#{1,6}\s*.*(系统引导|操作手册|逻辑预警|状态监控|状态快照)/.test(line.trim()))
        .join('\n'),
    )
    .join('\n\n')
    .trim();

  return { content: cleaned, removed };
}

/** 读取会话消息（容错：迁移期/损坏数据可能缺失该字段） */
function getMessages(session: ChatSessionV3): ChatMessageEnvelope[] {
  return Array.isArray(session.messages) ? session.messages : [];
}

/** 读取席位列表（容错：空 cast 返回空数组，不抛异常） */
function getCast(session: ChatSessionV3): ChatSessionV3['cast'] {
  return Array.isArray(session.cast) ? session.cast : [];
}

/** 席位展示名：`displayName` → 角色卡名 → 席位 id */
function resolveRoleName(role: ChatSessionV3['cast'][number]): string {
  return role.displayName || role.characterCardName || role.id;
}

/** 摘要里的作者名：`'user'` 固定为「用户」，其余按 cast 解析，解析不到用 authorId */
function resolveAuthorName(cast: ChatSessionV3['cast'], authorId: string): string {
  if (authorId === USER_AUTHOR_ID) return '用户';
  const role = cast.find((item) => item.id === authorId);
  return role ? resolveRoleName(role) : authorId;
}

/** 轮次解析：显式参数 > `runtime.roundIndex` > 0 */
function resolveRoundIndex(session: ChatSessionV3, explicit?: number): number {
  if (typeof explicit === 'number' && Number.isFinite(explicit)) return explicit;
  const runtimeRound = session.runtime?.roundIndex;
  return typeof runtimeRound === 'number' && Number.isFinite(runtimeRound) ? runtimeRound : 0;
}

/**
 * 定向接收权限解析：显式参数 > `config.trpg.rolePermissions[roleId]` > 默认允许。
 * 缺省允许与 v2 的 `getTrpgRolePermission` 保持一致，避免既有会话行为突变。
 */
function resolveCanReceiveDirected(
  session: ChatSessionV3,
  roleId: string,
  explicit?: boolean
): boolean {
  if (typeof explicit === 'boolean') return explicit;
  const permission = session.config?.trpg?.rolePermissions?.[roleId];
  return permission?.canReceiveDirected ?? true;
}
