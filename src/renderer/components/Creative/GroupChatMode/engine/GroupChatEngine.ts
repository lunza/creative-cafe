import type {
  GroupChatImageAttachment,
  GroupChatMessage,
  GroupChatRole,
  GroupChatSession,
} from '../../../../../shared/types/groupChat.types';
import { resolveGroupChatMemoryId } from '../../../../../shared/types/groupChat.types';
import { buildMemoryWriteInstruction } from '../../../../../shared/utils/narrativeMemoryProtocol';
import type { ChatMessage } from '../../../Character/CharacterDialogueChat/CharacterDialogueChat.types';
import type {
  GroupChatEngineCallbacks,
  GroupChatEngineDeps,
  GroupChatEngineState,
  GroupChatPreparedTurn,
} from './groupChatEngine.types';
import type { GroupTurnRunner } from './GroupChatTurnRunner';
import { ChatEngineTurnRunner } from './GroupChatTurnRunner';
import { extractOutlineProgress, buildGroupSystemPrompt } from './groupPromptBuilder';
import { advanceOutline, getActiveOutlineNode } from './outlineDirector';
import { selectNextSpeaker } from './speakerSelector';
import { shouldGenerateImage } from './imageTrigger';
import { buildRoleVisibleSession } from './roleVisibility';
import { parseStateUpdateTag } from '../../../../../shared/characterState/stateTagParser';
import type { StateUpdate } from '../../../../../shared/characterState/types';

type TurnOutcome = 'ok' | 'failed' | 'cancelled' | 'skipped';

/**
 * 群聊引擎：多角色自主轮次编排。
 *
 * Spec: add-group-chat-mode / Task 3.2 / 3.3
 *
 * 设计要点：
 * - 单轮串行：busy 守卫 + 单 runner，保证同一会话同时最多 1 个在途请求；
 * - 代次守卫：epoch 每次开轮 +1，用户介入/停止也会 +1，迟到回调一律丢弃；
 * - 配置热更新：每轮重新 getSession()，规则/参数/大纲开关在下一轮即时生效；
 * - 有界循环：burst 轮次预算 + 连续失败阈值，避免无限自转；
 * - 失败降级：单角色失败仅标记消息，按策略继续下一位。
 */
export class GroupChatEngine {
  private readonly deps: GroupChatEngineDeps;
  private readonly callbacks: GroupChatEngineCallbacks;
  private readonly runnerFactory: () => GroupTurnRunner;

  private phase: GroupChatEngineState['phase'] = 'idle';
  private autoRunning = false;
  private pauseRequested = false;
  private busy = false;
  private disposed = false;
  private epoch = 0;
  private burstTurns = 0;
  private consecutiveFailures = 0;
  private activeSpeakerId?: string;
  private runner: GroupTurnRunner | null = null;
  private pendingImages = new Set<Promise<void>>();
  private idCounter = 0;

  constructor(
    deps: GroupChatEngineDeps,
    callbacks: GroupChatEngineCallbacks = {},
    runnerFactory: () => GroupTurnRunner = () => new ChatEngineTurnRunner()
  ) {
    this.deps = deps;
    this.callbacks = callbacks;
    this.runnerFactory = runnerFactory;
  }

  getState(): GroupChatEngineState {
    const session = this.deps.getSession();
    return {
      phase: this.phase,
      activeSpeakerId: this.activeSpeakerId,
      burstTurnCount: this.burstTurns,
      turnCount: session.runtime.turnCount,
      consecutiveFailures: this.consecutiveFailures,
    };
  }

  /** 启动自动调度；resolve 时表示本轮 burst 已结束（暂停 / 预算耗尽 / 停止 / 错误） */
  async startAuto(): Promise<void> {
    if (this.disposed || this.busy || this.autoRunning) return;
    this.autoRunning = true;
    this.pauseRequested = false;
    this.burstTurns = 0;
    this.consecutiveFailures = 0;
    this.setStatus('running');
    await this.loop();
  }

  /** 单步生成一条 AI 消息 */
  async step(): Promise<boolean> {
    if (this.disposed || this.busy) return false;
    this.autoRunning = false;
    this.phase = 'running';
    this.setStatus('running', undefined);
    const session = this.deps.getSession();
    const role = await this.pickSpeaker(session);
    if (!role) {
      this.setStatus('idle');
      return false;
    }
    const outcome = await this.runTurn(role);
    if (outcome === 'ok') {
      this.consecutiveFailures = 0;
    } else if (outcome === 'failed') {
      this.consecutiveFailures += 1;
    }
    if (this.phase === 'running') {
      this.setStatus('idle');
    }
    return outcome === 'ok';
  }

