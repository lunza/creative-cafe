/**
 * 工作区控制器（UI 层 ↔ 编排层的唯一适配点）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 3.1
 * 依据：`spec.md` 一、1.1 四层分层、三、三视图、九、UI 交互、十二、模块对接边界。
 *
 * 职责边界：
 * - 只依赖共享类型、编排层与领域层纯函数，不 import React / electronAPI / zustand /
 *   具体适配器 / 旧 `GroupChatMode/trpg/`；
 * - 命令一律走 `SessionOrchestrator`，UI 不得直接改 `session.messages`；
 * - 快照不可变更新，未变更时返回同一引用，避免 `useSyncExternalStore` 触发无意义重渲染。
 *
 * 订阅约定：`SessionOrchestrator` 的回调只能在构造时注入，事后无法订阅，故本控制器
 * **不使用定时器**，而是在每次命令执行前后主动 `rebuild()`；`init()` 时额外重建一次。
 */
import type {
  ChatMessageEnvelope,
  ChatMode,
  ChatSessionV3,
} from '../../../../shared/types/chatMode.types';
import type {
  OrchestratorState,
  SessionOrchestrator,
} from './orchestrator/sessionOrchestrator';
import type { CastRoleItem, CastJudgeStatus, CastSeatStatus } from './components/CastRail';
import type { TimelineMessageItem } from './components/TimelineView';
import type { DeclarationCard, PublishPreviewMessage } from './components/JudgeConsole';
import type {
  AuditEventItem,
  InspectableRole,
  RoleViewSummary,
} from './components/IsolationInspector';
import type { SidePanelKind } from './components/WorkspaceShell';
import type { WorkspaceStatus } from './components/ControlDeck';
import { buildRoleView, buildUserView } from './domain/infoBroker';
import { buildCastStateValues } from './domain/modeProfile';
import type { StateDefLike } from './domain/modeProfile';

/** 用户席位的固定作者 id（`ChatMessageEnvelope.authorId` 约定值之一）。 */
const USER_AUTHOR_ID = 'user';

/** 法官席位的固定作者 id（`ChatMessageEnvelope.authorId` 约定值之一）。 */
const JUDGE_AUTHOR_ID = 'judge';

/** 无法官名配置时的兜底展示名。 */
const FALLBACK_JUDGE_NAME = '法官';

/** 默认侧面板。 */
const DEFAULT_SIDE_PANEL: SidePanelKind = 'judge';

/** 校验结果（与 `JudgeConsole` 的 `validation` 入参同构）。 */
export interface WorkspaceValidation {
  accepted: boolean;
  rejected: Array<{ path: string; reason: string }>;
}

/** 工作区快照（UI 渲染所需的全部不可变数据）。 */
export interface WorkspaceSnapshot {
  session: ChatSessionV3;
  status: WorkspaceStatus;
  phase: ChatSessionV3['runtime']['phase'];
  roundIndex: number;
  mode: ChatMode;
  judgeName?: string;
  cast: CastRoleItem[];
  timeline: TimelineMessageItem[];
  declarations: DeclarationCard[];
  preview: PublishPreviewMessage[] | null;
  validation: WorkspaceValidation | null;
  degradedLevel: 'none' | 'partial' | 'full';
  isolation: {
    roles: InspectableRole[];
    views: Record<string, RoleViewSummary>;
    auditEvents: AuditEventItem[];
  };
  outline: ChatSessionV3['outline'];
  sceneHint?: string;
  godMode: boolean;
  sidePanel: SidePanelKind;
  selectedRoleId?: string;
  busy: boolean;
  error?: string;
}

/** 构造选项。 */
export interface WorkspaceControllerOptions {
  orchestrator: SessionOrchestrator;
  /** 初始会话（缺省取 orchestrator.getSession()） */
  session?: ChatSessionV3;
  /** 发布前的预览覆盖（由运行时装配注入；缺省忽略编辑） */
  applyPreviewEdits?: (messages: PublishPreviewMessage[]) => void;
  /** 角色运行时状态来源（`{ roleId: { key: value } }`；缺省不注入，快照状态值为空） */
  loadRoleStates?: () => Promise<Record<string, Record<string, number>>>;
  /** 隔离检查器「实际注入上下文」文本来源（必须与真实提示词同源；缺省省略该字段） */
  buildPromptText?: (input: {
    session: ChatSessionV3;
    roleId: string;
    stateValues: Record<string, number>;
  }) => string;
  /** 外部审计事件源（法官调用等；返回值与消息派生事件合并） */
  auditEvents?: () => AuditEventItem[];
  now?: () => number;
}

