/**
 * v2 群聊会话（`GroupChatSession`）→ v3 会话（`ChatSessionV3`）迁移适配器。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 2.3
 * 依据：`.trae/specs/redesign-trpg-optimal-architecture/spec.md`
 * 八「数据模型（schema v3）」的「迁移 v2 → v3」四条。
 *
 * 设计约束：
 * - 纯函数、零副作用：不 import React / electronAPI / zustand / fs，不读写磁盘；
 * - 任何输入都不抛异常：结构非法时返回 `{ session: null, warnings, alreadyCurrent: false }`，
 *   由调用方降级为空会话并把 `warnings` 写进日志；
 * - 幂等：输入已是合法 v3 时原样深拷贝返回，`alreadyCurrent: true` 且 `warnings: []`；
 * - 配置块按「源数据是否存在」全量保留（trpg / script / free 三块可并存），
 *   运行行为只由 `mode` 决定，这样用户切换模式时不丢既有配置。
 */
import type {
  ChatMessageEnvelope,
  ChatMode,
  ChatSessionV3,
  MessageKind,
  MessagePhase,
  MessageVisibility,
  ScriptOutline,
  ScriptOutlineNode,
  TrpgConfigV3,
} from '../../../../../shared/types/chatMode.types';
import {
  CHAT_MODE_SCHEMA_VERSION,
  createDefaultChatRuntime,
  createDefaultTrpgConfigV3,
} from '../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../shared/types/groupChat.types';

/** 迁移结果。 */
export interface MigrationResult {
  session: ChatSessionV3 | null;
  /** 迁移中修复/补全的项（用于日志，不抛给 UI） */
  warnings: string[];
  /** 输入是否已是 v3（此时原样返回） */
  alreadyCurrent: boolean;
}

const CHAT_MODES: readonly ChatMode[] = ['free', 'script', 'trpg'];

const MESSAGE_PHASES: readonly MessagePhase[] = ['declaration', 'adjudication', 'publication', 'free'];

const MESSAGE_VISIBILITIES: readonly MessageVisibility[] = ['public', 'directed', 'private', 'judge'];

const MESSAGE_KINDS: readonly MessageKind[] = [
  'speak',
  'declare',
  'whisper',
  'narration',
  'ruling',
  'directed',
  'hidden',
  'brief',
];

const OUTLINE_NODE_STATUSES: readonly ScriptOutlineNode['status'][] = [
  'pending',
  'active',
  'done',
  'skipped',
];

/** v2 `actionKind` → v3 `kind`（法官裁决落到 `ruling`）。 */
const ACTION_KIND_TO_MESSAGE_KIND: Record<string, MessageKind> = {
  declare: 'declare',
  speak: 'speak',
  whisper: 'whisper',
  judge: 'ruling',
};

/** 剧本模式默认每 1 轮注入一次「当前场景 + 目标」。 */
const SCRIPT_SCENE_INJECTION_EVERY_ROUNDS = 1;

/** 自由模式 `maxTurnsPerBurst` 缺省值（与 v2 默认一致）。 */
const FREE_DEFAULT_MAX_TURNS_PER_BURST = 6;

