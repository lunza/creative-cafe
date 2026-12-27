/**
 * 群聊模式共享类型（主进程 / 渲染进程共用契约）。
 *
 * Spec: add-group-chat-mode / Task 1.1
 *
 * 设计原则：
 * - 本文件为纯类型 + 纯常量，不依赖 React / Electron，主进程与渲染进程可同时引用。
 * - 会话实体（GroupChatSession）是唯一真相源，落盘为 `data/groupChats/<id>.json`。
 * - 单角色对话的 `ChatMessage` / `AIParameterConfig` 不在此直接复用，
 *   避免 shared → renderer 的反向依赖；字段按需镜像，保证提示词与请求构造可直接映射。
 */
import type { CharacterStateDef } from '../characterState/types';

/**
 * 会话文件 schema 版本（与 storage.types 的 CURRENT_VERSION 无关，独立演进）。
 * v2：新增跑团（TRPG）模式（法官席位 / 消息可见性 / config.trpg）。
 */
export const GROUP_CHAT_SCHEMA_VERSION = 2;

/** 跑团法官席位的固定 id（开启跑团且未绑定时自动创建） */
export const TRPG_JUDGE_ROLE_ID = 'trpg-judge';

/** 跑团默认法官名 */
export const TRPG_DEFAULT_JUDGE_NAME = '法官';

/** 跑团默认单次自动推进轮数 */
export const TRPG_DEFAULT_MAX_ROUNDS_PER_BURST = 3;

/** 群聊默认轮次预算：单次自动调度最多连续生成的消息数 */
export const GROUP_CHAT_DEFAULT_MAX_TURNS_PER_BURST = 6;

/** 群聊连续失败阈值：达到后自动暂停 */
export const GROUP_CHAT_DEFAULT_FAILURE_LIMIT = 3;

/** 群聊单轮请求空闲超时（毫秒） */
export const GROUP_CHAT_DEFAULT_TURN_TIMEOUT_MS = 300000;

/** 角色席位的默认气泡颜色（按加入顺序循环取用） */
export const GROUP_CHAT_ROLE_COLORS = [
  '#6366f1',
  '#06b6d4',
  '#f59e0b',
  '#ec4899',
  '#10b981',
  '#8b5cf6',
  '#ef4444',
  '#14b8a6',
] as const;

/** 分角色 AI 生成参数（镜像单角色 AIParameterConfig 的常用采样字段） */
export interface GroupChatRoleParams {
  temperature?: number;
  top_p?: number;
  top_k?: number;
  min_p?: number;
  max_tokens?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  repetition_penalty?: number;
  dry_multiplier?: number;
  dry_base?: number;
  dry_allowed_length?: number;
  no_repeat_ngram_size?: number;
  /** 单轮回复目标字数上限（注入提示词，非硬截断） */
  responseHintChars?: number;
}

/** 群聊叙事记忆配置（全局 / 分角色共用；记忆表格已下线） */
export interface GroupChatRoleMemory {
  enabled: boolean;
  autoOrganize: boolean;
  organizeMode: 'sync' | 'async';
}

/** 席位类型：普通玩家 / 跑团法官（法官不参与普通轮转，拥有全局信息权限） */
export type GroupChatRoleKind = 'player' | 'judge';

/** 角色席位（一个角色卡在本会话中的实例） */
export interface GroupChatRole {
  /** 席位实例 id（同一角色卡可多次入群） */
  id: string;
  /** 角色卡路径（等价单角色模式的 characterCardId） */
  characterCardId: string;
  characterCardName: string;
  characterCardContent?: string;
  personality?: string;
  scenario?: string;
  first_mes?: string;
  mes_example?: string;
  system_prompt?: string;
  creator_notes?: string;
  tags?: string[];
  /** 角色卡头像（PNG 卡可直接作为 data URL 缓存，避免每轮重复读取） */
  avatarDataUrl?: string;
  /** 群聊内展示名（默认取角色卡名） */
  displayName: string;
  /** 气泡 / 头像描边颜色 */
  color: string;
  /** 是否参与发言调度 */
  enabled: boolean;
  /** 席位排序（用于轮转公平性与 UI 展示） */
  order: number;
  /** 分角色 AI 参数 */
  params: GroupChatRoleParams;
  /** 分角色状态定义（来自角色卡 character_state） */
  stateDefs: CharacterStateDef[];
  /** 分角色记忆表 */
  memory: GroupChatRoleMemory;
  /** 分角色知识库绑定（文档 id） */
  knowledgeBaseIds: string[];
  /**
   * 席位类型（缺省 'player'）。
   * 'judge' 为跑团主持人：不进入普通轮转，拥有全局信息权限。
   */
  kind?: GroupChatRoleKind;
}

