// 用户回复生成 + 用户输入润色（从 CharacterDialogueChat.hooks.ts 抽出）
// 两功能自成一对：单轮确定性任务，复用同一套引擎调用 / 参数注入 / 流式累积模式。

import { useCallback } from 'react';
import type { MutableRefObject } from 'react';
import { message } from 'antd';
import { useSettingStore } from '../../../../stores/settingStore';
import type { CharacterInfo, ChatMessage, UserPersona, EffectiveAIParams } from '../CharacterDialogueChat.types';
import { deriveThinkTagMode } from '../CharacterDialogueChat.types';
import { ChatEngineFactory } from '../../../Common/ChatEngine/ChatEngine.factory';
import type { AIEngineConfig, AIResponse } from '../../../Common/ChatEngine/ChatEngine.types';
import { buildChatEngineConfig } from './chatEngineConfig';
import {
  buildUserReplySystemPrompt,
  buildStopSequencesForUserReply,
  buildPolishInputSystemPrompt,
} from '../PromptBuilder';
import { TokenCounter, ContextTruncator } from '../TokenManagement';
import type { TruncationConfig } from '../TokenManagement/types';
import { buildForbiddenWordsPrompt } from '../forbiddenWordsPrompt';
import {
  checkCompliance,
  replaceForbiddenWords,
  resolveEnforcement,
  resolveReplacementText,
} from '../utils/complianceChecker';
import type { ForbiddenWordsConfig } from '@shared/types/forbiddenWords';
import { stripThinkingTags } from '../utils/messageProcessor';

export interface ReplyAssistParams {
  characterInfo: CharacterInfo;
  characterConfig: any;
  state: { isStreaming: boolean; messages: ChatMessage[] };
  selectedPersona: UserPersona | null;
  isGeneratingUserReply: boolean;
  getActiveEngineConfig: () => AIEngineConfig | null;
  getEffectiveParams: () => EffectiveAIParams;
  addLog: (message: string, type?: 'error' | 'warn' | 'info' | 'debug') => void;
  messagesRef: MutableRefObject<ChatMessage[]>;
  generatedReplyAccumulatedRef: MutableRefObject<string>;
  isGeneratingUserReplyRef: MutableRefObject<boolean>;
  isGeneratingUserReplyAbortRef: MutableRefObject<boolean>;
  polishedAccumulatedRef: MutableRefObject<string>;
  isPolishingInputRef: MutableRefObject<boolean>;
  isPolishingInputAbortRef: MutableRefObject<boolean>;
  setIsGeneratingUserReply: (value: boolean) => void;
  setIsPolishingInput: (value: boolean) => void;
}