/** 消息迁移过程中的统计（用于聚合成少量 warning，避免长会话刷屏）。 */
interface MessageStats {
  /** 缺 id、已生成 `msg:{index}` 的条数 */
  generatedIds: number;
  /** visibility 非法/缺失、已按 `public` 处理的条数 */
  fixedVisibility: number;
  /** createdAt 缺失、已置 0 的条数 */
  missingCreatedAt: number;
  /** 非 directed 却带 visibleTo、已丢弃的条数 */
  droppedVisibleTo: number;
  /** 非对象、已跳过的条数 */
  skipped: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 读取非空字符串（保留原值，不做 trim 后的替换）。 */
function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/** 读取枚举值：不在白名单内一律视为缺失。 */
function readEnum<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/**
 * 判断输入是否已是结构合法的 v3 会话。
 *
 * 只校验继续使用所必需的结构（id / cast / messages / config / runtime / mode），
 * 不做字段级修补：合法即原样深拷贝返回，避免二次迁移改写用户数据。
 */
function isCurrentV3(raw: Record<string, unknown>): raw is Record<string, unknown> & ChatSessionV3 {
  if (raw.schemaVersion !== CHAT_MODE_SCHEMA_VERSION) return false;
  if (!readString(raw.id)?.trim()) return false;
  if (!Array.isArray(raw.cast)) return false;
  if (!Array.isArray(raw.messages)) return false;
  if (!isRecord(raw.config)) return false;
  if (!isRecord(raw.runtime)) return false;
  return readEnum(raw.mode, CHAT_MODES) !== undefined;
}

/** 深拷贝（v3 已经是纯 JSON 数据，避免调用方共享引用）。 */
function deepCopySession(session: ChatSessionV3): ChatSessionV3 {
  return JSON.parse(JSON.stringify(session)) as ChatSessionV3;
}

/**
 * 由 v2 的 `config.trpg.enabled` 与「大纲是否真正启用/有节点」推导 v3 的 `mode`。
 *
 * 注意：v2 会话的 `outline` 字段永远是非空对象（`createDefaultGroupChatOutline()`），
 * 因此不能按「outline 存在」判定剧本模式，否则所有 v2 会话都会被误判成 script。
 */
function deriveMode(raw: Record<string, unknown>, rawConfig: Record<string, unknown>): ChatMode {
  const trpg = isRecord(rawConfig.trpg) ? rawConfig.trpg : undefined;
  if (trpg?.enabled === true) return 'trpg';

  const outline = isRecord(raw.outline)
    ? raw.outline
    : isRecord(rawConfig.outline)
      ? rawConfig.outline
      : undefined;
  if (
    outline &&
    (outline.enabled === true || (Array.isArray(outline.nodes) && outline.nodes.length > 0))
  ) {
    return 'script';
  }

  return 'free';
}

/** 分角色权限：结构原样保留，缺字段用默认权限补齐。 */
function migrateRolePermissions(value: unknown): TrpgConfigV3['rolePermissions'] {
  if (!isRecord(value)) return {};

  const result: TrpgConfigV3['rolePermissions'] = {};
  for (const [roleId, permission] of Object.entries(value)) {
    if (!isRecord(permission)) continue;
    result[roleId] = {
      canWhisper: typeof permission.canWhisper === 'boolean' ? permission.canWhisper : true,
      canHideAction: typeof permission.canHideAction === 'boolean' ? permission.canHideAction : true,
      canReceiveDirected:
        typeof permission.canReceiveDirected === 'boolean' ? permission.canReceiveDirected : true,
    };
  }
  return result;
}

/**
 * v2 扁平 `config.trpg` → `TrpgConfigV3`。
 *
 * 字段落位：
 * - `maxRoundsPerBurst` → `budget.maxRounds`（缺省 3）；
 * - `turnTimeoutMs` → `budget.roleTimeoutMs`（v2 实际位于 `config.turnPolicy`，两处都认；缺省 60000）；
 * - 法官超时 120000、`roleContextTokens` 4000 / `judgeContextTokens` 12000 取默认值（源数据有则继承）；
 * - `enabled` 不保留：v3 用 `mode` 表达。
 */
function migrateTrpgConfig(
  source: Record<string, unknown>,
  rawConfig: Record<string, unknown>
): TrpgConfigV3 {
  const defaults = createDefaultTrpgConfigV3();
  const budget = { ...defaults.budget };

  if (isFiniteNumber(source.maxRoundsPerBurst)) budget.maxRounds = source.maxRoundsPerBurst;

  const turnPolicy = isRecord(rawConfig.turnPolicy) ? rawConfig.turnPolicy : {};
  const roleTimeoutMs = isFiniteNumber(source.turnTimeoutMs)
    ? source.turnTimeoutMs
    : isFiniteNumber(turnPolicy.turnTimeoutMs)
      ? turnPolicy.turnTimeoutMs
      : undefined;
  if (roleTimeoutMs !== undefined) budget.roleTimeoutMs = roleTimeoutMs;

  if (isFiniteNumber(source.judgeTimeoutMs)) budget.judgeTimeoutMs = source.judgeTimeoutMs;
  if (isFiniteNumber(source.roleContextTokens)) budget.roleContextTokens = source.roleContextTokens;
  if (isFiniteNumber(source.judgeContextTokens)) budget.judgeContextTokens = source.judgeContextTokens;

  const config: TrpgConfigV3 = {
    judgeName: readString(source.judgeName) ?? defaults.judgeName,
    judgePrompt: typeof source.judgePrompt === 'string' ? source.judgePrompt : defaults.judgePrompt,
    defaultDeclarationVisibility:
      readEnum(source.defaultDeclarationVisibility, ['judge', 'public'] as const) ??
      defaults.defaultDeclarationVisibility,
    userInterjectVisibility:
      readEnum(source.userInterjectVisibility, ['public', 'judge'] as const) ??
      defaults.userInterjectVisibility,
    allowWhisper:
      typeof source.allowWhisper === 'boolean' ? source.allowWhisper : defaults.allowWhisper,
    budget,
    rolePermissions: migrateRolePermissions(source.rolePermissions),
    // [2026-11-09] 新增字段必须一起迁移：配置面板写的是 v2 `config.trpg`，
    // 而跑团执行器读的是 v3 `config.trpg`；漏迁则用户填的规则永远到不了模型。
    scenarioRules: typeof source.scenarioRules === 'string' ? source.scenarioRules : defaults.scenarioRules,
    // [2026-11-10] 合并台账随规则全文一起迁移：漏迁会让下游重复注入同一段设定
    scenarioRuleFields: Array.isArray(source.scenarioRuleFields)
      ? source.scenarioRuleFields.filter((field): field is string => typeof field === 'string')
      : undefined,
    totalRounds:
      typeof source.totalRounds === 'number' && Number.isFinite(source.totalRounds)
        ? Math.max(1, Math.floor(source.totalRounds))
        : source.totalRounds === null
          ? null
          : defaults.totalRounds,
    allowDespair:
      typeof source.allowDespair === 'boolean' ? source.allowDespair : defaults.allowDespair,
  };

  const judgeRoleId = readString(source.judgeRoleId);
  if (judgeRoleId) config.judgeRoleId = judgeRoleId;

  return config;
}

/** v2 大纲节点 → v3 节点（`keyEvents` / `branchOptions` / `preferredSpeakerIds` 等扩展字段原样携带）。 */
function migrateOutlineNode(node: unknown, index: number): ScriptOutlineNode {
  const source = isRecord(node) ? node : {};
  const nodeId = readString(source.id)?.trim();

  const migrated: ScriptOutlineNode & Record<string, unknown> = {
    ...source,
    id: nodeId ?? `node:${index}`,
    title: typeof source.title === 'string' ? source.title : '',
    goal: typeof source.goal === 'string' ? source.goal : '',
    status: readEnum(source.status, OUTLINE_NODE_STATUSES) ?? 'pending',
  };
  return migrated;
}

/** v2 大纲 → v3 大纲；源数据不存在时返回 undefined。 */
function migrateOutline(
  source: unknown,
  warnings: string[]
): (ScriptOutline & Record<string, unknown>) | undefined {
  if (source == null) return undefined;

  const rawOutline = isRecord(source) ? source : {};
  if (!isRecord(source)) {
    warnings.push('outline 不是对象，已按空大纲处理');
  }

  const rawNodes = Array.isArray(rawOutline.nodes) ? rawOutline.nodes : [];
  if (rawOutline.nodes != null && !Array.isArray(rawOutline.nodes)) {
    warnings.push('outline.nodes 不是数组，已置空');
  }

  const outline: ScriptOutline & Record<string, unknown> = {
    ...rawOutline,
    enabled: typeof rawOutline.enabled === 'boolean' ? rawOutline.enabled : rawNodes.length > 0,
    nodes: rawNodes.map((node, index) => migrateOutlineNode(node, index)),
    updatedAt: isFiniteNumber(rawOutline.updatedAt) ? rawOutline.updatedAt : Date.now(),
  };

  const currentNodeId = readString(rawOutline.currentNodeId);
  if (currentNodeId) outline.currentNodeId = currentNodeId;
  else delete outline.currentNodeId;

  return outline;
}

/** 缺少 speakerId 时按消息 role 兜底作者 id。 */
function authorIdFromRole(role: unknown): string {
  return role === 'user' ? 'user' : 'system';
}

/**
 * v2 消息 → v3 消息信封。
 *
 * - 缺 `id` → `msg:{index}`；缺 `roundIndex` → 0；缺/非法 `phase` → `'free'`；
 * - 缺/非法 `visibility` → `'public'`；`visibleTo` 仅在 `visibility='directed'` 时保留；
 * - 缺 `createdAt`（v2 为 `timestamp`）→ 0；
 * - `actionKind` 映射为 `kind`（法官 → `ruling`），缺失 → `'speak'`；
 * - v2 独有字段（`reasoning` / `status` / `emotion` 等）原样保留，避免迁移丢数据。
 */
function migrateMessage(
  rawMessage: unknown,
  index: number,
  sessionId: string,
  stats: MessageStats
): ChatMessageEnvelope | null {
  if (!isRecord(rawMessage)) {
    stats.skipped += 1;
    return null;
  }

  const rawId = readString(rawMessage.id)?.trim();
  const id = rawId ?? `msg:${index}`;
  if (!rawId) stats.generatedIds += 1;

  const visibility = readEnum(rawMessage.visibility, MESSAGE_VISIBILITIES);
  if (!visibility) stats.fixedVisibility += 1;

  const actionKind = readString(rawMessage.actionKind);
  const mappedKind = actionKind ? ACTION_KIND_TO_MESSAGE_KIND[actionKind] : undefined;
  const kind = mappedKind ?? readEnum(rawMessage.kind, MESSAGE_KINDS) ?? 'speak';

  let createdAt = 0;
  if (isFiniteNumber(rawMessage.createdAt)) createdAt = rawMessage.createdAt;
  else if (isFiniteNumber(rawMessage.timestamp)) createdAt = rawMessage.timestamp;
  else stats.missingCreatedAt += 1;

  const envelope: ChatMessageEnvelope & Record<string, unknown> = {
    ...rawMessage,
    id,
    sessionId,
    roundIndex: isFiniteNumber(rawMessage.roundIndex) ? rawMessage.roundIndex : 0,
    phase: readEnum(rawMessage.phase, MESSAGE_PHASES) ?? 'free',
    authorId: readString(rawMessage.speakerId)?.trim() || authorIdFromRole(rawMessage.role),
    kind,
    visibility: visibility ?? 'public',
    content: typeof rawMessage.content === 'string' ? rawMessage.content : '',
    createdAt,
  };

  const visibleTo = asStringArray(rawMessage.visibleTo);
  if (envelope.visibility === 'directed' && visibleTo.length > 0) {
    envelope.visibleTo = visibleTo;
  } else {
    if (visibleTo.length > 0) stats.droppedVisibleTo += 1;
    delete envelope.visibleTo;
  }

  const imageRef =
    readString(envelope.imageRef) ??
    (isRecord(rawMessage.image) ? readString(rawMessage.image.assetId) : undefined);
  if (imageRef) envelope.imageRef = imageRef;
  else delete envelope.imageRef;

  return envelope;
}

/** 把消息迁移统计聚合成少量 warning。 */
function pushMessageWarnings(warnings: string[], stats: MessageStats): void {
  if (stats.generatedIds > 0) warnings.push(`${stats.generatedIds} 条消息缺少 id，已按 msg:{index} 生成`);
  if (stats.fixedVisibility > 0) {
    warnings.push(`${stats.fixedVisibility} 条消息 visibility 缺失或非法，已按 public 处理`);
  }
  if (stats.missingCreatedAt > 0) warnings.push(`${stats.missingCreatedAt} 条消息 createdAt 缺失，已置 0`);
  if (stats.droppedVisibleTo > 0) {
    warnings.push(`${stats.droppedVisibleTo} 条非定向消息带 visibleTo，已按 v3 规则丢弃`);
  }
  if (stats.skipped > 0) warnings.push(`${stats.skipped} 条消息不是对象，已跳过`);
}

/**
 * 把 v2 群聊会话迁移为 v3 会话。
 *
 * @param raw 任意来源的旧会话（磁盘 JSON / IPC 入参 / store 快照）
 * @returns 迁移结果；结构非法时 `session` 为 null，`warnings` 说明原因，永不抛异常
 */
/** 旧默认值 → 新语义（0 = 不设上限 / 不设总时长）。只改写「恰好等于旧缺省」的字段。 */
const LEGACY_CONTEXT_TOKEN_DEFAULTS: readonly number[] = [4000, 12000];
const LEGACY_ROLE_TIMEOUT_DEFAULTS: readonly number[] = [60000];
const LEGACY_JUDGE_TIMEOUT_DEFAULTS: readonly number[] = [120000];

/** 命中旧缺省值 → 0（不限制），否则原样保留。 */
function toUnlimited(value: number | undefined, legacy: readonly number[]): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return value;
  return legacy.includes(value) ? 0 : value;
}

