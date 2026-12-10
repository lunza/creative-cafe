import { describe, expect, it } from 'vitest';
import {
  extractFromLlamaCppProps,
  extractFromLmStudioModels,
  extractFromModelEntry,
  extractFromOllamaShow,
  pickPositiveInt,
} from '../modelMetadataProbe';

/**
 * [2026-11-30] 锁定「测试连通性自动探测模型属性」的解析口径。
 * 原则（用户需求）：只用接口真实字段，探测不到就 undefined，禁止估算。
 */
describe('pickPositiveInt', () => {
  it('取正整数并向下取整', () => {
    expect(pickPositiveInt({ n: 4096.9 }, ['n'])).toBe(4096);
  });

  it('支持字符串数字', () => {
    expect(pickPositiveInt({ n: '8192' }, ['n'])).toBe(8192);
  });

  it('0 / 负数 / 非数字一律视为未暴露', () => {
    expect(pickPositiveInt({ n: 0 }, ['n'])).toBeUndefined();
    expect(pickPositiveInt({ n: -1 }, ['n'])).toBeUndefined();
    expect(pickPositiveInt({ n: 'abc' }, ['n'])).toBeUndefined();
    expect(pickPositiveInt(null, ['n'])).toBeUndefined();
  });

  it('支持嵌套键，并按候选顺序命中', () => {
    expect(pickPositiveInt({ a: { b: 2048 } }, ['c', 'a.b'])).toBe(2048);
  });
});

describe('extractFromModelEntry', () => {
  it('vLLM：读取 max_model_len 与 max_output_tokens', () => {
    const payload = {
      object: 'list',
      data: [{ id: 'qwen3-27b', object: 'model', max_model_len: 32768, max_output_tokens: 8192 }],
    };
    expect(extractFromModelEntry(payload, 'qwen3-27b')).toEqual({
      contextWindow: 32768,
      maxOutputTokens: 8192,
      matchedId: 'qwen3-27b',
    });
  });

  it('支持 max_context_length / context_length 等别名', () => {
    expect(extractFromModelEntry({ data: [{ id: 'm', max_context_length: 16384 }] }, 'm').contextWindow).toBe(16384);
    expect(extractFromModelEntry({ data: [{ id: 'm', context_length: 8192 }] }, 'm').contextWindow).toBe(8192);
  });

  it('模型 id 大小写不一致时仍能精确匹配', () => {
    const payload = { data: [{ id: 'ProxyModel', max_model_len: 4096 }] };
    expect(extractFromModelEntry(payload, 'proxymodel').matchedId).toBe('ProxyModel');
  });

  it('用户网关只返回 id/object/created/owned_by 时不给任何数值', () => {
    const payload = {
      data: [{ created: 0, id: 'ProxyModel', object: 'model', owned_by: 'proxy-gateway' }],
    };
    expect(extractFromModelEntry(payload, 'ProxyModel')).toEqual({
      contextWindow: undefined,
      maxOutputTokens: undefined,
      matchedId: 'ProxyModel',
    });
  });

  it('响应不是 data[] 时返回空对象', () => {
    expect(extractFromModelEntry({ error: 'x' }, 'm')).toEqual({});
    expect(extractFromModelEntry(null, 'm')).toEqual({});
  });
});

describe('extractFromLlamaCppProps', () => {
  it('llama.cpp：读取 default_generation_settings.n_ctx', () => {
    expect(extractFromLlamaCppProps({ default_generation_settings: { n_ctx: 8192 } }).contextWindow).toBe(8192);
  });

  it('兼容顶层 n_ctx', () => {
    expect(extractFromLlamaCppProps({ n_ctx: 4096 }).contextWindow).toBe(4096);
  });

  it('没有字段时为 undefined', () => {
    expect(extractFromLlamaCppProps({}).contextWindow).toBeUndefined();
  });
});

describe('extractFromLmStudioModels', () => {
  it('LM Studio：读取 max_context_length', () => {
    const payload = { data: [{ id: 'qwen2.5-7b', max_context_length: 32768 }] };
    expect(extractFromLmStudioModels(payload, 'qwen2.5-7b')).toEqual({
      contextWindow: 32768,
      matchedId: 'qwen2.5-7b',
    });
  });
});

describe('extractFromOllamaShow', () => {
  it('Ollama：取任意 *context_length 键', () => {
    const payload = { model_info: { 'llama.context_length': 8192, 'general.parameter_count': 7 } };
    expect(extractFromOllamaShow(payload).contextWindow).toBe(8192);
  });

  it('没有 context_length 时为 undefined', () => {
    expect(extractFromOllamaShow({ model_info: { 'llama.embedding_length': 4096 } }).contextWindow).toBeUndefined();
  });
});
