/**
 * ChatModeCore 运行时装配：把「端口适配器 + 执行器 + 编排器 + 控制器」接成一个可用的运行时。
 *
 * Spec: redesign-trpg-optimal-architecture / 阶段 4（能力接线）
 * 依据：`spec.md` 一、1.1 四层分层、二、2.2 单轮数据流、十一 异常降级矩阵、十二 模块对接边界。
 *
 * 设计约束：
 * - 构造过程**不访问 window / electronAPI**：默认适配器只在首次调用时才取 IPC，
 *   因此单测可注入 fake 端口（本文件所有依赖都可通过选项覆盖）；
 * - 所有异步失败只 `console.warn`，绝不把异常抛给 React 渲染层；
 * - 会话级状态隔离：`chatIdOf(roleId) = \`${session.id}:${roleId}\``，执行器与状态写入共用；
 * - 自动保存 800ms 去抖，`dispose()` 时立即 flush 一次（fire-and-forget）。
 */
import type { ChatSessionV3 } from '../../../../../shared/types/chatMode.types';
import type { GroupChatRole } from '../../../../../shared/types/groupChat.types';
import { createDefaultTrpgConfigV3 } from '../../../../../shared/types/chatMode.types';
import type { AuditEventItem } from '../components/IsolationInspector';
import { createWorkspaceController } from '../workspaceController';
import type { WorkspaceController } from '../workspaceController';
import { SessionOrchestrator } from '../orchestrator/sessionOrchestrator';
import { CharacterAdapter } from '../adapters/characterAdapter';
import { ImageAdapter, shouldTriggerSceneImage } from '../adapters/imageAdapter';
import type { SceneImageTriggerPolicy } from '../adapters/imageAdapter';
import { LoreAdapter } from '../adapters/loreAdapter';
import { MemoryAdapter } from '../adapters/memoryAdapter';
import { StorageAdapter } from '../adapters/storageAdapter';
import type { ImagePort } from '../ports/imagePort';
import type { LlmPort } from '../ports/llmPort';
import type { LorePort } from '../ports/lorePort';
import type { MemoryPort } from '../ports/memoryPort';
import type { StatePort } from '../ports/statePort';
import type { StoragePort } from '../ports/storagePort';
import { createElectronLlmPort, getCachedEngineLimits, loadActiveEngineLimits } from './electronLlmPort';
import { resolveContextBudget } from '../domain/contextBudget';
import { TrpgRoundExecutor, buildRolePromptText } from './trpgRoundExecutor';

/** 自动保存去抖时长（毫秒）。 */
const SAVE_DEBOUNCE_MS = 800;

/** pending-write 退避重试间隔（spec 十一「存储写失败」：1s / 2s / 4s，最多 3 次）。 */
const PENDING_WRITE_RETRY_DELAYS = [1000, 2000, 4000] as const;

/** 法官席位的固定 id（与 `config.trpg.judgeRoleId` 约定一致）。 */
const JUDGE_ROLE_ID = 'judge';

/** 场景图默认尺寸（与图像端口必填字段对齐）。 */
const SCENE_IMAGE_WIDTH = 1024;
const SCENE_IMAGE_HEIGHT = 1024;

/** 运行时选项。 */
export interface ChatModeRuntimeOptions {
  session: ChatSessionV3;
  llm?: LlmPort;
  lore?: LorePort | null;
  memory?: MemoryPort | null;
  state?: StatePort | null;
  image?: ImagePort | null;
  storage?: StoragePort | null;
  /** 缺省 true（800ms 去抖） */
  autoSave?: boolean;
  /** 缺省 'on_scene_change' */
  imagePolicy?: SceneImageTriggerPolicy;
  now?: () => number;
}

/** 运行时对外契约。 */
export interface ChatModeRuntime {
  controller: WorkspaceController;
  orchestrator: SessionOrchestrator;
  generateSceneImage(): Promise<{ success: boolean; error?: string; messageId?: string }>;
  dispose(): void;
}

/** 异常 → 可展示文案。 */
function toMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error);
}

/** 最后一条公开旁白（场景图 / 场景切换判定的唯一来源）。 */
function findLastPublicNarration(session: ChatSessionV3) {
  const messages = Array.isArray(session.messages) ? session.messages : [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.visibility === 'public' && message.kind === 'narration') return message;
  }
  return undefined;
}

/**
 * 补齐法官席位。
 *
 * 仅跑团模式且 cast 中没有任何 `kind === 'judge'` 的席位时追加一个固定法官，
 * 并同步 `config.trpg.judgeRoleId`；已是合法结构时原样返回（保持不可变语义）。
 */