/**
 * [2026-11-10] 把历史会话里「写死的旧预算」升级成新语义。
 *
 * 背景：跑团上下文/超时原先缺省 4000 / 12000 token、60s / 120s，这些值**没有 UI 入口**，
 * 因此落盘的 4000 / 12000 / 60000 / 120000 一定是旧缺省而不是用户选择。用户要求
 * 「上下文不设固定上限、超时不设总时长」后，必须把这类旧缺省改写为 0，否则老会话仍然被截断。
 *
 * 只改写恰好等于旧缺省值的字段：用户手改过的其它数值原样保留。
 */
export function normalizeSessionTrpgBudget(session: ChatSessionV3): ChatSessionV3 {
  const trpg = session.config?.trpg;
  const budget = trpg?.budget;
  if (!trpg || !budget) return session;

  const nextBudget = {
    ...budget,
    roleTimeoutMs: toUnlimited(budget.roleTimeoutMs, LEGACY_ROLE_TIMEOUT_DEFAULTS) as number,
    judgeTimeoutMs: toUnlimited(budget.judgeTimeoutMs, LEGACY_JUDGE_TIMEOUT_DEFAULTS) as number,
    roleContextTokens: toUnlimited(
      budget.roleContextTokens,
      LEGACY_CONTEXT_TOKEN_DEFAULTS,
    ) as number,
    judgeContextTokens: toUnlimited(
      budget.judgeContextTokens,
      LEGACY_CONTEXT_TOKEN_DEFAULTS,
    ) as number,
  };

  const changed =
    nextBudget.roleTimeoutMs !== budget.roleTimeoutMs ||
    nextBudget.judgeTimeoutMs !== budget.judgeTimeoutMs ||
    nextBudget.roleContextTokens !== budget.roleContextTokens ||
    nextBudget.judgeContextTokens !== budget.judgeContextTokens;
  if (!changed) return session;

  return { ...session, config: { ...session.config, trpg: { ...trpg, budget: nextBudget } } };
}

