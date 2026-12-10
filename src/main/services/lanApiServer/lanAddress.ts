/**
 * 局域网地址探测（Spec: fix-lan-api-shows-0.0.0.0）
 *
 * 背景：LAN API 以 `0.0.0.0` 监听所有网卡，启动日志此前也打印 `http://0.0.0.0:8787`。
 * `0.0.0.0` 只是「监听所有网卡」的占位地址，不是可连接地址——手机端照抄必然连不上。
 * 用户需要的是本机在局域网中的真实 IP（例如 192.168.1.100）。
 *
 * 本模块纯函数化以便单测：`pickLanAddresses` 只做「从网卡列表筛出局域网 IPv4」，
 * 不依赖 Electron，网络枚举由调用方注入。
 */

import os from 'os';

export interface LanAddress {
  /** 网卡名（如 WLAN / 以太网） */
  iface: string;
  /** IPv4 地址 */
  address: string;
}

/** 明显不是局域网可连接地址的 IPv4 前缀（回环/链路本地） */
function isUsableLanIpv4(address: string): boolean {
  const parts = address.split('.');
  if (parts.length !== 4) return false;
  if (!parts.every(p => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255)) return false;
  const [a, b] = parts.map(Number);
  if (a === 0) return false;            // 0.x.x.x 无效
  if (a === 127) return false;          // 回环
  if (a === 169 && b === 254) return false; // 链路本地（未拿到 DHCP 时）
  if (a >= 224) return false;           // 组播/保留
  return true;
}

/** 网卡优先级：常见家用/办公局域网段优先，虚拟网卡靠后 */
function lanPriority(address: string): number {
  const [a, b] = address.split('.').map(Number);
  // 家用路由最常见
  if (a === 192 && b === 168) return 0;
  if (a === 10) return 1;
  if (a === 172 && b >= 16 && b <= 31) return 2;
  return 3;
}

/**
 * 从 `os.networkInterfaces()` 的结果中挑出可用于手机连接的局域网 IPv4，
 * 按「家用网段优先 + 非内部网卡优先」排序。
 */
export function pickLanAddresses(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[] | undefined>
): LanAddress[] {
  const result: Array<LanAddress & { internal: boolean }> = [];
  for (const [iface, infos] of Object.entries(interfaces || {})) {
    for (const info of infos || []) {
      // Node 18+ 才有 family 字符串形式，兼容 'IPv4' 与 4
      const isIpv4 = info.family === 'IPv4' || (info.family as unknown as number) === 4;
      if (!isIpv4) continue;
      if (!isUsableLanIpv4(info.address)) continue;
      result.push({ iface, address: info.address, internal: info.internal === true });
    }
  }
  result.sort((x, y) => {
    if (x.internal !== y.internal) return x.internal ? 1 : -1;
    const p = lanPriority(x.address) - lanPriority(y.address);
    if (p !== 0) return p;
    return x.iface.localeCompare(y.iface);
  });
  return result.map(({ iface, address }) => ({ iface, address }));
}

/** 读取当前机器的局域网 IPv4 列表（真实网卡） */
export function listLanAddresses(): LanAddress[] {
  try {
    return pickLanAddresses(os.networkInterfaces());
  } catch {
    return [];
  }
}

/** 生成给用户看的可连接地址文本（全部候选，逗号分隔） */
export function formatLanAddressHint(port: number): string {
  const addrs = listLanAddresses();
  if (addrs.length === 0) {
    return `未检测到局域网 IPv4（请确认电脑已连接 WiFi/网线；端口 ${port}）`;
  }
  return addrs.map(a => `${a.address}:${port}`).join(' 或 ');
}