/** 工作区控制器对外契约。 */
export interface WorkspaceController {
  getSnapshot(): WorkspaceSnapshot;
  subscribe(listener: () => void): () => void;
  init(): void;
  dispose(): void;
  start(): Promise<void>;
  step(): Promise<void>;
  pause(): void;
  resume(): Promise<void>;
  interrupt(): Promise<void>;
  end(): Promise<void>;
  interject(content: string, visibility: 'public' | 'judge'): Promise<void>;
  /**
   * 回填待发布预览。
   *
   * 编排层暂不暴露中间态（`RoundExecutor.publish` 内部完成解析与校验），
   * 首版约定 `preview` 恒为 `null`，由执行器在 publish 前调用本方法回填。
   */
  setPreview(messages: PublishPreviewMessage[] | null, validation?: WorkspaceValidation | null): void;
  updatePreview(
    id: string,
    patch: {
      content?: string;
      visibility?: PublishPreviewMessage['visibility'];
      visibleTo?: string[];
      disabled?: boolean;
    },
  ): void;
  publish(): Promise<void>;
  regenerate(): Promise<void>;
  setGodMode(next: boolean): void;
  setSidePanel(panel: SidePanelKind): void;
  selectRole(roleId: string): void;
  refreshIsolation(): void;
  /** 覆盖消息配图（键为消息 id，值为 dataUrl / 图片地址） */
  setImages(map: Record<string, string>): void;
  /** 追加一条外部审计事件（重复 id 自动忽略） */
  appendAudit(event: AuditEventItem): void;
  /**
   * 回填「真实注入」的提示词文本（key 为 roleId）。
   *
   * 由执行器在调用 LLM 前通过 `onPromptBuilt` 提供；隔离检查器优先展示该缓存，
   * 从未运行过的角色才回退到 `buildPromptText` 预览拼装。
   */
  setPromptTexts(entries: Record<string, string>): void;
}

/** 席位展示名：`displayName` → 角色卡名 → 席位 id。 */
function resolveRoleName(role: ChatSessionV3['cast'][number]): string {
  return role.displayName || role.characterCardName || role.id;
}

/** 消息作者展示名：用户 / 法官 / 按 cast 解析 / 回落 authorId。 */
function resolveAuthorName(session: ChatSessionV3, authorId: string): string {
  if (authorId === USER_AUTHOR_ID) return '用户';
  if (authorId === JUDGE_AUTHOR_ID) {
    return session.config.trpg?.judgeName ?? FALLBACK_JUDGE_NAME;
  }
  const role = session.cast.find((item) => item.id === authorId);
  return role ? resolveRoleName(role) : authorId;
}

/** 会话消息容错读取。 */
function getMessages(session: ChatSessionV3): ChatMessageEnvelope[] {
  return Array.isArray(session.messages) ? session.messages : [];
}

/** 会话席位容错读取。 */
function getCast(session: ChatSessionV3): ChatSessionV3['cast'] {
  return Array.isArray(session.cast) ? session.cast : [];
}

/** 法官展示名：优先 `config.trpg.judgeName`，其次法官席位名。 */
function resolveJudgeName(session: ChatSessionV3): string | undefined {
  const judgeRole = getCast(session).find((role) => role.kind === 'judge');
  return session.config.trpg?.judgeName ?? (judgeRole ? resolveRoleName(judgeRole) : undefined);
}

/** 消息信封 → 时间线条目（字段一一透传，仅补作者展示名与图片 URL）。 */
function toTimelineItem(
  session: ChatSessionV3,
  message: ChatMessageEnvelope,
  images: Record<string, string>,
): TimelineMessageItem {
  return {
    id: message.id,
    roundIndex: message.roundIndex,
    phase: message.phase,
    authorId: message.authorId,
    authorName: resolveAuthorName(session, message.authorId),
    kind: message.kind,
    visibility: message.visibility,
    visibleTo: message.visibleTo,
    content: message.content,
    // 运行时生成的配图优先于消息自带的 imageRef（后者是落库素材 id）
    imageUrl: images[message.id] ?? message.imageRef,
    createdAt: message.createdAt,
    audit: message.audit,
  };
}

