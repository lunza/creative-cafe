/**
 * [2026-11-30] 模型元数据探测（测试连通性时调用）。
 *
 * 设计约束（用户 2026-11-30 明确）：
 * 1. **只回填接口真实暴露的值**，探测不到就留空 + 提示，绝不用「上下文 ÷ 4」之类估算污染配置；
 * 2. 覆盖多个常见运行时，按顺序找第一个可信来源：
 *    - `GET  {base}/v1/models`        （vLLM: `max_model_len`；部分网关带自定义字段）
 *    - `GET  {base}/props`            （llama.cpp llama-server: `default_generation_settings.n_ctx`）
 *    - `GET  {base}/api/v0/models`    （LM Studio: `max_context_length`）
 *    - `POST {base}/api/show`         （Ollama: `model_info["*.context_length"]`）
 * 3. 任一来源失败都不阻断其余来源，全部失败时返回 `notes` 说明原因。
 *
 * 纯提取函数单独导出，便于用真实响应样本做单测。
 */
import type { AIModelMetadata } from '../../../shared/types/aiModelMetadata';
import { buildModelsUrl, normalizeApiBaseUrl } from '../../../shared/utils/apiUrl';

const PROBE_TIMEOUT_MS = 6000;

/** 统一转正整数（排除 0 / 负数 / 非数字 / 字符串数字以外的垃圾值） */
function toPositiveInt(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
  }
  return undefined;
}

/** 从对象里按候选键（支持 `a.b` 嵌套）取第一个正整数 */
export function pickPositiveInt(source: unknown, keys: readonly string[]): number | undefined {
  if (!source || typeof source !== 'object') return undefined;
  const record = source as Record<string, unknown>;
  for (const key of keys) {
    const parts = key.split('.');
    let cur: unknown = record;
    for (const part of parts) {
      if (!cur || typeof cur !== 'object') { cur = undefined; break; }
      cur = (cur as Record<string, unknown>)[part];
    }
    const n = toPositiveInt(cur);
    if (n !== undefined) return n;
  }
  return undefined;
}

/** 上下文窗口候选键（不同运行时的命名习惯） */
const CONTEXT_KEYS = [
  'max_model_len',
  'max_context_length',
  'context_length',
  'context_window',
  'n_ctx',
  'meta.n_ctx_train',
  'meta.n_ctx',
  'details.context_length',
] as const;

/** 最大输出 token 候选键（只有显式声明才采用） */
const MAX_OUTPUT_KEYS = [
  'max_output_tokens',
  'max_completion_tokens',
  'max_tokens',
  'meta.max_output_tokens',
  'details.max_output_tokens',
] as const;

/** 从 `/v1/models` 的 data[] 中匹配模型条目并提取属性 */
export function extractFromModelEntry(
  payload: unknown,
  modelName: string
): { contextWindow?: number; maxOutputTokens?: number; matchedId?: string } {
  const data = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return {};

  const byId = data.find((item) => {
    const id = (item as { id?: unknown })?.id;
    return typeof id === 'string' && id === modelName;
  }) as Record<string, unknown> | undefined;

  // 精确未命中时退化到大小写不敏感匹配（部分网关大小写不一致）
  const matched = byId ?? (data.find((item) => {
    const id = (item as { id?: unknown })?.id;
    return typeof id === 'string' && id.toLowerCase() === modelName.toLowerCase();
  }) as Record<string, unknown> | undefined);

  const target = matched ?? (data[0] as Record<string, unknown> | undefined);
  if (!target) return {};

  return {
    contextWindow: pickPositiveInt(target, CONTEXT_KEYS),
    maxOutputTokens: pickPositiveInt(target, MAX_OUTPUT_KEYS),
    matchedId: typeof target.id === 'string' ? target.id : undefined,
  };
}

/** llama.cpp llama-server `/props`：`default_generation_settings.n_ctx` 即实际上下文窗口 */
export function extractFromLlamaCppProps(payload: unknown): { contextWindow?: number } {
  const contextWindow =
    pickPositiveInt(payload, ['default_generation_settings.n_ctx', 'n_ctx']) ??
    // 部分版本把 n_ctx 放在 default_generation_settings.params 之外，兜底再找一层
    pickPositiveInt((payload as { default_generation_settings?: { params?: unknown } })?.default_generation_settings?.params, ['n_ctx']);
  return { contextWindow };
}

/** LM Studio `/api/v0/models`：条目 `max_context_length` */
export function extractFromLmStudioModels(
  payload: unknown,
  modelName: string
): { contextWindow?: number; matchedId?: string } {
  const data = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return {};
  const list = data as Array<Record<string, unknown>>;
  const matched = list.find((item) => item.id === modelName)
    ?? list.find((item) => typeof item.id === 'string' && item.id.toLowerCase() === modelName.toLowerCase());
  const target = matched ?? list[0];
  if (!target) return {};
  return {
    contextWindow: pickPositiveInt(target, ['max_context_length', 'context_length', 'max_model_len']),
    matchedId: typeof target.id === 'string' ? target.id : undefined,
  };
}