export function migrateV2ToV3(raw: unknown): MigrationResult {
  if (!isRecord(raw)) {
    return { session: null, warnings: ['输入不是对象，无法迁移为 v3 会话'], alreadyCurrent: false };
  }

  if (isCurrentV3(raw)) {
    return {
      session: normalizeSessionTrpgBudget(deepCopySession(raw)),
      warnings: [],
      alreadyCurrent: true,
    };
  }

  const id = readString(raw.id)?.trim();
  if (!id) {
    return { session: null, warnings: ['会话 id 缺失或不是非空字符串'], alreadyCurrent: false };
  }

  if (!Array.isArray(raw.cast)) {
    return { session: null, warnings: ['cast 不是数组，结构非法'], alreadyCurrent: false };
  }

  if (!Array.isArray(raw.messages)) {
    return { session: null, warnings: ['messages 不是数组，结构非法'], alreadyCurrent: false };
  }

  const warnings: string[] = [];
  const rawConfig = isRecord(raw.config) ? raw.config : {};
  const mode = deriveMode(raw, rawConfig);

  // 席位结构过渡期与 v2 一致，原样保留（仅剔除明显非对象的脏数据）
  const cast = raw.cast.filter(isRecord) as unknown as GroupChatRole[];
  if (cast.length !== raw.cast.length) {
    warnings.push(`cast 中有 ${raw.cast.length - cast.length} 个非对象席位已跳过`);
  }

  const config: ChatSessionV3['config'] = {};
  if (isRecord(rawConfig.trpg)) {
    config.trpg = migrateTrpgConfig(rawConfig.trpg, rawConfig);
  }

  // [2026-11-09] 全局知识库绑定：v2 有、v3 曾丢失，导致跑团/剧本/群聊无法整体引用世界书。
  // 只迁移非空字符串，保持「空 = 不检索」语义。
  const globalKnowledgeBaseIds = Array.isArray(rawConfig.globalKnowledgeBaseIds)
    ? rawConfig.globalKnowledgeBaseIds.filter(
        (id): id is string => typeof id === 'string' && id.trim() !== '',
      )
    : [];
  if (globalKnowledgeBaseIds.length > 0) {
    config.globalKnowledgeBaseIds = globalKnowledgeBaseIds;
  }

  // [2026-11-09] 全局对话设定：v2 `config.rules` → v3 `config.rules`。
  // 这些是「新建群聊」向导里用户填的场景 / 目标 / 规则 / 剧情边界，
  // 曾经整体丢失——所有模式都读不到，等于白填。
  const rawRules = isRecord(rawConfig.rules) ? rawConfig.rules : undefined;
  if (rawRules) {
    const rules: NonNullable<ChatSessionV3['config']['rules']> = {};
    const scene = readString(rawRules.scene);
    const globalGoal = readString(rawRules.globalGoal);
    const globalRules = readString(rawRules.globalRules);
    const boundaries = readString(rawRules.boundaries);
    if (scene) rules.scene = scene;
    if (globalGoal) rules.globalGoal = globalGoal;
    if (globalRules) rules.globalRules = globalRules;
    if (boundaries) rules.boundaries = boundaries;
    if (Object.keys(rules).length > 0) config.rules = rules;
  }

  const outlineSource = raw.outline != null ? raw.outline : rawConfig.outline;
  const outline = migrateOutline(outlineSource, warnings);
  if (outline) {
    const outlineRef = readString(rawConfig.outlineRef);
    config.script = {
      enabled: outline.enabled,
      sceneInjectionEveryRounds: isFiniteNumber(rawConfig.sceneInjectionEveryRounds)
        ? rawConfig.sceneInjectionEveryRounds
        : SCRIPT_SCENE_INJECTION_EVERY_ROUNDS,
      ...(outlineRef ? { outlineRef } : {}),
    };
  }

  if (isRecord(rawConfig.turnPolicy)) {
    const turnPolicy = rawConfig.turnPolicy;
    config.free = {
      speakerStrategy:
        readEnum(turnPolicy.speakerStrategy, ['heuristic', 'ai-director'] as const) ?? 'heuristic',
      maxTurnsPerBurst: isFiniteNumber(turnPolicy.maxTurnsPerBurst)
        ? turnPolicy.maxTurnsPerBurst
        : FREE_DEFAULT_MAX_TURNS_PER_BURST,
      avoidSameSpeakerTwice:
        typeof turnPolicy.avoidSameSpeakerTwice === 'boolean'
          ? turnPolicy.avoidSameSpeakerTwice
          : true,
    };
  }

  const stats: MessageStats = {
    generatedIds: 0,
    fixedVisibility: 0,
    missingCreatedAt: 0,
    droppedVisibleTo: 0,
    skipped: 0,
  };
  const messages: ChatMessageEnvelope[] = [];
  raw.messages.forEach((item, index) => {
    const envelope = migrateMessage(item, index, id, stats);
    if (envelope) messages.push(envelope);
  });
  pushMessageWarnings(warnings, stats);

  const rawRuntime = isRecord(raw.runtime) ? raw.runtime : {};
  const runtime = createDefaultChatRuntime();
  runtime.roundIndex = 0;
  runtime.phase = 'IDLE';
  if (isFiniteNumber(rawRuntime.totalLlmCalls)) runtime.totalLlmCalls = rawRuntime.totalLlmCalls;
  if (isFiniteNumber(rawRuntime.totalTokens)) runtime.totalTokens = rawRuntime.totalTokens;

  return {
    session: normalizeSessionTrpgBudget({
      schemaVersion: CHAT_MODE_SCHEMA_VERSION,
      id,
      title: readString(raw.title) ?? '未命名群聊',
      mode,
      cast,
      config,
      messages,
      runtime,
      ...(outline ? { outline } : {}),
      createdAt: isFiniteNumber(raw.createdAt) ? raw.createdAt : Date.now(),
      updatedAt: isFiniteNumber(raw.updatedAt) ? raw.updatedAt : Date.now(),
    }),
    warnings,
    alreadyCurrent: false,
  };
}
