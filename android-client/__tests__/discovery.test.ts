/**
 * 自动发现单测（Spec: redesign-mobile-minimal-chat-client / 自动发现优先）
 *
 * 只测纯逻辑：缓存命中、扫描转发、多命中排序、取消与空结果。
 * 探测函数全部由测试注入，不发起真实网络请求。
 */

import { discoverServer, type DiscoveryProbe } from '../src/api/discovery';

/** 构造可控 probe：记录调用并返回预设结果 */
function makeProbe(opts: {
  healthOk?: boolean;
  found?: string[];
  cancelled?: boolean;
}): DiscoveryProbe & { healthCalls: string[]; scanCalls: number } {
  const probe = {
    healthCalls: [] as string[],
    scanCalls: 0,
    health: async (address: string) => {
      probe.healthCalls.push(address);
      return opts.healthOk ?? false;
    },
    scan: async (scanOpts?: {
      onProgress?: (i: { done: number; total: number; found: string[] }) => void;
      signal?: AbortSignal;
    }) => {
      probe.scanCalls += 1;
      scanOpts?.onProgress?.({ done: 4, total: 8, found: [...(opts.found ?? [])] });
      return { found: [...(opts.found ?? [])], cancelled: opts.cancelled ?? false };
    },
  };
  return probe;
}

describe('discoverServer', () => {
  it('上次地址健康检查通过时直接复用，不触发扫描', async () => {
    const probe = makeProbe({ healthOk: true, found: ['10.0.0.5:8787'] });
    const result = await discoverServer({ lastAddress: '192.168.1.7:8787', probe });
    expect(result).toEqual({
      addresses: ['192.168.1.7:8787'],
      fromCache: true,
      cancelled: false,
      scanned: 0,
    });
    expect(probe.healthCalls).toEqual(['192.168.1.7:8787']);
    expect(probe.scanCalls).toBe(0);
  });

  it('缓存未命中时扫描，并按 cache → scan 顺序回报阶段', async () => {
    const probe = makeProbe({ healthOk: false, found: ['192.168.1.20:8787'] });
    const phases: Array<{ phase: string; done: number; total: number }> = [];
    const result = await discoverServer({
      lastAddress: '192.168.1.7:8787',
      probe,
      onProgress: info => phases.push({ phase: info.phase, done: info.done, total: info.total }),
    });
    expect(probe.scanCalls).toBe(1);
    expect(result.fromCache).toBe(false);
    expect(result.addresses).toEqual(['192.168.1.20:8787']);
    expect(result.scanned).toBe(4);
    expect(phases[0]).toEqual({ phase: 'cache', done: 0, total: 0 });
    expect(phases[phases.length - 1]).toEqual({ phase: 'scan', done: 4, total: 8 });
  });

  it('无历史地址时跳过健康检查直接扫描', async () => {
    const probe = makeProbe({ found: ['10.0.0.5:8787'] });
    const result = await discoverServer({ lastAddress: null, probe });
    expect(probe.healthCalls).toEqual([]);
    expect(result.fromCache).toBe(false);
    expect(result.addresses).toEqual(['10.0.0.5:8787']);
  });

  it('多命中按 192.168 > 10 > 172.16-31 排序，同段内按数字升序', async () => {
    const probe = makeProbe({
      found: [
        '10.0.0.5:8787',
        '192.168.1.100:8787',
        '172.20.0.3:8787',
        '192.168.1.9:8787',
        '10.0.0.12:8787',
      ],
    });
    const result = await discoverServer({ probe });
    expect(result.addresses).toEqual([
      '192.168.1.9:8787',
      '192.168.1.100:8787',
      '10.0.0.5:8787',
      '10.0.0.12:8787',
      '172.20.0.3:8787',
    ]);
  });

  it('重复地址去重', async () => {
    const probe = makeProbe({ found: ['192.168.1.5:8787', '192.168.1.5:8787'] });
    const result = await discoverServer({ probe });
    expect(result.addresses).toEqual(['192.168.1.5:8787']);
  });

  it('scan 报告取消时透传 cancelled', async () => {
    const probe = makeProbe({ found: [], cancelled: true });
    const result = await discoverServer({ probe });
    expect(result.cancelled).toBe(true);
    expect(result.addresses).toEqual([]);
  });

  it('signal 已 abort 时立即返回 cancelled，不发任何探测', async () => {
    const probe = makeProbe({ healthOk: true });
    const controller = new AbortController();
    controller.abort();
    const result = await discoverServer({
      lastAddress: '192.168.1.7:8787',
      probe,
      signal: controller.signal,
    });
    expect(result).toEqual({ addresses: [], fromCache: false, cancelled: true, scanned: 0 });
    expect(probe.healthCalls).toEqual([]);
    expect(probe.scanCalls).toBe(0);
  });

  it('扫描为空时返回空地址，不回退上次地址', async () => {
    const probe = makeProbe({ healthOk: false, found: [] });
    const result = await discoverServer({ lastAddress: '192.168.1.7:8787', probe });
    expect(result.addresses).toEqual([]);
    expect(result.cancelled).toBe(false);
  });
});