/**
 * [2026-11-09] 席位状态值改由 `buildCastStateValues`（domain/modeProfile）按角色卡 `stateDefs`
 * 投影（含值域与阶段名），没有运行值时回退 `defaultValue`，与提示词注入口径完全一致。
 * 原 `toStateValues`（只罗列运行时值、label 直接用 key、无缓存返回空）已删除。
 */

/** 席位列：法官金标，非法官状态与 `absentRoleIds` / 本轮申报对齐。 */
function buildCast(
  session: ChatSessionV3,
  state: OrchestratorState,
  roundIndex: number,
  roleStates: Record<string, Record<string, number>>,
): CastRoleItem[] {
  const messages = getMessages(session);
  const absent = new Set(state.absentRoleIds);
  const declared = new Set(
    messages
      .filter((message) => message.roundIndex === roundIndex && message.kind === 'declare')
      .map((message) => message.authorId),
  );

  return getCast(session).map((role) => {
    const enabled = role.enabled !== false;
    const isJudge = role.kind === 'judge';

    let status: CastSeatStatus = 'idle';
    if (!enabled) {
      status = 'disabled';
    } else if (!isJudge && absent.has(role.id)) {
      status = 'absent';
    } else if (!isJudge && declared.has(role.id)) {
      status = 'declared';
    } else if (!isJudge && state.status === 'running' && state.round.phase === 'DECLARING') {
      status = 'pending';
    }

    return {
      roleId: role.id,
      displayName: resolveRoleName(role),
      avatarDataUrl: role.avatarDataUrl,
      enabled,
      isJudge,
      // [2026-11-09] 法官不参与申报，它的状态由「本轮是否已播报」推导，与玩家状态语义完全分开
      ...(isJudge ? { judgeStatus: resolveJudgeStatus(messages, roundIndex, state) } : {}),
      status,
      // 状态值来自控制器缓存（由装配层 `loadRoleStates` 异步注入）
      // [2026-11-09] 按角色卡 stateDefs 投影：值 + 值域 + 阶段名，与提示词侧同源
      stateValues: buildCastStateValues(
        (role as { stateDefs?: StateDefLike[] }).stateDefs,
        roleStates[role.id],
      ),
    };
  });
}

/**
 * [2026-11-09] 法官职责状态推导（纯函数）。
 *
 * 依据用户需求：法官是旁白角色，只负责每轮播报与统计，不参与剧情。
 * - 本轮已有法官本人的产物 → `observed`（本轮已播报）；
 * - 正在 `ADJUDICATING` 且本轮还没产出 → `reporting`（结算播报中）；
 * - 其余 → `standby`（旁白待命；**绝不**复用玩家的「待机/等待中」语义）。
 */
function resolveJudgeStatus(
  messages: ChatMessageEnvelope[],
  roundIndex: number,
  state: OrchestratorState,
): CastJudgeStatus {
  const judgeSaid = messages.some(
    (m) => m.roundIndex === roundIndex && m.authorId === JUDGE_AUTHOR_ID,
  );
  if (judgeSaid) return 'observed';
  if (state.status === 'running' && state.round.phase === 'ADJUDICATING') return 'reporting';
  return 'standby';
}

/** 申报卡片：按 cast 顺序对齐本轮 `kind === 'declare'`，缺失角色标 absent。 */
function buildDeclarations(session: ChatSessionV3, roundIndex: number): DeclarationCard[] {
  const declares = getMessages(session).filter(
    (message) => message.roundIndex === roundIndex && message.kind === 'declare',
  );

  return getCast(session)
    .filter((role) => role.kind !== 'judge')
    .map((role) => {
      const message = declares.find((item) => item.authorId === role.id);
      if (!message) {
        return {
          roleId: role.id,
          roleName: resolveRoleName(role),
          content: null,
          absent: true,
        };
      }
      return {
        roleId: role.id,
        roleName: resolveRoleName(role),
        content: message.content,
        absent: false,
      };
    });
}