/** 全局对话规则 / 场景约束 / 剧情边界 */
export interface GroupChatRules {
  /** 场景设定（时间、地点、氛围、开场情境） */
  scene: string;
  /** 全局任务目标（所有角色共同推进的目标） */
  globalGoal: string;
  /** 用户自定义全局规则（每行一条） */
  globalRules: string;
  /** 剧情边界（禁止事项，优先级最高） */
  boundaries: string;
  /** 是否允许角色输出环境旁白（默认仅允许本角色动作/心理） */
  allowNarration: boolean;
  /** 单轮输出目标字数上限（提示词约束） */
  responseHintChars: number;
}

/** 轮次调度策略 */
export interface GroupChatTurnPolicy {
  /** 单次自动调度最多连续生成消息数 */
  maxTurnsPerBurst: number;
  /** 是否禁止同一角色连续发言 */
  avoidSameSpeakerTwice: boolean;
  /** 发言者选择策略：启发式 / AI 导演 */
  speakerStrategy: 'heuristic' | 'ai-director';
  /** 用户介入后是否自动恢复自动运行 */
  autoResumeAfterUserInterject: boolean;
  /** 连续失败阈值 */
  failureLimit: number;
  /** 单轮空闲超时（毫秒） */
  turnTimeoutMs: number;
}

/** 图片生成触发策略 */
export type GroupChatImageTrigger = 'off' | 'manual' | 'every-n' | 'keyword';

/** 图片生成配置 */
export interface GroupChatImageConfig {
  enabled: boolean;
  trigger: GroupChatImageTrigger;
  /** trigger='every-n' 时的轮次间隔 */
  everyN: number;
  /** trigger='keyword' 时的关键词列表 */
  keywords: string[];
  width: number;
  height: number;
  /** 风格补充提示（拼在 SD 正向提示词末尾） */
  stylePrompt: string;
  negativePrompt: string;
}

/** 群聊专属阅读/展示外观（字体排版复用全局 readingSettingsStore） */
export interface GroupChatReadingConfig {
  /** 是否跟随全局阅读排印设置（字号/行距/字体/主题） */
  useGlobalReading: boolean;
  showAvatar: boolean;
  showSpeakerName: boolean;
  showStateBadges: boolean;
  /** 气泡对齐：统一左对齐 / 交替左右 / 居中 */
  bubbleAlign: 'left' | 'alternate' | 'center';
  autoScroll: boolean;
}

/** 跑团单角色权限（隔离机制本身为硬约束，不提供关闭开关） */
export interface GroupChatTrpgRolePermission {
  /** 是否允许发起私聊 / 秘密传话 */
  canWhisper: boolean;
  /** 是否允许把本轮行动标记为「仅法官可见」 */
  canHideAction: boolean;
  /** 是否允许接收法官定向信息 */
  canReceiveDirected: boolean;
}

/**
 * 跑团（TRPG）模式配置
 * @deprecated 迁移期保留，新代码请用 ./chatMode.types 的对应类型（TrpgConfigV3）。
 */
