import type {
  GroupChatImageAttachment,
  GroupChatMessage,
  GroupChatRole,
  GroupChatSession,
  GroupChatTrpgPhase,
} from '../../../../../shared/types/groupChat.types';
import { groupChatGlobalMemoryId, groupChatStateId } from '../../../../../shared/types/groupChat.types';
import type { StateUpdate } from '../../../../../shared/characterState/types';
import type { AIEngineConfig } from '../../../Common/ChatEngine/ChatEngine.types';
import { getDefaultEngineCapabilities } from '../../../Common/ChatEngine/ChatEngine.types';
import { buildStateBehaviorPrompt, buildStateUpdateInstruction } from '../../../Character/CharacterDialogueChat/dialogueRules';
import { useSettingStore } from '../../../../stores/settingStore';
import { GroupChatEngine } from '../engine/GroupChatEngine';
import { buildGroupStopSequences } from '../engine/groupPromptBuilder';
import { buildGroupImagePrompt } from '../engine/imageTrigger';
import type { GroupPromptMemoryInput } from '../engine/groupPromptBuilder';
import type { GroupChatEngineApi, GroupChatEngineDeps } from '../engine/groupChatEngine.types';
import { getVisibleMessages } from '../engine/roleVisibility';
import { useGroupChatSessionStore } from '../stores/useGroupChatSessionStore';

/**
 * 群聊引擎的运行时装配：把纯逻辑引擎与 Electron IPC / setting store 连接起来。
 *
 * Spec: add-group-chat-mode / Task 4
 *
 * 约束：
 * - 本文件是唯一允许群聊模块直接调用 `window.electronAPI` 的服务层（组件层不裸调 IPC）；
 * - 每轮 prepareTurn 都重新读取 store 快照，保证规则 / 参数 / 大纲变更在下一轮生效；
 * - 记忆 / 知识 / 状态更新失败只降级，不阻断对话。
 */

const STATE_MAX_DELTA = 5;

function activeEngine() {
  const setting = useSettingStore.getState().setting;
  const engines = setting?.aiEngines || [];
  if (engines.length === 0) return null;
  return engines.find((engine) => engine.id === setting?.activeEngineId) || engines[0];
}

/** 合并分角色参数与激活引擎基础字段（每轮重建，天然热更新） */
function buildRoleEngineConfig(role: GroupChatRole, session: GroupChatSession): AIEngineConfig {
  const engine = activeEngine();
  if (!engine) throw new Error('未配置 AI 引擎，请先在设置中启用一个模型');
  if (!engine.model_name) throw new Error('未配置 AI 模型名称');

  const params = role.params || {};
  const config: AIEngineConfig = {
    id: engine.id,
    name: engine.name,
    api_url: engine.api_url,
    api_key: engine.api_key,
    model_name: engine.model_name,
    api_mode: engine.api_mode as AIEngineConfig['api_mode'],
    api_key_transmission: engine.api_key_transmission,
    max_tokens: params.max_tokens ?? engine.max_tokens,
    temperature: params.temperature ?? engine.temperature,
    system_prompt: engine.system_prompt,
    capabilities: engine.capabilities || getDefaultEngineCapabilities(),
    enable_chain_of_thought: engine.enable_chain_of_thought,
    thinking_mode: engine.thinking_mode,
    use_function_calling: engine.use_function_calling,
    stopSequences: buildGroupStopSequences(session, role.id),
  };

  if (params.top_p !== undefined) config.top_p = params.top_p;
  if (params.top_k !== undefined) config.top_k = params.top_k;
  if (params.min_p !== undefined) config.min_p = params.min_p;
  if (params.frequency_penalty !== undefined) config.frequency_penalty = params.frequency_penalty;
  if (params.presence_penalty !== undefined) config.presence_penalty = params.presence_penalty;
  if (params.repetition_penalty !== undefined) config.repetition_penalty = params.repetition_penalty;
  if (params.dry_multiplier !== undefined) config.dry_multiplier = params.dry_multiplier;
  if (params.dry_base !== undefined) config.dry_base = params.dry_base;
  if (params.dry_allowed_length !== undefined) config.dry_allowed_length = params.dry_allowed_length;
  if (params.no_repeat_ngram_size !== undefined) config.no_repeat_ngram_size = params.no_repeat_ngram_size;

  return config;
}

