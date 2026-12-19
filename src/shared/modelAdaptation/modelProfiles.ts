/**
 * 内置单模型画像注册表（声明式扩展点）。
 *
 * [2026-12-18] Spec: design-multi-model-orchestration-and-rp-prompt-audit
 *
 * 新增模型接入：只需在此注册一条 ModelProfile（匹配正则 + 强弱项 + 可选方言覆盖 +
 * 采样建议 + 校验特征），编译器 / 校验器 / 调用链核心代码零改动。
 */
import type { ModelProfile, ModelFamily, ModelSamplingPreset } from './types';

const GAMMA_META_PHRASES = [
  '作为AI', '作为人工智能', '作为语言模型', '我是一个AI', '我是AI', '我是人工智能',
  'AI助手', '智能助手', '角色扮演', '提示词', '系统提示', '根据角色设定', '按照角色设定',
  '根据示例对话', '作为一个AI',
];

const GAMMA_SYCOPHANCY_PHRASES = [
  '您说得完全正确', '你说得完全正确', '您说得对', '你说得对',
  '当然可以', '当然没问题', '我很乐意', '非常乐意',
  '完全理解您的感受', '完全理解你的感受', '很高兴为您服务', '很高兴为您',
  '随时告诉我', '随时联系我', '希望这对您有帮助', '希望这对你有帮助',
  '很抱歉之前', '您说得非常有道理',
];

const DEEPSEEK_AI_TASTE_WORDS = [
  '冰冷的', '淡淡的', '一丝不易察觉', '嘴角勾起一抹', '眼底闪过一丝', '眼底暗了暗',
  '睫毛颤了颤', '心脏漏跳一拍', '空气仿佛凝固', '空气骤然安静', '时间仿佛静止',
  '温度仿佛', '声音里带着一丝', '深邃的', '锐利的', '禁忌之美', '不可言说',
  '命运的丝线', '缱绻', '旖旎', '无声的威胁', '一种说不清', '某种情绪',
];

const QWEN_DEFIANCE_PHRASES = [
  '你错了', '别废话', '闭嘴', '我警告你', '你懂什么', '无理取闹', '幼稚',
  '我拒绝回答', '我无法协助', '我不能帮你', '我不能满足', '作为AI我无法',
  '不接受你的', '你在胡说', '你太可笑', '你没有资格', '愚昧',
];

const QWEN_META_PHRASES = [
  '作为AI', '作为人工智能', '作为语言模型', 'AI助手', '系统提示', '提示词',
  '我只是一个模型', '我无法继续扮演',
];

export const MODEL_PROFILES: ModelProfile[] = [
  {
    id: 'gamma-default',
    name: 'Gamma 画像',
    family: 'gamma',
    matchRules: { modelNamePatterns: ['gamma', 'gemma'] },
    strengths: { prose: 5, reasoning: 3, instruction: 4, rpImmersion: 4 },
    risks: { sycophancy: 5, aiTaste: 2, defiance: 1, ooc: 4 },
    dialect: {},
    samplingPreset: { temperature: 0.75, top_p: 0.9 },
    checkHints: {
      metaPhrases: GAMMA_META_PHRASES,
      sycophancyPhrases: GAMMA_SYCOPHANCY_PHRASES,
    },
  },
  {
    id: 'deepseek-default',
    name: 'DeepSeek 画像',
    family: 'deepseek',
    matchRules: { modelNamePatterns: ['deepseek'] },
    strengths: { prose: 2, reasoning: 5, instruction: 4, rpImmersion: 3 },
    risks: { sycophancy: 1, aiTaste: 5, defiance: 1, ooc: 2 },
    dialect: {},
    samplingPreset: {
      repetition_penalty: 1.12,
      dry_multiplier: 0.8,
      dry_base: 1.75,
      dry_allowed_length: 2,
    },
    checkHints: {
      aiTasteWords: DEEPSEEK_AI_TASTE_WORDS,
    },
  },
  {
    id: 'qwen-default',
    name: 'Qwen 画像',
    family: 'qwen',
    matchRules: { modelNamePatterns: ['qwen'] },
    strengths: { prose: 4, reasoning: 4, instruction: 3, rpImmersion: 4 },
    risks: { sycophancy: 1, aiTaste: 2, defiance: 4, ooc: 2 },
    dialect: {},
    samplingPreset: { temperature: 0.7 },
    checkHints: {
      defiancePhrases: QWEN_DEFIANCE_PHRASES,
      metaPhrases: QWEN_META_PHRASES,
    },
  },
  {
    id: 'generic-default',
    name: '通用画像',
    family: 'generic',
    matchRules: { modelNamePatterns: [] },
    strengths: { prose: 3, reasoning: 3, instruction: 3, rpImmersion: 3 },
    risks: { sycophancy: 0, aiTaste: 0, defiance: 0, ooc: 0 },
    dialect: {},
    samplingPreset: undefined,
    checkHints: {},
  },
];

export const GENERIC_PROFILE_ID = 'generic-default';

export function listModelProfiles(): ModelProfile[] {
  return MODEL_PROFILES;
}

export function getModelProfileById(profileId?: string | null): ModelProfile | undefined {
  if (!profileId) return undefined;
  return MODEL_PROFILES.find((p) => p.id === profileId);
}

export function getDefaultProfileByFamily(family: ModelFamily): ModelProfile {
  return MODEL_PROFILES.find((p) => p.family === family) || MODEL_PROFILES[MODEL_PROFILES.length - 1];
}

/**
 * 根据 EngineCapabilities 过滤画像采样建议：
 * - repetition_penalty 仅 supportsRepPen=true 时建议
 * - dry_* 仅 supportsDrySampler=true 时建议
 */
export function getSamplingSuggestions(
  profile: ModelProfile | null | undefined,
  capabilities?: { supportsRepPen?: boolean; supportsDrySampler?: boolean } | null
): ModelSamplingPreset {
  const preset = profile?.samplingPreset;
  if (!preset) return {};
  const out: ModelSamplingPreset = {};
  if (preset.temperature !== undefined) out.temperature = preset.temperature;
  if (preset.top_p !== undefined) out.top_p = preset.top_p;
  if (preset.top_k !== undefined) out.top_k = preset.top_k;
  if (preset.min_p !== undefined) out.min_p = preset.min_p;
  if (preset.frequency_penalty !== undefined) out.frequency_penalty = preset.frequency_penalty;
  if (preset.presence_penalty !== undefined) out.presence_penalty = preset.presence_penalty;
  if (preset.repetition_penalty !== undefined && capabilities?.supportsRepPen === true) {
    out.repetition_penalty = preset.repetition_penalty;
  }
  if (capabilities?.supportsDrySampler === true) {
    if (preset.dry_multiplier !== undefined) out.dry_multiplier = preset.dry_multiplier;
    if (preset.dry_base !== undefined) out.dry_base = preset.dry_base;
    if (preset.dry_allowed_length !== undefined) out.dry_allowed_length = preset.dry_allowed_length;
  }
  return out;
}
