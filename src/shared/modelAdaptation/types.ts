/**
 * 单模型自适应适配 —— 共享类型契约。
 *
 * [2026-12-18] Spec: design-multi-model-orchestration-and-rp-prompt-audit
 *
 * 核心原则：每轮只调用用户当前选中的单一模型（activeEngine），
 * 通过「模型画像 + 前置提示词方言 + 后置确定性校验 + 同模型至多 1 次定向修复」
 * 扬长避短，不引入第二模型或跨模型分工。
 *
 * 本模块为纯类型，无运行时依赖，主进程 / 渲染进程共用。
 */
import type { CharacterStyleProfile } from '../types/characterStyle.types';
import type { ForbiddenWordsConfig } from '../types/forbiddenWords';
import type { CharacterStateDef } from '../characterState/types';

export type ModelFamily = 'gamma' | 'deepseek' | 'qwen' | 'generic';

export type TaskKind =
  | 'dialogue_reply'
  | 'self_drive'
  | 'continue'
  | 'user_reply_assist'
  | 'polish';

export type DialectLevel = 'off' | 'standard' | 'strong';

/** 模型画像的采样建议（仅建议，用户显式参数始终优先；rep/dry 仅能力支持时生效） */
export interface ModelSamplingPreset {
  temperature?: number;
  top_p?: number;
  top_k?: number;
  min_p?: number;
  repetition_penalty?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  dry_multiplier?: number;
  dry_base?: number;
  dry_allowed_length?: number;
}

export interface ModelDialectSectionOverride {
  id: string;
  title: string;
  body: string;
  appliesTo?: TaskKind[];
}

export interface ModelDialectConfig {
  /** 可选：自定义方言段（覆盖按 family 生成的内置方言） */
  customSections?: ModelDialectSectionOverride[];
  /** 修复提示词附加说明（可选） */
  repairNote?: string;
}

export interface ModelCheckHints {
  /** 元叙述 / 出戏词 */
  metaPhrases?: string[];
  /** 顶撞 / 说教 / 拒答话术 */
  defiancePhrases?: string[];
  /** 讨好模板 */
  sycophancyPhrases?: string[];
  /** AI 味高频词 */
  aiTasteWords?: string[];
}

export interface ModelProfile {
  /** 稳定画像 id，如 gamma-default */
  id: string;
  /** 展示名 */
  name: string;
  family: ModelFamily;
  matchRules: {
    modelNamePatterns: string[];
  };
  strengths: {
    prose: number;
    reasoning: number;
    instruction: number;
    rpImmersion: number;
  };
  risks: {
    sycophancy: number;
    aiTaste: number;
    defiance: number;
    ooc: number;
  };
  dialect: ModelDialectConfig;
  samplingPreset?: ModelSamplingPreset;
  checkHints?: ModelCheckHints;
}

/** 持久化设置（AppSetting.modelAdaptation） */
export interface ModelAdaptationSettings {
  /** 总开关，默认 true；false 回退旧直出路径（仅保留最小协议解析） */
  enabled?: boolean;
  /** 手动覆盖画像 id，缺省自动匹配 */
  profileOverride?: string;
  /** 方言强度，默认 standard */
  dialectLevel?: DialectLevel;
  /** 是否允许严重违规时同模型 1 次定向修复，默认 true */
  autoRepair?: boolean;
  /** 修复调用超时（ms），默认 15000 */
  repairTimeoutMs?: number;
}

/** 归一化后的适配设置（所有字段必填） */
export interface NormalizedAdaptationSettings {
  enabled: boolean;
  profileOverride?: string;
  dialectLevel: DialectLevel;
  autoRepair: boolean;
  repairTimeoutMs: number;
}

/** 运行时配置（由调用方汇总 customParameters / dialogueNaturalness / forbiddenWords / memory 等来源） */
export interface AdaptationRuntimeConfig {
  deAiEnabled: boolean;
  forbiddenWords?: ForbiddenWordsConfig;
  assistMode: boolean;
  expressionEnabled: boolean;
  expressionKeys: string[];
  language: 'zh' | 'en' | 'ja';
  minResponseChars: number;
  strengthenLength: boolean;
  /** 随机判定：默认不强制每轮注入，仅显式开启或手动 /roll 时注入 */
  randomCheckEnabled: boolean;
  memoryNarrativeEnabled: boolean;
  memoryAutoRecord: boolean;
  memoryWriteLevel: 'lite' | 'structured';
  stateDrivenEnabled: boolean;
}

export interface ContextVectorItem {
  source: string;
  score: number;
  content: string;
  metadata?: Record<string, any>;
}

export interface HistoryRetrievalItem {
  content: string;
  score: number;
  timestamp: number;
}