export interface GroupChatTrpgConfig {
  /** 是否启用跑团模式（默认关闭，对旧会话零行为变化） */
  enabled: boolean;
  /** 法官席位 id（开启时若为空则自动创建固定席位的法官） */
  judgeRoleId?: string;
  /** 法官展示名 */
  judgeName: string;
  /** 法官主持人规则（追加到法官提示词） */
  judgePrompt: string;
  /** 玩家申报的默认可见性：仅上报法官 / 直接公开 */
  defaultDeclarationVisibility: 'judge' | 'public';
  /** 用户介入消息的可见性：公开 / 仅法官 */
  userInterjectVisibility: 'public' | 'judge';
  /** 单次自动推进最多跑几轮（声明→裁决→发布为一轮） */
  maxRoundsPerBurst: number;
  /** 是否允许角色私聊 / 秘密传话 */
  allowWhisper: boolean;
  /** 分角色权限（键为席位 id；缺省取默认权限） */
  rolePermissions: Record<string, GroupChatTrpgRolePermission>;
  /**
   * [2026-11-09] 本局跑团设定与规则全文（逐字进入法官与角色提示词）。
   * 与 v3 `TrpgConfigV3.scenarioRules` 同义，供配置面板在 v2 会话上填写。
   */
  scenarioRules?: string;
  /** [2026-11-09] 整局轮次上限；`null` / 缺省表示不限，由规则自行约定结束条件 */
  totalRounds?: number | null;
  /** [2026-11-09] 是否允许绝望类表达（缺省 true；false 时代码层改写措辞） */
  allowDespair?: boolean;
  /**
   * [2026-11-10] `scenarioRules` 的合并台账（已逐字并入的全局设定字段名）。
   * 与 v3 `TrpgConfigV3.scenarioRuleFields` 同义；迁移时原样带过。
   * 缺省 / 空 = 未知 → 下游一律注入（fail-open）。
   */
  scenarioRuleFields?: string[];
}

/**
 * 消息可见性：公开 / 定向 / 私密 / 仅法官
 * @deprecated 迁移期保留，新代码请用 ./chatMode.types 的对应类型（MessageVisibility）。
 */
export type GroupChatMessageVisibility = 'public' | 'directed' | 'private' | 'judge';

/**
 * 跑团阶段
 * @deprecated 迁移期保留，新代码请用 ./chatMode.types 的对应类型（MessagePhase）。
 */
export type GroupChatTrpgPhase = 'declaration' | 'adjudication' | 'publication';

/**
 * 消息的行动类型
 * @deprecated 迁移期保留，新代码请用 ./chatMode.types 的对应类型（MessageKind）。
 */
export type GroupChatActionKind = 'declare' | 'speak' | 'whisper' | 'judge';

/**
 * 会话全局配置
 * @deprecated 迁移期保留，新代码请用 ./chatMode.types 的对应类型（ChatSessionV3['config']）。
 */
export interface GroupChatSessionConfig {
  /** 用户在场身份名（用于 {{user}} 模板替换与点名识别） */
  userName: string;
  rules: GroupChatRules;
  turnPolicy: GroupChatTurnPolicy;
  image: GroupChatImageConfig;
  reading: GroupChatReadingConfig;
  /** 全局记忆表模板 */
  memory: GroupChatRoleMemory;
  /** 全局知识库绑定（对全部角色生效） */
  globalKnowledgeBaseIds: string[];
  /** 跑团模式配置 */
  trpg: GroupChatTrpgConfig;
}

/** 大纲节点 */
export interface GroupOutlineNode {
  id: string;
  title: string;
  /** 节点目标（本轮剧情应达成什么） */
  goal: string;
  /** 关键事件（必须出现的剧情点） */
  keyEvents: string[];
  /** 分支走向（供 AI 选择，非硬性路由） */
  branchOptions: Array<{ id: string; label: string; hint?: string }>;
  /** 本节点优先发言角色（席位 id） */
  preferredSpeakerIds: string[];
  /** 可选的节点完成判据（自然语言） */
  exitCriteria?: string;
  status: 'pending' | 'active' | 'done' | 'skipped';
}

/** 群聊大纲 */
export interface GroupChatOutline {
  enabled: boolean;
  nodes: GroupOutlineNode[];
  /** 当前焦点节点 id；为空时取第一个 active/pending 节点 */
  currentNodeId?: string;
  /** AI 上报进度时是否自动推进（false 时仅提示，需用户手动推进） */
  autoAdvance: boolean;
  updatedAt: number;
}

/** 图片附件 */
export interface GroupChatImageAttachment {
  /** 素材 id（asset:save 后返回的 assetId） */
  assetId?: string;
  /** 内存中的 data URL（持久化时可省略） */
  dataUrl?: string;
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  status: 'generating' | 'idle' | 'error';
  errorMessage?: string;
  createdAt: number;
}

/**
 * 群聊消息
 * @deprecated 迁移期保留，新代码请用 ./chatMode.types 的对应类型（ChatMessageEnvelope）。
 */
