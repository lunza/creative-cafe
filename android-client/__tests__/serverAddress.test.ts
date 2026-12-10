/**
 * 服务器地址校验单测（Spec: fix-lan-api-shows-0.0.0.0）
 *
 * 只测纯函数 normalizeServerAddress：协议前缀清理、格式校验，
 * 以及 0.0.0.0 / localhost / 127.0.0.1 的显式拦截。
 */

import { normalizeServerAddress, ApiError } from '../src/api/client';

describe('normalizeServerAddress', () => {
  it('接受标准局域网地址并去掉协议与尾斜杠', () => {
    expect(normalizeServerAddress('192.168.1.100:8787')).toBe('192.168.1.100:8787');
    expect(normalizeServerAddress('  http://192.168.1.100:8787/  ')).toBe('192.168.1.100:8787');
    expect(normalizeServerAddress('https://10.0.0.5:8787')).toBe('10.0.0.5:8787');
    // 无端口也接受（由调用方决定默认端口）
    expect(normalizeServerAddress('my-pc')).toBe('my-pc');
  });

  it('空地址报错', () => {
    expect(() => normalizeServerAddress('   ')).toThrow(ApiError);
  });

  it('非法格式报错', () => {
    expect(() => normalizeServerAddress('192.168.1.100:8787/path')).toThrow(ApiError);
    expect(() => normalizeServerAddress('192.168.1.100:abc')).toThrow(ApiError);
  });

  it('[2026-12-07] 拦截 0.0.0.0：那是电脑端监听地址，手机无法连接', () => {
    expect(() => normalizeServerAddress('0.0.0.0:8787')).toThrow(/0\.0\.0\.0 是电脑端监听地址/);
    expect(() => normalizeServerAddress('http://0.0.0.0:8787')).toThrow(/局域网 IP/);
  });

  it('[2026-12-07] 拦截 localhost / 127.0.0.1：在手机上指向手机自身', () => {
    expect(() => normalizeServerAddress('localhost:8787')).toThrow(/指向手机自身/);
    expect(() => normalizeServerAddress('127.0.0.1:8787')).toThrow(/指向手机自身/);
  });
});