export function useReplyAssist(params: ReplyAssistParams) {
  const {
    characterInfo,
    characterConfig,
    state,
    selectedPersona,
    isGeneratingUserReply,
    getActiveEngineConfig,
    getEffectiveParams,
    addLog,
    messagesRef,
    generatedReplyAccumulatedRef,
    isGeneratingUserReplyRef,
    isGeneratingUserReplyAbortRef,
    polishedAccumulatedRef,
    isPolishingInputRef,
    isPolishingInputAbortRef,
    setIsGeneratingUserReply,
    setIsPolishingInput,
  } = params;

  /**
   * 生成用户回复（Spec: add-ai-user-reply-button / Task 2）
   *
   * 以当前用户人设为基准，调用 AI 模型生成下一句用户侧对话内容。
   * 复用 requestAIResponse 的引擎调用与参数注入模式，但：
   *   - 系统提示改用 buildUserReplySystemPrompt（指示 AI 仅生成用户回复）
   *   - 停止序列改用 buildStopSequencesForUserReply（角色名变体，防止越权生成角色回复）
   *   - 不向 state.messages 添加 placeholder 消息（生成内容仅填入输入框）
   *   - 流式累积到 generatedReplyAccumulatedRef，完成后通过 Promise resolve 返回
   *
   * @returns 生成的用户回复文本；前置校验失败时返回空串
   */
  const generateUserReply = useCallback(async (userInstruction?: string): Promise<string> => {
    // 前置校验：未选择用户人设
    if (!selectedPersona) {
      message.warning('请先在右侧面板选择用户人设');
      return '';
    }
    // 避免并发：流式生成中 / 已在生成用户回复中
    if (state.isStreaming || isGeneratingUserReplyRef.current) {
      return '';
    }

    const activeEngine = getActiveEngineConfig();
    if (!activeEngine) {
      message.warning('请先在设置中配置AI引擎');
      return '';
    }

    // 设置生成中状态：state 用于 UI 重渲染，ref 用于 cancelRequest 同步读取
    setIsGeneratingUserReply(true);
    isGeneratingUserReplyRef.current = true;
    generatedReplyAccumulatedRef.current = '';
    isGeneratingUserReplyAbortRef.current = false;

    const effectiveParams = getEffectiveParams();
    const charName = characterInfo.characterCardName || 'Character';
    const customStopSequencesEnabled = characterConfig?.customStopSequencesEnabled === true;
    const customStopSequences = customStopSequencesEnabled
      ? (characterConfig?.customStopSequences || [])
      : undefined;

    // 构建 preliminary 系统提示（不含对话历史，Spec: fix-user-reply-persona-echo / Task 2.1）
    // 仅用于 token 计数与裁剪预算估算（镜像 polishInput 的 preliminary 模式）；
    // 最终发送给引擎的系统提示在裁剪后构建（含嵌入的对话历史）
    // 与 requestAIResponse 不同：不拼接全局 system_prompt，避免淡化"仅生成用户回复"约束
    // userInstruction: 输入框中的内容作为用户指令，引导 AI 按用户意图生成回复
    const preliminarySystemPrompt = buildUserReplySystemPrompt(
      {
        characterCardName: characterInfo.characterCardName,
        personality: characterInfo.personality,
        characterCardContent: characterInfo.characterCardContent,
        scenario: characterInfo.scenario,
        mes_example: characterInfo.mes_example,
        system_prompt: characterInfo.system_prompt,
        creator_notes: characterInfo.creator_notes,
      },
      selectedPersona,
      characterConfig?.userReplyPerson,  // 人称视角（Spec: add-person-attribute-to-ai-reply / Task 2）
      userInstruction                    // 用户指令（输入框内容，可选）
    );

    // 构造 engineConfigWithParams（复用 requestAIResponse 的参数注入模式）
    // 关键差异：stopSequences 改用 buildStopSequencesForUserReply（角色名变体），
    // 防止 AI 越权代替角色发言；其余字段（含 DRY 采样组）与 requestAIResponse 完全一致。
    const engineConfigWithParams: AIEngineConfig = buildChatEngineConfig(activeEngine, effectiveParams, {
      maxTokens: effectiveParams.max_tokens,
      // Stop sequences（Spec: add-ai-user-reply-button / Task 1.2）
      // 角色名变体阻断 AI 越权生成角色回复；customStopSequences 来自角色会话配置
      stopSequences: buildStopSequencesForUserReply(charName, customStopSequences),
    });

    // 取最近对话历史作为 contextMessages（排除 system 消息，避免与 userReplySystemPrompt 冲突）
    let contextMessages = messagesRef.current.filter(msg => msg.role !== 'system');

    // 上下文裁剪（如启用 token 管理）——参考 requestAIResponse 的裁剪调用，
    // 但不注入 roleAnchorMessage（角色锚定仅适用于角色回复生成场景）
    const tokenManagementEnabled = characterConfig?.tokenManagementEnabled ?? false;
    if (tokenManagementEnabled) {
      const truncationConfig: TruncationConfig = {
        enabled: true,
        maxContextTokens: characterConfig?.maxContextTokens ?? 256000,
        reservedForResponse: characterConfig?.reservedForResponse ?? 4096,
        minMessagesToKeep: characterConfig?.minMessagesToKeep ?? 3,
        maxMessagesToKeep: characterConfig?.maxMessagesToKeep ?? 60,
      };
      try {
        // 预热精确 Token 计数缓存（与 requestAIResponse 一致）
        // 使用 preliminary 提示（不含历史）：历史 token 已由 contextMessages 侧计入
        await Promise.all([
          TokenCounter.precountMessages(contextMessages),
          TokenCounter.precountSystemPrompt(preliminarySystemPrompt),
        ]);
      } catch (err) {
        console.warn('[TokenManagement] generateUserReply precount failed, falling back to byte estimation:', err);
      }
      const systemPromptTokens = TokenCounter.countSystemPromptTokens(preliminarySystemPrompt);
      const truncatedMessages = ContextTruncator.truncateMessages(
        contextMessages,
        systemPromptTokens,
        truncationConfig,
        undefined,
        undefined  // 不注入 roleAnchorMessage（角色锚定不适用于用户回复生成）
      );
      const truncationAnalysis = ContextTruncator.analyzeTruncation(
        contextMessages,
        truncatedMessages,
        systemPromptTokens,
        truncationConfig
      );
      if (truncationAnalysis.wasTruncated) {
        addLog(
          `[CharacterDialogueChat] generateUserReply context truncated: ${truncationAnalysis.originalCount} -> ${truncationAnalysis.truncatedCount} messages`,
          'warn'
        );
      }
      contextMessages = truncatedMessages;
    }

    // 裁剪后构建最终系统提示：将裁剪后的对话历史嵌入"## 对话历史"段落
    // （Spec: fix-user-reply-persona-echo / Task 2.3）
    const userReplySystemPrompt = buildUserReplySystemPrompt(
      {
        characterCardName: characterInfo.characterCardName,
        personality: characterInfo.personality,
        characterCardContent: characterInfo.characterCardContent,
        scenario: characterInfo.scenario,
        mes_example: characterInfo.mes_example,
        system_prompt: characterInfo.system_prompt,
        creator_notes: characterInfo.creator_notes,
      },
      selectedPersona,
      characterConfig?.userReplyPerson,  // 人称视角（Spec: add-person-attribute-to-ai-reply / Task 2）
      userInstruction,                   // 用户指令（输入框内容，可选）
      contextMessages                    // 裁剪后的对话历史（嵌入系统提示）
    );

    // ========== 禁词注入 — user-reply（Spec: enforce-forbidden-words-and-dialogue-naturalness / Task 1） ==========
    // 用户侧回复也是对话型输出，同样受内容约束；仅提示词注入（无重试基础设施），
    // 输出侧在 onComplete 做替换级兜底（见下）。
    let userReplyForbiddenConfig: ForbiddenWordsConfig | undefined;
    let userReplyFinalSystemPrompt = userReplySystemPrompt;
    {
      const fwConfig = useSettingStore.getState().setting?.forbiddenWords;
      if (fwConfig?.enabled && fwConfig.categories.length > 0) {
        const fwPrompt = buildForbiddenWordsPrompt(fwConfig);
        if (fwPrompt && !userReplyFinalSystemPrompt.includes('Forbidden Word List (Strict Constraints)')) {
          userReplyFinalSystemPrompt = userReplyFinalSystemPrompt + '\n\n' + fwPrompt;
          addLog(`[ForbiddenWords] user-reply 已注入 ${fwConfig.categories.length} 个类别`, 'info');
        }
        userReplyForbiddenConfig = fwConfig;
      }
    }

    // 获取引擎实例
    const engine = ChatEngineFactory.getInstance().getOrCreateDefaultEngine(engineConfigWithParams);

    addLog(
      `[CharacterDialogueChat] generateUserReply started (charName=${charName}, persona=${selectedPersona.name}, context=${contextMessages.length} msgs)`,
      'info'
    );

    // 返回 Promise，在 onComplete 中 resolve，onError 中 reject
    return new Promise<string>((resolve, reject) => {
      engine.onStream((chunk: string) => {
        // 取消后忽略后续 chunk，避免污染 generatedReplyAccumulatedRef
        if (isGeneratingUserReplyAbortRef.current) return;
        if (chunk) {
          generatedReplyAccumulatedRef.current += chunk;
        }
      });

      engine.onComplete((response: AIResponse) => {
        // 优先使用 server 返回的 content，回退到本地流式累积（与 requestAIResponse 一致）
        let finalContent = response?.content || generatedReplyAccumulatedRef.current;
        addLog(`[CharacterDialogueChat] generateUserReply completed: ${finalContent.length} chars`, 'info');

        // 输出合规兜底 — user-reply（Spec: enforce-forbidden-words-and-dialogue-naturalness / Task 4）
        // Promise 结构无重试基础设施，命中时仅做替换级兜底（保证 100% 合规）；
        // retry / prompt-only 模式仅记录不处理，与主对话链行为一致。
        if (userReplyForbiddenConfig) {
          const cr = checkCompliance(finalContent, userReplyForbiddenConfig);
          const mode = resolveEnforcement(userReplyForbiddenConfig);
          if (!cr.clean) {
            const hitWords = Array.from(new Set(cr.hits.map(h => h.word))).join('、');
            if (mode === 'retry-and-replace') {
              finalContent = replaceForbiddenWords(
                finalContent, userReplyForbiddenConfig, resolveReplacementText(userReplyForbiddenConfig)
              );
              addLog(`[Compliance] user-reply hit=${hitWords} mode=${mode} result=replaced`, 'warn');
            } else {
              addLog(`[Compliance] user-reply hit=${hitWords} mode=${mode} result=kept-original`, 'warn');
            }
          } else {
            addLog(`[Compliance] user-reply hit=- mode=${mode} result=clean`, 'info');
          }
        }
        resolve(finalContent);
      });

      engine.onError((error) => {
        console.error('[CharacterDialogueChat] generateUserReply error:', error);
        message.error(`生成用户回复失败: ${error.message}`);
        addLog(`[CharacterDialogueChat] generateUserReply error: ${error.message}`, 'error');
        reject(new Error(error.message));
      });

      // 用户回复请求 user 消息：明确指示 AI 扮演用户生成下一句回复
      // （Spec: fix-user-reply-persona-echo / Task 2.4）
      // 真实对话历史已嵌入 userReplySystemPrompt 的"## 对话历史"段落，
      // engine.sendMessage 的 messages 数组仅含此单条 user 消息，
      // 消除此前以 assistant 消息结尾的 messages 数组被后端视为
      // 续写前缀（prefill）导致的回显问题
      const userName = selectedPersona.name.trim();
      const userReplyRequestMessages: ChatMessage[] = [{
        id: `user-reply-request-${Date.now()}`,
        role: 'user',
        content: `请以 ${userName} 的身份，直接输出下一句回复内容本身。`,
        timestamp: Date.now(),
        status: 'sent',
      }];
      engine.sendMessage(userReplyRequestMessages, userReplyFinalSystemPrompt, engineConfigWithParams).catch((err: any) => {
        console.error('[CharacterDialogueChat] generateUserReply sendMessage threw:', err);
        message.error(`生成用户回复失败: ${err?.message || '未知错误'}`);
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    }).finally(() => {
      // 无论成功/失败/取消，都重置生成中状态
      setIsGeneratingUserReply(false);
      isGeneratingUserReplyRef.current = false;
      generatedReplyAccumulatedRef.current = '';
    });
  }, [selectedPersona, state.isStreaming, characterInfo, characterConfig, getActiveEngineConfig, getEffectiveParams, addLog]);

  /**
   * 润色用户输入文本（Spec: refine-user-input-text / Task 2）
   *
   * 以当前用户人设为基准，调用 AI 模型对用户输入的原始文本进行润色。
   * 复用 generateUserReply 的引擎调用与参数注入模式，但：
   *   - 系统提示改用 buildPolishInputSystemPrompt（指示 AI 仅润色给定文本，
   *     保持原意与视角，不改写为对话回复）
   *   - 停止序列仍使用 buildStopSequencesForUserReply（角色名变体，防止越权生成角色回复）
   *   - 不向 state.messages 添加 placeholder 消息（生成内容仅填入输入框）
   *   - 流式累积到 polishedAccumulatedRef，完成后通过 Promise resolve 返回
   *
   * @param originalText 待润色的原始用户输入文本
   * @returns 润色后的文本；前置校验失败时返回空串
   */
  const polishInput = useCallback(async (originalText: string): Promise<string> => {
    // 前置校验：原始文本为空或仅空白
    if (!originalText || !originalText.trim()) {
      message.warning('请先输入需要润色的文本');
      return '';
    }
    // 前置校验：未选择用户人设
    if (!selectedPersona) {
      message.warning('请先在右侧面板选择用户人设');
      return '';
    }
    // 避免并发：流式生成中 / 已在生成用户回复中 / 已在润色输入中
    if (state.isStreaming || isGeneratingUserReply || isPolishingInputRef.current) {
      return '';
    }

    const activeEngine = getActiveEngineConfig();
    if (!activeEngine) {
      message.warning('请先在设置中配置AI引擎');
      return '';
    }

    // 设置润色中状态：state 用于 UI 重渲染，ref 用于 cancelRequest 同步读取
    setIsPolishingInput(true);
    isPolishingInputRef.current = true;
    polishedAccumulatedRef.current = '';
    isPolishingInputAbortRef.current = false;

    const effectiveParams = getEffectiveParams();
    const charName = characterInfo.characterCardName || 'Character';
    const customStopSequencesEnabled = characterConfig?.customStopSequencesEnabled === true;
    const customStopSequences = customStopSequencesEnabled
      ? (characterConfig?.customStopSequences || [])
      : undefined;

    // 取最近对话历史作为 contextMessages（排除 system 消息，避免与 polishSystemPrompt 冲突）
    // Spec: fix-polish-context-isolation - 对话历史将嵌入系统提示的"## 对话历史参考"段落，
    // 而非作为 messages 数组传给 engine，避免以 assistant 结尾的对话历史触发 AI 续写本能
    let contextMessages = messagesRef.current.filter(msg => msg.role !== 'system');

    // 构建 preliminary 润色系统提示（不含对话历史），仅用于 token 计数与裁剪预算估算
    // Spec: fix-polish-context-isolation - 实际系统提示需在裁剪后构建（含裁剪后的对话历史），
    // 此处先构建不含历史的版本供 TokenCounter 估算 base 系统提示 token 占用
    const polishSystemPromptForCounting = buildPolishInputSystemPrompt(
      {
        characterCardName: characterInfo.characterCardName,
        personality: characterInfo.personality,
        characterCardContent: characterInfo.characterCardContent,
        scenario: characterInfo.scenario,
        mes_example: characterInfo.mes_example,
        system_prompt: characterInfo.system_prompt,
        creator_notes: characterInfo.creator_notes,
      },
      selectedPersona,
      originalText,
      characterConfig?.userReplyPerson  // 人称视角（与 generateUserReply 一致）
      // 故意不传 conversationHistory，用于估算 base 系统提示 token
    );

    // 构造 engineConfigWithParams（复用 generateUserReply 的参数注入模式）
    // 关键差异：stopSequences 仍使用 buildStopSequencesForUserReply（角色名变体），
    // 防止 AI 越权代替角色发言；其余字段（含 DRY 采样组）与 generateUserReply 完全一致。
    const engineConfigWithParams: AIEngineConfig = buildChatEngineConfig(activeEngine, effectiveParams, {
      maxTokens: effectiveParams.max_tokens,
      // Stop sequences：角色名变体阻断 AI 越权生成角色回复
      stopSequences: buildStopSequencesForUserReply(charName, customStopSequences),
    });

    // 上下文裁剪（如启用 token 管理）——参考 generateUserReply 的裁剪调用，
    // 但不注入 roleAnchorMessage（角色锚定仅适用于角色回复生成场景）
    // Spec: fix-polish-context-isolation - 裁剪仍针对真实对话历史操作；
    // 使用 polishSystemPromptForCounting 估算 base 系统提示 token 占用，
    // 裁剪后的 contextMessages 将嵌入实际系统提示的"## 对话历史参考"段落
    const tokenManagementEnabled = characterConfig?.tokenManagementEnabled ?? false;
    if (tokenManagementEnabled) {
      const truncationConfig: TruncationConfig = {
        enabled: true,
        maxContextTokens: characterConfig?.maxContextTokens ?? 256000,
        reservedForResponse: characterConfig?.reservedForResponse ?? 4096,
        minMessagesToKeep: characterConfig?.minMessagesToKeep ?? 3,
        maxMessagesToKeep: characterConfig?.maxMessagesToKeep ?? 60,
      };
      try {
        // 预热精确 Token 计数缓存（与 generateUserReply 一致）
        await Promise.all([
          TokenCounter.precountMessages(contextMessages),
          TokenCounter.precountSystemPrompt(polishSystemPromptForCounting),
        ]);
      } catch (err) {
        console.warn('[TokenManagement] polishInput precount failed, falling back to byte estimation:', err);
      }
      const systemPromptTokens = TokenCounter.countSystemPromptTokens(polishSystemPromptForCounting);
      const truncatedMessages = ContextTruncator.truncateMessages(
        contextMessages,
        systemPromptTokens,
        truncationConfig,
        undefined,
        undefined  // 不注入 roleAnchorMessage（角色锚定不适用于用户输入润色）
      );
      const truncationAnalysis = ContextTruncator.analyzeTruncation(
        contextMessages,
        truncatedMessages,
        systemPromptTokens,
        truncationConfig
      );
      if (truncationAnalysis.wasTruncated) {
        addLog(
          `[CharacterDialogueChat] polishInput context truncated: ${truncationAnalysis.originalCount} -> ${truncationAnalysis.truncatedCount} messages`,
          'warn'
        );
      }
      contextMessages = truncatedMessages;
    }

    // 构建实际润色系统提示（含裁剪后的对话历史）
    // Spec: refine-user-input-text / Task 1 - 不拼接全局 system_prompt，避免淡化"仅润色文本"约束
    // Spec: fix-polish-context-isolation - 将裁剪后的对话历史作为 conversationHistory 参数传入，
    // 嵌入"## 对话历史参考"段落，避免以 assistant 结尾的对话历史触发 AI 续写本能
    const polishSystemPrompt = buildPolishInputSystemPrompt(
      {
        characterCardName: characterInfo.characterCardName,
        personality: characterInfo.personality,
        characterCardContent: characterInfo.characterCardContent,
        scenario: characterInfo.scenario,
        mes_example: characterInfo.mes_example,
        system_prompt: characterInfo.system_prompt,
        creator_notes: characterInfo.creator_notes,
      },
      selectedPersona,
      originalText,
      characterConfig?.userReplyPerson,  // 人称视角（与 generateUserReply 一致）
      contextMessages  // 裁剪后的对话历史作为系统提示参考（Spec: fix-polish-context-isolation）
    );

    // 获取引擎实例
    const engine = ChatEngineFactory.getInstance().getOrCreateDefaultEngine(engineConfigWithParams);

    addLog(
      `[CharacterDialogueChat] polishInput started (charName=${charName}, persona=${selectedPersona.name}, context=${contextMessages.length} msgs, original=${originalText.length} chars)`,
      'info'
    );

    // 返回 Promise，在 onComplete 中 resolve，onError 中 reject
    return new Promise<string>((resolve, reject) => {
      engine.onStream((chunk: string) => {
        // 取消后忽略后续 chunk，避免污染 polishedAccumulatedRef
        if (isPolishingInputAbortRef.current) return;
        if (chunk) {
          polishedAccumulatedRef.current += chunk;
        }
      });

      engine.onComplete((response: AIResponse) => {
        // 优先使用 server 返回的 content，回退到本地流式累积（与 generateUserReply 一致）
        let finalContent = response?.content || polishedAccumulatedRef.current;
        // ===== Think 标签后处理 =====
        // 润色结果按 think_tag_mode 处理，避免污染用户输入框。
        if (deriveThinkTagMode(characterConfig?.customParameters) === 'strip') {
          finalContent = stripThinkingTags(finalContent);
        }
        addLog(`[CharacterDialogueChat] polishInput completed: ${finalContent.length} chars`, 'info');
        resolve(finalContent);
      });

      engine.onError((error) => {
        console.error('[CharacterDialogueChat] polishInput error:', error);
        message.error(`润色输入失败: ${error.message}`);
        addLog(`[CharacterDialogueChat] polishInput error: ${error.message}`, 'error');
        reject(new Error(error.message));
      });

      // 润色请求 user 消息：明确指示 AI 执行润色任务，避免对话历史触发"回复"本能
      // （Spec: fix-polish-context-isolation）
      // 真实对话历史已嵌入 polishSystemPrompt 的"## 对话历史参考"段落，
      // engine.sendMessage 的 messages 数组仅含此单条 user 消息，
      // 使 AI 收到的消息结构为 [system(含历史参考+待润色文本+约束), user(润色请求)]
      const polishRequestMessages: ChatMessage[] = [{
        id: `polish-request-${Date.now()}`,
        role: 'user',
        content: '请润色上述 <polish_target> 标签内的文本，直接输出润色后的文本本身。',
        timestamp: Date.now(),
        status: 'sent',
      }];
      engine.sendMessage(polishRequestMessages, polishSystemPrompt, engineConfigWithParams).catch((err: any) => {
        console.error('[CharacterDialogueChat] polishInput sendMessage threw:', err);
        message.error(`润色输入失败: ${err?.message || '未知错误'}`);
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    }).finally(() => {
      // 无论成功/失败/取消，都重置润色中状态
      setIsPolishingInput(false);
      isPolishingInputRef.current = false;
      polishedAccumulatedRef.current = '';
    });
  }, [selectedPersona, state.isStreaming, isGeneratingUserReply, characterInfo, characterConfig, getActiveEngineConfig, getEffectiveParams, addLog]);

  return { generateUserReply, polishInput };
}
