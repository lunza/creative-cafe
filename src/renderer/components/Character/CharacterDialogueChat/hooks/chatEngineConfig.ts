/**
 * 构造 ChatEngine 调用所需的 AIEngineConfig（[2026-12-17] 去重）
 *
 * 原 requestAIResponse / generateUserReply / polishInput 三处各自手写同一份引擎字段与采样参数透传；
 * 统一到此函数，后续新增采样参数只需改这一处，避免漏改。
 */
import type { AIEngineConfig } from '../../../Common/ChatEngine/ChatEngine.types';
import { getDefaultEngineCapabilities } from '../../../Common/ChatEngine/ChatEngine.types';
import type { EffectiveAIParams } from '../CharacterDialogueChat.types';
import { isHybridThinkingModelName } from '../../../../../shared/modelParameterPresets';

export interface BuildChatEngineConfigOptions {
  maxTokens?: number;
  /** 缺省使用 effectiveParams.temperature（摘要等场景可显式覆盖） */
  temperature?: number;
  /** 防抢话停止序列（由调用方按场景用 PromptBuilder、角色名规则构建） */
  stopSequences?: string[];
  /** 仅主对话链路透传 Agent 模式开关；工具辅助调用不传，保持配置对象无该字段 */
  agentModeActive?: boolean;
  /**
   * [2026-12-18] 用户选择「思考内容处理=折叠展示」时为 true：
   * 引擎思考模式未显式关闭（auto/undefined）且模型属于混合思考系列时，
   * 请求级自动注入 enable_thinking=true（DeepSeek V4 模板默认不思考，必须显式开启）。
   */
  preferThinking?: boolean;
}

const NUMERIC_SAMPLING_KEYS = [
  'top_p',
  'frequency_penalty',
  'presence_penalty',
  'repetition_penalty',
  'dry_multiplier',
  'dry_base',
  'dry_allowed_length',
  'no_repeat_ngram_size',
  'top_k',
  'min_p',
] as const;

export function buildChatEngineConfig(
  engine: AIEngineConfig,
  effectiveParams: EffectiveAIParams,
  options: BuildChatEngineConfigOptions,
): AIEngineConfig {
  const config: AIEngineConfig = {
    id: engine.id,
    name: engine.name,
    api_url: engine.api_url,
    api_key: engine.api_key,
    model_name: engine.model_name,
    model_series: engine.model_series,
    api_mode: engine.api_mode,
    api_key_transmission: engine.api_key_transmission,
    max_tokens: options.maxTokens,
    system_prompt: engine.system_prompt,
    temperature: options.temperature ?? effectiveParams.temperature,
    stopSequences: options.stopSequences,
    // 优先后端能力探测结果，缺省按 api_mode 推断默认值
    capabilities: engine.capabilities || getDefaultEngineCapabilities(),
    enable_chain_of_thought: engine.enable_chain_of_thought,
    // [2026-12-18] 折叠展示 + 自动思考模式 + 混合思考模型（如 DeepSeek）→ 请求级开启思考
    thinking_mode:
      engine.thinking_mode === 'on' || engine.thinking_mode === 'off'
        ? engine.thinking_mode
        : options.preferThinking === true && isHybridThinkingModelName(engine.model_name, engine.model_series)
          ? 'on'
          : engine.thinking_mode,
    use_function_calling: engine.use_function_calling,
    // [2026-12-18] 思考强度（DeepSeek V4 模板需 high/max 才注入长思考指令）
    reasoning_effort: (engine as any).reasoning_effort,
    ...(options.agentModeActive !== undefined ? { agentModeActive: options.agentModeActive } : {}),
  };

  // 可选采样参数：仅透传 effectiveParams 中存在者（与 ChatEngine.buildSamplingExtras 配套）
  for (const key of NUMERIC_SAMPLING_KEYS) {
    const value = effectiveParams[key];
    if (value !== undefined) {
      (config as unknown as Record<string, unknown>)[key] = Number(value);
    }
  }
  return config;
}
