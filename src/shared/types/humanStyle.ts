/**
 * 人类表达样本与基线类型（shared）
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 1
 *
 * 用途：把用户在对话模式中真实发出的消息沉淀为本地样本，经用户手动触发 AI 总结、
 * 用户逐轮判定「通过 / 不通过」后，形成一份 approved 的「人类表达基线」。
 *
 * 本期边界（务必遵守，勿在本期扩展为提示词注入）：
 * - 只做收集、总结、试说、人工验收与持久化；
 * - 基线 SHALL NOT 注入对话系统提示词，也不接入生成后检测/重试（留给后续 spec）。
 *
 * 纯类型 + 常量，无运行时代码依赖，主进程 / 渲染进程均可引用。
 */

/** 样本来源：live = 日常保存对话时采集；backfill = 首次启用时从历史会话回填 */
export type HumanStyleSampleSource = 'live' | 'backfill';

/** 单条用户消息样本 */
export interface UserMessageSample {
  /** 内容哈希（去重键） */
  id: string;
  /** 消息原文（去首尾空白，未做其他改写） */
  content: string;
  /** 会话键：creativeId::characterCardId */
  chatKey: string;
  /** 角色卡名称（展示用，可缺失） */
  charName?: string;
  /** 原消息时间戳（毫秒） */
  createdAt: number;
  /** 采集时间戳（毫秒） */
  collectedAt: number;
  /** 字符数（按 Array.from 计，中文按字数） */
  charCount: number;
  source: HumanStyleSampleSource;
}

/** 样本库文件结构（data/humanStyle/samples.json） */
export interface HumanStyleSampleStore {
  version: 1;
  samples: UserMessageSample[];
  updatedAt: number;
  /** 历史回填是否已执行（只执行一次） */
  backfilled?: boolean;
}

/** 一次分析所用提示词（预览与实际发送必须逐字一致） */
export interface HumanStylePrompt {
  system: string;
  user: string;
  /** 实际拼入提示词的样本条数 */
  sampleCount: number;
  /** 实际拼入提示词的样本总字符数 */
  totalChars: number;
  /** 是否因预算不足发生截断 */
  truncated: boolean;
}

/** 分析结果快照（随 profile 持久化，便于事后复查） */
export interface HumanStylePromptSnapshot extends HumanStylePrompt {
  createdAt: number;
}

/** AI 分析产出 */
export interface HumanStyleAnalysis {
  /** 人类表达风格总结（≤400 字，用户可编辑后再验收） */
  summary: string;
  /** 试说示例：AI 模仿用户语气句式说 3~6 句 */
  trial: string;
  /** 是否因缺少 <summary>/<trial> 标签而降级 */
  fallback: boolean;
}

/** 基线状态机状态 */
export type HumanStyleProfileStatus = 'collecting' | 'reviewing' | 'approved';

/** 基线文件结构（data/humanStyle/profile.json） */
export interface HumanStyleProfile {
  version: 1;
  status: HumanStyleProfileStatus;
  /** 最近一次分析得到的风格总结 */
  summary?: string;
  /** 最近一次分析得到的试说示例 */
  trial?: string;
  /** 最近一次分析实际发送的提示词快照 */
  promptSnapshot?: HumanStylePromptSnapshot;
  /** 分析时的样本条数 */
  sampleCountAtAnalysis?: number;
  analyzedAt?: number;
  approvedAt?: number;
  /** 用户「不通过」时填写的原因，仅保留最近 N 条 */
  rejectNotes?: string[];
  /**
   * 用户不通过后期望的样本条数下限。
   * 下次分析门槛取 max(MIN_SAMPLES, targetSampleCount)。
   */
  targetSampleCount?: number;
  /** 分析所用模型名（取证用） */
  model?: string;
  /** 最近一次分析是否发生标签降级 */
  fallback?: boolean;
  updatedAt: number;
}

/** 设置项（AppSetting.humanStyle） */
export interface HumanStyleConfig {
  /** 日常自动采集开关，默认 true */
  collectEnabled?: boolean;
  /** 分析时拼入提示词的样本字符预算，默认 6000（范围 2000~20000） */
  sampleBudgetChars?: number;
}

/** 设置页 / 弹窗所需状态 */
export interface HumanStyleStatus {
  enabled: boolean;
  sampleCount: number;
  totalChars: number;
  lastCollectedAt?: number;
  /** 是否有分析正在执行（防重入） */
  analyzing: boolean;
  profile: HumanStyleProfile;
}

/** 分析结果返回（IPC） */
export interface HumanStyleAnalyzeResult {
  status: 'insufficient' | 'success' | 'error';
  /** insufficient 时：当前样本条数 */
  current?: number;
  /** insufficient 时：目标样本条数 */
  target?: number;
  /** success 时：解析结果 */
  analysis?: HumanStyleAnalysis;
  /** success / error 时：本次实际使用的提示词 */
  prompt?: HumanStylePrompt;
  /** error 时：错误信息 */
  error?: string;
}

/** 样本预览分页结果（IPC） */
export interface HumanStyleSamplePage {
  total: number;
  page: number;
  pageSize: number;
  items: Array<Pick<UserMessageSample, 'id' | 'content' | 'charName' | 'createdAt'>>;
}

/** 分析提示词预览视图（IPC：humanStyle:buildPrompt） */
export interface HumanStylePromptView {
  prompt: HumanStylePrompt;
  /** 样本库中的总条数（不是本次拼入提示词的条数） */
  sampleCount: number;
  /** 样本库中的总字符数 */
  totalChars: number;
  /** 本次分析的门槛条数（max(MIN_SAMPLES, profile.targetSampleCount)） */
  targetSampleCount: number;
  /** 是否已达分析门槛（条数与字符数都满足） */
  ready: boolean;
}

// ==================== 常量（单一来源，主进程/渲染进程共用） ====================

/** 分析门槛：最低样本条数 */
export const HUMAN_STYLE_MIN_SAMPLES = 30;
/** 分析门槛：最低样本总字符数 */
export const HUMAN_STYLE_MIN_TOTAL_CHARS = 1500;
/** 样本库上限：条数（超出按 FIFO 淘汰最旧） */
export const HUMAN_STYLE_MAX_SAMPLES = 2000;
/** 样本库上限：总字符数 */
export const HUMAN_STYLE_MAX_TOTAL_CHARS = 300000;
/** 单条样本最小字符数（低于此值视为操作指令，不入库） */
export const HUMAN_STYLE_MIN_MESSAGE_CHARS = 6;
/** 分析提示词默认样本预算（字符） */
export const HUMAN_STYLE_DEFAULT_SAMPLE_BUDGET_CHARS = 6000;
/** 样本预算设置范围 */
export const HUMAN_STYLE_MIN_SAMPLE_BUDGET_CHARS = 2000;
export const HUMAN_STYLE_MAX_SAMPLE_BUDGET_CHARS = 20000;
/** 「不通过」后目标条数提升步长（与 1.5 倍取较大值） */
export const HUMAN_STYLE_REJECT_TARGET_STEP = 30;
/** 「不通过」原因保留条数 */
export const HUMAN_STYLE_REJECT_NOTES_LIMIT = 3;