  /** 暂停：当前轮结束后不再调度下一位 */
  pause(): void {
    if (this.disposed) return;
    this.autoRunning = false;
    this.pauseRequested = true;
    if (!this.busy) {
      this.setStatus('paused');
    }
  }

  /** 继续自动调度 */
  async resume(): Promise<void> {
    if (this.disposed || this.busy) return;
    this.autoRunning = true;
    this.pauseRequested = false;
    this.burstTurns = 0;
    this.setStatus('running');
    await this.loop();
  }

  /** 停止：立即中止在途请求，且不再追加消息 */
  stop(): void {
    this.autoRunning = false;
    this.pauseRequested = false;
    this.epoch += 1;
    this.activeSpeakerId = undefined;
    try {
      this.runner?.cancel();
    } catch (error) {
      console.warn('[group-chat] 停止时取消请求失败:', error);
    }
    this.runner = null;
    if (!this.disposed) {
      this.setStatus('idle');
    }
  }

  /**
   * 用户介入：立即追加用户消息；若正在生成，中止当前请求。
   * 之前处于自动运行时，按 autoResumeAfterUserInterject 决定是否继续。
   */
  async userInterject(content: string): Promise<GroupChatMessage | null> {
    const text = content.trim();
    if (!text || this.disposed) return null;

    const wasRunning = this.autoRunning;
    const session = this.deps.getSession();
    const message = this.createMessage({
      role: 'user',
      speakerId: 'user',
      speakerName: session.config.userName || 'User',
      content: text,
      status: 'sent',
    });

    this.deps.updateSession((current) => ({
      ...current,
      messages: [...current.messages, message],
      updatedAt: this.now(),
    }));
    this.callbacks.onMessage?.(message);
    this.deps.persist?.();

    if (this.busy) {
      this.epoch += 1;
      try {
        this.runner?.cancel();
      } catch (error) {
        console.warn('[group-chat] 用户介入时取消请求失败:', error);
      }
    }

    if (!wasRunning) {
      if (this.phase === 'running') this.setStatus('idle');
      return message;
    }

    if (!session.config.turnPolicy.autoResumeAfterUserInterject) {
      this.autoRunning = false;
      this.setStatus('paused');
    }
    return message;
  }

  /** 手动为某条消息生成图片（气泡按钮） */
  async generateImageForMessage(messageId: string, roleId: string): Promise<void> {
    const session = this.deps.getSession();
    const role = session.cast.find((item) => item.id === roleId);
    const message = session.messages.find((item) => item.id === messageId);
    if (!role || !message || !this.deps.generateImage) return;
    await this.runImage(role, message);
  }

  /** 测试辅助：等待所有异步图片任务结束 */
  async flushPendingImages(): Promise<void> {
    await Promise.allSettled([...this.pendingImages]);
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
  }

  // ==================== 内部循环 ====================

  private async loop(): Promise<void> {
    while (this.autoRunning && !this.disposed) {
      const session = this.deps.getSession();
      const policy = session.config.turnPolicy;

      if (this.pauseRequested) {
        this.autoRunning = false;
        this.pauseRequested = false;
        this.setStatus('paused');
        return;
      }

      if (this.burstTurns >= Math.max(1, policy.maxTurnsPerBurst)) {
        this.autoRunning = false;
        this.setStatus('paused');
        this.emitError(`已达到单次连续 ${policy.maxTurnsPerBurst} 轮上限，已自动暂停`);
        return;
      }

      const role = await this.pickSpeaker(session);
      if (!role) {
        this.autoRunning = false;
        this.setStatus('idle');
        return;
      }

      const outcome = await this.runTurn(role);
      if (outcome === 'cancelled') {
        // 用户介入 / 停止 / 暂停导致的中止：已由对应方法决定后续状态
        if (!this.autoRunning || this.pauseRequested) {
          this.pauseRequested = false;
          return;
        }
        continue;
      }

      if (outcome === 'failed') {
        this.consecutiveFailures += 1;
        if (this.consecutiveFailures >= Math.max(1, policy.failureLimit)) {
          this.autoRunning = false;
          this.setStatus('error');
          this.emitError('连续多轮生成失败，已自动暂停');
          return;
        }
      } else if (outcome === 'ok') {
        this.consecutiveFailures = 0;
      }

      this.burstTurns += 1;

      if (this.pauseRequested) {
        this.pauseRequested = false;
        this.autoRunning = false;
        this.setStatus('paused');
        return;
      }
    }
  }