function renderTableText(table: Record<string, unknown> | null | undefined): string {
  if (!table) return '';
  const blocks: string[] = [];
  for (const [sheet, rows] of Object.entries(table)) {
    if (!Array.isArray(rows) || rows.length === 0) continue;
    const lines = rows
      .slice(-20)
      .map((row) => {
        if (row && typeof row === 'object') {
          const values = Object.values(row as Record<string, unknown>).filter(
            (value) => value !== null && value !== undefined && String(value).trim() !== ''
          );
          return values.map((value) => String(value)).join(' | ');
        }
        return String(row);
      })
      .filter(Boolean);
    if (lines.length === 0) continue;
    blocks.push(`【${sheet}】\n${lines.join('\n')}`);
  }
  return blocks.join('\n\n');
}

async function collectMemory(role: GroupChatRole, session: GroupChatSession): Promise<GroupPromptMemoryInput | undefined> {
  const memory: GroupPromptMemoryInput = {};
  const memoryChatId =
    role.memory?.enabled && role.memory.templateId
      ? groupChatStateId(session.id, role.id)
      : session.config.memory?.enabled && session.config.memory.templateId
        ? groupChatGlobalMemoryId(session.id)
        : null;

  if (memoryChatId) {
    try {
      const table = await window.electronAPI.memory.readTableFile(memoryChatId);
      memory.tableText = renderTableText(table);
    } catch (error) {
      console.warn('[group-chat] 读取记忆表格失败:', error);
    }
  }

  const scopeIds = [...session.config.globalKnowledgeBaseIds, ...role.knowledgeBaseIds].filter(Boolean);
  if (scopeIds.length > 0) {
    try {
      // 只能用该角色可见的消息做检索上下文，避免把他人私密/定向内容带进知识检索
      const visibleMessages = getVisibleMessages(session, role.id);
      const conversation = visibleMessages
        .filter((message) => message.status !== 'sending' && message.content.trim())
        .slice(-8)
        .map((message) => ({
          role: message.role === 'user' ? 'user' : 'assistant',
          content: `${message.speakerName}: ${message.content}`,
        }));
      const result = await window.electronAPI.context.retrieveWithKeywords(
        conversation,
        { scopeIds, sources: ['knowledge'], topK: 5 },
        true,
        6
      );
      if (result.success && Array.isArray(result.items)) {
        memory.knowledgeItems = result.items.map((item) => ({
          title: (item.metadata?.title as string) || item.source,
          content: item.content,
        }));
      }
    } catch (error) {
      console.warn('[group-chat] 知识库检索失败:', error);
    }
  }

  return memory.tableText || memory.knowledgeItems?.length ? memory : undefined;
}

async function buildStateBehavior(role: GroupChatRole, session: GroupChatSession): Promise<string> {
  if (!role.stateDefs || role.stateDefs.length === 0) return '';
  try {
    const chatId = groupChatStateId(session.id, role.id);
    const runtime = await window.electronAPI.characterState.load(chatId, role.stateDefs);
    return [buildStateBehaviorPrompt(runtime, role.stateDefs), buildStateUpdateInstruction(STATE_MAX_DELTA, role.stateDefs)]
      .filter(Boolean)
      .join('\n');
  } catch (error) {
    console.warn('[group-chat] 读取角色状态失败:', error);
    return '';
  }
}

const PNG_DATA_URI_PREFIX = 'data:image/png;base64,';

function toDataUrl(imageBase64: string): string {
  return imageBase64.startsWith('data:image/') ? imageBase64 : `${PNG_DATA_URI_PREFIX}${imageBase64}`;
}

