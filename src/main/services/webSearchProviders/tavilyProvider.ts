/**
 * Tavily 搜索 Provider —— AI 优化的搜索 API（需 API key）
 *
 * 来源：spec: add-agent-web-search-tool §Requirement: 可插拔搜索 Provider
 *       Scenario: Tavily API 搜索
 * 决策：调用 https://api.tavily.com/search POST 端点，返回 AI 优化的搜索结果
 *       （content 字段比普通搜索引擎摘要更丰富）。
 *
 * 实现要点：
 *  1. POST https://api.tavily.com/search
 *  2. body: { query, api_key, max_results, search_depth: 'advanced',
 *            include_answer: false }
 *  3. 响应: { results: [{ title, content, url }] }，content → snippet
 *  4. API key 缺失 → 抛出 `Tavily API key is required. Configure it in
 *     Settings → Web Search.`
 *  5. 超时控制（AbortController，默认 10s）
 *  6. 错误处理：网络错误 / 非 200（含错误正文）→ 抛出明确错误
 *  7. 后处理：allowedDomains 过滤 + maxResults 截断
 */

import type { WebSearchProvider, SearchResult, SearchOptions } from './types';
import {
  fetchSearchJson,
  normalizeJsonResults,
  postProcessResults,
  DEFAULT_TIMEOUT_MS,
} from './providerUtils';

const TAVILY_ENDPOINT = 'https://api.tavily.com/search';

/** Tavily API 响应结构（仅声明用到的字段） */
interface TavilyResponse {
  results?: Array<{
    title?: string;
    content?: string;
    url?: string;
  }>;
}

/**
 * Tavily 搜索 provider（需 API key）。
 *
 * 用法：
 *   const provider = new TavilyProvider('tvly-xxxx');
 *   const results = await provider.search('hello world', { maxResults: 5 });
 */
export class TavilyProvider implements WebSearchProvider {
  readonly name = 'tavily';
  readonly requiresApiKey = true;

  constructor(private readonly apiKey: string = '') {}

  async search(
    query: string,
    options: SearchOptions
  ): Promise<SearchResult[]> {
    const trimmedQuery = query?.trim();
    if (!trimmedQuery) {
      return [];
    }
    if (!this.apiKey || !this.apiKey.trim()) {
      throw new Error(
        'Tavily API key is required. Configure it in Settings → Web Search.'
      );
    }

    const timeoutMs = options.timeout ?? DEFAULT_TIMEOUT_MS;
    const maxResults = options.maxResults ?? 5;
    const body = {
      query: trimmedQuery,
      api_key: this.apiKey,
      max_results: maxResults,
      search_depth: 'advanced' as const,
      include_answer: false,
    };

    const data = await fetchSearchJson<TavilyResponse>(
      'Tavily',
      TAVILY_ENDPOINT,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      timeoutMs
    );
    return postProcessResults(normalizeJsonResults(data.results, 'tavily'), options);
  }
}

/**
 * 工厂函数：创建 Tavily provider 实例。
 * @param apiKey Tavily API key（缺省时 search() 会抛出明确错误）
 */
export function createTavilyProvider(apiKey: string = ''): TavilyProvider {
  return new TavilyProvider(apiKey);
}