  private async pickSpeaker(session: GroupChatSession): Promise<GroupChatRole | null> {
    if (session.cast.filter((role) => role.enabled).length === 0) return null;

    const policy = session.config.turnPolicy;
    const activeNode = getActiveOutlineNode(session.outline);

    if (policy.speakerStrategy === 'ai-director' && this.deps.requestDirectSpeaker) {
      try {
        const directedId = await this.deps.requestDirectSpeaker(session, session.runtime.lastSpeakerId);
        if (directedId) {
          const directed = session.cast.find((role) => role.id === directedId && role.enabled);
          if (directed) return directed;
        }
      } catch (error) {
        console.warn('[group-chat] AI 导演选人失败，降级启发式:', error);
      }
    }

    const selection = selectNextSpeaker({
      roles: session.cast,
      messages: session.messages,
      lastSpeakerId: session.runtime.lastSpeakerId,
      outlineNode: activeNode,
      avoidSameSpeakerTwice: policy.avoidSameSpeakerTwice,
      userName: session.config.userName,
    });
    return session.cast.find((role) => role.id === selection?.roleId) || null;
  }

  private async runTurn(role: GroupChatRole): Promise<TurnOutcome> {
    if (this.busy || this.disposed) return 'skipped';
    this.busy = true;
    const turnEpoch = (this.epoch += 1);
    const activeNode = getActiveOutlineNode(this.deps.getSession().outline);
    this.activeSpeakerId = role.id;

    const sessionBefore = this.deps.getSession();
    const message = this.createMessage({
      role: 'assistant',
      speakerId: role.id,
      speakerName: role.displayName || role.characterCardName,
      content: '',
      status: 'sending',
      outlineNodeId: activeNode?.id,
    });

    this.deps.updateSession((session) => ({
      ...session,
      messages: [...session.messages, message],
      runtime: {
        ...session.runtime,
        status: 'running',
        activeSpeakerId: role.id,
        lastSpeakerId: session.runtime.lastSpeakerId,
      },
      updatedAt: this.now(),
    }));
    this.callbacks.onMessage?.(message);
    this.callbacks.onStatus?.('running', role.id);

    let prepared: GroupChatPreparedTurn;
    try {
      prepared = await this.deps.prepareTurn(role, sessionBefore, activeNode?.id);
    } catch (error) {
      this.busy = false;
      this.activeSpeakerId = undefined;
      this.markMessageError(message.id, '', String(error));
      this.callbacks.onError?.(`准备 ${role.displayName} 的上下文失败: ${String(error)}`);
      return 'failed';
    }

    // 即使已切回自由模式，历史中的私密/定向消息也不能进入他人提示词：
    // 统一先裁剪为「该角色可见」的切片（全公开消息时与裁剪前完全等价）。
    const visibleSession = buildRoleVisibleSession(sessionBefore, role.id);
    const memoryChatId = resolveGroupChatMemoryId(role, sessionBefore);
    const memoryTurn = sessionBefore.messages.filter((m) => m.status === 'sent').length + 1;
    let systemPrompt =
      prepared.systemPrompt ||
      buildGroupSystemPrompt({
        role,
        session: visibleSession,
        activeNode,
        stateBehavior: prepared.stateBehavior,
        memory: prepared.memory,
      });
    if (memoryChatId) {
      systemPrompt += '\n\n' + buildMemoryWriteInstruction('lite');
    }

    const history = buildGroupHistoryMessages(visibleSession);
    const runner = this.runnerFactory();
    this.runner = runner;

    let streamed = '';
    let streamedReasoning = '';

    try {
      const result = await runner.run(
        { messages: history, systemPrompt, engineConfig: prepared.engineConfig },
        {
          onToken: (chunk) => {
            if (turnEpoch !== this.epoch) return;
            streamed += chunk;
            this.callbacks.onStream?.(message.id, streamed, streamedReasoning || undefined);
          },
          onReasoning: (chunk) => {
            if (turnEpoch !== this.epoch) return;
            streamedReasoning += chunk;
            this.callbacks.onStream?.(message.id, streamed, streamedReasoning || undefined);
          },
        }
      );

      if (turnEpoch !== this.epoch || this.disposed) {
        this.markMessageInterrupted(message.id, streamed);
        return 'cancelled';
      }

      const { text, doneNodeIds } = extractOutlineProgress(result.content || streamed);
      // 剥离状态标签：标签内容只用于状态落库，不进入 UI / 历史上下文
      const stateParsed = parseStateUpdateTag(text);
      // 剥离叙事记忆写入标签：载荷仅用于落库，不进入 UI / 历史上下文
      const memoryMatch = stateParsed.cleanedContent.match(/<memoryEdit[^>]*>([\s\S]*?)<\/memoryEdit>/i);
      const contentWithoutMemory = stateParsed.cleanedContent
        .replace(/<memoryEdit[^>]*>[\s\S]*?<\/memoryEdit>/gi, '')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/\s+$/g, '')
        .trim();
      const finalContent = contentWithoutMemory || '（本轮没有生成内容）';
      const finalReasoning = result.reasoning || streamedReasoning || undefined;

      if (memoryChatId) {
        let payload = memoryMatch?.[1];
        if (!payload) {
          // 兜底：模型未按协议输出时用正文前 80 字记一条低优先级事件（重要性 0，优先被摘要）
          const plain = contentWithoutMemory
            .replace(/\s+/g, ' ')
            .replace(/^[*"'“「]+|[*"'”」]+$/g, '')
            .trim();
          if (plain.length >= 10) {
            payload = JSON.stringify({ events: [{ summary: `本轮：${plain.slice(0, 80)}`, importance: 0 }] });
          }
        }
        if (payload && this.deps.ingestMemory) {
          void Promise.resolve(this.deps.ingestMemory(memoryChatId, memoryTurn, payload, 'lite')).catch((err) => {
            console.warn('[group-chat] 写入群聊叙事记忆失败:', err);
          });
        }
      }

      this.finalizeMessage(message.id, {
        content: finalContent,
        reasoning: finalReasoning,
        status: 'sent',
      });

      this.afterTurnSuccess(role, message.id, doneNodeIds, stateParsed.deltas);

      return 'ok';
    } catch (error) {
      if (turnEpoch !== this.epoch || this.disposed) {
        this.markMessageInterrupted(message.id, streamed);
        return 'cancelled';
      }
      this.markMessageError(message.id, streamed, String(error));
      this.callbacks.onError?.(`${role.displayName} 生成失败: ${String(error)}`);
      return 'failed';
    } finally {
      this.busy = false;
      this.activeSpeakerId = undefined;
      if (this.runner === runner) this.runner = null;
      this.deps.persist?.();
    }
  }

  private afterTurnSuccess(
    role: GroupChatRole,
    messageId: string,
    doneNodeIds: string[],
    stateDeltas: StateUpdate[]
  ): void {
    const session = this.deps.getSession();

    // 1) 运行时计数
    this.deps.updateSession((current) => ({
      ...current,
      runtime: {
        ...current.runtime,
        turnCount: current.runtime.turnCount + 1,
        lastSpeakerId: role.id,
        activeSpeakerId: undefined,
        consecutiveFailures: 0,
        status: this.autoRunning ? 'running' : this.phase === 'running' ? 'idle' : 'paused',
      },
      updatedAt: this.now(),
    }));

    // 2) 角色状态更新（失败忽略，不阻断对话）
    if (this.deps.applyStateUpdates && stateDeltas.length > 0) {
      Promise.resolve(this.deps.applyStateUpdates(role, session, stateDeltas)).catch((error) => {
        console.warn('[group-chat] 角色状态更新失败:', error);
      });
    }

    // 3) 大纲推进
    if (doneNodeIds.length > 0) {
      const { outline, exhausted } = advanceOutline(session.outline, doneNodeIds, this.now());
      this.deps.updateSession((current) => ({ ...current, outline }));
      this.callbacks.onOutlineProgress?.(doneNodeIds, exhausted);
      if (exhausted) {
        this.autoRunning = false;
        this.setStatus('paused');
        this.emitError('大纲节点已全部完成，群聊已自动暂停');
      }
    }

    // 4) 图片生成（异步，不阻塞下一轮）
    const currentSession = this.deps.getSession();
    const currentMessage = currentSession.messages.find((item) => item.id === messageId);
    if (currentMessage) {
      const decision = shouldGenerateImage({
        config: currentSession.config.image,
        turnCount: currentSession.runtime.turnCount,
        message: currentMessage,
      });
      if (decision.generate) {
        const task = this.runImage(role, currentMessage);
        this.pendingImages.add(task);
        void task.finally(() => this.pendingImages.delete(task));
      }
    }
  }

  private async runImage(role: GroupChatRole, message: GroupChatMessage): Promise<void> {
    if (!this.deps.generateImage) return;
    const generating: GroupChatImageAttachment = {
      status: 'generating',
      prompt: '',
      width: this.deps.getSession().config.image.width,
      height: this.deps.getSession().config.image.height,
      createdAt: this.now(),
    };
    this.patchMessage(message.id, { image: generating });

    try {
      const attachment = await this.deps.generateImage(role, this.deps.getSession(), message);
      if (!attachment) {
        this.patchMessage(message.id, {
          image: { ...generating, status: 'error', errorMessage: '图片生成失败' },
        });
        return;
      }
      this.patchMessage(message.id, { image: attachment });
    } catch (error) {
      this.patchMessage(message.id, {
        image: { ...generating, status: 'error', errorMessage: String(error) },
      });
    }
  }

  // ==================== 会话更新辅助 ====================

  private finalizeMessage(
    messageId: string,
    patch: Partial<Pick<GroupChatMessage, 'content' | 'reasoning' | 'status'>>
  ): void {
    this.patchMessage(messageId, patch);
  }

  private patchMessage(messageId: string, patch: Partial<GroupChatMessage>): void {
    let updated: GroupChatMessage | undefined;
    this.deps.updateSession((session) => ({
      ...session,
      messages: session.messages.map((message) => {
        if (message.id !== messageId) return message;
        updated = { ...message, ...patch };
        return updated;
      }),
      updatedAt: this.now(),
    }));
    if (updated) this.callbacks.onMessageUpdated?.(updated);
  }

  private markMessageInterrupted(messageId: string, partial: string): void {
    this.patchMessage(messageId, {
      content: partial.trim(),
      status: 'interrupted',
    });
  }

  private markMessageError(messageId: string, partial: string, errorMessage: string): void {
    this.patchMessage(messageId, {
      content: partial.trim() || `（生成失败：${errorMessage}）`,
      status: 'error',
    });
  }

  private setStatus(status: GroupChatSession['runtime']['status'], activeSpeakerId?: string): void {
    this.phase = status;
    this.deps.updateSession((session) => ({
      ...session,
      runtime: {
        ...session.runtime,
        status,
        activeSpeakerId,
      },
      updatedAt: this.now(),
    }));
    this.callbacks.onStatus?.(status, activeSpeakerId);
    this.deps.persist?.();
  }

  private emitError(message: string): void {
    this.callbacks.onError?.(message);
  }

  private createMessage(
    input: Pick<GroupChatMessage, 'role' | 'speakerId' | 'speakerName' | 'content' | 'status'> &
      Partial<Pick<GroupChatMessage, 'outlineNodeId'>>
  ): GroupChatMessage {
    return {
      id: this.deps.createId?.() || `gc-msg-${this.now()}-${(this.idCounter += 1)}`,
      role: input.role,
      speakerId: input.speakerId,
      speakerName: input.speakerName,
      content: input.content,
      timestamp: this.now(),
      status: input.status,
      outlineNodeId: input.outlineNodeId,
    };
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}

/**
 * 把群聊消息转换为 ChatEngine 历史：AI 消息带「发言人：」前缀，避免多角色语境丢失。
 */
export function buildGroupHistoryMessages(
  session: GroupChatSession,
  limit = 30
): ChatMessage[] {
  return session.messages
    .filter((message) => message.status !== 'sending' && message.status !== 'error')
    .slice(-limit)
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .map((message) => ({
      id: message.id,
      role: message.role,
      content:
        message.role === 'assistant' && message.speakerName
          ? `${message.speakerName}：${message.content}`
          : message.content,
      timestamp: message.timestamp,
      speakerName: message.speakerName,
    }));
}