export interface TurnContextContext {
  /** 状态阶段行为（动态，每轮变化） */
  stateBehavior?: string;
  /** 状态更新指令（静态，仅随状态定义变化） */
  stateUpdateInstruction?: string;
  /** 跨阶段触发的世界书（动态） */
  triggeredWorldbookPrompt?: string;
  knowledgeItems?: ContextVectorItem[];
  chatHistoryItems?: HistoryRetrievalItem[];
  memoryContextText?: string;
  /** 由调用方用现有 styleFingerprint 工具计算后传入（动态） */
  styleAvoidancePrompt?: string;
  creativeRotationPrompt?: string;
  styleProfile?: CharacterStyleProfile | null;
  pendingRandomRoll?: number | null;
  selfDriveInstruction?: string;
  /** 角色深度锚定（可选，通常由 Token 管理负责，不重复注入） */
  roleAnchorText?: string;
}

export interface TurnContext {
  taskKind: TaskKind;
  modelName: string;
  charName: string;
  userName: string;
  /** 模板系统产出的任务提示词（已替换变量）；缺省用内置 canonical 模板 */
  templatePrompt?: string;
  /** buildPromptCore 产出的角色上下文（含示例/语音画像/优先级声明） */
  characterContext: string;
  /** buildPersonaSection 产出的人设段 */
  personaSection: string;
  /** 引擎级 system_prompt */
  globalSystemPrompt?: string;
  runtime: AdaptationRuntimeConfig;
  context: TurnContextContext;
  stateDefs?: CharacterStateDef[];
}

export type SectionZone = 'identity' | 'rules' | 'context' | 'dialect' | 'output_contract';
export type SectionVolatility = 'static' | 'per_turn';
export type SectionRole = 'system' | 'context_message';

export interface PromptSection {
  id: string;
  zone: SectionZone;
  volatility: SectionVolatility;
  /** 冲突/预算裁剪时高优先级胜 */
  priority: number;
  role: SectionRole;
  content: string;
  required?: boolean;
  maxTokens?: number;
  appliesTo?: {
    tasks?: TaskKind[];
    family?: ModelFamily[];
  };
}

export interface CompiledSectionReport {
  id: string;
  zone: SectionZone;
  volatility: SectionVolatility;
  role: SectionRole;
  chars: number;
  trimmed?: boolean;
}

export interface CompiledMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompileResult {
  systemPrompt: string;
  /** 端特有动态消息载体（当前实现将动态上下文折入 systemPrompt 尾部，此数组保留供扩展） */
  contextMessages: CompiledMessage[];
  sections: CompiledSectionReport[];
  /** 仅由 static 段拼接的稳定前缀（供前缀缓存稳定性断言） */
  staticPrompt: string;
  profileId: string;
  family: ModelFamily;
  dialectLevel: DialectLevel;
  estimatedTokens: number;
  buildMs: number;
}

export type ValidationSeverity = 'ok' | 'warn' | 'violation';
export type ValidationField = 'prose' | 'protocol' | 'state' | 'memory' | 'expression' | 'options';

export interface ValidationIssue {
  code: string;
  severity: 'warn' | 'violation';
  field: ValidationField;
  detail: string;
  quote?: string;
}

export interface ValidationReport {
  ok: boolean;
  severity: ValidationSeverity;
  issues: ValidationIssue[];
}

export interface ValidationContext {
  taskKind: TaskKind;
  stateRequired: boolean;
  stateDefs?: CharacterStateDef[];
  memoryRequired: boolean;
  expressionEnabled: boolean;
  assistMode: boolean;
  forbiddenWords?: ForbiddenWordsConfig;
  minResponseChars: number;
  userName: string;
  recentAssistantReplies?: string[];
}

export interface ParsedProtocol {
  /** 剥离协议标签后的正文 */
  prose: string;
  state: {
    matched: boolean;
    deltas: Array<{ key: string; delta: number }>;
  };
  memoryEdit: {
    matched: boolean;
    payload: string | null;
    validJson: boolean;
  };
  expression: {
    matched: boolean;
    emotion: string | null;
  };
  options: {
    matched: boolean;
    options: string[];
  };
}

export interface RepairRequest {
  systemPrompt: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
}

export interface AdaptationTelemetry {
  profileId: string;
  family: ModelFamily;
  dialectLevel: DialectLevel;
  promptBuildMs: number;
  estimatedTokens: number;
  repairMs?: number;
  issueCodes: string[];
  severity: ValidationSeverity;
  repaired: boolean;
  timestamp: number;
}

/** 最近一轮诊断摘要（设置页展示用） */
export interface AdaptationLastDiagnostic {
  profileId: string;
  family: string;
  dialectLevel: DialectLevel;
  promptBuildMs: number;
  estimatedTokens: number;
  issueCodes: string[];
  severity: ValidationSeverity;
  repaired: boolean;
  timestamp: number;
}