export interface GroupChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  /** 发言人：角色席位 id / 'user' / 'system' */
  speakerId: string;
  speakerName: string;
  content: string;
  timestamp: number;
  status?: 'sending' | 'sent' | 'error' | 'interrupted';
  /** AI 思考过程（仅展示，不参与上下文回传） */
  reasoning?: string;
  /** 情绪键（预留，接表情系统时使用） */
  emotion?: string;
  /** 本条消息附带的图片 */
  image?: GroupChatImageAttachment;
  /** 生成时所在的大纲节点 */
  outlineNodeId?: string;
  /** 跑团可见性（缺省视为 public，保证旧消息行为不变） */
  visibility?: GroupChatMessageVisibility;
  /** 定向消息的目标席位 id（visibility='directed' 时生效） */
  visibleTo?: string[];
  /** 跑团轮次序号（从 1 开始） */
  roundIndex?: number;
  /** 产生该消息时所在的跑团阶段 */
  phase?: GroupChatTrpgPhase;
  /** 行动类型：申报 / 发言 / 私聊 / 法官裁决 */
  actionKind?: GroupChatActionKind;
}

/** 运行时状态 */
export interface GroupChatRuntime {
  status: 'idle' | 'running' | 'paused' | 'waiting_user' | 'error';
  /** 本会话累计 AI 轮次数 */
  turnCount: number;
  /** 上一次发言的席位 id */
  lastSpeakerId?: string;
  /** 当前正在生成的席位 id */
  activeSpeakerId?: string;
  /** 最近一次错误信息 */
  error?: string;
  /** 自动调度连续失败计数 */
  consecutiveFailures?: number;
  /** 跑团当前轮次序号（从 1 开始；自由模式为空） */
  roundIndex?: number;
  /** 跑团当前阶段（自由模式为空） */
  trpgPhase?: GroupChatTrpgPhase;
}

/**
 * 会话实体（落盘 JSON 的唯一真相源）
 * @deprecated 迁移期保留，新代码请用 ./chatMode.types 的对应类型（ChatSessionV3）。
 */
export interface GroupChatSession {
  schemaVersion: number;
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  cast: GroupChatRole[];
  config: GroupChatSessionConfig;
  messages: GroupChatMessage[];
  outline: GroupChatOutline;
  runtime: GroupChatRuntime;
}

/** 会话列表摘要（不载入完整消息） */
export interface GroupChatSessionSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  castNames: string[];
  messageCount: number;
  avatarDataUrls: string[];
  lastMessagePreview?: string;
  /** 会话模式：自由群聊 / 跑团 */
  mode: 'free' | 'trpg';
  /** 跑团模式下的法官展示名 */
  judgeName?: string;
}

/** 会话 CRUD 结果 */
export interface GroupChatListResult {
  success: boolean;
  sessions: GroupChatSessionSummary[];
  error?: string;
}

export interface GroupChatLoadResult {
  success: boolean;
  session?: GroupChatSession;
  error?: string;
}

export interface GroupChatSaveResult {
  success: boolean;
  updatedAt?: number;
  error?: string;
}

export interface GroupChatDeleteResult {
  success: boolean;
  error?: string;
}

/** AI 生成大纲请求 */
export interface GroupChatGenerateOutlineRequest {
  cast: Array<{
    name: string;
    personality?: string;
    description?: string;
    scenario?: string;
  }>;
  scene: string;
  globalGoal: string;
  rules: string;
  boundaries: string;
  /** 用户补充要求（可选） */
  requirement?: string;
  nodeCount?: number;
}

export interface GroupChatGenerateOutlineResult {
  success: boolean;
  nodes?: GroupOutlineNode[];
  error?: string;
}

/** AI 导演选人请求 */
export interface GroupChatDirectSpeakerRequest {
  participants: Array<{ id: string; name: string; persona: string }>;
  recentMessages: Array<{ speakerName: string; content: string }>;
  lastSpeakerId?: string;
  scene?: string;
  /** 大纲当前节点提示 */
  outlineHint?: string;
}

export interface GroupChatDirectSpeakerResult {
  success: boolean;
  speakerId?: string;
  reason?: string;
  error?: string;
}

// ==================== 默认值工厂（纯函数，便于单测） ====================

export function createDefaultGroupChatRules(): GroupChatRules {
  return {
    scene: '',
    globalGoal: '',
    globalRules: '',
    boundaries: '',
    allowNarration: false,
    responseHintChars: 300,
  };
}

