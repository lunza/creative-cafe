import { describe, expect, it } from 'vitest';
import { buildChatCompletionsUrl, buildModelsUrl, normalizeApiBaseUrl } from '../apiUrl';

/**
 * [2026-11-29] 锁定「模型列表能通、连通性测试 404」的回归：
 * 用户引擎地址 `http://127.0.0.1:5000/proxy/v1` 已含 `/v1`，
 * 任何拼接都不能产出 `/proxy/v1/v1/chat/completions`。
 */
describe('normalizeApiBaseUrl', () => {
  it('剥掉末尾 /v1（用户报障场景）', () => {
    expect(normalizeApiBaseUrl('http://127.0.0.1:5000/proxy/v1')).toBe('http://127.0.0.1:5000/proxy');
  });

  it('剥掉末尾 /v1/ 与空白', () => {
    expect(normalizeApiBaseUrl('  http://127.0.0.1:5000/proxy/v1/  ')).toBe('http://127.0.0.1:5000/proxy');
  });

  it('剥掉完整端点后缀', () => {
    expect(normalizeApiBaseUrl('http://host/proxy/v1/chat/completions')).toBe('http://host/proxy');
    expect(normalizeApiBaseUrl('http://host/proxy/v1/completions')).toBe('http://host/proxy');
    expect(normalizeApiBaseUrl('http://host/proxy/chat/completions')).toBe('http://host/proxy');
    expect(normalizeApiBaseUrl('http://host/proxy/v1/models')).toBe('http://host/proxy');
    expect(normalizeApiBaseUrl('http://host/proxy/models')).toBe('http://host/proxy');
  });

  it('纯主机地址保持不变', () => {
    expect(normalizeApiBaseUrl('https://api.deepseek.com')).toBe('https://api.deepseek.com');
    expect(normalizeApiBaseUrl('https://api.deepseek.com/')).toBe('https://api.deepseek.com');
  });

  it('空值返回空串', () => {
    expect(normalizeApiBaseUrl('')).toBe('');
    expect(normalizeApiBaseUrl('   ')).toBe('');
  });
});

describe('buildChatCompletionsUrl', () => {
  it('地址已含 /v1 时不重复拼接', () => {
    expect(buildChatCompletionsUrl('http://127.0.0.1:5000/proxy/v1')).toBe(
      'http://127.0.0.1:5000/proxy/v1/chat/completions'
    );
  });

  it('地址已含 /v1/ 时不重复拼接', () => {
    expect(buildChatCompletionsUrl('http://127.0.0.1:5000/proxy/v1/')).toBe(
      'http://127.0.0.1:5000/proxy/v1/chat/completions'
    );
  });

  it('纯主机地址追加 /v1/chat/completions', () => {
    expect(buildChatCompletionsUrl('http://127.0.0.1:8080')).toBe(
      'http://127.0.0.1:8080/v1/chat/completions'
    );
    expect(buildChatCompletionsUrl('http://127.0.0.1:8080/')).toBe(
      'http://127.0.0.1:8080/v1/chat/completions'
    );
  });

  it('完整端点原样返回', () => {
    expect(buildChatCompletionsUrl('http://host/proxy/v1/chat/completions')).toBe(
      'http://host/proxy/v1/chat/completions'
    );
    expect(buildChatCompletionsUrl('http://host/proxy/v1/chat/completions/')).toBe(
      'http://host/proxy/v1/chat/completions'
    );
  });

  it('text_completion 模式追加 /v1/completions', () => {
    expect(buildChatCompletionsUrl('http://host/proxy/v1', 'text_completion')).toBe(
      'http://host/proxy/v1/completions'
    );
  });

  it('空值返回空串', () => {
    expect(buildChatCompletionsUrl('')).toBe('');
  });
});

describe('buildModelsUrl', () => {
  it('地址已含 /v1 时得到 /v1/models', () => {
    expect(buildModelsUrl('http://127.0.0.1:5000/proxy/v1')).toBe('http://127.0.0.1:5000/proxy/v1/models');
  });

  it('纯主机地址得到 /v1/models', () => {
    expect(buildModelsUrl('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080/v1/models');
  });

  it('空值返回空串', () => {
    expect(buildModelsUrl('')).toBe('');
  });
});
