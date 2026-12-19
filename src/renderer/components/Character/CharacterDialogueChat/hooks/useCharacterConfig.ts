// 角色会话配置 Hook（config 持久化到 localStorage + useChatSessionStore 单真相源）

import { useCallback, useEffect } from 'react';
import { useSettingStore } from '../../../../stores/settingStore';
import { useChatSessionStore } from '../stores/useChatSessionStore';
import type { EffectiveAIParams } from '../CharacterDialogueChat.types';
import { DEFAULT_MAX_TOKENS } from '../TokenManagement';
import { GENERIC_MODEL_PARAMS } from '../../../../../shared/modelParameterPresets';

// ==================== 角色配置 Hook ====================

const STORAGE_KEY_PREFIX = 'character-session-';

// [2026-10-20] 角色状态变更事件：任何状态落库路径（首轮初始化 / AI 每轮更新 / 清空重置 / 版本回退）
// 派发后，StatePanel 监听并静默重拉快照，修复「数值更新后角色状态页签不及时刷新」的问题。
export const CHARACTER_STATE_UPDATED_EVENT = 'creative-cafe:character-state-updated';

export function dispatchStateUpdated(chatId: string): void {
  window.dispatchEvent(new CustomEvent(CHARACTER_STATE_UPDATED_EVENT, { detail: { chatId } }));
}

