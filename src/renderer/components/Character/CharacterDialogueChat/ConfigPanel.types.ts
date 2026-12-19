import { UserPersona, AIParameterConfig, EffectiveAIParams, ThinkTagMode } from './CharacterDialogueChat.types';
import { EngineCapabilities } from '../../Common/ChatEngine/ChatEngine.types';

export interface TokenManagementConfig {
  maxContextTokens?: number;
  reservedForResponse?: number;
  minMessagesToKeep?: number;
  maxMessagesToKeep?: number;
}

export interface ConfigPanelProps {
  characterCardId: string;
  characterCardName: string;
  selectedPersonaId: string | undefined;
  effectiveParams: EffectiveAIParams;
  customParameters: AIParameterConfig | undefined;
  personas: UserPersona[];
  personasLoading: boolean;
  boundKnowledgeBaseIds: string[];
  /** 叙事记忆自动记录开关（[2026-12-18] O-11：内部命名由 memoryTableAutoOrganize 改名，持久化键未变） */
  memoryAutoRecord: boolean;
  // 记忆模式与写入档位（记忆表格已下线，仅 narrative / off）
  memoryMode?: 'narrative' | 'off';
  memoryWriteLevel?: 'lite' | 'structured';
  memoryCompactEveryTurns?: number;
  onMemoryModeChange?: (mode: 'narrative' | 'off') => void;
  onMemoryWriteLevelChange?: (level: 'lite' | 'structured') => void;
  onMemoryCompactEveryTurnsChange?: (turns: number) => void;
  tokenManagementConfig: TokenManagementConfig;
  // 自定义停止序列（Spec: optimize-chat-ai-intelligence / Task 3.4）
  customStopSequencesEnabled?: boolean;
  customStopSequences?: string[];
  // 开启表情（Spec: add-character-expression-system）
  expressionDisplay?: boolean;
  onExpressionDisplayToggle?: (enabled: boolean) => void;
  // Think 标签处理三态选择
  thinkTagMode?: ThinkTagMode;
  onThinkTagModeChange?: (mode: ThinkTagMode) => void;
  // 辅助模式开关（Spec: add-assist-mode-options）
  assistMode?: boolean;
  onAssistModeToggle?: (enabled: boolean) => void;
  // 语言要求
  language?: 'zh' | 'en' | 'ja';
  onLanguageChange?: (language: 'zh' | 'en' | 'ja') => void;
  // 图片生成设置（Spec: add-conversation-image-generation）
  imageGenEnabled?: boolean;
  imageGenWidth?: number;
  imageGenHeight?: number;
  onImageGenToggle?: (enabled: boolean) => void;
  onImageGenSizeChange?: (width: number, height: number) => void;
  // 互动标签权重提升（Spec: enhance-conversation-interaction-prompt-recognition）
  // 互动标签拼接位置靠后，角色特征较多时容易被图像模型忽略，通过分类级权重提升加强
  interactionWeight?: number;
  onInteractionWeightChange?: (weight: number) => void;
  // 允许 AI 优化特征标签（试验性功能）（Spec: add-ai-trait-optimization-for-image-gen）
  // 开启后图片生成前 AI 会分析角色特征与对话上下文的矛盾，自动删除不再适用的标签
  aiOptimizeTraits?: boolean;
  onAiOptimizeTraitsToggle?: (enabled: boolean) => void;
  /**
   * 后端能力探测结果（Spec: optimize-chat-ai-intelligence / Task 6.1 / 6.4）。
   * 透传给 ParameterPanel，决定 repetition_penalty 滑块与 DRY 采样折叠区的显隐。
   */
  engineCapabilities?: EngineCapabilities;
  onPersonaChange: (personaId: string) => void;
  onParameterChange: (params: Partial<AIParameterConfig>) => void;
  onResetParameters: () => void;
  onCustomStopSequencesToggle?: (enabled: boolean) => void;
  onCustomStopSequencesChange?: (stops: string[]) => void;
  onBindKnowledgeBase: (documentId: string) => void;
  onUnbindKnowledgeBase: (documentId: string) => void;
  onMemoryAutoRecordToggle: (enabled: boolean) => void;
  onTokenManagementConfigChange: (config: Partial<TokenManagementConfig>) => void;
  onSaveConfig: () => void;
}
