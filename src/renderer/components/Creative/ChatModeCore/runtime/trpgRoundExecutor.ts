/**
 * 跑团单轮执行器（运行时装配内核）。
 *
 * Spec: redesign-trpg-optimal-architecture / 二、2.2「单轮数据流」、阶段 4
 * 依据：`spec.md` 四「法官协议」、五「泄漏审计」、十一「异常降级矩阵」。
 *
 * 职责：把「取视图 → 组提示词 → 调模型 → 解析校验 → 路由发布 → 泄漏审计」串成
 * `RoundExecutor` 的五个阶段；编排层只负责顺序 / 预算 / 超时 / 中断 / 状态流转。
 *
 * 阶段 4 补充设计依据：
 * - 角色提示词新增状态值 / 世界书 / 记忆三类上下文，全部经 `buildRolePromptText` 统一装配，
 *   保证隔离检查器与实际提示词同源（同一纯函数，运行期不做 IPC）；
 * - 剧本场景按 `sceneInjectionEveryRounds` 节流注入，避免每轮重复灌入节点目标；
 * - 非跑团模式（script / free）跳过法官调用、改走「角色发言发布」分支，
 *   使同一执行器可被编排器驱动，且产出 `kind='speak'` 的公开消息；
 * - 所有业务失败一律降级并返回空结果，**不向编排层抛异常**（spec 十一）。
 *
 * 设计约束：
 * - 只依赖共享类型、domain 纯函数与 ports 接口，不 import UI / zustand / 具体适配器；
 * - session 一律不可变更新，绝不原地修改传入快照。
 */
import type {
  ChatMessageEnvelope,
  ChatSessionV3,
  JudgeAttemptLog,
  PromptBlock,
} from '../../../../../shared/types/chatMode.types';
import { DEFAULT_TRPG_BUDGET } from '../../../../../shared/types/chatMode.types';
import { getModeProfile } from '../domain/modeProfile';
import { buildJudgeView, buildRoleView, findRepetitionRatio, stripMetaGuidance, stripOtherRoleSpeeches } from '../domain/infoBroker';
import { sanitizeRestrictedTerms } from '../domain/modeProfile';
import { stripRoleSettlementSections } from '../domain/roleOutputGate';
import { checkSettlementRows, parseSettlementTable } from '../domain/settlementCheck';
import type { SettlementCheckIssue } from '../domain/settlementCheck';
import type { JudgeView } from '../domain/infoBroker';
import { renderBlocks, trimToBudget } from '../domain/contextBudgeter';
import type { TrimResult } from '../domain/contextBudgeter';
import { resolveContextBudget, resolveLoreTokenBudget } from '../domain/contextBudget';
import type { EngineLimitsReader, EngineLimitsSnapshot } from '../domain/contextBudget';
import { readMergedRuleFields } from '../domain/ruleFields';
import {
  buildJudgePrompt,
  buildJudgeRepairPrompt,
  parseAndValidate,
  routeReport,
} from '../domain/judgeProtocol';
import type { ParsedJudgeOutput } from '../domain/judgeProtocol';
import type { RejectedItem, ValidationResult } from '../domain/effectValidator';
import { MAX_NARRATION_ITEMS } from '../domain/effectValidator';
import { auditLeaks } from '../domain/leakAuditor';
import type { AuditCandidate, AuditSecret } from '../domain/leakAuditor';
import type {
  JudgeTurnResult,
  RoleTurnResult,
  RoundExecutor,
} from '../orchestrator/sessionOrchestrator';
import type { LlmMessage, LlmPort } from '../ports/llmPort';
import type { LoreEntry, LorePort } from '../ports/lorePort';
import type { MemoryHit, MemoryPort } from '../ports/memoryPort';
import type { StatePort } from '../ports/statePort';

/** 审计事件出口类型（UI 的 IsolationInspector 消费）。 */
export interface AuditSinkEvent {
  type: 'leak_suspected' | 'degraded' | 'judge_attempt';
  at: number;
  messageId?: string;
  detail?: string;
}

/**
 * 裁决预览条目（与 `JudgeConsole` 的 `PublishPreviewMessage` 结构一致）。
 *
 * 执行器不 import UI 组件，故在此以结构化类型表达；装配层可直接传给
 * `controller.setPreview`（结构兼容）。
 */
export interface JudgePreviewMessage {
  id: string;
  authorId: string;
  kind: 'narration' | 'ruling' | 'directed' | 'hidden' | 'brief';
  visibility: 'public' | 'directed' | 'private' | 'judge';
  visibleTo?: string[];
  content: string;
  disabled?: boolean;
}

/** 执行器依赖（全部通过构造注入，便于测试与装配）。 */
export interface TrpgExecutorDeps {
  llm: LlmPort;
  lore?: LorePort | null;
  memory?: MemoryPort | null;
  /** 角色运行时状态端口（读状态值作为提示词上下文；缺省跳过） */
  state?: StatePort | null;
  /** 角色状态 chatId 解析；缺省 `${session.id}:${roleId}`（会话级隔离，每角色一份状态文件） */
  chatIdOf?: (roleId: string) => string;
  /** 审计事件出口（UI 的 IsolationInspector 消费） */
  onAuditEvent?: (event: AuditSinkEvent) => void;
  /** 状态变更出口（由装配层落库；执行器自身不写库） */
  onEffects?: (effects: Array<{ roleId: string; key: string; delta: number }>) => void;
  /** 真实注入提示词回传（在调用 LLM 前触发；装配层用于隔离检查器展示同源文本） */
  onPromptBuilt?: (roleId: string, promptText: string) => void;
  /** 裁决预览回传（解析 + 校验成功后触发；装配层转给法官控制台） */
  onJudgePreview?: (preview: JudgePreviewMessage[]) => void;
  /** 时钟注入（测试用），缺省 Date.now */
  now?: () => number;
  /**
   * [2026-11-10] 引擎上下文窗口读取（每回合读一次，装配层可注入缓存实现）。
   *
   * 缺省 / 返回 null = 未知 → **不裁剪**（上下文以模型自身最大上下文为准）。
   */
  engineLimits?: EngineLimitsReader;
}

/**
 * [2026-11-10] 上下文预算与超时的缺省值不再有本地副本，统一回落到
 * `DEFAULT_TRPG_BUDGET`（唯一真源）。语义同时改为：
 * - `roleContextTokens` / `judgeContextTokens` = 0 → **不裁剪**，实际预算由引擎
 *   `context_window − max_tokens` 推出（见 `resolveContextBudget`）；
 * - `roleTimeoutMs` / `judgeTimeoutMs` = 0 → 不设总时长（见 `sessionOrchestrator.withTimeout`）。
 */

/** 缺省剧本场景注入节奏（每 N 轮注入一次）。 */
const DEFAULT_SCENE_INJECTION_EVERY_ROUNDS = 3;

/** 无法官输出时的公开旁白（spec 十一「法官超时/非法」）。 */
const MISSING_RULING_NARRATION = '本轮裁决暂缺，申报已保留。';

/**
 * [2026-11-09] 本轮既无申报也无裁决时的公开旁白。
 * 原「申报已保留」在本轮角色全部失败时不成立，会误导用户以为只是法官坏了。
 */
const MISSING_RULING_NO_DECLARATION = '本轮未产生有效裁决：角色申报与法官调用均未成功，请检查模型服务后重试。';

/** 角色缺申报时的占位内容（供法官提示词使用）。 */
const MISSING_DECLARATION_CONTENT = '（本轮无申报）';

/**
 * [2026-11-09] 角色本人可见的「本轮未形成申报」占位文案。
 *
 * 背景（真实会话取证 `appData/data/groupchats/gc-1793972538959-1bpoxa.json`）：
 * 本地引擎未启动（`logs/ai-handler` 全部 `fetch failed`）时，角色申报与法官裁决一起失败，
 * 时间线里只剩一条「本轮裁决暂缺，申报已保留。」，与「申报已保留」自相矛盾，
 * 用户无法分辨「模型没回」还是「回了但被丢弃」。现在失败的角色以本人身份留一条公开占位，
 * 失败原因（`absentReason`）同时写入审计事件，便于运维定位。
 */
const MISSING_DECLARATION_NOTICE = '（本轮未能形成申报，已跳过）';

/** 角色提示词的人设块 id（作为 system 消息）。 */
const PERSONA_BLOCK_ID = 'persona';

/** 世界书块 id / 标题 / 优先级（插在场景之后、记忆之前）。 */
const LORE_BLOCK_ID = 'lore';
const LORE_BLOCK_TITLE = '世界书';
const LORE_BLOCK_PRIORITY = 70;

/** 记忆块 id / 标题 / 优先级（插在世界书之后、已知信息之前）。 */
const MEMORY_BLOCK_ID = 'memory';
const MEMORY_BLOCK_TITLE = '相关记忆';
const MEMORY_BLOCK_PRIORITY = 60;

/** 法官产物作者 id（`ChatMessageEnvelope.authorId` 约定值）。 */
const JUDGE_AUTHOR_ID = 'judge';

/** 异常转可展示文案。 */
function toMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error);
}

/**
 * [2026-11-10] 本局是否至少有一个「可结算状态 key」。
 *
 * 全为空时法官无论怎么写 `effects` 都会被 `effectValidator` 丢弃（白名单为空），
 * L1 修复重试在结构上不可能成功——只会白烧一次完整调用。
 */
function hasSettleableStateKeys(session: ChatSessionV3): boolean {
  const cast = Array.isArray(session.cast) ? session.cast : [];
  return cast.some(
    (role) =>
      role.kind !== 'judge' &&
      role.enabled !== false &&
      Array.isArray(role.stateDefs) &&
      role.stateDefs.length > 0,
  );
}

