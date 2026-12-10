/**
 * 局域网服务自动发现（Spec: fix-lan-api-shows-0.0.0.0 / auto-scan）
 *
 * 背景：电脑端日志里的 0.0.0.0 不是可连接地址，用户手填真实 IP 又容易填错。
 * React Native 没有内置「读取本机 WiFi IP」的 API（需要额外原生模块），
 * 因此采用纯 JS 方案：并发探测常见内网网段的 `GET /api/health`，
 * 用工信标识 `service === 'creative-cafe-lan-api'` 确认是自家服务，避免误连其他 8787 服务。
 *
 * 设计要点：
 * - 候选网段按家用路由器常见程度排序（小米 31、华为 3、TP-Link 0/1 等）；
 * - 每个请求独立超时（默认 600ms），并限制并发，扫描过程可取消；
 * - 先探测各网段的网关地址（.1），命中概率最高；
 * - 网络探测函数可注入，便于单测（不发起真实请求）。
 */

import { ApiError } from './client';

/** 电脑端 LAN API 的 health 响应标识 */
export const LAN_API_SERVICE_ID = 'creative-cafe-lan-api';

/** 默认扫描端口 */
export const DEFAULT_SCAN_PORT = 8787;

/** 每个候选地址的探测超时（毫秒） */
export const SCAN_PROBE_TIMEOUT_MS = 600;

/** 并发探测数量上限 */
export const SCAN_CONCURRENCY = 24;

/**
 * 常见家用/办公内网 /24 前缀，按命中概率排序。
 * 192.168.31.x = 小米；192.168.3.x = 华为；192.168.1.x / 0.x = TP-Link、华硕等；
 * 10.x / 172.16-31.x 为企业网与部分路由器默认段。
 */
export const COMMON_SUBNET_PREFIXES: ReadonlyArray<string> = [
  '192.168.31',
  '192.168.1',
  '192.168.0',
  '192.168.3',
  '192.168.2',
  '10.0.0',
  '10.0.1',
  '192.168.4',
  '192.168.5',
  '172.16.0',
];

export interface ScanCandidate {
  host: string;
  url: string;
}

/**
 * 构造扫描候选列表：先所有网段的网关（.1），再按网段顺序展开 .2~.254。
 * 这样最常见的「路由器网段 .1 上的电脑」会最先被探测到。
 */
export function buildScanCandidates(
  port: number = DEFAULT_SCAN_PORT,
  prefixes: ReadonlyArray<string> = COMMON_SUBNET_PREFIXES
): ScanCandidate[] {
  const safePort = Number.isFinite(port) && port > 0 ? Math.floor(port) : DEFAULT_SCAN_PORT;
  const gateways: ScanCandidate[] = [];
  const others: ScanCandidate[] = [];
  for (const prefix of prefixes) {
    for (let i = 1; i <= 254; i += 1) {
      const host = `${prefix}.${i}`;
      const candidate = { host, url: `http://${host}:${safePort}` };
      if (i === 1) gateways.push(candidate);
      else others.push(candidate);
    }
  }
  return [...gateways, ...others];
}

/** 从地址文本中提取 /24 前缀（支持 host:port；非法返回 null） */
export function subnetPrefixOf(address: string | null | undefined): string | null {
  if (!address) return null;
  // 去掉端口（192.168.1.37:8787）与前后空白
  const host = String(address).trim().split(':')[0];
  const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return null;
  const octets = [match[1], match[2], match[3], match[4]].map(Number);
  if (octets.some(p => !Number.isFinite(p) || p < 0 || p > 255)) return null;
  return `${octets[0]}.${octets[1]}.${octets[2]}`;
}

/** health 响应（仅取校验所需字段） */
interface HealthPayload {
  status?: string;
  service?: string;
}

/** 单次探测函数签名（可注入以便单测） */
export type ProbeFn = (url: string, timeoutMs: number, signal?: AbortSignal) => Promise<boolean>;

