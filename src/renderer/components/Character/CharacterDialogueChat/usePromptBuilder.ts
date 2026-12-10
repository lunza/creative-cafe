import { useCallback, useMemo } from 'react';
import { UserPersona, CharacterInfo } from './CharacterDialogueChat.types';
import {
  buildDialoguePrompt as buildDialoguePromptPure,
  buildContinuationPrompt as buildContinuationPromptPure,
  formatVectorContextItems,
  buildFinalSystemPrompt,
  buildSystemPrompt as buildSystemPromptPure,
  type CharacterInfoForPrompt,
} from './PromptBuilder';

function mapCharacterInfoToPromptInfo(info: CharacterInfo): CharacterInfoForPrompt {
  return {
    characterCardName: info.characterCardName,
    personality: info.personality,
    characterCardContent: info.characterCardContent,
    scenario: info.scenario,
    mes_example: info.mes_example,
    // [2026-10-25] 内置初始消息并入语音画像：即使角色卡没有示例对话，
    // 开场白也是角色亲口说出的台词，可作为语言风格的直接证据。
    first_mes: info.first_mes,
    system_prompt: info.system_prompt,
    creator_notes: info.creator_notes,
  };
}

export interface ContextVectorItem {
  source: string;
  score: number;
  content: string;
}

export function usePromptBuilder(
  characterInfo: CharacterInfo,
  selectedPersona?: UserPersona
) {
  const characterInfoRef = useMemo(() => mapCharacterInfoToPromptInfo(characterInfo), [
    characterInfo.characterCardName,
    characterInfo.personality,
    characterInfo.characterCardContent,
    characterInfo.scenario,
    characterInfo.mes_example,
    characterInfo.first_mes,
    characterInfo.system_prompt,
    characterInfo.creator_notes,
  ]);

  const personaRef = useMemo(() => selectedPersona, [selectedPersona?.id]);

  const buildDialoguePrompt = useCallback(async (organizeMode?: 'sync' | 'async'): Promise<string> => {
    return buildDialoguePromptPure(characterInfoRef, personaRef, organizeMode);
  }, [characterInfoRef, personaRef]);

  const buildContinuationPrompt = useCallback(async (organizeMode?: 'sync' | 'async'): Promise<string> => {
    return buildContinuationPromptPure(characterInfoRef, personaRef, organizeMode);
  }, [characterInfoRef, personaRef]);

  const buildFinalPrompt = useCallback(async (
    promptType: 'dialogue' | 'continuation',
    vectorContextItems: ContextVectorItem[],
    organizeMode?: 'sync' | 'async'
  ): Promise<string> => {
    const basePrompt = promptType === 'continuation'
      ? await buildContinuationPrompt(organizeMode)
      : await buildDialoguePrompt(organizeMode);
    return await buildFinalSystemPrompt(basePrompt, vectorContextItems, undefined, organizeMode, undefined, undefined);
  }, [buildDialoguePrompt, buildContinuationPrompt]);

  const buildCompleteSystemPrompt = useCallback(async (
    promptType: 'dialogue' | 'continuation',
    vectorContextItems: ContextVectorItem[],
    memoryTableData?: string,
    organizeMode?: 'sync' | 'async',
    tableStructure?: { sheets: string[]; headers: Record<string, string[]>; descriptions: Record<string, string> },
    /**
     * 本会话相关历史片段（Spec: optimize-chat-ai-intelligence / Task 7.5）
     * 仅在对话历史 > 20 轮时由 hooks.ts 传入（短对话时为 undefined）
     */
    chatHistoryItems?: Array<{ content: string; score: number; timestamp: number }>,
    /** [2026-12-08] 角色自驱指令（追加在 system prompt 最末尾） */
    selfDriveInstruction?: string
  ): Promise<string> => {
    console.log('[usePromptBuilder] buildCompleteSystemPrompt 调用:');
    console.log('  - promptType:', promptType);
    console.log('  - vectorContextItems 数量:', vectorContextItems?.length || 0);
    console.log('  - chatHistoryItems 数量:', chatHistoryItems?.length || 0);
    console.log('  - memoryTableData 是否有值:', !!memoryTableData);
    console.log('  - memoryTableData 长度:', memoryTableData?.length || 0);
    if (memoryTableData) {
      console.log('  - memoryTableData 内容预览:', memoryTableData.substring(0, 200));
    }
    console.log('  - organizeMode:', organizeMode);
    console.log('  - tableStructure sheets:', tableStructure?.sheets);
    console.log('  - selfDrive:', !!selfDriveInstruction);
    const result = await buildSystemPromptPure(
      characterInfoRef,
      personaRef,
      promptType,
      vectorContextItems,
      memoryTableData,
      organizeMode,
      tableStructure,
      chatHistoryItems,
      selfDriveInstruction
    );
    console.log('  - 最终 system prompt 长度:', result.length);
    console.log('  - 最终 system prompt 末尾 300 字符:', result.substring(Math.max(0, result.length - 300)));
    return result;
  }, [characterInfoRef, personaRef]);

  const formatVectorContext = useCallback((items: ContextVectorItem[]): string => {
    return formatVectorContextItems(items);
  }, []);

  return {
    buildDialoguePrompt,
    buildContinuationPrompt,
    buildFinalPrompt,
    buildCompleteSystemPrompt,
    formatVectorContext,
  };
}