async function generateImageForMessage(
  role: GroupChatRole,
  session: GroupChatSession,
  message: GroupChatMessage
): Promise<GroupChatImageAttachment | null> {
  const setting = useSettingStore.getState().setting;
  const sdConfig = setting?.sdWebui;
  const endpoint = sdConfig?.endpoint || 'http://localhost:7860';
  const { prompt, negativePrompt, width, height } = buildGroupImagePrompt({ role, message, config: session.config });

  const result = await window.electronAPI.sd.generateTxt2Img({
    endpoint,
    prompt,
    negativePrompt,
    options: {
      width,
      height,
      steps: sdConfig?.steps ?? 28,
      cfgScale: sdConfig?.cfgScale ?? 7,
      sampler: sdConfig?.sampler,
      scheduler: sdConfig?.scheduler,
      model: sdConfig?.model || undefined,
      modelType: sdConfig?.modelType,
      sourceContext: { source: 'group-chat' },
    },
  });

  if (!result?.success || !result.imageBase64) return null;

  return {
    dataUrl: toDataUrl(result.imageBase64),
    prompt,
    negativePrompt,
    width,
    height,
    status: 'idle',
    createdAt: Date.now(),
  };
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;

/** 引擎高频调用 persist，这里统一 600ms 防抖落盘 */
function schedulePersist(): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void useGroupChatSessionStore.getState().saveNow();
  }, 600);
}

export interface GroupChatWiringOptions {
  onError?: (message: string) => void;
  onOutlineProgress?: (doneNodeIds: string[], exhausted: boolean) => void;
  onPhaseChange?: (phase: GroupChatTrpgPhase, roundIndex: number) => void;
}

function createBaseDeps(): GroupChatEngineDeps {
  return {
    getSession: () => {
      const session = useGroupChatSessionStore.getState().current;
      if (!session) throw new Error('群聊会话未加载');
      return session;
    },
    updateSession: (updater) => {
      useGroupChatSessionStore.getState().patchSession(updater);
    },
    prepareTurn: async (role, session) => {
      const [memory, stateBehavior] = await Promise.all([
        collectMemory(role, session),
        buildStateBehavior(role, session),
      ]);
      return {
        engineConfig: buildRoleEngineConfig(role, session),
        memory,
        stateBehavior,
      };
    },
    applyStateUpdates: async (role, session, deltas: StateUpdate[]) => {
      await window.electronAPI.characterState.update(
        groupChatStateId(session.id, role.id),
        role.stateDefs,
        deltas,
        STATE_MAX_DELTA
      );
    },
    requestDirectSpeaker: async (session, lastSpeakerId) => {
      const participants = session.cast
        .filter((role) => role.enabled && role.kind !== 'judge')
        .map((role) => ({
          id: role.id,
          name: role.displayName || role.characterCardName,
          persona: [role.personality, role.characterCardContent].filter(Boolean).join(' ').slice(0, 300),
        }));
      const result = await window.electronAPI.groupChat.directSpeaker({
        participants,
        recentMessages: session.messages
          .filter((message) => !message.visibility || message.visibility === 'public')
          .slice(-8)
          .map((message) => ({
            speakerName: message.speakerName,
            content: message.content.slice(0, 200),
          })),
        lastSpeakerId,
        scene: session.config.rules.scene,
        outlineHint: session.outline.enabled
          ? session.outline.nodes.find((node) => node.status === 'active' || node.status === 'pending')?.goal
          : undefined,
      });
      return result.success && result.speakerId ? result.speakerId : null;
    },
    generateImage: generateImageForMessage,
    persist: schedulePersist,
  };
}

/**
 * 创建绑定当前会话的引擎实例。
 * 组件在会话切换 / 模式切换 / 卸载时负责 dispose()。
 */
export function createGroupChatEngine(options: GroupChatWiringOptions = {}): GroupChatEngineApi {
  const deps = createBaseDeps();
  const callbacks = {
    onStream: (messageId: string, content: string, reasoning?: string) => {
      useGroupChatSessionStore.getState().updateMessageContent(messageId, content, reasoning);
    },
    onError: options.onError,
    onOutlineProgress: options.onOutlineProgress,
    onPhaseChange: options.onPhaseChange,
  };

  return new GroupChatEngine(deps, callbacks);
}