export function createDefaultGroupChatTurnPolicy(): GroupChatTurnPolicy {
  return {
    maxTurnsPerBurst: GROUP_CHAT_DEFAULT_MAX_TURNS_PER_BURST,
    avoidSameSpeakerTwice: true,
    speakerStrategy: 'heuristic',
    autoResumeAfterUserInterject: true,
    failureLimit: GROUP_CHAT_DEFAULT_FAILURE_LIMIT,
    turnTimeoutMs: GROUP_CHAT_DEFAULT_TURN_TIMEOUT_MS,
  };
}

export function createDefaultGroupChatImageConfig(): GroupChatImageConfig {
  return {
    enabled: false,
    trigger: 'off',
    everyN: 4,
    keywords: [],
    width: 1024,
    height: 1024,
    stylePrompt: '',
    negativePrompt: 'lowres, bad anatomy, bad hands, text, watermark',
  };
}

export function createDefaultGroupChatReadingConfig(): GroupChatReadingConfig {
  return {
    useGlobalReading: true,
    showAvatar: true,
    showSpeakerName: true,
    showStateBadges: true,
    bubbleAlign: 'left',
    autoScroll: true,
  };
}

export function createDefaultGroupChatMemory(): GroupChatRoleMemory {
  return {
    enabled: false,
    autoOrganize: false,
    organizeMode: 'sync',
  };
}

export function createDefaultTrpgRolePermission(): GroupChatTrpgRolePermission {
  return {
    canWhisper: true,
    canHideAction: true,
    canReceiveDirected: true,
  };
}

export function createDefaultTrpgConfig(): GroupChatTrpgConfig {
  return {
    enabled: false,
    judgeName: TRPG_DEFAULT_JUDGE_NAME,
    judgePrompt: '',
    defaultDeclarationVisibility: 'judge',
    userInterjectVisibility: 'public',
    maxRoundsPerBurst: TRPG_DEFAULT_MAX_ROUNDS_PER_BURST,
    allowWhisper: true,
    rolePermissions: {},
  };
}
/** 取会话中的法官席位（按 judgeRoleId 优先，其次 kind='judge'） */
export function findJudgeRole(session: GroupChatSession): GroupChatRole | undefined {
  const judgeRoleId = session.config.trpg?.judgeRoleId;
  return (
    (judgeRoleId ? session.cast.find((role) => role.id === judgeRoleId) : undefined) ||
    session.cast.find((role) => role.kind === 'judge')
  );
}

/** 取角色的跑团权限（缺省用默认权限，保证未配置角色也可运行） */
export function getTrpgRolePermission(
  session: GroupChatSession,
  roleId: string
): GroupChatTrpgRolePermission {
  return {
    ...createDefaultTrpgRolePermission(),
    ...(session.config.trpg?.rolePermissions?.[roleId] || {}),
  };
}

export function createDefaultGroupChatConfig(): GroupChatSessionConfig {
  return {
    userName: 'User',
    rules: createDefaultGroupChatRules(),
    turnPolicy: createDefaultGroupChatTurnPolicy(),
    image: createDefaultGroupChatImageConfig(),
    reading: createDefaultGroupChatReadingConfig(),
    memory: createDefaultGroupChatMemory(),
    globalKnowledgeBaseIds: [],
    trpg: createDefaultTrpgConfig(),
  };
}

export function createDefaultGroupChatOutline(): GroupChatOutline {
  return {
    enabled: false,
    nodes: [],
    autoAdvance: true,
    updatedAt: Date.now(),
  };
}

export function createDefaultGroupChatRuntime(): GroupChatRuntime {
  return {
    status: 'idle',
    turnCount: 0,
    consecutiveFailures: 0,
  };
}

/** 角色状态的隔离 chatId（避免与其他角色串用状态） */
export function groupChatStateId(sessionId: string, roleId: string): string {
  return `group:${sessionId}:${roleId}`;
}

/** 全局叙事记忆的隔离 chatId */
export function groupChatGlobalMemoryId(sessionId: string): string {
  return `group:${sessionId}:global`;
}

/**
 * 解析该角色本轮使用的群聊叙事记忆 chatId：
 * 分角色记忆开启时优先用席位隔离 id，否则回落全局记忆；都关闭返回 null。
 */