/** 默认探测实现：GET /api/health，校验状态与服务标识 */
export const defaultProbe: ProbeFn = async (url, timeoutMs, externalSignal) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    const res = await fetch(`${url}/api/health`, { method: 'GET', signal: controller.signal });
    if (!res.ok) return false;
    const body = (await res.json()) as HealthPayload;
    return body?.service === LAN_API_SERVICE_ID;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }
};

export interface ScanOptions {
  port?: number;
  /** 额外优先扫描的 /24 前缀（例如用户上次成功连接的网段） */
  preferredPrefixes?: Array<string | null | undefined>;
  timeoutMs?: number;
  concurrency?: number;
  signal?: AbortSignal;
  /** 进度回调：done 已完成探测数，total 总数，found 已发现地址 */
  onProgress?: (info: { done: number; total: number; found: string[] }) => void;
  probe?: ProbeFn;
}

export interface ScanResult {
  found: string[];
  /** 是否被取消（用户关闭扫描 / 离开页面） */
  cancelled: boolean;
  scanned: number;
}

/**
 * 扫描局域网内的 Creative Café 服务。
 * 返回形如 ['192.168.1.100:8787'] 的可直接连接地址。
 */
export async function scanLanServers(options: ScanOptions = {}): Promise<ScanResult> {
  const port = options.port && options.port > 0 ? Math.floor(options.port) : DEFAULT_SCAN_PORT;
  const timeoutMs = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : SCAN_PROBE_TIMEOUT_MS;
  const concurrency = Math.max(1, Math.min(options.concurrency ?? SCAN_CONCURRENCY, 64));
  const probe = options.probe ?? defaultProbe;

  // 上次成功的网段优先，其次是常见网段（去重保序）
  const prefixes: string[] = [];
  for (const p of options.preferredPrefixes ?? []) {
    const raw = typeof p === 'string' ? p.trim() : '';
    const prefix = subnetPrefixOf(raw) ?? (/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(raw) ? raw : null);
    if (prefix && !prefixes.includes(prefix)) prefixes.push(prefix);
  }
  for (const p of COMMON_SUBNET_PREFIXES) {
    if (!prefixes.includes(p)) prefixes.push(p);
  }

  const candidates = buildScanCandidates(port, prefixes);
  const found: string[] = [];
  let cursor = 0;
  let done = 0;
  let cancelled = false;

  const worker = async () => {
    while (!cancelled) {
      if (options.signal?.aborted) {
        cancelled = true;
        return;
      }
      const index = cursor;
      cursor += 1;
      if (index >= candidates.length) return;
      const candidate = candidates[index];
      const ok = await probe(candidate.url, timeoutMs, options.signal);
      done += 1;
      if (ok) {
        const address = `${candidate.host}:${port}`;
        if (!found.includes(address)) found.push(address);
      }
      // 每 16 个或命中时回报一次，避免高频 setState
      if (options.onProgress && (done % 16 === 0 || ok || done === candidates.length)) {
        options.onProgress({ done, total: candidates.length, found: [...found] });
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (options.signal?.aborted) cancelled = true;
  return { found, cancelled, scanned: done };
}

/** 已连接成功过的地址（用于下次扫描优先探测其网段） */
export function buildPreferredPrefixes(lastAddress?: string | null): string[] {
  const prefix = subnetPrefixOf(lastAddress);
  return prefix ? [prefix] : [];
}

/** 扫描失败时的排查提示（按常见原因排序） */
export function buildScanFailureHint(port: number = DEFAULT_SCAN_PORT): string {
  return [
    `未在常见网段发现服务（端口 ${port}）。请检查：`,
    '1. 手机与电脑连接同一个 WiFi（不能是访客网络/不同频段隔离）',
    '2. 电脑端应用保持运行，且设置中未禁用「局域网 API」',
    '3. Windows 防火墙允许该应用访问专用网络',
    '4. 仍失败时，在电脑端启动日志「手机端请填写」处查看 IP 并手动输入',
  ].join('\n');
}

/** 判断一个错误是否为“扫描被取消”（避免把取消当失败提示） */
export function isScanCancelled(error: unknown): boolean {
  return error instanceof ApiError && error.kind === 'timeout' && /abort/i.test(error.message);
}