/**
 * 隔离检查器数据：每个非法官角色一份 `buildRoleView` 结果 + 消息审计事件。
 *
 * `stateValues` 取控制器缓存；`promptText` 仅在装配层注入 `buildPromptText` 时填充
 * （与真实提示词同源，控制器不自行拼装）。
 */
function buildIsolation(
  session: ChatSessionV3,
  roleStates: Record<string, Record<string, number>>,
  buildPromptText?: WorkspaceControllerOptions['buildPromptText'],
  externalEvents: AuditEventItem[] = [],
  auditEventsSource?: () => AuditEventItem[],
  promptTexts: Record<string, string> = {},
): WorkspaceSnapshot['isolation'] {
  const roles: InspectableRole[] = [];
  const views: Record<string, RoleViewSummary> = {};

  for (const role of getCast(session)) {
    if (role.kind === 'judge') continue;

    const stateValues = { ...(roleStates[role.id] ?? {}) };
    const view = buildRoleView(session, role.id, { stateValues });
    roles.push({ roleId: role.id, roleName: resolveRoleName(role) });
    // 真实注入优先；从未运行过的角色回退到预览拼装
    const cachedPrompt = promptTexts[role.id];
    views[role.id] = {
      roleId: role.id,
      visibleCount: view.visibleMessages.length,
      excludedCount: view.excludedCount,
      visibleMessages: view.visibleMessages.map((message) => ({
        id: message.id,
        authorName: resolveAuthorName(session, message.authorId),
        content: message.content,
        visibility: message.visibility,
      })),
      stateValues,
      ...(cachedPrompt !== undefined
        ? { promptText: cachedPrompt }
        : buildPromptText
          ? { promptText: buildPromptText({ session, roleId: role.id, stateValues }) }
          : {}),
    };
  }

  const collected: AuditEventItem[] = [];
  for (const message of getMessages(session)) {
    if (message.audit?.leakSuspected === true) {
      collected.push({
        id: `leak:${message.id}`,
        type: 'leak_suspected',
        at: message.createdAt,
        messageId: message.id,
      });
    }
    if (message.audit?.degraded === true) {
      collected.push({
        id: `degraded:${message.id}`,
        type: 'degraded',
        at: message.createdAt,
        messageId: message.id,
      });
    }
  }

  collected.push(...externalEvents);
  if (auditEventsSource) {
    try {
      collected.push(...auditEventsSource());
    } catch (error) {
      console.warn('[ChatMode][controller] 读取外部审计事件失败:', error);
    }
  }

  const seen = new Set<string>();
  const auditEvents = collected
    .filter((event) => {
      if (seen.has(event.id)) return false;
      seen.add(event.id);
      return true;
    })
    .sort((a, b) => b.at - a.at);

  return { roles, views, auditEvents };
}

/** 当前场景提示：优先焦点节点，其次首个 active / pending 节点。 */
function resolveSceneHint(outline: ChatSessionV3['outline']): string | undefined {
  if (!outline || !Array.isArray(outline.nodes)) return undefined;

  const node =
    outline.nodes.find((item) => item.id === outline.currentNodeId) ??
    outline.nodes.find((item) => item.status === 'active') ??
    outline.nodes.find((item) => item.status === 'pending');

  return node ? `${node.title}：${node.goal}` : undefined;
}