function ensureJudgeSeat(session: ChatSessionV3): ChatSessionV3 {
  if (session.mode !== 'trpg') return session;

  const cast = Array.isArray(session.cast) ? session.cast : [];
  if (cast.some((role) => role.kind === 'judge')) return session;

  const judgeName = session.config.trpg?.judgeName ?? '法官';
  const judgeRole: GroupChatRole = {
    id: JUDGE_ROLE_ID,
    characterCardId: '',
    characterCardName: '',
    displayName: judgeName,
    color: '',
    enabled: true,
    order: -1,
    params: {},
    stateDefs: [],
    memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
    knowledgeBaseIds: [],
    kind: 'judge',
  };

  const trpg = session.config.trpg ?? createDefaultTrpgConfigV3(judgeName);

  return {
    ...session,
    cast: [...cast, judgeRole],
    config: {
      ...session.config,
      trpg: { ...trpg, judgeRoleId: JUDGE_ROLE_ID },
    },
  };
}

/**
 * 创建 ChatMode 运行时。
 *
 * 依赖缺省值全部为真实适配器；显式传 `null` 表示「禁用该能力」（例如单测不需要状态落库）。
 */
export function createChatModeRuntime(options: ChatModeRuntimeOptions): ChatModeRuntime {
  const initialSession = ensureJudgeSeat(options.session);
  const sessionId = initialSession.id;
  const now = options.now ?? Date.now;
  const imagePolicy = options.imagePolicy ?? 'on_scene_change';

  // ==================== 依赖（构造期不触达 window） ====================
  const llm = options.llm ?? createElectronLlmPort();
  const lore = options.lore !== undefined ? options.lore : new LoreAdapter();
  const memory = options.memory !== undefined ? options.memory : new MemoryAdapter();
  const state = options.state !== undefined ? options.state : new CharacterAdapter();
  const image = options.image !== undefined ? options.image : new ImageAdapter();
  const storage = options.storage !== undefined ? options.storage : new StorageAdapter();

  /** 会话级状态隔离：每个角色一份独立状态文件。 */
  const chatIdOf = (roleId: string): string => `${sessionId}:${roleId}`;

  // ==================== 内部可变状态 ====================
  let controller: WorkspaceController | undefined;
  let disposed = false;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingSession: ChatSessionV3 | undefined;
  /** 是否有一次写盘在途（避免并发重复提交同一快照） */
  let saveInFlight = false;
  /** 当前 pending-write 已重试次数 */
  let retryCount = 0;
  /** 上一轮场景文本（`on_scene_change` 判定基准；首次为 undefined，不出图） */
  let previousSceneText: string | undefined;

  /**
   * 立即落盘待保存会话。
   *
   * 失败时保留 `pendingSession` 并按 1s / 2s / 4s 退避重试（最多 3 次）；
   * `dispose()` 前会再尝试一次，但不再排期新的重试。
   */
  function flushSave(): void {
    if (!storage || saveInFlight) return;
    const target = pendingSession;
    if (!target) return;

    saveInFlight = true;
    void storage
      .save(target)
      .then(() => {
        saveInFlight = false;
        const retried = retryCount > 0;
        if (pendingSession === target) pendingSession = undefined;
        retryCount = 0;
        if (retried) console.info('[ChatMode][storage] pending-write 重试成功');

        // 写盘期间又有更新的快照：继续按去抖保存
        if (pendingSession && pendingSession !== target) scheduleSave(pendingSession);
      })
      .catch((error) => {
        saveInFlight = false;
        if (disposed) return;

        if (retryCount >= PENDING_WRITE_RETRY_DELAYS.length) {
          console.warn('[ChatMode][storage] pending-write 重试耗尽，放弃本次保存:', error);
          if (pendingSession === target) pendingSession = undefined;
          return;
        }

        retryCount += 1;
        console.warn(
          `[ChatMode][storage] 写入失败，进入 pending-write（第 ${retryCount} 次重试）`,
          error,
        );
        if (retryTimer !== undefined) clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          retryTimer = undefined;
          flushSave();
        }, PENDING_WRITE_RETRY_DELAYS[retryCount - 1]);
      });
  }

  /** 800ms 去抖保存；`autoSave === false` 或已释放时不再排期。 */
  function scheduleSave(next: ChatSessionV3): void {
    if (disposed || options.autoSave === false || !storage) return;

    pendingSession = next;
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      flushSave();
    }, SAVE_DEBOUNCE_MS);
  }

  /** 读取全部非法官角色的状态值（键为 roleId）。 */
  async function loadRoleStates(): Promise<Record<string, Record<string, number>>> {
    if (!state) return {};
    const current = orchestrator.getSession();
    const chatIds: Record<string, string> = {};
    for (const role of current.cast ?? []) {
      if (role.kind === 'judge') continue;
      chatIds[role.id] = chatIdOf(role.id);
    }
    return state.readMany(chatIds);
  }

  /** 生成场景图：取最后一条公开旁白作为 prompt，成功后回写控制器配图缓存。 */
  async function generateSceneImage(): Promise<{
    success: boolean;
    error?: string;
    messageId?: string;
  }> {
    const message = findLastPublicNarration(orchestrator.getSession());
    if (!message) {
      return { success: false, error: '没有可生成场景图的公开旁白' };
    }
    if (!image) {
      return { success: false, error: '图像能力未接线', messageId: message.id };
    }

    try {
      const result = await image.generate({
        prompt: message.content,
        width: SCENE_IMAGE_WIDTH,
        height: SCENE_IMAGE_HEIGHT,
      });

      if (result?.error || !result?.dataUrl) {
        const error = result?.error || '图像生成失败';
        console.warn('[ChatMode][image] 场景图生成失败:', error);
        return { success: false, error, messageId: message.id };
      }

      controller?.setImages({ [message.id]: result.dataUrl });
      return { success: true, messageId: message.id };
    } catch (error) {
      console.warn('[ChatMode][image] 场景图生成失败:', error);
      return { success: false, error: toMessage(error), messageId: message.id };
    }
  }

  /** 按策略判定是否出图（fire-and-forget，绝不阻塞发布）。 */
  function maybeTriggerImage(): void {
    if (!image) return;

    const sceneMessage = findLastPublicNarration(orchestrator.getSession());
    const sceneText = sceneMessage?.content ?? '';
    if (!sceneText) return;

    const triggered = shouldTriggerSceneImage({
      previousScene: previousSceneText,
      currentScene: sceneText,
      triggerPolicy: imagePolicy,
    });
    previousSceneText = sceneText;

    if (triggered) void generateSceneImage();
  }

  // ==================== 执行器 ====================
  const executor = new TrpgRoundExecutor({
    llm,
    lore,
    memory,
    state,
    chatIdOf,
    // [2026-11-10] 上下文预算以引擎真实窗口为准（读不到 → 不裁剪）
    engineLimits: loadActiveEngineLimits,
    onAuditEvent: (event) => {
      const item: AuditEventItem = {
        id: `${event.type}:${event.at}:${event.messageId ?? ''}`,
        type: event.type,
        at: event.at,
        messageId: event.messageId,
        detail: event.detail,
      };
      controller?.appendAudit(item);
    },
    onEffects: (effects) => {
      if (!state) return;
      void state
        .apply({ effects, chatIdOf })
        .then(() => controller?.refreshIsolation())
        .catch((error) => console.warn('[ChatMode][state] 状态落库失败:', error));
    },
    onPromptBuilt: (roleId, promptText) => {
      controller?.setPromptTexts({ [roleId]: promptText });
    },
    onJudgePreview: (preview) => {
      controller?.setPreview(preview);
    },
  });

  // ==================== 编排器（回调内 controller 判空） ====================
  const orchestrator = new SessionOrchestrator({
    session: initialSession,
    executor,
    now,
    onSessionChange: (next) => {
      controller?.refreshIsolation();
      scheduleSave(next);
    },
    onEvent: (event) => {
      console.info(
        '[ChatMode][event]',
        event.type,
        event.roundIndex,
        event.phase,
        event.reason ?? '',
      );
      if (event.type === 'publish') void maybeTriggerImage();
    },
    onStateChange: () => controller?.refreshIsolation(),
  });

  // ==================== 控制器 ====================
  controller = createWorkspaceController({
    orchestrator,
    session: initialSession,
    loadRoleStates: state ? loadRoleStates : undefined,
    // [2026-11-10] 与执行器同一套预算解析（同一缓存 + 同一纯函数），保证
    // 「隔离检查器看到的提示词」与「真实发出的提示词」逐字相同。
    buildPromptText: ({ session, roleId, stateValues }) => {
      const limits = getCachedEngineLimits();
      const budgetTokens = resolveContextBudget({
        explicitTokens: session.config.trpg?.budget.roleContextTokens,
        engineContextWindow: limits?.contextWindow,
        maxOutputTokens: limits?.maxOutputTokens,
      });
      return buildRolePromptText({ session, roleId, stateValues, budgetTokens });
    },
  });
  const readyController = controller;
  readyController.init();

  /** 释放：flush 保存 → 释放控制器（内部释放编排器）→ 清空计时器；幂等。 */
  function dispose(): void {
    if (disposed) return;
    disposed = true;

    if (saveTimer !== undefined) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }

    // 释放前再尝试一次 pending 写盘；失败时因 disposed 不再排期重试
    flushSave();
    readyController.dispose();
  }

  return {
    controller: readyController,
    orchestrator,
    generateSceneImage,
    dispose,
  };
}