export function resolveGroupChatMemoryId(
  role: { id: string; memory?: GroupChatRoleMemory },
  session: { id: string; config: { memory?: GroupChatRoleMemory } }
): string | null {
  if (role.memory?.enabled) return groupChatStateId(session.id, role.id);
  if (session.config.memory?.enabled) return groupChatGlobalMemoryId(session.id);
  return null;
}

// ==================== 旧会话归一化（schema v1 → v2 迁移） ====================

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

const MESSAGE_VISIBILITIES: GroupChatMessageVisibility[] = ['public', 'directed', 'private', 'judge'];
const TRPG_PHASES: GroupChatTrpgPhase[] = ['declaration', 'adjudication', 'publication'];
const ACTION_KINDS: GroupChatActionKind[] = ['declare', 'speak', 'whisper', 'judge'];

function normalizeRole(raw: unknown, index: number): GroupChatRole | null {
  if (!isRecord(raw)) return null;
  const id = asString(raw.id).trim();
  if (!id) return null;
  return {
    id,
    characterCardId: asString(raw.characterCardId, asString(raw.characterCardName)),
    characterCardName: asString(raw.characterCardName, asString(raw.displayName, '未命名角色')),
    characterCardContent: typeof raw.characterCardContent === 'string' ? raw.characterCardContent : undefined,
    personality: typeof raw.personality === 'string' ? raw.personality : undefined,
    scenario: typeof raw.scenario === 'string' ? raw.scenario : undefined,
    first_mes: typeof raw.first_mes === 'string' ? raw.first_mes : undefined,
    mes_example: typeof raw.mes_example === 'string' ? raw.mes_example : undefined,
    system_prompt: typeof raw.system_prompt === 'string' ? raw.system_prompt : undefined,
    creator_notes: typeof raw.creator_notes === 'string' ? raw.creator_notes : undefined,
    tags: asStringArray(raw.tags),
    avatarDataUrl: typeof raw.avatarDataUrl === 'string' ? raw.avatarDataUrl : undefined,
    displayName: asString(raw.displayName, asString(raw.characterCardName, '未命名角色')),
    color: asString(raw.color, GROUP_CHAT_ROLE_COLORS[index % GROUP_CHAT_ROLE_COLORS.length]),
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    order: typeof raw.order === 'number' ? raw.order : index,
    params: isRecord(raw.params) ? (raw.params as unknown as GroupChatRoleParams) : {},
    stateDefs: Array.isArray(raw.stateDefs) ? (raw.stateDefs as CharacterStateDef[]) : [],
    memory: {
      ...createDefaultGroupChatMemory(),
      ...(isRecord(raw.memory) ? (raw.memory as Partial<GroupChatRoleMemory>) : {}),
    },
    knowledgeBaseIds: asStringArray(raw.knowledgeBaseIds),
    kind: raw.kind === 'judge' ? 'judge' : 'player',
  };
}

function normalizeMessage(raw: unknown, index: number): GroupChatMessage | null {
  if (!isRecord(raw)) return null;
  const id = asString(raw.id).trim() || `gc-migrated-${index}`;
  const visibility = MESSAGE_VISIBILITIES.includes(raw.visibility as GroupChatMessageVisibility)
    ? (raw.visibility as GroupChatMessageVisibility)
    : 'public';
  return {
    id,
    role: raw.role === 'user' || raw.role === 'system' ? raw.role : 'assistant',
    speakerId: asString(raw.speakerId, 'system'),
    speakerName: asString(raw.speakerName, '系统'),
    content: asString(raw.content),
    timestamp: typeof raw.timestamp === 'number' ? raw.timestamp : Date.now(),
    status:
      raw.status === 'sending' || raw.status === 'sent' || raw.status === 'error' || raw.status === 'interrupted'
        ? raw.status
        : undefined,
    reasoning: typeof raw.reasoning === 'string' ? raw.reasoning : undefined,
    emotion: typeof raw.emotion === 'string' ? raw.emotion : undefined,
    image: isRecord(raw.image) ? (raw.image as unknown as GroupChatImageAttachment) : undefined,
    outlineNodeId: typeof raw.outlineNodeId === 'string' ? raw.outlineNodeId : undefined,
    // v1 消息无可见性字段：统一视为公开，保证升级后历史渲染与提示词行为不变
    visibility,
    visibleTo: asStringArray(raw.visibleTo),
    roundIndex: typeof raw.roundIndex === 'number' ? raw.roundIndex : undefined,
    phase: TRPG_PHASES.includes(raw.phase as GroupChatTrpgPhase) ? (raw.phase as GroupChatTrpgPhase) : undefined,
    actionKind: ACTION_KINDS.includes(raw.actionKind as GroupChatActionKind)
      ? (raw.actionKind as GroupChatActionKind)
      : undefined,
  };
}

