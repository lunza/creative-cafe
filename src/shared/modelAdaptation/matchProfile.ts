/**
 * 模型画像匹配与适配设置归一化。
 *
 * [2026-12-18] Spec: design-multi-model-orchestration-and-rp-prompt-audit
 *
 * 匹配优先级：用户手动覆盖 profileOverride > model_name 正则匹配 > generic-default。
 * 纯函数，无副作用。
 */
import type {
  DialectLevel,
  ModelAdaptationSettings,
  ModelProfile,
  NormalizedAdaptationSettings,
} from './types';
import {
  GENERIC_PROFILE_ID,
  MODEL_PROFILES,
  getModelProfileById,
} from './modelProfiles';

export const DEFAULT_ADAPTATION_SETTINGS: NormalizedAdaptationSettings = {
  enabled: true,
  profileOverride: undefined,
  dialectLevel: 'standard',
  autoRepair: true,
  repairTimeoutMs: 15000,
};

const VALID_DIALECT_LEVELS: DialectLevel[] = ['off', 'standard', 'strong'];

function normalizeDialectLevel(value: unknown): DialectLevel {
  return VALID_DIALECT_LEVELS.includes(value as DialectLevel)
    ? (value as DialectLevel)
    : 'standard';
}

/** 归一化持久化设置（缺失/非法字段回落默认值） */
export function normalizeAdaptationSettings(
  raw?: ModelAdaptationSettings | null
): NormalizedAdaptationSettings {
  const s = raw || {};
  const timeout = Number(s.repairTimeoutMs);
  return {
    enabled: s.enabled !== false,
    profileOverride: typeof s.profileOverride === 'string' && s.profileOverride.trim()
      ? s.profileOverride.trim()
      : undefined,
    dialectLevel: normalizeDialectLevel(s.dialectLevel),
    autoRepair: s.autoRepair !== false,
    repairTimeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_ADAPTATION_SETTINGS.repairTimeoutMs,
  };
}

function matchesPattern(modelName: string, pattern: string): boolean {
  if (!pattern) return false;
  try {
    // 允许配置为 "/regex/i"、"regex" 或纯子串
    const literal = pattern.match(/^\/(.+)\/([a-z]*)$/i);
    if (literal) {
      return new RegExp(literal[1], literal[2] || 'i').test(modelName);
    }
    if (/[\\^$.*+?()[\]{}|]/.test(pattern)) {
      return new RegExp(pattern, 'i').test(modelName);
    }
    return modelName.toLowerCase().includes(pattern.toLowerCase());
  } catch {
    return modelName.toLowerCase().includes(pattern.toLowerCase());
  }
}

/**
 * 按当前模型名匹配画像。
 * @param modelName activeEngine.model_name
 * @param settings 适配设置（可传原始或已归一化）
 */
export function matchModelProfile(
  modelName: string | null | undefined,
  settings?: ModelAdaptationSettings | NormalizedAdaptationSettings | null
): ModelProfile {
  const normalized = normalizeAdaptationSettings(settings as ModelAdaptationSettings | undefined);

  // 1) 用户手动覆盖
  if (normalized.profileOverride) {
    const override = getModelProfileById(normalized.profileOverride);
    if (override) return override;
  }

  // 2) model_name 正则匹配（按内置注册顺序）
  const name = String(modelName || '').trim();
  if (name) {
    for (const profile of MODEL_PROFILES) {
      const patterns = profile.matchRules?.modelNamePatterns || [];
      if (patterns.some((p) => matchesPattern(name, p))) {
        return profile;
      }
    }
  }

  // 3) 兜底 Generic
  return getModelProfileById(GENERIC_PROFILE_ID) || MODEL_PROFILES[MODEL_PROFILES.length - 1];
}

/** 从 TurnContext.runtime / 诊断辅助：返回画像所属家族（未知兜底 generic） */
export function profileFamilyOf(profile?: ModelProfile | null): ModelProfile['family'] {
  return profile?.family || 'generic';
}
