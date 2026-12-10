import { AIEngineSetting } from '../types/setting';
import { buildChatCompletionsUrl } from '../../shared/utils/apiUrl';

/**
 * 构建完整的API URL（仅支持 chat_completion 模式）
 *
 * [2026-11-29] 改为委托共享构建器：原实现只识别「已含 /v1/chat/completions」，
 * 用户地址写成 `http://host/proxy/v1` 时会拼出 `/proxy/v1/v1/chat/completions` → 404。
 * @param apiUrl 基础API URL
 * @returns 完整的API URL
 */
export const buildApiUrl = (apiUrl: string): string => {
  return buildChatCompletionsUrl(apiUrl);
};

/**
 * 从AI引擎设置构建完整的API URL
 * @param engine AI引擎设置
 * @returns 完整的API URL
 */
export const buildEngineApiUrl = (engine: AIEngineSetting): string => {
  return buildApiUrl(engine.api_url);
};