/**
 * [2026-11-10] 席位采样参数 → `LlmGenerateRequest.params`。
 *
 * 用户能为每个席位单独配 temperature / max_tokens / 惩罚项，此前执行器**一个都没传**，
 * 席位参数形同装饰（角色永远按引擎全局参数生成）。
 * `responseHintChars` 不是采样参数（只进提示词的字数引导），故不透传给引擎。
 */
function buildSeatParams(
  session: ChatSessionV3,
  roleId: string | undefined,
): Record<string, unknown> | undefined {
  if (!roleId) return undefined;
  const cast = Array.isArray(session.cast) ? session.cast : [];
  const role = cast.find((item) => item.id === roleId);
  const seatParams = role?.params;
  if (!seatParams || typeof seatParams !== 'object') return undefined;

  const params: Record<string, unknown> = {};
  const numericKeys = [
    'temperature',
    'top_p',
    'top_k',
    'min_p',
    'max_tokens',
    'frequency_penalty',
    'presence_penalty',
    'repetition_penalty',
    'dry_multiplier',
    'dry_base',
    'dry_allowed_length',
    'no_repeat_ngram_size',
  ] as const;
  for (const key of numericKeys) {
    const value = (seatParams as Record<string, unknown>)[key];
    if (typeof value === 'number' && Number.isFinite(value)) params[key] = value;
  }

  return Object.keys(params).length > 0 ? params : undefined;
}

/**
 * [2026-11-10] 泄漏命中后的公开占位文案。
 *
 * 旧实现把整条消息 `visibility` 改成 `judge`，等于让消息**从时间线消失**
 * （第 2 轮 brief、第 3 轮保罗 ruling 就是这样被吞的）。现在保留消息位、只替换正文，
 * 用户至少知道「这里有一条公开信息被隐藏了」，而不是整轮少了几条。
 */
const LEAK_PLACEHOLDER = '（该段公开信息涉及隐秘行动，已隐藏）';

/**
 * [2026-11-10] 不做泄漏审计的结构化公开消息种类。
 *
 * `ruling` / `brief` / `settlement` 天然会复述「本轮发生了什么」（含判定与金额），
 * 4 字窗口必然与 hidden 重合；把它们整条隐藏属于误伤（取证 #16 / #26）。
 * 真正需要防泄漏的是自由撰写的公开旁白。
 */
const LEAK_AUDITED_KINDS = new Set<ChatMessageEnvelope['kind']>(['narration', 'speak']);

/** 一次法官裁决链路的 LLM 调用上限（正常 1 次 + L1 修复 1 次，spec 4.3）。 */
const MAX_JUDGE_LLM_CALLS = 2;

/** 法官尝试记录合并（按 `roundIndex + attempt` 去重，先到先得，保持插入顺序）。 */
function mergeJudgeAttempts(
  existing: JudgeAttemptLog[],
  incoming: JudgeAttemptLog[],
): JudgeAttemptLog[] {
  const byKey = new Map<string, JudgeAttemptLog>();
  for (const log of [...existing, ...incoming]) {
    const key = `${log.roundIndex}:${log.attempt}`;
    if (!byKey.has(key)) byKey.set(key, log);
  }
  return Array.from(byKey.values());
}

/** 路由产物 → 法官控制台预览条目（结构兼容 `PublishPreviewMessage`）。 */
function toJudgePreview(message: ChatMessageEnvelope): JudgePreviewMessage {
  return {
    id: message.id,
    authorId: message.authorId,
    kind: message.kind as JudgePreviewMessage['kind'],
    visibility: message.visibility,
    ...(message.visibleTo ? { visibleTo: message.visibleTo } : {}),
    content: message.content,
  };
}

/**
 * 当前场景提示：优先 `outline.currentNodeId`，其次第一个 active / pending 节点。
 * 无大纲或节点均无标题/目标时返回 undefined（`buildRoleContext` 自行回退）。
 */
function resolveSceneHint(session: ChatSessionV3): string | undefined {
  const outline = session.outline;
  if (!outline || !Array.isArray(outline.nodes) || outline.nodes.length === 0) {
    return undefined;
  }

  const node =
    outline.nodes.find((item) => item.id === outline.currentNodeId) ||
    outline.nodes.find((item) => item.status === 'active') ||
    outline.nodes.find((item) => item.status === 'pending');
  if (!node) return undefined;

  const goal = node.goal?.trim();
  return goal ? `${node.title}：${goal}` : node.title;
}

/** 角色状态 chatId：注入优先，缺省为会话级隔离（每角色一份状态文件）。 */
function resolveChatId(
  session: ChatSessionV3,
  roleId: string,
  chatIdOf?: (roleId: string) => string,
): string {
  return chatIdOf?.(roleId) ?? `${session.id}:${roleId}`;
}

/**
 * 剧本场景节流判定：第 1 轮必注入，其后每 `sceneInjectionEveryRounds` 轮注入一次。
 * 轮次真源取 `session.runtime.roundIndex`（编排层每次 commit 都会同步）。
 */
function shouldInjectScriptScene(session: ChatSessionV3): boolean {
  const roundIndex = session.runtime?.roundIndex ?? 0;
  const every = session.config.script?.sceneInjectionEveryRounds ?? DEFAULT_SCENE_INJECTION_EVERY_ROUNDS;
  return roundIndex === 1 || (every > 0 && roundIndex % every === 0);
}

/** 世界书 / 记忆检索结果 → 提示词块（空内容不添加，保持 lore 在 memory 之前）。 */
function buildExtraBlocks(lore?: LoreEntry[] | null, memory?: MemoryHit[] | null): PromptBlock[] {
  const blocks: PromptBlock[] = [];

  const loreContent = (lore ?? [])
    .map((entry) => entry.content?.trim() ?? '')
    .filter((content) => content !== '')
    .join('\n\n');
  if (loreContent) {
    blocks.push({
      id: LORE_BLOCK_ID,
      title: LORE_BLOCK_TITLE,
      content: loreContent,
      priority: LORE_BLOCK_PRIORITY,
      role: 'system',
    });
  }

  const memoryContent = (memory ?? [])
    .map((hit) => hit.content?.trim() ?? '')
    .filter((content) => content !== '')
    .join('\n\n');
  if (memoryContent) {
    blocks.push({
      id: MEMORY_BLOCK_ID,
      title: MEMORY_BLOCK_TITLE,
      content: memoryContent,
      priority: MEMORY_BLOCK_PRIORITY,
      role: 'system',
    });
  }

  return blocks;
}

/** `buildRolePromptText` 的入参（纯数据，运行期不做 IPC）。 */
export interface BuildRolePromptInput {
  session: ChatSessionV3;
  roleId: string;
  stateValues?: Record<string, number>;
  lore?: LoreEntry[];
  memory?: MemoryHit[];
  /**
   * [2026-11-10] 本次调用的上下文预算（token）。`0` / `undefined` = 不裁剪。
   *
   * 由 `resolveContextBudget` 依据「引擎窗口 − 输出预留」算出；隔离检查器与真实调用
   * 必须传同一个值，才能保证「看到的提示词 = 实际发出的提示词」。
   */
  budgetTokens?: number;
}

/**
 * 角色提示词块装配（`runRoleTurn` 与 `buildRolePromptText` 共用的唯一来源）：
 * buildRoleView → buildRoleContext（含 extraBlocks、剧本节流）→ trimToBudget。
 *
 * 返回裁剪结果本身（不只是 blocks），供调用方发「上下文被裁剪」的审计事件。
 */
function buildRolePromptBlocks(input: BuildRolePromptInput): {
  blocks: PromptBlock[];
  trim: TrimResult;
} {
  const view = buildRoleView(input.session, input.roleId, { stateValues: input.stateValues });

  const sceneHint = resolveSceneHint(input.session);
  const injectScene = input.session.mode !== 'script' || shouldInjectScriptScene(input.session);

  const blocks = getModeProfile(input.session.mode).buildRoleContext({
    session: input.session,
    roleId: input.roleId,
    visibleMessages: view.visibleMessages,
    sceneHint: injectScene ? sceneHint : undefined,
    extraBlocks: buildExtraBlocks(input.lore, input.memory),
    // [2026-11-09] 状态值必须进提示词：此前虽被读入却从未渲染，AI 只能自己编造数值
    stateValues: input.stateValues,
    // [2026-11-09] 跑团规则：角色必须知道行动点、价格、禁忌与当前进度，
    // 否则只会写成「焦虑 / 对白 / 拥抱」的空转剧情（用户实测三轮均如此）
    scenarioRules:
      input.session.mode === 'trpg' ? input.session.config.trpg?.scenarioRules : undefined,
    allowDespair: input.session.config.trpg?.allowDespair,
    // [2026-11-09] 新建向导里的全局设定（场景 / 目标 / 规则 / 边界）同样要进角色提示词
    globalRules: input.session.config.rules,
    // [2026-11-10] 已逐字并入 scenarioRules 的字段不再重复注入（台账缺失 → 照旧注入）
    mergedRuleFields: readMergedRuleFields(input.session.config.trpg),
  });

  // 剧本节流轮：`buildSceneBlock` 在 sceneHint 为空时会回退到大纲节点，
  // 故需同时剔除 scene 块，否则「不注入」形同虚设。
  const effectiveBlocks = injectScene ? blocks : blocks.filter((block) => block.id !== 'scene');

  const trim = trimToBudget(effectiveBlocks, {
    budgetTokens: input.budgetTokens,
    // [2026-11-10] 规则块（scenario）必须钉住：规则是玩法的唯一真源，被裁掉等于角色拿不到规则，
    // 只能凭空发明价格 / 行动点 / 期限。pinned 的语义是「不计入预算、永不裁剪」
    // （见 contextBudgeter.ts:255；预算 ≤ 0 时本就不会裁剪，故只在用户显式配预算时生效）。
    pinnedIds: [PERSONA_BLOCK_ID, 'scene', 'scenario'],
  });
  return { blocks: trim.blocks, trim };
}

