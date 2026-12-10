/**
 * 三模式（自由群聊 / 剧本 / 跑团）统一会话模型 —— schema v3 共享类型。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 0.1
 * 依据：`.trae/specs/redesign-trpg-optimal-architecture/spec.md` 第八节「数据模型（schema v3）」。
 *
 * 设计原则：
 * - 本文件为纯类型 + 纯常量 + 默认值工厂，不依赖 React / Electron / zustand，
 *   领域层（domain/）、编排层（orchestrator/）、主进程与渲染进程可同时引用。
 * - `ChatSessionV3` 是 v3 会话的唯一真相源；旧模型见 `groupChat.types.ts`（已标 deprecated，迁移期保留）。
 * - 过渡期沿用 `GroupChatRole` 作为席位结构，避免一次性重建角色卡模型。
 */
import type { GroupChatRole } from './groupChat.types';

/** v3 会话文件 schema 版本（独立于 `storage.types.ts` 的 CURRENT_VERSION）。 */
export const CHAT_MODE_SCHEMA_VERSION = 3;

/**
 * 会话模式（spec 一、1.2）。
 * - `free`：无轮次、无法官，按发言者策略选人；
 * - `script`：有章节大纲，导演每 N 轮注入「当前场景 + 目标」；
 * - `trpg`：法官席位 + 强隔离 + 回合制（申报 → 裁决 → 发布）。
 */
export type ChatMode = 'free' | 'script' | 'trpg';

/**
 * 轮次阶段（spec 二、2.1 状态机）。
 * 阶段单调推进，`ROUND_CLOSE → ROUND_OPEN` 是唯一回边；
 * 任意阶段可进入 `INTERRUPTED` / `FAILED`。
 */
export type RoundPhase =
  | 'IDLE'
  | 'SETUP'
  | 'ROUND_OPEN'
  | 'DECLARING'
  | 'ADJUDICATING'
  | 'PUBLISHING'
  | 'ROUND_CLOSE'
  | 'ENDED'
  | 'INTERRUPTED'
  | 'FAILED';

