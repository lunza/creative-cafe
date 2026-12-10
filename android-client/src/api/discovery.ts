/**
 * 自动发现 PC 端服务（Spec: redesign-mobile-minimal-chat-client / 自动发现优先）
 *
 * 连接流程：先用上次成功地址做一次健康检查（命中即连，最快），
 * 失败再扫描常见网段（复用 scanLanServers，校验 service 标识）。
 * 探测函数可注入，便于单测（不发起真实请求、不依赖真实网络环境）。
 */

import { checkHealth } from './client';
import {
  LAN_API_SERVICE_ID,
  buildPreferredPrefixes,
  scanLanServers,
  subnetPrefixOf,
} from './scan';

export interface DiscoveryProbe {
  /** 健康检查：返回 true 表示是 Creative Café 服务 */
  health: (address: string) => Promise<boolean>;
  /** 网段扫描：复用 scanLanServers 语义 */
  scan: (opts?: {
    onProgress?: (i: { done: number; total: number; found: string[] }) => void;
    signal?: AbortSignal;
  }) => Promise<{ found: string[]; cancelled: boolean }>;
}

export interface DiscoveryResult {
  /** 可直接连接的 host:port */
  addresses: string[];
  /** 是否由上次地址直接命中 */
  fromCache: boolean;
  cancelled: boolean;
  /** 扫描阶段实际探测数（来自缓存命中时为 0） */
  scanned: number;
}

/** 默认探测实现：真实健康检查 + 真实网段扫描 */
function createDefaultProbe(lastAddress?: string | null): DiscoveryProbe {
  return {
    health: address =>
      checkHealth(address)
        .then(i => i.status === 'ok' && i.service === LAN_API_SERVICE_ID)
        .catch(() => false),
    scan: opts =>
      scanLanServers({
        preferredPrefixes: buildPreferredPrefixes(lastAddress),
        onProgress: opts?.onProgress,
        signal: opts?.signal,
      }).then(r => ({ found: r.found, cancelled: r.cancelled })),
  };
}

/**
 * 网段优先级：家用环境最常见的是 192.168.x，其次 10.x，再次 172.16-31.x；
 * 其余网段排最后（扫描理论上不会产生，属于兜底）。
 */
function subnetRank(address: string): number {
  const prefix = subnetPrefixOf(address);
  if (!prefix) return 3;
  const [first, second] = prefix.split('.').map(Number);
  if (first === 192 && second === 168) return 0;
  if (first === 10) return 1;
  if (first === 172 && second >= 16 && second <= 31) return 2;
  return 3;
}

/** IPv4 四段数值（非法地址返回空数组，交由排序兜底） */
function octetsOf(address: string): number[] {
  const host = address.split(':')[0];
  const parts = host.split('.');
  if (parts.length !== 4) return [];
  const octets = parts.map(Number);
  return octets.every(n => Number.isFinite(n) && n >= 0 && n <= 255) ? octets : [];
}

/** 同段内按地址数字升序（先比 IPv4 四段，再比端口） */
function compareAddress(a: string, b: string): number {
  const rankDiff = subnetRank(a) - subnetRank(b);
  if (rankDiff !== 0) return rankDiff;
  const octetsA = octetsOf(a);
  const octetsB = octetsOf(b);
  for (let i = 0; i < 4; i += 1) {
    const diff = (octetsA[i] ?? 0) - (octetsB[i] ?? 0);
    if (diff !== 0) return diff;
  }
  const portA = Number(a.split(':')[1] ?? 0);
  const portB = Number(b.split(':')[1] ?? 0);
  return (Number.isFinite(portA) ? portA : 0) - (Number.isFinite(portB) ? portB : 0);
}

/** 去重 + 排序，其余结果原样透出 */
function normalizeAddresses(found: ReadonlyArray<string>): string[] {
  return Array.from(new Set(found)).sort(compareAddress);
}

export async function discoverServer(opts: {
  lastAddress?: string | null;
  /** 缺省使用真实实现 */
  probe?: DiscoveryProbe;
  onProgress?: (info: {
    phase: 'cache' | 'scan';
    done: number;
    total: number;
    found: string[];
  }) => void;
  signal?: AbortSignal;
}): Promise<DiscoveryResult> {
  const { lastAddress, probe: injectedProbe, onProgress, signal } = opts;
  if (signal?.aborted) {
    return { addresses: [], fromCache: false, cancelled: true, scanned: 0 };
  }

  const probe = injectedProbe ?? createDefaultProbe(lastAddress);

  if (lastAddress) {
    const ok = await probe.health(lastAddress);
    if (signal?.aborted) {
      return { addresses: [], fromCache: false, cancelled: true, scanned: 0 };
    }
    if (ok) {
      return { addresses: [lastAddress], fromCache: true, cancelled: false, scanned: 0 };
    }
  }

  // 缓存未命中才扫描：先报一次 cache 阶段的起点（total 用 0 表示「无确定总量」），
  // 让界面明确「上次地址没连上、现在转入网段扫描」
  onProgress?.({ phase: 'cache', done: 0, total: 0, found: [] });

  // scanned 取进度里最大的 done（探测接口本身不回传总数）
  let scanned = 0;
  const result = await probe.scan({
    signal,
    onProgress: info => {
      scanned = Math.max(scanned, info.done);
      onProgress?.({ phase: 'scan', done: info.done, total: info.total, found: info.found });
    },
  });

  const cancelled = Boolean(result.cancelled) || Boolean(signal?.aborted);
  return {
    addresses: normalizeAddresses(result.found),
    fromCache: false,
    cancelled,
    scanned,
  };
}