/**
 * Ollama `/api/show`：`model_info` 的键带架构前缀（如 `llama.context_length` / `qwen2.context_length`），
 * 因此遍历所有以 `context_length` 结尾的键。
 */
export function extractFromOllamaShow(payload: unknown): { contextWindow?: number } {
  const modelInfo = (payload as { model_info?: unknown } | null)?.model_info;
  if (!modelInfo || typeof modelInfo !== 'object') return {};
  for (const [key, value] of Object.entries(modelInfo as Record<string, unknown>)) {
    if (/context_length$/i.test(key)) {
      const n = toPositiveInt(value);
      if (n !== undefined) return { contextWindow: n };
    }
  }
  return {};
}

interface ProbeOptions {
  apiUrl: string;
  apiKey?: string;
  modelName: string;
}

/** 带超时的 JSON 请求；失败返回 undefined（不抛错，交由上层记录 notes） */
async function fetchJson(
  url: string,
  init: RequestInit
): Promise<{ ok: boolean; status: number; json?: unknown }> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    if (!response.ok) return { ok: false, status: response.status };
    const json = await response.json().catch(() => undefined);
    return { ok: true, status: response.status, json };
  } catch {
    return { ok: false, status: 0 };
  }
}

/**
 * 探测模型元数据。任一来源成功即停止寻找上下文窗口；全部失败返回带 notes 的空结果。
 */
export async function probeModelMetadata(options: ProbeOptions): Promise<AIModelMetadata> {
  const { apiUrl, apiKey, modelName } = options;
  const notes: string[] = [];
  const base = normalizeApiBaseUrl(apiUrl);

  const metadata: AIModelMetadata = { modelId: modelName, notes };

  if (!base) {
    notes.push('未配置 API 地址，跳过元数据探测');
    return metadata;
  }

  const authHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) authHeaders['Authorization'] = `Bearer ${apiKey.trim()}`;

  // ① /v1/models —— 覆盖面最广（vLLM / 部分网关带扩展字段）
  const modelsUrl = buildModelsUrl(base);
  const modelsResp = await fetchJson(modelsUrl, { method: 'GET', headers: authHeaders });
  if (modelsResp.ok) {
    const extracted = extractFromModelEntry(modelsResp.json, modelName);
    if (extracted.matchedId) metadata.modelId = extracted.matchedId;
    if (extracted.contextWindow) {
      metadata.contextWindow = extracted.contextWindow;
      metadata.contextWindowSource = 'v1/models';
    }
    if (extracted.maxOutputTokens) {
      metadata.maxOutputTokens = extracted.maxOutputTokens;
      metadata.maxOutputTokensSource = 'v1/models';
    }
    if (!extracted.contextWindow && !extracted.maxOutputTokens) {
      notes.push('/v1/models 未返回上下文长度/输出上限字段');
    }
  } else {
    notes.push(`/v1/models 请求失败（HTTP ${modelsResp.status || '网络错误'}）`);
  }

  // ② llama.cpp /props —— 只在还没拿到上下文窗口时尝试
  if (!metadata.contextWindow) {
    const propsResp = await fetchJson(`${base}/props`, { method: 'GET', headers: authHeaders });
    if (propsResp.ok) {
      const extracted = extractFromLlamaCppProps(propsResp.json);
      if (extracted.contextWindow) {
        metadata.contextWindow = extracted.contextWindow;
        metadata.contextWindowSource = 'props';
      }
    }
  }

  // ③ LM Studio /api/v0/models
  if (!metadata.contextWindow) {
    const lmResp = await fetchJson(`${base}/api/v0/models`, { method: 'GET', headers: authHeaders });
    if (lmResp.ok) {
      const extracted = extractFromLmStudioModels(lmResp.json, modelName);
      if (extracted.contextWindow) {
        metadata.contextWindow = extracted.contextWindow;
        metadata.contextWindowSource = 'api/v0/models';
      }
    }
  }

  // ④ Ollama /api/show
  if (!metadata.contextWindow) {
    const ollamaResp = await fetchJson(`${base}/api/show`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: modelName }),
    });
    if (ollamaResp.ok) {
      const extracted = extractFromOllamaShow(ollamaResp.json);
      if (extracted.contextWindow) {
        metadata.contextWindow = extracted.contextWindow;
        metadata.contextWindowSource = 'api/show';
      }
    }
  }

  if (!metadata.contextWindow) {
    notes.push('未从该接口探测到上下文窗口（已保留引擎原值）');
  }
  if (!metadata.maxOutputTokens) {
    notes.push('未探测到最大输出 token（不做估算，已保留原值）');
  }

  return metadata;
}