/**
 * 把任意来源（旧版 JSON / IPC 入参 / store 快照）归一化为完整会话。
 *
 * 迁移规则：
 * - 旧 `schemaVersion` 一律提升为当前版本；
 * - 缺失 `config.trpg` → 默认关闭（行为与升级前一致）；
 * - 缺失角色 `kind` → 'player'；
 * - 缺失消息 `visibility` → 'public'；
 * - 结构非法（无 id / 非对象）返回 null，由调用方按损坏文件处理。
 */
export function normalizeGroupChatSession(raw: unknown): GroupChatSession | null {
  if (!isRecord(raw)) return null;
  const id = asString(raw.id).trim();
  if (!id) return null;

  const rawConfig = isRecord(raw.config) ? raw.config : {};
  const config: GroupChatSessionConfig = {
    userName: asString(rawConfig.userName, 'User') || 'User',
    rules: {
      ...createDefaultGroupChatRules(),
      ...(isRecord(rawConfig.rules) ? (rawConfig.rules as Partial<GroupChatRules>) : {}),
    },
    turnPolicy: {
      ...createDefaultGroupChatTurnPolicy(),
      ...(isRecord(rawConfig.turnPolicy) ? (rawConfig.turnPolicy as Partial<GroupChatTurnPolicy>) : {}),
    },
    image: {
      ...createDefaultGroupChatImageConfig(),
      ...(isRecord(rawConfig.image) ? (rawConfig.image as Partial<GroupChatImageConfig>) : {}),
    },
    reading: {
      ...createDefaultGroupChatReadingConfig(),
      ...(isRecord(rawConfig.reading) ? (rawConfig.reading as Partial<GroupChatReadingConfig>) : {}),
    },
    memory: {
      ...createDefaultGroupChatMemory(),
      ...(isRecord(rawConfig.memory) ? (rawConfig.memory as Partial<GroupChatRoleMemory>) : {}),
    },
    globalKnowledgeBaseIds: asStringArray(rawConfig.globalKnowledgeBaseIds),
    trpg: {
      ...createDefaultTrpgConfig(),
      ...(isRecord(rawConfig.trpg) ? (rawConfig.trpg as Partial<GroupChatTrpgConfig>) : {}),
      rolePermissions: isRecord(rawConfig.trpg) && isRecord((rawConfig.trpg as Record<string, unknown>).rolePermissions)
        ? ((rawConfig.trpg as Record<string, unknown>).rolePermissions as Record<string, GroupChatTrpgRolePermission>)
        : {},
    },
  };

  const cast = (Array.isArray(raw.cast) ? raw.cast : [])
    .map((role, index) => normalizeRole(role, index))
    .filter((role): role is GroupChatRole => Boolean(role))
    .sort((a, b) => a.order - b.order);

  const messages = (Array.isArray(raw.messages) ? raw.messages : [])
    .map((item, index) => normalizeMessage(item, index))
    .filter((item): item is GroupChatMessage => Boolean(item));

  const outline: GroupChatOutline = {
    ...createDefaultGroupChatOutline(),
    ...(isRecord(raw.outline) ? (raw.outline as Partial<GroupChatOutline>) : {}),
    nodes: isRecord(raw.outline) && Array.isArray((raw.outline as Record<string, unknown>).nodes)
      ? ((raw.outline as Record<string, unknown>).nodes as GroupOutlineNode[])
      : [],
  };

  const runtime: GroupChatRuntime = {
    ...createDefaultGroupChatRuntime(),
    ...(isRecord(raw.runtime) ? (raw.runtime as Partial<GroupChatRuntime>) : {}),
  };

  return {
    schemaVersion: GROUP_CHAT_SCHEMA_VERSION,
    id,
    title: asString(raw.title, '未命名群聊') || '未命名群聊',
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
    cast,
    config,
    messages,
    outline,
    runtime,
  };
}

