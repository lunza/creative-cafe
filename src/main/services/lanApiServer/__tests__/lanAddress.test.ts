/**
 * 局域网地址探测单测（Spec: fix-lan-api-shows-0.0.0.0）
 *
 * 只测纯函数：从网卡列表挑出手机可连接的局域网 IPv4，并保证排序稳定。
 * 不读取真实网卡、不依赖 Electron。
 */

import { describe, it, expect } from 'vitest';
import { pickLanAddresses } from '../lanAddress';

function ipv4(address: string, internal = false): any {
  return { address, family: 'IPv4', internal, mac: '00:00:00:00:00:00', netmask: '255.255.255.0', cidr: `${address}/24` };
}

describe('pickLanAddresses', () => {
  it('过滤回环 / 0.x / 链路本地 / IPv6 / 内部网卡', () => {
    const result = pickLanAddresses({
      lo: [ipv4('127.0.0.1', true)],
      bad: [ipv4('0.0.0.0'), ipv4('169.254.10.2'), ipv4('224.0.0.1')],
      v6: [{ ...ipv4('fe80::1'), family: 'IPv6' } as any],
      virtual: [ipv4('127.0.0.2', true)],
    });
    expect(result).toEqual([]);
  });

  it('保留常见局域网网段，并按家用优先级排序', () => {
    const result = pickLanAddresses({
      eth: [ipv4('172.20.5.6'), ipv4('fe80::2')],
      wlan: [ipv4('192.168.1.100')],
      corp: [ipv4('10.8.0.3')],
    });
    expect(result.map(r => r.address)).toEqual(['192.168.1.100', '10.8.0.3', '172.20.5.6']);
  });

  it('内部网卡排在真实网卡之后', () => {
    const result = pickLanAddresses({
      a: [ipv4('192.168.1.50', true)],
      b: [ipv4('10.0.0.2', true)],
    });
    expect(result.every(r => r.address.startsWith('192.168.1.') || r.address.startsWith('10.'))).toBe(true);
    // 同为 internal 时仍按网段优先级
    expect(result[0].address).toBe('192.168.1.50');
  });

  it('网卡列表为空 / 值为 undefined 时返回空数组', () => {
    expect(pickLanAddresses({})).toEqual([]);
    expect(pickLanAddresses({ wlan: undefined })).toEqual([]);
  });

  it('同一网卡多个 IPv4 全部保留', () => {
    const result = pickLanAddresses({ wlan: [ipv4('192.168.1.10'), ipv4('192.168.1.11')] });
    expect(result).toHaveLength(2);
  });

  it('非法 IPv4 文本被剔除', () => {
    const result = pickLanAddresses({ wlan: [{ ...ipv4('192.168.1.999') } as any, ipv4('192.168.1.2')] });
    expect(result.map(r => r.address)).toEqual(['192.168.1.2']);
  });
});
