/**
 * 随机点数鉴定——主进程公平随机数服务（最小实现）。
 *
 * 每条对话请求由主进程产出唯一一个 1-100 的点数，交给 AI 作为概率判定依据。
 * 公平性：点数只在主进程内产生（crypto.randomInt），渲染层禁止自行 Math.random()。
 * 无状态：本服务不保存任何会话状态，不涉及规则 / 修正 / 区间配置。
 */

import { randomInt } from 'node:crypto';

/** check:roll 通道返回类型：成功携带点数，失败携带错误说明 */
export type CheckRollResponse =
  | { success: true; value: number }
  | { success: false; error: string };

/** 默认随机源：crypto.randomInt 的 max 为排除边界，故传 101 得到 1..100 闭区间 */
const defaultRng = (): number => randomInt(1, 101);

/** 鉴定投掷服务：注入式随机源便于单测复现，缺省使用密码学安全随机数 */
export class CheckService {
  private readonly rng: () => number;

  constructor(rng?: () => number) {
    this.rng = rng ?? defaultRng;
  }

  /** 掷一次点数；结果非法时返回 success:false（不抛异常） */
  roll(): CheckRollResponse {
    const value = this.rng();
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      !Number.isInteger(value) ||
      value < 1 ||
      value > 100
    ) {
      return { success: false, error: '随机数源返回了 1-100 之外的值，已取消本次投掷' };
    }
    return { success: true, value };
  }
}

/** 进程级单例（无状态，可安全共享） */
export const checkService = new CheckService();

/** 便捷函数：等价于 checkService.roll()，供 IPC handler 直接调用 */
export function rollCheck(): CheckRollResponse {
  return checkService.roll();
}