export function getStoredConfig(characterCardId: string) {
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${characterCardId}`);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function saveStoredConfig(characterCardId: string, config: any) {
  try {
    localStorage.setItem(`${STORAGE_KEY_PREFIX}${characterCardId}`, JSON.stringify(config));
  } catch {
    // localStorage may be full or unavailable
  }
}

export function useCharacterConfig(characterCardId: string) {
  const setting = useSettingStore(state => state.setting);
  // 【Phase 1 / H2】config 迁入 useChatSessionStore（单一真相源）：
  // 取代原 useState + configRef 双轨模式。非 React 上下文（闭包/回调）统一通过
  // useChatSessionStore.getState().config 读取最新值，彻底消除闭包陈旧问题。
  const config = useChatSessionStore(s => s.config);
  const setConfig = useChatSessionStore(s => s.setConfig);

  useEffect(() => {
    const stored = getStoredConfig(characterCardId);
    setConfig(stored);
  }, [characterCardId, setConfig]);

  const updateConfig = useCallback((updates: Partial<Record<string, any>> | ((prev: Record<string, any> | null) => Partial<Record<string, any>>)) => {
    // 立即计算下一个状态，从 store 读取最新配置（不依赖闭包快照）
    const currentConfig = useChatSessionStore.getState().config;
    const resolvedUpdates = typeof updates === 'function' ? updates(currentConfig) : updates;
    const next = {
      ...currentConfig,
      ...resolvedUpdates,
      characterCardId,
      lastUpdated: Date.now(),
    };

    // 同步更新 store（sendMessage 等回调立即通过 getState() 读取到最新配置）
    useChatSessionStore.getState().setConfig(next);
    saveStoredConfig(characterCardId, next);
  }, [characterCardId]);

  const clearConfig = useCallback(() => {
    try {
      localStorage.removeItem(`${STORAGE_KEY_PREFIX}${characterCardId}`);
    } catch { /* ignore */ }
    useChatSessionStore.getState().setConfig(null);
  }, [characterCardId]);

  const resetParameters = useCallback(() => {
    const prev = useChatSessionStore.getState().config;
    const next = prev ? { ...prev, customParameters: undefined, lastUpdated: Date.now() } : null;
    useChatSessionStore.getState().setConfig(next);
    saveStoredConfig(characterCardId, next);
  }, [characterCardId]);

  const getEffectiveParams = useCallback((): EffectiveAIParams => {
    const currentConfig = useChatSessionStore.getState().config;
    const customParams = currentConfig?.customParameters || {};

    // 获取全局配置的AI引擎参数
    const globalEngine = (() => {
      if (!setting || !setting.aiEngines || setting.aiEngines.length === 0) return null;
      if (setting.activeEngineId) {
        return setting.aiEngines.find((e: any) => e.id === setting.activeEngineId) || setting.aiEngines[0];
      }
      return setting.aiEngines[0];
    })();

    // 参数优先级：用户自定义参数 > 全局配置 > 默认值
    const hasCustomParams = Object.keys(customParams).length > 0;
    const source = hasCustomParams ? 'custom' : 'global';

    const effectiveParams: EffectiveAIParams = {
      // 兜底值取共享"通用"模型系列模板（Spec: analyze-llamacpp-model-compatibility）
      temperature: customParams.temperature ?? globalEngine?.temperature ?? GENERIC_MODEL_PARAMS.temperature,
      max_tokens: customParams.max_tokens !== undefined ? customParams.max_tokens : (globalEngine?.max_tokens !== undefined ? globalEngine.max_tokens : DEFAULT_MAX_TOKENS),
      source,
    };

    // 可选参数：top_p
    if (customParams.top_p !== undefined) {
      effectiveParams.top_p = customParams.top_p;
    } else if (globalEngine?.top_p !== undefined) {
      effectiveParams.top_p = globalEngine.top_p;
    }

    // 可选参数：frequency_penalty
    if (customParams.frequency_penalty !== undefined) {
      effectiveParams.frequency_penalty = customParams.frequency_penalty;
    } else if (globalEngine?.frequency_penalty !== undefined) {
      effectiveParams.frequency_penalty = globalEngine.frequency_penalty;
    }

    // 可选参数：presence_penalty
    if (customParams.presence_penalty !== undefined) {
      effectiveParams.presence_penalty = customParams.presence_penalty;
    } else if (globalEngine?.presence_penalty !== undefined) {
      effectiveParams.presence_penalty = globalEngine.presence_penalty;
    }

    // 可选参数：repetition_penalty（Spec: optimize-chat-ai-intelligence / Task 6.1 / 6.3）
    // 借鉴 SillyTavern textgen/Default.json (rep_pen=1.1~1.2)，硬编码默认基线为 1.1。
    // 仅当后端 supportsRepPen=true 时由 ChatEngine 注入请求体（UI 滑块也按 capabilities 显隐）。
    if (customParams.repetition_penalty !== undefined) {
      effectiveParams.repetition_penalty = customParams.repetition_penalty;
    } else if (globalEngine?.rep_pen !== undefined) {
      // 兼容 SillyTavern 风格的 aiEngines.rep_pen 字段
      effectiveParams.repetition_penalty = globalEngine.rep_pen;
    }

    // 可选参数：DRY 采样组（Spec: optimize-chat-ai-intelligence / Task 6.4 / 6.5）
    // 借鉴 SillyTavern textgen-settings.js:143；仅当 supportsDrySampler=true 时由 ChatEngine 注入。
    // 自定义值优先，其次 aiEngines 上的同名字段，最后由 ChatEngine.buildSamplingExtras 兜底默认值。
    if (customParams.dry_multiplier !== undefined) {
      effectiveParams.dry_multiplier = customParams.dry_multiplier;
    } else if (globalEngine?.dry_multiplier !== undefined) {
      effectiveParams.dry_multiplier = globalEngine.dry_multiplier;
    }
    if (customParams.dry_base !== undefined) {
      effectiveParams.dry_base = customParams.dry_base;
    } else if (globalEngine?.dry_base !== undefined) {
      effectiveParams.dry_base = globalEngine.dry_base;
    }
    if (customParams.dry_allowed_length !== undefined) {
      effectiveParams.dry_allowed_length = customParams.dry_allowed_length;
    } else if (globalEngine?.dry_allowed_length !== undefined) {
      effectiveParams.dry_allowed_length = globalEngine.dry_allowed_length;
    }
    if (customParams.no_repeat_ngram_size !== undefined) {
      effectiveParams.no_repeat_ngram_size = customParams.no_repeat_ngram_size;
    } else if (globalEngine?.no_repeat_ngram_size !== undefined) {
      effectiveParams.no_repeat_ngram_size = globalEngine.no_repeat_ngram_size;
    }
    // top_k / min_p 合并
    if (customParams.top_k !== undefined) {
      effectiveParams.top_k = customParams.top_k;
    } else if (globalEngine?.top_k !== undefined) {
      effectiveParams.top_k = globalEngine.top_k;
    }
    if (customParams.min_p !== undefined) {
      effectiveParams.min_p = customParams.min_p;
    } else if (globalEngine?.min_p !== undefined) {
      effectiveParams.min_p = globalEngine.min_p;
    }

    return effectiveParams;
  }, [config, setting]);

  return { config, updateConfig, clearConfig, resetParameters, getEffectiveParams };
}