/**
 * 装配角色提示词：persona 块作为 system 段前缀拼在最前，其余块按顺序渲染为 user 段。
 * 返回 { personaText, userText }，`userText` 即 `buildRolePromptText` 的返回值。
 */
function assembleRolePrompt(input: BuildRolePromptInput): {
  personaText: string;
  userText: string;
  trim: TrimResult;
} {
  const { blocks, trim } = buildRolePromptBlocks(input);
  const persona = blocks.find((block) => block.id === PERSONA_BLOCK_ID);
  const personaText = persona?.content.trim() ?? '';
  const rest = renderBlocks(blocks.filter((block) => block.id !== PERSONA_BLOCK_ID)) || persona?.content || '';
  const userText = personaText ? `${personaText}\n\n${rest}` : rest;
  return { personaText, userText, trim };
}

/**
 * 角色提示词文本（隔离检查器与真实提示词同源）。
 *
 * 纯函数：输入 session / roleId / 状态值 / 世界书 / 记忆（+ 预算），输出送 LLM 的 user 段文本。
 * `runRoleTurn` 复用同一装配逻辑，运行期不在此函数内做任何 IPC。
 */
export function buildRolePromptText(input: BuildRolePromptInput): string {
  return assembleRolePrompt(input).userText;
}

/**
 * [2026-11-10] 法官主持人规则的来源。
 *
 * 优先级：`config.trpg.judgePrompt`（用户在设置里手填）→ 法官席位的 `system_prompt`
 * （「AI 生成设定」写入这里，见 `castFactory.buildGeneratedJudge`）。
 *
 * 此前执行器只读 `judgePrompt`，向导生成的法官风格**整段被丢弃**——但模型仍在照
 * 席位人设说话，用户看到的是「法官好像没按我的设定来」。故改为回退读取，
 * 而不是删掉生成：删掉会让已有会话的法官风格永久消失，且席位字段本身还在被 UI 使用。
 */
function resolveJudgeSeatPrompt(
  session: ChatSessionV3,
  judgeRoleId?: string,
): string | undefined {
  const direct = session.config.trpg?.judgePrompt;
  if (typeof direct === 'string' && direct.trim()) return direct;

  const cast = Array.isArray(session.cast) ? session.cast : [];
  const seat =
    cast.find((role) => role.kind === 'judge' && (!judgeRoleId || role.id === judgeRoleId)) ??
    cast.find((role) => role.kind === 'judge');
  const prompt = seat?.system_prompt;
  return typeof prompt === 'string' && prompt.trim() ? prompt : undefined;
}

/** 把提示词块按角色分组渲染成 LLM 消息（system 一组、user 一组、assistant 一组）。 */
function toMessages(blocks: Array<{ content: string; role: LlmMessage['role'] }>): LlmMessage[] {
  const messages: LlmMessage[] = [];
  const order: LlmMessage['role'][] = ['system', 'user', 'assistant'];

  for (const role of order) {
    const content = blocks
      .filter((block) => block.role === role)
      .map((block) => block.content)
      .join('\n\n');
    if (content) messages.push({ role, content });
  }

  return messages;
}

/** 构造一条消息信封（补齐 sessionId / createdAt）。 */
function makeEnvelope(input: {
  session: ChatSessionV3;
  roundIndex: number;
  authorId: string;
  kind: ChatMessageEnvelope['kind'];
  visibility: ChatMessageEnvelope['visibility'];
  content: string;
  phase: ChatMessageEnvelope['phase'];
  createdAt: number;
  id: string;
  causationId?: string;
}): ChatMessageEnvelope {
  return {
    id: input.id,
    sessionId: input.session.id,
    roundIndex: input.roundIndex,
    phase: input.phase,
    authorId: input.authorId,
    kind: input.kind,
    visibility: input.visibility,
    content: input.content,
    createdAt: input.createdAt,
    ...(input.causationId ? { causationId: input.causationId } : {}),
  };
}

/**
 * 跑团单轮执行器。
 *
 * 生命周期：`openRound → runRoleTurn × N → runJudgeTurn → publish → closeRound`。
 * 任一 LLM 步骤失败均以空结果降级，由编排层按 spec 十一继续推进。
 * 非跑团模式（script / free）跳过法官环节，`publish` 直接发布角色发言。
 */
export class TrpgRoundExecutor implements RoundExecutor {
  private readonly deps: TrpgExecutorDeps;
  private readonly now: () => number;
  /** 尚未并入会话快照的法官尝试记录（`publish` 时统一合入 `runtime.judgeAttempts`）。 */
  private pendingJudgeAttempts: JudgeAttemptLog[] = [];