/** 全部阶段的有序清单，供状态机转移矩阵与迁移校验使用。 */
export const ROUND_PHASES: readonly RoundPhase[] = [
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

/**
 * 消息所属阶段（spec 第八节）。
 * `free` 表示非回合制产物（自由模式、用户插话等）。
 */
export type MessagePhase = 'declaration' | 'adjudication' | 'publication' | 'free';

/**
 * 消息种类（spec 第八节）。
 * - `speak`：普通发言；`declare`：本轮申报；`whisper`：秘密传话；
 * - `narration`：公开旁白；`ruling`：法官裁决摘要；
 * - `directed`：定向消息；`hidden`：仅法官与用户可见的幕后笔记；`brief`：轮次摘要；
 * - `settlement`：每轮结算表（[2026-11-09] 用户要求「用表格更直观地输出结算」）。
 */
export type MessageKind =
  | 'speak'
  | 'declare'
  | 'whisper'
  | 'narration'
  | 'ruling'
  | 'directed'
  | 'hidden'
  | 'brief'
  | 'settlement';

/**
 * 消息可见性（spec 三、三轮视图）。
 * - `public`：所有人可见；
 * - `directed`：仅 `visibleTo` 中的席位可见；
 * - `private`：仅作者本人可见（[2026-11-10] 法官视图拥有全量视野，故法官亦可见；
 *   跑团「私密申报」即用此档：作者 + 法官，其他角色不可见）；
 * - `judge`：仅法官与用户（上帝视角）可见，**含作者本人在内**均不出现在角色视图。
 */
export type MessageVisibility = 'public' | 'directed' | 'private' | 'judge';

/** 消息信封（spec 第八节）：v3 会话中所有消息的统一结构。 */
export interface ChatMessageEnvelope {
  /** 消息唯一 id */
  id: string;
  /** 所属会话 id */
  sessionId: string;
  /** 所属轮次序号（从 1 开始；`free` 模式恒为 0） */
  roundIndex: number;
  /** 产生该消息时所在的阶段 */
  phase: MessagePhase;
  /** 作者 id：角色席位 id | 'user' | 'judge' | 'system' */
  authorId: string;
  /** 消息种类（见 `MessageKind`） */
  kind: MessageKind;
  /** 可见性（见 `MessageVisibility`），由 `InfoBroker` 切片时强制校验 */
  visibility: MessageVisibility;
  /** 定向可见的目标席位 id 列表（`visibility='directed'` 时生效） */
  visibleTo?: string[];
  /** 正文 */
  content: string;
  /** 图片素材 id（对应 `asset:save` 返回的 assetId） */
  imageRef?: string;
  /** 创建时间戳（毫秒） */
  createdAt: number;
  /** 因果链：触发该消息的申报 / 裁决 / 输入 id（spec 第八节「消息带 causationId 可追溯」） */
  causationId?: string;
  /** 审计标记：泄漏嫌疑（`LeakAuditor` 命中）/ 降级产出（L2、L3 裁决） */
  audit?: {
    leakSuspected?: boolean;
    degraded?: boolean;
  };
}

/** 跑团单角色权限（隔离本身为硬约束，不提供关闭开关；与 v2 扁平结构一致）。 */
export interface TrpgRolePermissionV3 {
  /** 是否允许发起私聊 / 秘密传话 */
  canWhisper: boolean;
  /** 是否允许把本轮行动标记为「仅法官可见」 */
  canHideAction: boolean;
  /** 是否允许接收法官定向信息 */
  canReceiveDirected: boolean;
}

/** 跑团预算与超时（spec 十、性能指标与预算）。 */
export interface TrpgBudget {
  /** 单次自动推进最多跑几轮（原 `maxRoundsPerBurst` 的落位） */
  maxRounds: number;
  /** 单轮 LLM 调用数上限（缺省 = 活跃角色数 + 1；修复重试可 +1） */
  maxLlmCallsPerRound?: number;
  /**
   * 角色单次 LLM 调用**总时长**超时（毫秒）。`0` = 不设总时长（只要流式还在出数据就一直等）。
   * 活性兜底由主进程的流式空闲超时负责，见 `aiHandlers.IDLE_TIMEOUT_MS`。
   */
  roleTimeoutMs: number;
  /** 法官单次 LLM 调用**总时长**超时（毫秒）。`0` = 不设总时长。 */
  judgeTimeoutMs: number;
  /**
   * 角色视图上下文 token 预算。`0` / `undefined` = **不裁剪**
   * （实际预算改由引擎 `context_window − max_tokens` 决定）。
   */
  roleContextTokens: number;
  /** 法官视图上下文 token 预算。`0` / `undefined` = **不裁剪**。 */
  judgeContextTokens: number;
}

/**
 * 跑团默认预算（spec 十，[2026-11-10] 按用户要求改为「不设总时长 / 不设上下文上限」）。
 *
 * - `roleTimeoutMs` / `judgeTimeoutMs`：`0` = 不设总时长——只要流式还在出数据就一直等；
 *   真正的活性兜底在主进程的流式空闲超时（`IDLE_TIMEOUT_MS`），不在渲染层；
 * - `roleContextTokens` / `judgeContextTokens`：`0` = 不裁剪，实际预算由引擎的
 *   `context_window − max_tokens` 推出（见 `resolveContextBudget`）；
 * - `maxRounds` 保持 3：这是「一次连跑几轮」的交互上限，不是上下文 / 时长限制。
 */
export const DEFAULT_TRPG_BUDGET: TrpgBudget = {
  maxRounds: 3,
  roleTimeoutMs: 0,
  judgeTimeoutMs: 0,
  roleContextTokens: 0,
  judgeContextTokens: 0,
};

/** 跑团（TRPG）模式配置 v3：由 v2 的 `config.trpg` 扁平字段收拢而来（spec 第八节迁移规则）。 */
export interface TrpgConfigV3 {
  /** 法官席位 id（缺省时由编排层创建固定法官席位） */
  judgeRoleId?: string;
  /** 法官展示名 */
  judgeName: string;
  /** 法官主持人规则（追加到法官提示词） */
  judgePrompt: string;
  /** 玩家申报的默认可见性：仅上报法官 / 直接公开 */
  defaultDeclarationVisibility: 'judge' | 'public';
  /** 用户介入消息的可见性：公开 / 仅法官 */
  userInterjectVisibility: 'public' | 'judge';
  /** 是否允许角色私聊 / 秘密传话 */
  allowWhisper: boolean;
  /** 预算与超时 */
  budget: TrpgBudget;
  /**
   * [2026-11-10] `scenarioRules` 的**合并台账**：记录哪些全局设定字段
   * （scene / globalGoal / globalRules / boundaries）已被逐字拼进规则全文。
   *
   * 用途：法官与角色的提示词据此**不重复注入**同一段文本。
   * 缺省 / 空数组 = 未知 → 一律注入（老会话保持原行为，绝不因为「以为已覆盖」丢规则）。
   */
  scenarioRuleFields?: string[];
  /** 分角色权限（键为席位 id；缺省取默认权限） */
  rolePermissions: Record<string, TrpgRolePermissionV3>;
  /**
   * [2026-11-09] 用户填写的「跑团设定与规则」全文。
   *
   * 背景：此前界面没有承接跑团规则的入口，用户精心写的 30 天期限、行动点、鬣狗帮、
   * 禁止绝望、结构化表格等规则**一条都没进模型**，模型只能照角色卡两句设定自由发挥，
   * 于是剧情偏黑暗、旁白碎片化、结算表缺失。
   *
   * 该文本会**逐字**进入法官提示词与每个角色提示词（优先级仅次于身份/人设），
   * 并由 `maxRounds` / `allowDespair` 两个衍生项驱动代码层行为。
   */
  scenarioRules?: string;
  /**
   * [2026-11-09] 本局总轮次上限（缺省 `budget.maxRounds`）。
   *
   * 注意：单次「开始」连跑的上限仍由 `budget.maxRounds` 控制，
   * 本字段是**整局**的上限——`null` 表示不限（由规则文本自行约定结束条件）。
   */
  totalRounds?: number | null;
  /**
   * [2026-11-09] 是否允许「绝望 / 走投无路」类表达（缺省 true）。
   *
   * 用户规则里写了「禁止绝望等相关文字」时置 false：法官与角色的公开文本
   * 若命中绝望类词表会被代码闸门替换，而不是只靠提示词自觉。
   * 注意：任意剧本的「禁止 X」类要求都会由 `scenarioRules` 自动提取，无需逐条打开这里。
   */
  allowDespair?: boolean;
  /**
   * [2026-11-09] 显式受限表达词表（可选）。
   *
   * 与 `scenarioRules` 里自动提取的词表合并使用，命中即按中性表述改写。
   * 供「规则文本写法不规整、自动提取不到」的场景手动补充。
   */
  restrictedTerms?: string[];
}

/** 剧本模式配置：大纲推进与场景注入节奏。 */
export interface ScriptConfig {
  /** 是否启用剧本推进 */
  enabled: boolean;
  /** 大纲引用（会话内 `outline` 的标识或外部大纲文件路径） */
  outlineRef?: string;
  /** 每 N 轮注入一次「当前场景 + 目标」 */
  sceneInjectionEveryRounds: number;
}

/** 自由群聊配置：发言者调度策略。 */
export interface FreeConfig {
  /** 发言者选择策略：启发式 / AI 导演 */
  speakerStrategy: 'heuristic' | 'ai-director';
  /** 单次自动调度最多连续生成的消息数 */
  maxTurnsPerBurst: number;
  /** 是否禁止同一角色连续发言 */
  avoidSameSpeakerTwice: boolean;
}

/** 法官单次裁决尝试记录（用于「法官日志可复盘」，随会话持久化）。 */
export interface JudgeAttemptLog {
  /** 轮次序号 */
  roundIndex: number;
  /** 第几次尝试（1 起；2 表示 L1 修复重试） */
  attempt: number;
  /** 是否产出通过校验的裁决 */
  ok: boolean;
  /** 是否降级（L2 部分采纳 / L3 全文旁白） */
  degraded?: boolean;
  /** 失败原因码（解析失败 / 校验拒绝项） */
  errorCodes?: string[];
  /** 记录时间戳 */
  at: number;
}

/** 会话运行时状态（可持久化，但不参与提示词组装）。 */
export interface ChatSessionRuntimeV3 {
  /** 运行状态：等待用户输入时为 `waiting_user` */
  status: 'idle' | 'running' | 'paused' | 'waiting_user' | 'error';
  /** 当前轮次序号（`free` 模式恒为 0） */
  roundIndex: number;
  /** 当前阶段（见 `RoundPhase`） */
  phase: RoundPhase;
  /** 最近一次阶段 checkpoint id（崩溃恢复用） */
  checkpointId?: string;
  /** 本会话累计 LLM 调用次数 */
  totalLlmCalls: number;
  /** 本会话累计消耗 token 估算值 */
  totalTokens: number;
  /** 最近一次不可恢复错误信息 */
  error?: string;
  /** 法官每次尝试记录（L1 修复重试可复盘） */
  judgeAttempts?: JudgeAttemptLog[];
  /** 连续失败达到阈值而被禁用的角色 id */
  disabledRoleIds?: string[];
  /**
   * [2026-11-10] 最近一次「为什么停下来」的可检索原因。
   *
   * 目前写入的是单次连跑上限：`burst_limit:<N>`（`budget.maxRounds` 触顶后暂停）。
   * 与 `phase` 配合可区分「跑完了（ENDED）」「被连跑上限挡住（paused + burst_limit）」
   * 与「用户手动暂停（paused，无 stopReason）」——此前三者都只是 `status='paused'`，
   * 会话 JSON 里完全看不出差别（实测会话停在 `ROUND_CLOSE`，用户以为本局结束了）。
   */
  stopReason?: string;
}

/** 剧本大纲节点（v3 最小字段集；旧 `GroupOutlineNode` 的扩展字段由迁移适配器携带）。 */
export interface ScriptOutlineNode {
  /** 节点 id */
  id: string;
  /** 节点标题 */
  title: string;
  /** 节点目标（本轮剧情应达成什么） */
  goal: string;
  /** 节点状态 */
  status: 'pending' | 'active' | 'done' | 'skipped';
}

/** 剧本大纲（v3）。 */
export interface ScriptOutline {
  /** 是否启用大纲推进 */
  enabled: boolean;
  /** 大纲节点列表 */
  nodes: ScriptOutlineNode[];
  /** 当前焦点节点 id；为空时取第一个 active/pending 节点 */
  currentNodeId?: string;
  /** 最后更新时间戳（毫秒） */
  updatedAt: number;
}

/** v3 会话实体（落盘 JSON 的唯一真相源，spec 第八节）。 */
export interface ChatSessionV3 {
  /** 结构版本，恒为 3 */
  schemaVersion: 3;
  /** 会话 id */
  id: string;
  /** 会话标题 */
  title: string;
  /** 会话模式，差异全部收敛到 `ModeProfile` */
  mode: ChatMode;
  /** 席位列表（过渡期复用 `GroupChatRole`） */
  cast: GroupChatRole[];
  /** 分模式配置：仅当前模式对应的字段有值 */
  config: {
    trpg?: TrpgConfigV3;
    script?: ScriptConfig;
    free?: FreeConfig;
    /**
     * [2026-11-09] 全局知识库绑定（世界书 / 知识库），对**所有模式**与所有席位生效。
     *
     * 根因：v2 的 `config.globalKnowledgeBaseIds` 在迁移到 v3 时被丢弃，
     * 于是跑团/剧本/群聊都无法整体引用一套世界书——用户要用的世界书只能逐个挂到每个角色上，
     * 漏挂就完全失效。检索范围优先级：席位绑定 > 本字段 > 空（不检索）。
     */
    globalKnowledgeBaseIds?: string[];
    /**
     * [2026-11-09] 全局对话设定（新建向导里填的场景 / 目标 / 规则 / 剧情边界）。
     *
     * 根因：这些字段属于 v2 `config.rules`，v3 迁移与提示词构建**完全不读**，
     * 用户在「新建群聊」向导里写的设定同样从未进入模型。
     * 所有模式共用：法官提示词作为「全局场景」段，角色提示词作为上下文块。
     */
    rules?: {
      /** 场景设定 */
      scene?: string;
      /** 全局任务目标 */
      globalGoal?: string;
      /** 全局对话规则（多行） */
      globalRules?: string;
      /** 剧情边界（最高优先级） */
      boundaries?: string;
    };
  };
  /** 消息流（统一信封） */
  messages: ChatMessageEnvelope[];
  /** 运行时状态 */
  runtime: ChatSessionRuntimeV3;
  /** 剧本大纲（`script` 模式使用） */
  outline?: ScriptOutline;
  /** 创建时间戳（毫秒） */
  createdAt: number;
  /** 最后更新时间戳（毫秒） */
  updatedAt: number;
}

/**
 * 单轮执行计划（spec 十：单轮调用数 = 活跃角色数 + 1）。
 * 由 `ModeProfile.buildTurnPlan` 预计算，编排层禁止隐式追加调用。
 */
export interface TurnPlan {
  /** 计划所属轮次序号 */
  roundIndex: number;
  /** 本轮调用清单（按 `order` 串行执行） */
  calls: Array<{
    /** 调用 id（同时作为幂等键与 causationId） */
    id: string;
    /** 调用类型：角色生成 / 法官裁决 */
    kind: 'role' | 'judge';
    /** 角色调用时的席位 id（`kind='judge'` 时不填） */
    roleId?: string;
    /** 执行顺序（从 0 开始升序） */
    order: number;
  }>;
}

/** 提示词块（spec 一、1.1 `buildRoleContext` 的返回单元，供 `ContextBudgeter` 按优先级裁剪）。 */
export interface PromptBlock {
  /** 块 id（用于裁剪日志与隔离检查器定位） */
  id: string;
  /** 块标题（如「世界书」「上一轮摘要」） */
  title: string;
  /** 块内容 */
  content: string;
  /** 优先级：数值越大越先保留 */
  priority: number;
  /** 该块在消息序列中的角色 */
  role: 'system' | 'user' | 'assistant';
}

/** 创建跑团默认配置（v3）。 */
export function createDefaultTrpgConfigV3(judgeName?: string): TrpgConfigV3 {
  return {
    judgeName: judgeName || '法官',
    judgePrompt: '',
    defaultDeclarationVisibility: 'judge',
    userInterjectVisibility: 'public',
    allowWhisper: true,
    budget: { ...DEFAULT_TRPG_BUDGET },
    rolePermissions: {},
    // [2026-11-09] 跑团规则与整局上限：缺省为空 / 由 budget.maxRounds 决定
    scenarioRules: '',
    totalRounds: null,
    allowDespair: true,
  };
}

/** 创建会话默认运行时状态（v3）。 */
export function createDefaultChatRuntime(): ChatSessionRuntimeV3 {
  return {
    status: 'idle',
    roundIndex: 0,
    phase: 'IDLE',
    totalLlmCalls: 0,
    totalTokens: 0,
  };
}
