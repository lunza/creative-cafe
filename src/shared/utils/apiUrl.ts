/**
 * [2026-11-29] OpenAI 兼容 API 端点 URL 的**单一真源**。
 *
 * ============ 为什么需要集中（用户报障） ============
 * 用户在 AI 引擎里填 `http://127.0.0.1:5000/proxy/v1`（地址本身已含 `/v1`）：
 *   - 「获取模型列表」走 `ai:listModels`，它会先规范化再拼 `/models` → `.../proxy/v1/models` → 200；
 *   - 「测试连通性」以及各条聊天链路则各自内联拼 `.../v1/chat/completions`，
 *     最终请求变成 `.../proxy/v1/v1/chat/completions` → **HTTP 404 NOT FOUND**。
 * 全仓曾有 20+ 处同款内联拼接（渲染层 / 主进程 / 记忆整理 / 世界书 / 局域网 API），
 * 任一处漏改都会再次出现「模型列表能通、聊天/测试 404」的割裂现象，故统一收口到本文件。
 *
 * ============ 语义约定 ============
 * - `normalizeApiBaseUrl`：返回「不含版本段、不含端点后缀」的基础地址
 *   （`.../proxy/v1/chat/completions` → `.../proxy`）。
 * - `buildChatCompletionsUrl`：已带完整端点的地址原样返回；否则基础地址 + `/v1/chat/completions`。
 * - `buildModelsUrl`：基础地址 + `/v1/models`。
 * 三者均为纯函数，便于单测锁定行为。
 */

/** 允许从用户配置里被剥掉的端点后缀（从长到短匹配，避免 /completions 抢在 /chat/completions 前） */
const ENDPOINT_SUFFIX_PATTERNS: readonly RegExp[] = [
  /\/v1\/chat\/completions$/i,
  /\/chat\/completions$/i,
  /\/v1\/completions$/i,
  /\/completions$/i,
  /\/v1\/models$/i,
  /\/models$/i,
  /\/v1\/embeddings$/i,
  /\/embeddings$/i,
];

/** API 模式：目前仅 chat_completion 在用，text_completion 保留备用（与引擎设置 api_mode 对齐） */
export type ApiMode = 'chat_completion' | 'text_completion';

/**
 * 规范化 API 基础地址：去空白、去末尾斜杠、去端点后缀、去末尾版本段 `/v1`。
 * 空输入返回空串（调用方自行决定是否报错）。
 */
export function normalizeApiBaseUrl(apiUrl: string): string {
  let base = (apiUrl || '').trim().replace(/\/+$/, '');

  // 循环剥离，兼容 `.../v1/chat/completions/`、`.../v1/models` 之类的组合写法
  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of ENDPOINT_SUFFIX_PATTERNS) {
      if (pattern.test(base)) {
        base = base.replace(pattern, '').replace(/\/+$/, '');
        changed = true;
      }
    }
  }

  // 版本段由本模块统一追加，先剥掉，避免出现 /v1/v1
  if (/\/v1$/i.test(base)) {
    base = base.slice(0, -3);
  }

  return base;
}

/**
 * 构建 chat completions 端点。
 * 已带 `/chat/completions` 或 `/v1/completions` 的地址视为完整端点，原样返回（只去掉末尾斜杠）。
 */
export function buildChatCompletionsUrl(apiUrl: string, apiMode: ApiMode = 'chat_completion'): string {
  const raw = (apiUrl || '').trim().replace(/\/+$/, '');
  if (!raw) return '';

  if (/\/chat\/completions$/i.test(raw) || /\/v1\/completions$/i.test(raw)) {
    return raw;
  }

  const base = normalizeApiBaseUrl(raw);
  if (!base) return '';

  return apiMode === 'text_completion' ? `${base}/v1/completions` : `${base}/v1/chat/completions`;
}

/** 构建模型列表端点（OpenAI 兼容 `/v1/models`）。 */
export function buildModelsUrl(apiUrl: string): string {
  const base = normalizeApiBaseUrl(apiUrl);
  return base ? `${base}/v1/models` : '';
}