// ==================== AI 生成整套设定（描述 → 模式/场景/角色/大纲） ====================

/** AI 判定并生成的目标模式（与 v3 ChatMode 同名，但仅表示生成结果，不代表会话 schema） */
export type GroupChatGeneratedMode = 'free' | 'script' | 'trpg';

/**
 * AI 生成设定里的单个数值状态。
 * [2026-12-04] 支持从角色卡完整继承（含 20 阶段），并由 AI 追加跑团专属状态。
 */
export interface GroupChatGeneratedStateDef {
  key: string;
  label: string;
  initial?: number;
  min?: number;
  max?: number;
  /** 完整 20 阶段（来自角色卡时原样保留；AI 扩展状态缺省，由系统生成通用阶段） */
  stages?: Array<{ index: number; anchorValue: number; name: string; behavior: string }>;
  /** [2026-12-23] 数值增减条件（角色卡状态配置，AI 扩展状态可缺省） */
  adjustRule?: string;
  /** [2026-12-24] 增减条件的条件变更（阈值/变故后规则变化甚至反转） */
  adjustRuleVariants?: Array<{ condition: string; rule: string }>;
  /** [2026-12-27] 阶段瓶颈（跨 1 阶所需最小单轮变化量；0=关闭；缺省自动） */
  stageGate?: number;
  /** [2026-12-07] 自然回落步长（0=不回落；缺省按类型自动） */
  decayStep?: number;
  /** [2026-12-07] 自然回落目标值（缺省 defaultValue） */
  decayTarget?: number;
  /** 来源：card = 沿用角色卡；ai = 跑团扩展 */
  source?: 'card' | 'ai';
  /** 人工审核：取消勾选后创建会话时剔除该状态 */
  enabled?: boolean;
}

/** AI 生成的角色（先作为会话内席位使用，不落角色卡库） */
export interface GroupChatGeneratedRole {
  name: string;
  displayName: string;
  personality: string;
  description: string;
  scenario: string;
  firstMes: string;
  systemPrompt: string;
  tags: string[];
  stateDefs: GroupChatGeneratedStateDef[];
}

/** AI 生成的剧本大纲节点 */
export interface GroupChatGeneratedOutlineNode {
  title: string;
  goal: string;
  keyEvents: string[];
}

/** AI 生成的整套设定 */
export interface GroupChatGeneratedSetup {
  title: string;
  mode: GroupChatGeneratedMode;
  scene: string;
  globalGoal: string;
  globalRules: string;
  boundaries: string;
  judge: GroupChatGeneratedRole;
  roles: GroupChatGeneratedRole[];
  outline: GroupChatGeneratedOutlineNode[];
  reasoning?: string;
  /**
   * [2026-11-09] 用户原始设定全文（权威底稿）。
   *
   * 模型生成结构字段时会概括改写，容易丢掉地点 / NPC / 剧情触发 / 结算表等细节；
   * 保留原文并在创建会话时并入 `trpg.scenarioRules` 最前面，作为细节兜底。
   */
  sourceRules?: string;
}

/** AI 生成设定的目标模式偏好（auto = 由描述/参考内容判定） */
export type GroupChatSetupModePreference = 'auto' | GroupChatGeneratedMode;

/** AI 生成设定请求 */
export interface GroupChatGenerateSetupRequest {
  description: string;
  userName?: string;
  /** 期望角色数，2-6，缺省 4 */
  roleCount?: number;
  requirement?: string;
  /**
   * 参考角色卡文件路径（PNG）。
   * [2026-12-04] 用户选择后，生成结果的角色必须沿用这些卡片的姓名与核心设定（不得改写/替换）。
   */
  referenceCharacterPaths?: string[];
  /**
   * 参考世界书文件路径（JSON）。
   * [2026-12-04] 作为世界观 / 地点 / 组织 / NPC / 规则的权威依据注入提示词。
   */
  referenceWorldBookPaths?: string[];
  /** 目标模式偏好；auto 时按描述与关键词判定 */
  modePreference?: GroupChatSetupModePreference;
}

export interface GroupChatGenerateSetupResult {
  success: boolean;
  error?: string;
  setup?: GroupChatGeneratedSetup;
}