  constructor(deps: TrpgExecutorDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  /** 本轮不生成额外播报，原样返回会话（保持最小实现）。 */
  async openRound(input: { session: ChatSessionV3; roundIndex: number; signal: AbortSignal }): Promise<ChatSessionV3> {
    return input.session;
  }

  /**
   * 单角色申报：读状态 → 世界书 / 记忆检索 → RoleView → ModeProfile → 预算裁剪 → LLM。
   * 任一上下文步骤失败均降级为「无该块」，不向编排层抛异常。
   */
  async runRoleTurn(input: {
    session: ChatSessionV3;
    roleId: string;
    roundIndex: number;
    signal: AbortSignal;
  }): Promise<RoleTurnResult> {
    const { session, roleId, signal } = input;

    try {
      const chatId = resolveChatId(session, roleId, this.deps.chatIdOf);

      // 状态值：失败按空状态继续，只记 warn
      let stateValues: Record<string, number> = {};
      if (this.deps.state) {
        try {
          stateValues = await this.deps.state.read(chatId);
        } catch (error) {
          console.warn('[ChatMode][state] 读取角色状态失败，按空状态继续:', roleId, error);
          stateValues = {};
        }
      }

      const view = buildRoleView(session, roleId, { stateValues });
      const visibleText = view.visibleMessages.map((message) => message.content).join('\n');

      // [2026-11-10] 上下文预算：会话显式配置 → 引擎窗口 − 输出预留 → 不裁剪（0）
      const engineLimits = await this.readEngineLimits();
      const roleBudget = resolveContextBudget({
        explicitTokens: session.config.trpg?.budget.roleContextTokens,
        engineContextWindow: engineLimits?.contextWindow,
        maxOutputTokens: engineLimits?.maxOutputTokens,
      });

      // 世界书：三级降级（端口失败 → 空数组 → 不加块）
      let lore: LoreEntry[] = [];
      if (this.deps.lore) {
        try {
          lore = await this.deps.lore.collectForRole({
            sessionId: session.id,
            roleId,
            visibleText,
            knowledgeBaseIds: this.resolveKnowledgeBaseIds(session, roleId),
            // [2026-11-10] 世界书检索预算与「角色上下文」解耦：上下文不设上限时
            // 旧写法会把 0 当检索上限 → 世界书整段不检索。
            tokenBudget: resolveLoreTokenBudget(roleBudget),
          });
        } catch (error) {
          console.warn('[ChatMode][lore] 检索失败，退化为纯可见文本上下文:', roleId, error);
          lore = [];
        }
      }

      // 记忆：失败跳过记忆块
      let memory: MemoryHit[] = [];
      if (this.deps.memory) {
        try {
          memory = await this.deps.memory.search({
            chatId,
            query: visibleText.slice(-800),
            topK: 3,
            visibleText,
          });
        } catch (error) {
          console.warn('[ChatMode][memory] 检索失败，跳过记忆块:', roleId, error);
          memory = [];
        }
      }

      // 与隔离检查器同源：user 段一律由 assembleRolePrompt 产出；
      // [2026-11-10] 同时拿到裁剪结果，用于「上下文被裁剪」的审计（旧实现零消费 droppedIds）。
      const assembled = assembleRolePrompt({
        session,
        roleId,
        stateValues,
        lore,
        memory,
        budgetTokens: roleBudget,
      });
      this.auditContextTrim('role', roleId, input.roundIndex, roleBudget, assembled.trim);
      const personaText = assembled.personaText;
      let userContent = assembled.userText;
      const systemContent =
        personaText || `你正在扮演${view.roleName}，请只以该角色身份行动与发言。`;

      // [2026-11-09] 反重复：与本角色最近 3 次申报做重合度比较，过高则在末尾追加提醒。
      // 用户实测三轮都是「焦虑 → 拥抱 → 再焦虑」，没有任何行动推进。
      const ownRecent = view.ownMessages
        .filter((message) => message.kind === 'declare')
        .slice(-3)
        .map((message) => message.content);
      // 重合度 ≥ 0.45（约近半二元组相同）即给出通用推进提醒
      const repetition = findRepetitionRatio(
        ownRecent[ownRecent.length - 1] ?? '',
        ownRecent.slice(0, -1),
      );
      const repeatedHint = ownRecent.length > 0 && repetition >= 0.45;
      if (repeatedHint) {
        this.emitAudit(
          'degraded',
          `角色申报与前几轮高度重复（重合度 ${repetition.toFixed(2)}），已追加推进提醒`,
          `round:${input.roundIndex}:role:${roleId}`,
        );
        // [2026-11-09] 通用表述：不点名任何具体剧本的桥段（拥抱/流泪只是债务游戏的产物），
        // 只说「不要重复上一轮已写过的方式」，对任何题材都成立。
        userContent = `${userContent}\n\n[推进提醒] 你最近几轮的申报重复度较高。本轮请给出一次**新的、具体的行动**：写清做什么、消耗什么资源、面向谁、期望达成什么，并与上一轮已写过的表达方式明显区分。`;
      }

      if (signal.aborted) {
        return { roleId, content: '', absent: true, absentReason: 'aborted' };
      }

      // 真实注入文本回传（隔离检查器与本次实际提示词完全一致）
      this.deps.onPromptBuilt?.(roleId, userContent);

      // [2026-11-10] 席位采样参数必须透传（此前角色永远按引擎全局参数生成）
      const roleParams = buildSeatParams(session, roleId);
      const result = await this.deps.llm.generate({
        messages: [
          { role: 'system', content: systemContent },
          { role: 'user', content: userContent },
        ],
        ...(roleParams ? { params: roleParams } : {}),
        signal,
      });

      if (signal.aborted || result.interrupted === true) {
        return { roleId, content: '', absent: true, absentReason: 'aborted' };
      }

      // [2026-11-09] 空内容同样视为缺申报，但原因与「异常」区分，便于日志追查
      const rawContent = typeof result.content === 'string' ? result.content : '';
      if (!rawContent.trim()) {
        return { roleId, content: '', absent: true, absentReason: 'empty', tokens: result.tokens };
      }

      // [2026-11-09] 代码闸门：角色不得替其他角色发言（用户实测克莱尔曾整段代写保罗台词）。
      // 只改提示词会被模型忽略，故在解析之后、返回之前再做一次确定性剥离。
      //
      // [2026-11-09] 追加两道路径闸门：
      // ① 剥离「系统引导 / 操作手册」式 GM 旁白（用户实测模型把玩家角色写成了主持人）；
      // ② 规则声明「禁止绝望」时，命中绝望类表达的片段改为中性表述。
      const strippedMeta = stripMetaGuidance(rawContent);
      if (strippedMeta.removed.length > 0) {
        this.emitAudit(
          'degraded',
          `角色输出含系统引导旁白，已剥离 ${strippedMeta.removed.length} 段`,
          `round:${input.roundIndex}:role:${roleId}`,
        );
        console.warn('[ChatMode][role] 检测到系统引导旁白，已剥离:', roleId, strippedMeta.removed);
      }

      // [2026-11-10] 角色越权结算闸门（取证：3 轮 6 条 declare 全带【当前状态结算】/【结算表】）。
      // 结算只能由法官输出；角色自己写的那份既与 effects 脱钩，又会经 history 回流成样板。
      // 按小节剥离，保留紧随其后的【…行动申报…】段（否则会连「这轮要做什么」一起删）。
      const settlementGate = stripRoleSettlementSections(strippedMeta.content);
      if (settlementGate.removed.length > 0) {
        this.emitAudit(
          'degraded',
          `角色越权结算：已剥离 ${settlementGate.removed.length} 个小节（${settlementGate.removed.join('、')}）`,
          `round:${input.roundIndex}:role:${roleId}`,
        );
        console.warn('[ChatMode][role] 检测到角色越权结算，已剥离:', roleId, settlementGate.removed);
      }
      if (!settlementGate.content.trim()) {
        // 整条输出只有结算表、没有任何行动/叙述 → 视为无有效申报
        return {
          roleId,
          content: '',
          absent: true,
          absentReason: 'settlement_only',
          tokens: result.tokens,
        };
      }

      const despicable = this.applyDespairGuard(session, settlementGate.content);

      const selfName = view.roleName;
      const otherNames = (Array.isArray(session.cast) ? session.cast : [])
        .filter((role) => role.kind !== 'judge' && role.id !== roleId)
        .map((role) => role.displayName || role.characterCardName || role.id);
      const { content, hits } = stripOtherRoleSpeeches(despicable.content, selfName, otherNames);
      if (hits.length > 0) {
        this.emitAudit(
          'degraded',
          `角色越界：${selfName} 代写了 ${hits.map((hit) => hit.name).join('、')} 的台词，已剥离`,
          `round:${input.roundIndex}:role:${roleId}`,
        );
        console.warn('[ChatMode][role] 检测到代写其他角色台词，已剥离:', roleId, hits);
      }
      if (!content.trim()) {
        // 整条都是别人的台词 → 本轮该角色没有有效申报
        return { roleId, content: '', absent: true, absentReason: 'other_role_speech', tokens: result.tokens };
      }

      return { roleId, content, tokens: result.tokens };
    } catch (error) {
      // [2026-11-09] 原先静默吞掉异常，导致「模型连不上」在日志与 UI 里全部无痕
      const absentReason = toMessage(error);
      console.warn('[ChatMode][role] 申报调用失败，本轮跳过:', roleId, absentReason);
      return { roleId, content: '', absent: true, absentReason };
    }
  }

  /**
   * 法官裁决：JudgeView（并入本轮申报）→ 世界书 → 预算裁剪 → LLM → parseAndValidate。
   *
   * L1 修复重试（spec 4.3 / 降级矩阵第 4 条）：首次解析/校验失败时把 issues 回灌，
   * 再调用一次 LLM；全链路法官 LLM 调用最多 2 次，第二次仍失败才进入 L2/L3。
   * 非跑团模式没有法官，直接返回空结果且不调用 LLM、不发审计事件。
   */
  async runJudgeTurn(input: {
    session: ChatSessionV3;
    roundIndex: number;
    declarations: RoleTurnResult[];
    signal: AbortSignal;
  }): Promise<JudgeTurnResult> {
    const { session, roundIndex, declarations, signal } = input;
    if (session.mode !== 'trpg') {
      return { raw: '', degraded: false, empty: false };
    }

    const createdAt = this.now();

    try {
      // [2026-11-09] 先把每个角色的真实状态值读出来：角色卡 stateDefs + 当前值
      // 才能让法官看到「可结算的 key / 当前值 / 范围」，否则 effects 只能为空。
      const stateValues = await this.readRoleStateValues(session);
      const view = this.buildJudgeViewWithDeclarations(
        session,
        roundIndex,
        declarations,
        createdAt,
        stateValues,
      );
      const trpg = session.config.trpg;
      // [2026-11-10] 上一轮结算表同时用于「提示词回灌」与「本轮算术自检」，只取一次，
      // 避免两处解析到不同消息（也保证回灌内容与校验基准完全一致）。
      const previousSettlementText = this.findPreviousSettlement(session, roundIndex);
      // [2026-11-10] 上下文预算：会话显式配置 → 引擎窗口 − 输出预留 → 不裁剪（0）
      const engineLimits = await this.readEngineLimits();
      const judgeBudget = resolveContextBudget({
        explicitTokens: trpg?.budget.judgeContextTokens,
        engineContextWindow: engineLimits?.contextWindow,
        maxOutputTokens: engineLimits?.maxOutputTokens,
      });
      // [2026-11-09] 用户填写的跑团规则逐字进入法官提示词；并带上本轮进度、绝望开关、
      // 上一轮结算表（让数值在前一轮基础上累加，而不是每轮凭空重算）。
      const baseBlocks = buildJudgePrompt(view, {
        judgeName: trpg?.judgeName,
        // [2026-11-10] 手填 judgePrompt 优先，缺省回退法官席位的 system_prompt
        judgePrompt: resolveJudgeSeatPrompt(session, trpg?.judgeRoleId),
        scenarioRules: trpg?.scenarioRules,
        // [2026-11-10] 已逐字并入 scenarioRules 的字段不再重复注入（台账缺失 → 照旧注入）
        mergedRuleFields: readMergedRuleFields(trpg),
        roundIndex,
        totalRounds: trpg?.totalRounds ?? null,
        allowDespair: trpg?.allowDespair,
        previousSettlement: previousSettlementText,
        // [2026-11-09] 全局对话设定（新建向导里填的场景 / 目标 / 规则 / 边界）
        rules: session.config.rules,
      });
      // 世界书块插在「全局场景」之后（与角色侧 scene → lore → history 顺序一致）
      const loreBlocks = await this.collectJudgeLoreBlocks(
        session,
        view,
        declarations,
        resolveLoreTokenBudget(judgeBudget),
      );
      const sceneIndex = baseBlocks.findIndex((block) => block.id === 'global_scene');
      const blocks =
        loreBlocks.length === 0
          ? baseBlocks
          : sceneIndex >= 0
            ? [...baseBlocks.slice(0, sceneIndex + 1), ...loreBlocks, ...baseBlocks.slice(sceneIndex + 1)]
            : [...baseBlocks, ...loreBlocks];

      const trimmed = trimToBudget(blocks, {
        budgetTokens: judgeBudget,
        // [2026-11-10] settlement_baseline 也钉住：跨轮累加是用户明确写进规则的需求，
        // 它一旦被裁掉，模型就会凭空重算数值（可用性 > 省 token）。
        // [2026-11-10] 规则块一并在内：规则是玩法唯一真源，法官读不到规则就会自行发明结算口径。
        pinnedIds: [
          'judge_identity',
          'scenario_rules',
          'hard_limits',
          'output_contract',
          'declarations',
          'settlement_baseline',
        ],
      });
      this.auditContextTrim('judge', 'judge', roundIndex, judgeBudget, trimmed);

      if (signal.aborted) {
        this.emitAudit('judge_attempt', '已中断，未调用法官');
        return { raw: '', degraded: true, empty: true };
      }

      const messages = toMessages(trimmed.blocks);
      // [2026-11-10] 法官席位采样参数（此前完全没传，席位 params 形同装饰）
      const judgeParams = buildSeatParams(session, trpg?.judgeRoleId);
      const first = await this.deps.llm.generate({
        messages,
        ...(judgeParams ? { params: judgeParams } : {}),
        signal,
      });
      let llmCalls = 1;

      let parsed: ParsedJudgeOutput;
      let validation: ValidationResult;
      // [2026-11-10] 状态值必须进校验器：`effectValidator.validateEffect` 只有在拿到
      // 「该角色当前值 + stateDefs.min/max」时才做真夹紧；此前只传两个参数 →
      // `options.stateValues` 恒为 undefined → 夹紧整段空转，只剩 ±100 绝对值上限兜底
      // （好感 98 + 10 会被放行成 108，再由适配层直接相加越界）。
      const firstVerdict = parseAndValidate(first.content, session, { stateValues });
      parsed = firstVerdict.parsed;
      validation = firstVerdict.validation;
      // [2026-11-10] 结算表算术自检（410 vs 440 那类）：不一致 → 作为修复理由回灌
      let settlementIssues = this.checkSettlement(previousSettlementText, validation);
      this.recordJudgeAttempt(
        this.buildAttemptLog(session, roundIndex, parsed, validation),
      );
      this.logNarrationStats(roundIndex, validation);

      /**
       * [2026-11-10] 「重试不可能成功」的判定 —— 本局没有任何可结算状态 key
       * （角色 stateDefs 全为空）时，effects[].key 的白名单是空集合，模型无论怎么改
       * 都不可能通过校验；实测两次尝试 errorCodes 完全相同，白烧一次完整调用。
       * 直接降级并审计，把「本局根本没有状态系统」这个事实摆到用户面前。
       */
      const onlyEffectKeyRejections =
        validation.accepted &&
        validation.rejected.length > 0 &&
        validation.rejected.every((item) => /\.effects\[\d*\](?:\.key)?$/.test(item.path));
      const repairImpossible = onlyEffectKeyRejections && !hasSettleableStateKeys(session);

      const needsRepair =
        parsed.degraded === true ||
        !validation.accepted ||
        validation.rejected.length > 0 ||
        settlementIssues.length > 0;

      let raw = first.content;
      let tokens = first.tokens;

      if (needsRepair && repairImpossible) {
        const detail =
          '本局没有可结算状态 key（角色状态定义为空），effects 已全部丢弃；' +
          '已跳过 L1 修复重试（白名单为空，重试不可能成功）';
        this.emitAudit('degraded', detail, `round:${roundIndex}:judge`);
        console.warn('[ChatMode][judge] 无可结算状态 key，跳过 L1 修复重试:', { roundIndex });
      } else if (needsRepair && llmCalls < MAX_JUDGE_LLM_CALLS && !signal.aborted) {
        console.warn('[ChatMode][judge] L1 修复重试：', {
          roundIndex,
          parseError: parsed.error ?? null,
          rejected: validation.rejected.length,
          settlementIssues: settlementIssues.length,
        });

        const reasons: RejectedItem[] = [...validation.rejected, ...settlementIssues];
        if (reasons.length === 0) {
          reasons.push({ path: 'output', reason: parsed.error ?? '输出无法解析为合法裁决 JSON' });
        }
        const repairMessages: LlmMessage[] = [
          ...messages,
          { role: 'user', content: buildJudgeRepairPrompt(first.content, reasons) },
        ];

        try {
          const repaired = await this.deps.llm.generate({
            messages: repairMessages,
            ...(judgeParams ? { params: judgeParams } : {}),
            signal,
          });
          llmCalls += 1;
          // [2026-11-10] L1 修复重试同口径：两次校验必须带同一份状态值 / 同一份结算基准
          const second = parseAndValidate(repaired.content, session, { stateValues });
          parsed = second.parsed;
          validation = second.validation;
          settlementIssues = this.checkSettlement(previousSettlementText, validation);
          this.recordJudgeAttempt(this.buildAttemptLog(session, roundIndex, parsed, validation));
          this.logNarrationStats(roundIndex, validation);
          raw = repaired.content;
          tokens = repaired.tokens;
        } catch (error) {
          this.recordJudgeAttempt({
            roundIndex,
            attempt: this.nextJudgeAttemptNumber(session, roundIndex),
            ok: false,
            degraded: true,
            errorCodes: ['llm_error'],
            at: this.now(),
          });
          throw error;
        }
      }

      // [2026-11-10] 修复后仍不一致：保留模型原文（不改写文本，措辞归提示词 Owner），
      // 只发审计让用户/法官控制台看得到「表里数字对不上」。
      if (settlementIssues.length > 0) {
        this.emitAudit(
          'degraded',
          `结算表数值不一致（已保留原文）：${settlementIssues.map((item) => item.reason).join('；')}`,
          `round:${roundIndex}:settlement`,
        );
        console.warn('[ChatMode][judge] 结算表数值不一致（已保留原文）:', settlementIssues);
      }

      // [2026-11-10] 「模型给了 effects 但一条都没留下」必须在发布阶段可见：
      // 旧实现这条信息只躺在 runtime.judgeAttempts 里，时间线上完全看不出来。
      const effectsStats = validation.effectsStats;
      if (effectsStats?.droppedAllEffects) {
        this.emitAudit(
          'degraded',
          `本轮 ${effectsStats.modelEffects} 条状态结算全部被丢弃（effects[].key 不在白名单或格式非法），状态未落地`,
          `round:${roundIndex}:effects`,
        );
      }

      if (validation.accepted && validation.report) {
        const plan = routeReport(validation.report, session, {
          roundIndex,
          now: createdAt,
          // 预览与真正发布必须同口径，否则法官控制台看到的可见性和时间线不一致
          rulingVisibility: this.resolveRulingVisibility(
            session,
            declarations.map((item) => item.roleId),
          ),
        });
        this.deps.onJudgePreview?.(plan.messages.map(toJudgePreview));
      }

      this.emitAudit(
        'judge_attempt',
        `attempts=${llmCalls}；degradedLevel=${validation.degradedLevel}；rejected=${validation.rejected.length}；settlementIssues=${settlementIssues.length}`,
      );

      return {
        raw,
        tokens,
        // [2026-11-10] 真实调用次数（含 L1 修复重试）交给编排层累计
        llmCalls,
        degraded:
          !validation.accepted ||
          validation.degradedLevel !== 'none' ||
          settlementIssues.length > 0,
        empty: !validation.accepted,
      };
    } catch (error) {
      this.emitAudit('judge_attempt', `调用失败：${toMessage(error)}`);
      return { raw: '', degraded: true, empty: true };
    }
  }

  /**
   * 发布：
   * - 跑团：校验→路由→泄漏审计→追加消息；effects 通过回调交给装配层；
   * - 非跑团：按申报顺序把角色发言发为 `kind='speak'` / `visibility='public'` 消息，
   *   不解析法官报告、不做泄漏审计、不触发 effects。
   */
  async publish(input: {
    session: ChatSessionV3;
    roundIndex: number;
    judge: JudgeTurnResult;
    declarations: RoleTurnResult[];
  }): Promise<ChatSessionV3> {
    const { session, roundIndex, judge, declarations } = input;
    const createdAt = this.now();

    if (session.mode !== 'trpg') {
      return this.publishRoleSpeeches({ session, roundIndex, declarations, createdAt });
    }

    // 跑团分支原先只写法官产物，时间线里看不到任何角色内容；
    // 先把角色申报以本人身份写入（可见性由会话配置决定），再追加法官旁白 / 裁决 / 摘要。
    // [2026-11-09] 角色全缺席时也保留缺席占位，避免「只剩一句裁决暂缺」的无信息状态。
    const roleMessages = this.buildRoleDeclarationMessages({
      session,
      roundIndex,
      declarations,
      createdAt,
      absentNotice: true,
    });

    // [2026-11-10] 私密申报 → 对应裁决也走定向（本人可见、其他角色不可见）。
    // 否则「裁决摘要」会成为私密行动的第二个泄漏出口（本会话第 3 轮是双向私密行动，
    // 双方裁决都写了钱数与判定结果）。
    const rulingVisibility = this.resolveRulingVisibility(
      session,
      declarations.map((item) => item.roleId),
    );

    // [2026-11-10] 发布阶段会对同一份 raw 再校验一次（幂等重放 / 检查点恢复也会走到这里），
    // 必须与 runJudgeTurn 同一口径：不带状态值时「校验期已夹紧」的结论会在发布期被放宽。
    // 每轮只读一次（publish 内无循环），代价 = N 个角色的状态读取，与 runJudgeTurn 同量级。
    const publishStateValues = await this.readRoleStateValues(session);
    const { validation } = parseAndValidate(judge.raw, session, {
      stateValues: publishStateValues,
    });

    if (!validation.accepted || !validation.report) {
      // [2026-11-09] 原先无条件写「申报已保留」，但角色申报同样失败时这句话是假的。
      // 现按本轮实际是否存在申报选择文案，让用户一眼分辨「AI 没回」与「裁决格式坏了」。
      const hasDeclarations = declarations.some(
        (item) => item.absent !== true && item.content.trim().length > 0,
      );
      const message = makeEnvelope({
        session,
        roundIndex,
        authorId: JUDGE_AUTHOR_ID,
        kind: 'narration',
        visibility: 'public',
        phase: 'publication',
        content: hasDeclarations ? MISSING_RULING_NARRATION : MISSING_RULING_NO_DECLARATION,
        createdAt,
        id: `${roundIndex}:missing:${createdAt}`,
      });
      this.emitAudit(
        'degraded',
        hasDeclarations
          ? '裁决不可用：本轮裁决暂缺（申报已保留）'
          : '裁决不可用：本轮既无申报也无裁决（角色申报与法官调用均失败）',
        message.id,
      );

      return {
        ...session,
        messages: [...session.messages, ...roleMessages, message],
        runtime: this.withJudgeAttempts({
          // [2026-11-10] 调用计数唯一真源在编排层（`pendingLlmCalls` + `correctRuntimeCounters`）。
          // 执行器再 +1 会造成「每轮多算一次」的重复计数（实测 3 轮 10 次请求被记成 18）。
          ...session.runtime,
        }),
        updatedAt: createdAt,
      };
    }

    const plan = routeReport(validation.report, session, {
      roundIndex,
      causationId: `round:${roundIndex}:judge`,
      now: createdAt,
      rulingVisibility,
    });
    // [2026-11-09] 法官的公开文本同样受本局受限表达约束（否则只有角色被管、旁白照旧）
    // [2026-11-10] 并补上「代写台词」闸门：角色侧早有 stripOtherRoleSpeeches（见 runRoleTurn），
    // 法官侧此前只过了绝望词护栏，于是旁白里仍会写「甲说：『…』」——同一函数、selfName 传空串
    // （法官本人不扮演任何角色），把替角色代写的台词换成占位说明。
    const judgeOtherNames = (Array.isArray(session.cast) ? session.cast : [])
      .filter((role) => role.kind !== 'judge')
      .map((role) => role.displayName || role.characterCardName || role.id)
      .filter((name) => name.trim() !== '');
    const guardedMessages = plan.messages.flatMap((message) => {
      // [2026-11-10] 绝望词 / 代写台词闸门对「公开 + 定向」都生效（两者都是给玩家看的正文）；
      // 泄漏审计仍然只处理公开文本（见 auditAndDegrade）。
      if (message.visibility !== 'public' && message.visibility !== 'directed') return [message];

      const guarded = this.applyDespairGuard(session, message.content);
      let content = guarded.hits > 0 ? guarded.content : message.content;

      const stripped = stripOtherRoleSpeeches(content, '', judgeOtherNames);
      if (stripped.hits.length > 0) {
        this.emitAudit(
          'degraded',
          `法官公开文本代写了 ${stripped.hits.map((hit) => hit.name).join('、')} 的台词，已剥离`,
          message.id,
        );
        console.warn('[ChatMode][judge] 检测到代写角色台词，已剥离:', stripped.hits);
        content = stripped.content;
      }

      // 整条都是替别人说的话 → 这条公开消息没有信息价值，直接不发布
      if (!content.trim()) return [];
      return [content === message.content ? message : { ...message, content }];
    });
    const auditedMessages = this.auditAndDegrade(guardedMessages);

    this.deps.onEffects?.(plan.effects);

    return {
      ...session,
      messages: [...session.messages, ...roleMessages, ...auditedMessages],
      runtime: this.withJudgeAttempts({
        ...session.runtime,
        roundIndex,
        phase: 'PUBLISHING',
        // [2026-11-10] 计数与 token 一律由编排层校正（见 `SessionOrchestrator.recordLlmCall`），
        // 执行器不再自行 +1，避免同一轮被记两遍。
      }),
      updatedAt: createdAt,
    };
  }

  /**
   * 收尾：达到轮数上限即结束，否则等待下一轮开启。
   * 剧本模式额外按 `sceneInjectionEveryRounds` 推进大纲（active → done，next pending → active）。
   */
  async closeRound(input: { session: ChatSessionV3; roundIndex: number }): Promise<{ session: ChatSessionV3; ended: boolean }> {
    // [2026-11-09] 整局上限优先取 `config.trpg.totalRounds`：
    // 用户按 30 天设定跑团时，旧的 `budget.maxRounds`（单次连跑上限，缺省 3）会把它误判为「打完 3 轮就结束」。
    // `totalRounds === null` 表示不限，由规则文本自行约定结束条件。
    const trpg = input.session.config.trpg;
    const configuredTotal = trpg?.totalRounds;
    const maxRounds =
      configuredTotal === null
        ? Number.POSITIVE_INFINITY
        : (configuredTotal ?? trpg?.budget.maxRounds ?? DEFAULT_TRPG_BUDGET.maxRounds);
    const ended = Number.isFinite(maxRounds) ? input.roundIndex >= maxRounds : false;

    const advanced =
      input.session.mode === 'script'
        ? this.advanceScriptOutline(input.session, input.roundIndex)
        : input.session;

    return {
      session: {
        ...advanced,
        runtime: {
          ...advanced.runtime,
          phase: ended ? 'ENDED' : 'ROUND_CLOSE',
        },
        updatedAt: this.now(),
      },
      ended,
    };
  }

  // ==================== 内部：上下文 ====================

  /**
   * [2026-11-09] 受限表达护栏（通用，不绑定任何剧本）。
   *
   * 词表来源：① 规则原文里「禁止 X」/「禁用词：A、B」自动提取；② `allowDespair === false` 时
   * 额外纳入通用的情绪判决词；③ 可选的显式词表。
   * 只替换措辞、保留句子结构，避免把叙事切碎。
   */
  private applyDespairGuard(
    session: ChatSessionV3,
    content: string,
  ): { content: string; hits: number } {
    const trpg = session.config.trpg;
    const result = sanitizeRestrictedTerms(content, {
      allowDespair: trpg?.allowDespair,
      rules: trpg?.scenarioRules,
      extraTerms: trpg?.restrictedTerms ?? [],
    });
    if (result.hits > 0) {
      console.warn('[ChatMode][role] 命中本局受限表达，已改写措辞:', result.terms, result.hits);
    }
    return { content: result.content, hits: result.hits };
  }

  /**
   * [2026-11-10] 逐角色裁决可见性：私密申报 → `directed`（本人 + 法官），公开申报 → `public`。
   *
   * 与申报可见性共用 `ModeProfile.resolveVisibility`，保证「申报怎么藏，裁决就怎么藏」，
   * 不会出现「申报私密、裁决公开」的第二条泄漏通道。
   */
  private resolveRulingVisibility(
    session: ChatSessionV3,
    roleIds: string[],
  ): Record<string, 'public' | 'directed'> {
    const profile = getModeProfile(session.mode);
    const result: Record<string, 'public' | 'directed'> = {};
    for (const roleId of roleIds) {
      if (typeof roleId !== 'string' || !roleId) continue;
      const visibility = profile.resolveVisibility(
        { authorId: roleId, phase: 'declaration', isDeclaration: true },
        session,
      );
      if (visibility !== 'public') result[roleId] = 'directed';
    }
    return result;
  }

  /**
   * [2026-11-10] 结算表算术自检（发布前兜底）。
   *
   * 只报告、不改写：问题会作为 L1 修复理由回灌给法官，修不好则保留原文 + 审计。
   * 无可发布裁决时直接返回空数组（没有表格可查）。
   */
  private checkSettlement(
    previousSettlement: string | undefined,
    validation: ValidationResult,
  ): SettlementCheckIssue[] {
    if (!validation.accepted || !validation.report) return [];
    const hasRows = (validation.report.settlement ?? []).length > 0;
    if (hasRows && previousSettlement?.trim() && parseSettlementTable(previousSettlement).size === 0) {
      // [2026-11-10] 上一轮表解析不出来时只跳过跨轮比对（不误报），但必须留痕，
      // 否则「累加校验静默失效」会像修好了一样。
      console.warn('[ChatMode][judge] 上一轮结算表无法解析，跳过跨轮累加校验');
    }
    return checkSettlementRows(previousSettlement, validation.report.settlement ?? []);
  }

  /**
   * [2026-11-09] 上一轮结算表原文（没有则 undefined）。
   *
   * 用户规则要求「债务总额 / 好感度 / 属性 / NPC 好感」跨轮累加；
   * 不给法官上一轮表格，模型每轮都会凭感觉重编数字（实测出现过凭空改写数值）。
   */
  private findPreviousSettlement(session: ChatSessionV3, roundIndex: number): string | undefined {
    const messages = Array.isArray(session.messages) ? session.messages : [];
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.kind !== 'settlement') continue;
      if (typeof message.roundIndex === 'number' && message.roundIndex >= roundIndex) continue;
      const content = typeof message.content === 'string' ? message.content.trim() : '';
      if (content) return content;
    }
    return undefined;
  }

  /**
   * [2026-11-10] 旁白来源统计日志。
   *
   * 两个计数分开后，日志必须能区分「模型写得太碎被条数截断」与「定向消息被降级成公开旁白」——
   * 前者是提示词问题，后者是目标 id 配错，处理方式完全不同。
   */
  private logNarrationStats(roundIndex: number, validation: ValidationResult): void {
    const stats = validation.narrationStats;
    if (!stats) return;
    if (stats.modelNarration <= stats.keptNarration && stats.degradedDirected === 0) return;
    console.warn('[ChatMode][judge] 旁白统计（第 ' + roundIndex + ' 轮）:', {
      ...stats,
      narrationLimit: MAX_NARRATION_ITEMS,
    });
  }

  /**
   * [2026-11-10] 读取引擎上下文窗口；未注入 / 读取失败 → null（视为未知 → 不裁剪）。
   */
  private async readEngineLimits(): Promise<EngineLimitsSnapshot | null> {
    if (!this.deps.engineLimits) return null;
    try {
      return await this.deps.engineLimits();
    } catch (error) {
      console.warn(
        '[ChatMode][budget] 读取引擎上下文窗口失败，按未知处理（不裁剪）:',
        toMessage(error),
      );
      return null;
    }
  }

  /**
   * [2026-11-10] 上下文裁剪审计。
   *
   * 此前 `trimToBudget` 的 `droppedIds` 全仓零消费——规则被静默截掉，
   * 用户只看到「模型好像变笨了」，日志里没有任何痕迹。
   * 现在「按节节选」与「整块丢弃」都发一条 `degraded` 审计（UI 的隔离检查器可见）。
   */
  private auditContextTrim(
    scope: 'role' | 'judge',
    owner: string,
    roundIndex: number,
    budgetTokens: number,
    trim: TrimResult,
  ): void {
    // [2026-11-10] pinned 块（人设 / 场景 / 规则）永不裁剪，所以「用户把预算配得比 pinned 还小」
    // 时会出现 trimmed=false 但 overflow=true —— 旧实现直接 return，等于静默超预算。
    // 现在这种情况也留一条审计，让用户知道预算是被 pinned 顶掉的，而不是生效了。
    if (!trim.trimmed && !trim.overflow) return;

    const parts: string[] = [];
    if (trim.compressedIds.length > 0) {
      parts.push(
        `按节节选 ${trim.compressedIds.join('、')}（涉及 ${trim.affectedSections} 节：含部分节选与整节舍弃）`,
      );
    }
    if (trim.droppedIds.length > 0) {
      parts.push(`整块丢弃 ${trim.droppedIds.join('、')}`);
    }
    if (!trim.trimmed && trim.overflow) {
      parts.push('pinned 块（人设 / 场景 / 规则）合计已超预算，本次无块可裁');
    }

    const detail =
      `上下文裁剪（${scope}:${owner}，第 ${roundIndex} 轮，预算 ${budgetTokens} token，` +
      `裁剪后估算 ${trim.estimatedTokens} token）：${parts.join('；')}`;
    this.emitAudit('degraded', detail, `round:${roundIndex}:${scope}:${owner}`);
    console.warn('[ChatMode][budget]', detail);
  }

  /**
   * [2026-11-09] 批量读取全部非法官角色的状态值（键为 roleId）。
   *
   * 读取失败只 warn 并返回已取到的部分：法官拿到空值时会退回角色卡 `defaultValue`，
   * 仍然可以结算，不会让整轮裁决因状态读取故障而失效。
   */
  private async readRoleStateValues(
    session: ChatSessionV3,
  ): Promise<Record<string, Record<string, number>>> {
    const result: Record<string, Record<string, number>> = {};
    if (!this.deps.state) return result;

    const cast = Array.isArray(session.cast) ? session.cast : [];
    for (const role of cast) {
      if (role.kind === 'judge') continue;
      try {
        const chatId = resolveChatId(session, role.id, this.deps.chatIdOf);
        result[role.id] = await this.deps.state.read(chatId);
      } catch (error) {
        console.warn('[ChatMode][state] 读取角色状态失败，法官将使用默认值:', role.id, error);
        result[role.id] = {};
      }
    }
    return result;
  }

  /**
   * 角色绑定的知识库 id（世界书 / 知识库检索范围）。
   *
   * [2026-11-09] 优先级：角色席位绑定 → 会话全局绑定（`config.globalKnowledgeBaseIds`）→ 空。
   * 全局绑定是 v3 补回的能力：一次配置对全部席位与全部模式生效，
   * 避免「每个角色都要单独挂一遍世界书，漏挂就失效」。
   */
  private resolveKnowledgeBaseIds(session: ChatSessionV3, roleId: string): string[] {
    const role = Array.isArray(session.cast) ? session.cast.find((item) => item.id === roleId) : undefined;
    const own = Array.isArray(role?.knowledgeBaseIds) ? role.knowledgeBaseIds.filter(Boolean) : [];
    if (own.length > 0) return own;
    return this.resolveGlobalKnowledgeBaseIds(session);
  }

  /** 会话全局知识库绑定（无则空数组）。 */
  private resolveGlobalKnowledgeBaseIds(session: ChatSessionV3): string[] {
    const global = session.config?.globalKnowledgeBaseIds;
    if (!Array.isArray(global)) return [];
    return global.filter((id): id is string => typeof id === 'string' && id.trim() !== '');
  }

  /** 法官检索范围：优先法官席位绑定；其次全员绑定的并集；最后回退会话全局绑定。 */
  private resolveJudgeKnowledgeBaseIds(session: ChatSessionV3): string[] {
    const cast = Array.isArray(session.cast) ? session.cast : [];
    const judge = cast.find((role) => role.kind === 'judge');
    const own = Array.isArray(judge?.knowledgeBaseIds)
      ? judge.knowledgeBaseIds.filter(Boolean)
      : [];
    if (own.length > 0) return own;

    const merged: string[] = [];
    for (const role of cast) {
      for (const id of Array.isArray(role.knowledgeBaseIds) ? role.knowledgeBaseIds : []) {
        if (id && !merged.includes(id)) merged.push(id);
      }
    }
    if (merged.length > 0) return merged;
    // [2026-11-09] 全员都没绑定 → 用会话全局世界书（v3 补回）
    return this.resolveGlobalKnowledgeBaseIds(session);
  }

  /**
   * 法官世界书块：`collectForJudge`（全量 constant + 全量命中）。
   * 检索失败只 warn 并跳过，不阻断裁决（spec 十一「知识检索失败」）。
   */
  private async collectJudgeLoreBlocks(
    session: ChatSessionV3,
    view: JudgeView,
    declarations: RoleTurnResult[],
    loreTokenBudget: number,
  ): Promise<PromptBlock[]> {
    if (!this.deps.lore) return [];

    const visibleText = [
      ...view.allMessages.map((message) => message.content),
      ...declarations
        .filter((item) => item.absent !== true)
        .map((item) => item.content),
    ].join('\n');

    try {
      const entries = await this.deps.lore.collectForJudge({
        sessionId: session.id,
        visibleText,
        knowledgeBaseIds: this.resolveJudgeKnowledgeBaseIds(session),
        // [2026-11-10] 检索预算由调用方按「上下文预算」独立推出，不再复用 judgeContextTokens
        tokenBudget: loreTokenBudget,
      });
      return buildExtraBlocks(entries, null).filter((block) => block.id === LORE_BLOCK_ID);
    } catch {
      console.warn('[ChatMode][lore] 法官检索失败，跳过世界书块');
      return [];
    }
  }

  /** 下一次尝试序号（按当前轮已记录的最大 attempt + 1）。 */
  private nextJudgeAttemptNumber(session: ChatSessionV3, roundIndex: number): number {
    const all = [...(session.runtime.judgeAttempts ?? []), ...this.pendingJudgeAttempts];
    let max = 0;
    for (const log of all) {
      if (log.roundIndex === roundIndex && log.attempt > max) max = log.attempt;
    }
    return max + 1;
  }

  /** 构造一条尝试记录（ok/degraded 由校验结果决定，errorCodes 汇总解析错误与被拒路径）。 */
  private buildAttemptLog(
    session: ChatSessionV3,
    roundIndex: number,
    parsed: ParsedJudgeOutput,
    validation: ValidationResult,
  ): JudgeAttemptLog {
    const errorCodes: string[] = [];
    if (parsed.degraded) errorCodes.push(`parse:${parsed.error ?? 'failed'}`);
    for (const item of validation.rejected) {
      if (!errorCodes.includes(item.path)) errorCodes.push(item.path);
    }

    return {
      roundIndex,
      attempt: this.nextJudgeAttemptNumber(session, roundIndex),
      ok: validation.accepted,
      degraded: !validation.accepted || validation.degradedLevel !== 'none',
      ...(errorCodes.length > 0 ? { errorCodes } : {}),
      at: this.now(),
    };
  }

  /** 追加一条尝试记录（不可变、按 roundIndex+attempt 去重）并打日志。 */
  private recordJudgeAttempt(log: JudgeAttemptLog): void {
    this.pendingJudgeAttempts = mergeJudgeAttempts(this.pendingJudgeAttempts, [log]);
    console.info('[ChatMode][judge] attempt', {
      roundIndex: log.roundIndex,
      attempt: log.attempt,
      ok: log.ok,
      degraded: log.degraded,
      errorCodes: log.errorCodes,
    });
  }

  /** 把待写尝试记录不可变合入 `runtime.judgeAttempts`（随后由 `onSessionChange` 持久化）。 */
  private withJudgeAttempts(
    runtime: ChatSessionV3['runtime'],
  ): ChatSessionV3['runtime'] {
    if (this.pendingJudgeAttempts.length === 0) return runtime;

    const merged = mergeJudgeAttempts(runtime.judgeAttempts ?? [], this.pendingJudgeAttempts);
    this.pendingJudgeAttempts = [];
    return { ...runtime, judgeAttempts: merged };
  }

  // ==================== 内部：角色申报 ====================

  /**
   * 角色申报消息（跑团发布阶段）。
   *
   * 以角色本人身份写入会话：时间线因此能看到角色发言，
   * `buildDeclarations` 也能按 `kind === 'declare'` 取到本轮真实申报。
   * 缺失（`absent`）或空内容的角色不生成消息。
   *
   * [2026-11-10] 可见性改为**从会话配置读取**（此前硬编码 `'public'`，
   * 于是 `config.trpg.defaultDeclarationVisibility='judge'` 完全无效，
   * 角色本轮的秘密计划会被另一名角色在下一轮 history 里直接读到）。
   * 具体取值交给 `ModeProfile.resolveVisibility`：`public` / `private`（作者 + 法官）。
   *
   * [2026-11-09] `absentNotice` —— 角色因调用失败/超时缺席时，以本人身份留一条
   * `kind='narration'` 的公开占位（见 `MISSING_DECLARATION_NOTICE`），并逐条写审计事件。
   * 否则「全部角色失败 + 法官也失败」时时间线只剩一句「申报已保留」，
   * 用户既看不到是谁没发言，也无从判断是模型故障还是逻辑被丢弃。
   */
  private buildRoleDeclarationMessages(input: {
    session: ChatSessionV3;
    roundIndex: number;
    declarations: RoleTurnResult[];
    createdAt: number;
    absentNotice: boolean;
  }): ChatMessageEnvelope[] {
    const { session, roundIndex, declarations, createdAt, absentNotice } = input;
    const messages: ChatMessageEnvelope[] = [];
    // [2026-11-10] 可见性唯一真源：ModeProfile（跑团 = 会话配置 public/private，剧本/自由 = public）
    const profile = getModeProfile(session.mode);

    for (const item of declarations) {
      const visibility = profile.resolveVisibility(
        { authorId: item.roleId, phase: 'declaration', isDeclaration: true },
        session,
      );

      if (item.absent === true) {
        if (!absentNotice) continue;
        this.emitAudit(
          'degraded',
          `角色缺申报：${item.roleId}；原因=${item.absentReason ?? 'unknown'}`,
          `${roundIndex}:absent:${item.roleId}`,
        );
        messages.push(
          makeEnvelope({
            session,
            roundIndex,
            authorId: item.roleId,
            kind: 'narration',
            // 缺席占位跟随同一可见性：否则「谁缺席」本身会变成公开信息
            visibility,
            phase: 'declaration',
            content: MISSING_DECLARATION_NOTICE,
            createdAt,
            id: `${roundIndex}:absent:${item.roleId}`,
            causationId: `round:${roundIndex}:role:${item.roleId}`,
          }),
        );
        continue;
      }

      const content = item.content.trim();
      if (!content) continue;

      messages.push(
        makeEnvelope({
          session,
          roundIndex,
          authorId: item.roleId,
          kind: 'declare',
          visibility,
          phase: 'declaration',
          content,
          createdAt,
          id: `${roundIndex}:declare:${item.roleId}`,
          causationId: `round:${roundIndex}:role:${item.roleId}`,
        }),
      );
    }

    return messages;
  }

  // ==================== 内部：非跑团发布 ====================

  /** 角色发言发布（script / free）：按数组顺序追加公开 `speak` 消息，不做法官解析与泄漏审计。 */
  private publishRoleSpeeches(input: {
    session: ChatSessionV3;
    roundIndex: number;
    declarations: RoleTurnResult[];
    createdAt: number;
  }): ChatSessionV3 {
    const { session, roundIndex, declarations, createdAt } = input;

    const speeches: ChatMessageEnvelope[] = [];
    for (const item of declarations) {
      if (item.absent === true) continue;
      const content = item.content.trim();
      if (!content) continue;

      speeches.push(
        makeEnvelope({
          session,
          roundIndex,
          authorId: item.roleId,
          kind: 'speak',
          visibility: 'public',
          phase: 'publication',
          content,
          createdAt,
          id: `${roundIndex}:speak:${item.roleId}`,
          causationId: `round:${roundIndex}:role:${item.roleId}`,
        }),
      );
    }

    const addedTokens = declarations.reduce((sum, item) => sum + (item.tokens ?? 0), 0);

    return {
      ...session,
      messages: [...session.messages, ...speeches],
      runtime: {
        ...session.runtime,
        roundIndex,
        phase: 'PUBLISHING',
        totalLlmCalls: session.runtime.totalLlmCalls + declarations.length,
        totalTokens: session.runtime.totalTokens + addedTokens,
      },
      updatedAt: createdAt,
    };
  }

  // ==================== 内部：剧本大纲 ====================

  /**
   * 剧本大纲推进：每 `sceneInjectionEveryRounds` 轮把当前 active 节点置 done，
   * 下一个 pending 节点置 active 并同步 `currentNodeId`；无可用下一节点时保持现状。
   */
  private advanceScriptOutline(session: ChatSessionV3, roundIndex: number): ChatSessionV3 {
    const outline = session.outline;
    if (!outline || !Array.isArray(outline.nodes) || outline.nodes.length === 0) return session;

    const every = session.config.script?.sceneInjectionEveryRounds ?? DEFAULT_SCENE_INJECTION_EVERY_ROUNDS;
    if (!(every > 0) || roundIndex % every !== 0) return session;

    const nodes = outline.nodes;
    let activeIndex = nodes.findIndex((node) => node.status === 'active');
    if (activeIndex < 0 && outline.currentNodeId) {
      activeIndex = nodes.findIndex((node) => node.id === outline.currentNodeId);
    }
    if (activeIndex < 0) return session;

    const nextIndex = nodes.findIndex(
      (node, index) => index > activeIndex && node.status === 'pending',
    );
    if (nextIndex < 0) return session;

    const nextNodes = nodes.map((node, index) => {
      if (index === activeIndex) return { ...node, status: 'done' as const };
      if (index === nextIndex) return { ...node, status: 'active' as const };
      return node;
    });

    return {
      ...session,
      outline: {
        ...outline,
        nodes: nextNodes,
        currentNodeId: nodes[nextIndex].id,
        updatedAt: this.now(),
      },
    };
  }

  // ==================== 内部：视图与审计 ====================

  /** 法官视图 + 本轮申报（缺失申报以占位文本补齐，保证每个在场角色都有条目）。 */
  private buildJudgeViewWithDeclarations(
    session: ChatSessionV3,
    roundIndex: number,
    declarations: RoleTurnResult[],
    createdAt: number,
    stateValues: Record<string, Record<string, number>> = {},
  ): JudgeView {
    const byRole = new Map(declarations.map((item) => [item.roleId, item]));
    // [2026-11-09] 传入真实状态值：角色卡 stateDefs + 当前值共同决定法官可结算的 key
    const base = buildJudgeView(session, { roundIndex, stateValues });

    return {
      ...base,
      roles: base.roles.map((role) => {
        const declaration = byRole.get(role.roleId);
        const content = declaration?.content.trim() || MISSING_DECLARATION_CONTENT;
        // [2026-11-09] 缺席原因一并带给法官，让其知道「没说话」是因为故障而非角色选择沉默
        const missingReason =
          declaration?.absent === true
            ? `（缺席：${declaration.absentReason ?? 'unknown'}）`
            : undefined;
        return {
          ...role,
          declarations: [
            makeEnvelope({
              session,
              roundIndex,
              authorId: role.roleId,
              kind: 'declare',
              visibility: 'judge',
              phase: 'declaration',
              content: missingReason ? `${content}${missingReason}` : content,
              createdAt,
              id: `${roundIndex}:declare:${role.roleId}`,
            }),
          ],
          missingDeclaration: false,
        };
      }),
    };
  }

  /**
   * 泄漏审计：秘密来自 judge / directed / private，候选为**公开的自由正文**（narration / speak）。
   *
   * [2026-11-10] 命中后的处置由「整条降级为 judge」改为「正文换成公开占位」：
   * 消息必须留在时间线上，否则用户只会看到「这一轮少了几条」而不知道为什么。
   * `ruling` / `brief` / `settlement` 不参与审计（它们是本轮结果的公开摘要）。
   *
   * TODO(提示词 Owner)[2026-11-10] narration 还缺一条明文约束：
   * 「公开旁白不得提及任何角色私密申报的具体行动 / 金额 / 地点 / 结果」。
   * 本函数只是**字面**兜底，语义改写（本会话第 3 轮「谎称购物潜入巷弄」）仍然漏检。
   * 文案由提示词工程师提供，代码侧不得自行改判决口径。
   */
  private auditAndDegrade(messages: ChatMessageEnvelope[]): ChatMessageEnvelope[] {
    const secrets: AuditSecret[] = [];
    for (const message of messages) {
      if (message.visibility === 'judge') {
        secrets.push({ source: 'hidden', content: message.content });
      } else if (message.visibility === 'directed') {
        secrets.push({ source: 'directed', content: message.content });
      } else if (message.visibility === 'private') {
        secrets.push({ source: 'private', content: message.content });
      }
    }

    // [2026-11-10] 只审「自由撰写的公开正文」（narration / speak）。
    // `ruling` / `brief` / `settlement` 天然复述本轮发生了什么，4 字窗口必然与 hidden 重合；
    // 旧实现把它们整条降级为 judge，直接让「第 2 轮摘要」「第 3 轮保罗裁决」从时间线消失（误伤）。
    const candidates: AuditCandidate[] = messages
      .filter((message) => message.visibility === 'public' && LEAK_AUDITED_KINDS.has(message.kind))
      .map((message) => ({ id: message.id, content: message.content, visibility: 'public' }));

    if (secrets.length === 0 || candidates.length === 0) return messages;

    const result = auditLeaks(candidates, secrets);
    if (result.degradeIds.length === 0) return messages;

    for (const event of result.events) {
      this.emitAudit(
        'leak_suspected',
        `来源=${event.source}；片段=${event.fragment}`,
        event.messageId,
      );
    }

    // [2026-11-10] 命中后**不再整条隐藏**：保留消息位、把正文换成占位文案。
    // 旧实现改 `visibility='judge'`，等于消息从时间线消失（用户完全不知道少了什么）。
    const hitIds = new Set(result.degradeIds);
    return messages.map((message) =>
      hitIds.has(message.id)
        ? {
            ...message,
            content: LEAK_PLACEHOLDER,
            audit: { ...message.audit, leakSuspected: true },
          }
        : message,
    );
  }

  /** 发送审计事件（未注入时静默）。 */
  private emitAudit(
    type: AuditSinkEvent['type'],
    detail?: string,
    messageId?: string,
  ): void {
    this.deps.onAuditEvent?.({ type, at: this.now(), messageId, detail });
  }
}
