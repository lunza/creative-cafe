/**
 * 局域网自动扫描单测（Spec: fix-lan-api-shows-0.0.0.0 / auto-scan）
 *
 * 只测纯逻辑：候选构造、网段解析、命中判定与取消。
 * 探测函数由测试注入，不发起真实网络请求。
 */

import {
  buildScanCandidates,
  subnetPrefixOf,
  scanLanServers,
  buildPreferredPrefixes,
  buildScanFailureHint,
  DEFAULT_SCAN_PORT,
} from '../src/api/scan';

describe('buildScanCandidates', () => {
  it('所有网段的网关（.1）排在最前', () => {
    const candidates = buildScanCandidates(8787, ['192.168.1', '10.0.0']);
    expect(candidates[0].host).toBe('192.168.1.1');
    expect(candidates[1].host).toBe('10.0.0.1');
    expect(candidates[0].url).toBe('http://192.168.1.1:8787');
  });

  it('每个网段展开 .1~.254，总数正确', () => {
    const candidates = buildScanCandidates(8787, ['192.168.1']);
    expect(candidates).toHaveLength(254);
    expect(candidates[candidates.length - 1].host).toBe('192.168.1.254');
  });

  it('非法端口回退默认 8787', () => {
    expect(buildScanCandidates(0, ['192.168.1'])[0].url).toContain(':8787');
    expect(buildScanCandidates(-5, ['192.168.1'])[0].url).toContain(`:${DEFAULT_SCAN_PORT}`);
  });
});

describe('subnetPrefixOf', () => {
  it('从地址或 host:port 中提取 /24 前缀', () => {
    expect(subnetPrefixOf('192.168.1.37')).toBe('192.168.1');
    expect(subnetPrefixOf('192.168.31.5:8787')).toBe('192.168.31');
    expect(subnetPrefixOf(' 10.0.0.9 ')).toBe('10.0.0');
  });

  it('非法输入返回 null', () => {
    expect(subnetPrefixOf('192.168.1')).toBeNull();
    expect(subnetPrefixOf('192.168.1.999')).toBeNull();
    expect(subnetPrefixOf('my-pc:8787')).toBeNull();
    expect(subnetPrefixOf(null)).toBeNull();
  });
});

describe('scanLanServers', () => {
  it('只返回探测命中的地址，格式为 host:port', async () => {
    const probed: string[] = [];
    const result = await scanLanServers({
      port: 8787,
      concurrency: 8,
      probe: async url => {
        probed.push(url);
        // 仅 192.168.1.23 精确命中（避免 .230 之类的子串误判）
        return url === 'http://192.168.1.23:8787';
      },
    });
    expect(result.found).toEqual(['192.168.1.23:8787']);
    expect(result.cancelled).toBe(false);
    expect(probed.length).toBe(result.scanned);
  });

  it('优先扫描上次成功地址所在网段', async () => {
    const seen: string[] = [];
    await scanLanServers({
      concurrency: 1,
      preferredPrefixes: buildPreferredPrefixes('192.168.9.7:8787'),
      probe: async url => {
        seen.push(url);
        return true; // 立刻命中即继续，这里只关心首个探测地址
      },
    });
    expect(seen[0]).toBe('http://192.168.9.1:8787');
  });

  it('取消后停止扫描并标记 cancelled', async () => {
    const controller = new AbortController();
    const result = await scanLanServers({
      concurrency: 4,
      signal: controller.signal,
      probe: async () => {
        controller.abort();
        return false;
      },
    });
    expect(result.cancelled).toBe(true);
    expect(result.found).toEqual([]);
    expect(result.scanned).toBeLessThan(254 * 10);
  });

  it('进度回调会报告已完成数量与命中地址', async () => {
    let lastProgress: { done: number; total: number; found: string[] } | null = null;
    await scanLanServers({
      concurrency: 16,
      preferredPrefixes: ['192.168.1'],
      probe: async url => url.includes('192.168.1.10'),
      onProgress: info => { lastProgress = info; },
    });
    expect(lastProgress).not.toBeNull();
    expect(lastProgress!.done).toBeGreaterThan(0);
    expect(lastProgress!.found).toContain('192.168.1.10:8787');
  });
});

describe('buildScanFailureHint', () => {
  it('包含端口与四条排查建议', () => {
    const hint = buildScanFailureHint(8787);
    expect(hint).toContain('端口 8787');
    expect(hint).toContain('同一个 WiFi');
    expect(hint).toContain('局域网 API');
    expect(hint).toContain('防火墙');
    expect(hint).toContain('手动输入');
  });
});
