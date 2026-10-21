/**
 * 数值状态跨阶段世界书触发纯函数。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 12.2
 * 位置：src/shared/characterState/ —— 渲染进程（hooks 接线）与测试共用的单一事实来源。
 *
 * 规则：某状态数值跨阶段（更新前阶段 ≠ 更新后阶段）且该状态配置了 worldBookPaths
 * 时，触发关联世界书条目强制注入（无需关键词命中）。
 */
import { stageIndex, getScale } from './stageCalc';
import type { CharacterStateDef } from './types';

/** 世界书条目（readWorldBook 返回的 entries 项，仅取注入所需字段） */
export interface WorldBookEntry {
  name: string;
  content: string;
}

/**
 * 计算跨阶段触发的世界书路径列表。
 *
 * @param defs 角色状态定义列表（含 worldBookPaths 配置）
 * @param before 更新前各键数值
 * @param after 更新后各键数值
 * @returns 需要强制注入的世界书文件路径（去重）；无跨阶段或无配置时返回空数组
 */
export function triggeredWorldBookPaths(
  defs: CharacterStateDef[],
  before: Record<string, number>,
  after: Record<string, number>,
): string[] {
  const result: string[] = [];
  for (const def of defs ?? []) {
    if (!def || !Array.isArray(def.worldBookPaths) || def.worldBookPaths.length === 0) continue;
    const bv = before[def.key];
    const av = after[def.key];
    if (!Number.isFinite(bv) || !Number.isFinite(av)) continue;
    // 仅跨阶段才触发（同阶段内的微调不触发，避免重复注入）；阶段计算按该 def 的数值范围
    if (stageIndex(bv, getScale(def)) !== stageIndex(av, getScale(def))) {
      for (const p of def.worldBookPaths) {
        if (typeof p === 'string' && p && !result.includes(p)) result.push(p);
      }
    }
  }
  return result;
}

/**
 * 构建跨阶段触发的世界书注入文本（直接注入 system prompt，不依赖关键词检索）。
 *
 * @param entriesByPath 路径 → 条目列表 映射（由调用方经 readWorldBook 读取）
 * @param maxEntries 注入条目总数上限（防 token 膨胀）
 */
export function buildTriggeredWorldBookPrompt(
  entriesByPath: Record<string, WorldBookEntry[]>,
  maxEntries: number = 3,
): string {
  const lines: string[] = [];
  let count = 0;
  for (const entries of Object.values(entriesByPath ?? {})) {
    for (const e of entries ?? []) {
      if (count >= maxEntries) break;
      if (!e || !e.content || !e.content.trim()) continue;
      const content = e.content.length > 600 ? e.content.slice(0, 600) + '…' : e.content;
      lines.push(`### ${e.name || '世界书条目'}\n${content}`);
      count++;
    }
    if (count >= maxEntries) break;
  }
  if (lines.length === 0) return '';
  return `
【角色状态跨阶段触发的世界书】
以下世界书条目由角色状态数值跨阶段触发，本轮必须据此调整剧情表现：
${lines.join('\n\n')}`;
}