/** 席位列是否等价（仅比较会随编排状态变化的展示字段）。 */
function sameCast(a: CastRoleItem[], b: CastRoleItem[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((item, index) => {
    const other = b[index];
    return (
      item.roleId === other.roleId &&
      item.displayName === other.displayName &&
      item.avatarDataUrl === other.avatarDataUrl &&
      item.enabled === other.enabled &&
      item.isJudge === other.isJudge &&
      item.status === other.status &&
      sameStateValues(item.stateValues, other.stateValues)
    );
  });
}

/** 席位状态值是否等价（键与值都一致）。 */
function sameStateValues(a: CastRoleItem['stateValues'], b: CastRoleItem['stateValues']): boolean {
  if (a.length !== b.length) return false;
  return a.every((item, index) => {
    const other = b[index];
    return item.key === other.key && item.value === other.value && item.label === other.label;
  });
}

/**
 * 快照等价判定。
 *
 * 时间线 / 隔离数据只由 `session`（引用）+ `godMode` 决定，故比较 `session` 引用即可复用旧快照；
 * 席位列额外依赖 `absentRoleIds` 与编排状态，故逐项比较状态字段。
 */
function sameSnapshot(a: WorkspaceSnapshot, b: WorkspaceSnapshot): boolean {
  return (
    a.session === b.session &&
    a.status === b.status &&
    a.phase === b.phase &&
    a.roundIndex === b.roundIndex &&
    a.mode === b.mode &&
    a.judgeName === b.judgeName &&
    a.preview === b.preview &&
    a.validation === b.validation &&
    a.degradedLevel === b.degradedLevel &&
    a.outline === b.outline &&
    a.sceneHint === b.sceneHint &&
    a.godMode === b.godMode &&
    a.sidePanel === b.sidePanel &&
    a.selectedRoleId === b.selectedRoleId &&
    a.busy === b.busy &&
    a.error === b.error &&
    a.isolation.auditEvents.length === b.isolation.auditEvents.length &&
    sameCast(a.cast, b.cast)
  );
}

/** 未知异常 → 可展示文案。 */
function toMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error);
}

/**
 * 创建工作区控制器。
 *
 * 控制器持有全部 UI 本地状态（上帝视角 / 侧面板 / 选中角色 / 预览 / busy / error），
 * 会话与编排状态始终从 `orchestrator` 实时读取。
 */
export function createWorkspaceController(
  options: WorkspaceControllerOptions,
): WorkspaceController {
  const { orchestrator } = options;
  const initialSession = options.session ?? orchestrator.getSession();

  // ==================== UI 本地状态 ====================
  let godMode = false;
  let sidePanel: SidePanelKind = DEFAULT_SIDE_PANEL;
  let selectedRoleId: string | undefined;
  let preview: PublishPreviewMessage[] | null = null;
  let validation: WorkspaceValidation | null = null;
  let busy = false;
  let localError: string | undefined;

  // ==================== 装配层注入的缓存 ====================
  /** 角色运行时状态（`{ roleId: { key: value } }`），由 `loadRoleStates` 异步刷新 */
  let roleStates: Record<string, Record<string, number>> = {};
  /** 运行时生成的配图（消息 id → 图片地址） */
  let images: Record<string, string> = {};
  /** 真实注入提示词（roleId → 实际送给 LLM 的文本；由执行器回传） */
  let promptTexts: Record<string, string> = {};
  /** 外部审计事件（`appendAudit` 追加，按 id 去重） */
  const externalAuditEvents: AuditEventItem[] = [];

  const listeners = new Set<() => void>();

  /** 编排层会话（`getSession()` 为唯一真相源，选项会话仅作缺省兜底）。 */
  function resolveSession(): ChatSessionV3 {
    return orchestrator.getSession() || initialSession;
  }

  /** 从编排层与本地状态构建一份完整快照。 */
  function buildSnapshot(session: ChatSessionV3, state: OrchestratorState): WorkspaceSnapshot {
    const roundIndex = state.round.roundIndex;
    const messages = getMessages(session);
    const userView = buildUserView(session, godMode);
    const hasDegraded = messages.some(
      (message) => message.roundIndex === roundIndex && message.audit?.degraded === true,
    );

    return {
      session,
      status: state.status,
      phase: state.round.phase,
      roundIndex,
      mode: session.mode,
      judgeName: resolveJudgeName(session),
      cast: buildCast(session, state, roundIndex, roleStates),
      timeline: userView.visibleMessages.map((message) => toTimelineItem(session, message, images)),
      declarations: buildDeclarations(session, roundIndex),
      preview,
      validation,
      degradedLevel: hasDegraded ? 'partial' : 'none',
      isolation: buildIsolation(
        session,
        roleStates,
        options.buildPromptText,
        externalAuditEvents,
        options.auditEvents,
        promptTexts,
      ),
      outline: session.outline,
      sceneHint: resolveSceneHint(session.outline),
      godMode,
      sidePanel,
      selectedRoleId,
      busy,
      error: state.lastError ?? localError,
    };
  }

  let snapshot = buildSnapshot(resolveSession(), orchestrator.getState());
  /** 上一份快照使用的配图表引用（用于判断 `setImages` 是否真的带来变化）。 */
  let snapshotImages = images;
  /** 上一份快照使用的真实提示词缓存引用。 */
  let snapshotPromptTexts = promptTexts;

  /** 重建快照（内容未变时保留原引用）。 */
  function rebuild(): void {
    const next = buildSnapshot(resolveSession(), orchestrator.getState());
    if (snapshotImages === images && snapshotPromptTexts === promptTexts && sameSnapshot(snapshot, next)) return;
    snapshot = next;
    snapshotImages = images;
    snapshotPromptTexts = promptTexts;
  }

  /**
   * 异步加载角色状态（fire-and-forget）。
   *
   * 失败只告警并保留旧缓存，绝不把异常抛给渲染层；成功后 rebuild + notify。
   */
  function requestRoleStates(): void {
    const loader = options.loadRoleStates;
    if (!loader) return;

    void loader()
      .then((next) => {
        roleStates = next && typeof next === 'object' ? next : {};
        rebuild();
        notify();
      })
      .catch((error) => {
        console.warn('[ChatMode][controller] 读取角色状态失败:', error);
      });
  }

  /** 通知全部订阅者。 */
  function notify(): void {
    for (const listener of listeners) listener();
  }

  /**
   * 执行一条编排命令：期间 `busy=true`，结束后统一 rebuild + notify。
   * 异常只记录到快照 `error`，不向 UI 抛未处理 rejection。
   *
   * [2026-11-09] 仅用于**短命令**（暂停 / 恢复 / 单步 / 发布）。
   * 「开始」「继续」会一口气跑到暂停或本轮上限，若也走这里，用户在整个跑团期间都按不到
   * 暂停 / 介入 / 结束（用户实测反馈）。长任务必须走 `runInBackground()`。
   */
  async function execute(command: () => Promise<void>): Promise<void> {
    busy = true;
    rebuild();
    notify();

    try {
      await command();
      localError = undefined;
    } catch (error) {
      localError = toMessage(error);
    } finally {
      busy = false;
      rebuild();
      notify();
    }
  }

  /** 是否有后台跑团在途（防止重复启动）。 */
  let running = false;

  /**
   * [2026-11-09] 后台跑一轮（不阻塞 UI）。
   *
   * 与 `execute()` 的区别：`busy` 只在真正执行编排命令的瞬间为真，
   * 之后立即返回，让控制台按钮保持可点；
   * `running` 标记「跑团进行中」，用于禁用「开始/继续」并拦截重复启动。
   * 编排器自身每一步都会 `commit()` → `onSessionChange` → `rebuild/notify`，
   * 所以时间线会边跑边刷新。
   */
  function runInBackground(command: () => Promise<void>): Promise<void> {
    if (running) return Promise.resolve();
    running = true;
    busy = true;
    rebuild();
    notify();

    // 立刻让 UI 进入「已开始」状态（不等命令返回）
    const task = (async () => {
      try {
        busy = false;
        rebuild();
        notify();
        await command();
        localError = undefined;
      } catch (error) {
        localError = toMessage(error);
      } finally {
        running = false;
        busy = false;
        rebuild();
        notify();
      }
    })();

    return task;
  }

  return {
    getSnapshot(): WorkspaceSnapshot {
      return snapshot;
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    init(): void {
      requestRoleStates();
      rebuild();
      notify();
    },

    dispose(): void {
      listeners.clear();
      orchestrator.dispose();
    },

    // [2026-11-09] 开始 / 继续：后台跑，按钮全程可点
    start(): Promise<void> {
      return runInBackground(() => orchestrator.start());
    },

    step(): Promise<void> {
      return execute(() => orchestrator.step());
    },

    pause(): void {
      orchestrator.pause();
      rebuild();
      notify();
    },

    resume(): Promise<void> {
      return runInBackground(() => orchestrator.resume());
    },

    // [2026-11-09] 介入 / 结束：立即执行（不再等整轮跑完）
    interrupt(): Promise<void> {
      return execute(() => orchestrator.interrupt());
    },

    /**
     * 结束本局。
     *
     * `SessionOrchestrator.dispose()` 不可逆（清空计时器、作废在途结果、状态置 ended），
     * 与「结束本局」语义一致，故先 `interrupt('用户结束')` 再 `dispose()` 释放资源；
     * 释放后 `getState().status === 'ended'`，快照据此展示为已结束。
     */
    end(): Promise<void> {
      return execute(async () => {
        running = false;
        await orchestrator.interrupt('用户结束');
        orchestrator.dispose();
      });
    },

    interject(content: string, visibility: 'public' | 'judge'): Promise<void> {
      return execute(() => orchestrator.interject(content, visibility));
    },

    setPreview(messages: PublishPreviewMessage[] | null, nextValidation?): void {
      preview = messages;
      if (nextValidation !== undefined) validation = nextValidation;
      rebuild();
      notify();
    },

    updatePreview(id, patch): void {
      if (!preview) return;

      let changed = false;
      const next = preview.map((message) => {
        if (message.id !== id) return message;

        const merged: PublishPreviewMessage = { ...message };
        if (patch.content !== undefined) merged.content = patch.content;
        if (patch.visibility !== undefined) merged.visibility = patch.visibility;
        if (patch.visibleTo !== undefined) merged.visibleTo = patch.visibleTo;
        if (patch.disabled !== undefined) merged.disabled = patch.disabled;
        changed = true;
        return merged;
      });

      if (!changed) return;
      preview = next;
      rebuild();
      notify();
    },

    /**
     * 发布：先把用户编辑回写装配层（若注入了 `applyPreviewEdits`），
     * 再以 `step()` 推进编排层（PUBLISHING 阶段由 `RoundExecutor.publish` 落库）。
     */
    publish(): Promise<void> {
      return execute(async () => {
        if (preview) {
          options.applyPreviewEdits?.(preview.filter((message) => message.disabled !== true));
        }
        await orchestrator.step();
      });
    },

    /** 重新裁决：清空旧预览/校验，按编排层单步重新触发法官调用。 */
    regenerate(): Promise<void> {
      preview = null;
      validation = null;
      return execute(() => orchestrator.step());
    },

    setGodMode(next: boolean): void {
      if (godMode === next) return;
      godMode = next;
      rebuild();
      notify();
    },

    setSidePanel(panel: SidePanelKind): void {
      if (sidePanel === panel) return;
      sidePanel = panel;
      rebuild();
      notify();
    },

    selectRole(roleId: string): void {
      if (selectedRoleId === roleId) return;
      // [2026-11-09] 法官是旁白角色，不参与剧情：它没有角色视图/隔离视图可检视，
      // 选中它只会让「隔离检查器」显示一份不存在的角色视野，故不切换选中。
      const target = getCast(orchestrator.getSession()).find((role) => role.id === roleId);
      if (target?.kind === 'judge') return;
      selectedRoleId = roleId;
      rebuild();
      notify();
    },

    refreshIsolation(): void {
      requestRoleStates();
      rebuild();
      notify();
    },

    setImages(map: Record<string, string>): void {
      if (!map || typeof map !== 'object') return;
      const entries = Object.entries(map);
      if (entries.length === 0) return;

      images = { ...images, ...Object.fromEntries(entries) };
      rebuild();
      notify();
    },

    appendAudit(event: AuditEventItem): void {
      if (!event || typeof event.id !== 'string' || event.id === '') return;
      if (externalAuditEvents.some((item) => item.id === event.id)) return;

      externalAuditEvents.push(event);
      rebuild();
      notify();
    },

    setPromptTexts(entries: Record<string, string>): void {
      if (!entries || typeof entries !== 'object') return;

      let changed = false;
      const next: Record<string, string> = { ...promptTexts };
      for (const [roleId, text] of Object.entries(entries)) {
        if (typeof text !== 'string') continue;
        if (next[roleId] === text) continue;
        next[roleId] = text;
        changed = true;
      }
      if (!changed) return;

      promptTexts = next;
      rebuild();
      notify();
    },
  };
}
