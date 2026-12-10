/**
 * 角色自驱提示词与分段单测（Spec: add-character-self-drive）
 *
 * 覆盖：
 *  - 时长/分段规范化边界
 *  - 分段求和守恒
 *  - 自驱提示词的关键约束（不替用户说话、时间要流动、保留标签）
 */

import { describe, it, expect } from 'vitest';
import {
  normalizeSelfDriveHours,
  normalizeSegmentCount,
  formatHoursLabel,
  formatSelfDriveLabel,
  formatSelfDriveBadge,
  splitSegments,
  buildSelfDrivePrompt,
  SELF_DRIVE_MAX_SEGMENTS,
} from '../selfDrivePrompts';

describe('时长与分段规范化', () => {
  it('时长限制在 0.5~72，非法回退 6', () => {
    expect(normalizeSelfDriveHours(6)).toBe(6);
    expect(normalizeSelfDriveHours(0.5)).toBe(0.5);
    expect(normalizeSelfDriveHours(1.4)).toBe(1.5);
    expect(normalizeSelfDriveHours(100)).toBe(72);
    expect(normalizeSelfDriveHours(0)).toBe(6);
    expect(normalizeSelfDriveHours(-3)).toBe(6);
    expect(normalizeSelfDriveHours('abc')).toBe(6);
  });

  it('分段数限制在 1~上限', () => {
    expect(normalizeSegmentCount(1)).toBe(1);
    expect(normalizeSegmentCount(3)).toBe(3);
    expect(normalizeSegmentCount(0)).toBe(1);
    expect(normalizeSegmentCount(99)).toBe(SELF_DRIVE_MAX_SEGMENTS);
  });

  it('时长文案', () => {
    expect(formatHoursLabel(0.5)).toBe('半小时');
    expect(formatHoursLabel(6)).toBe('6 小时');
    expect(formatHoursLabel(1.5)).toBe('1.5 小时');
  });
});

describe('时间范围标签', () => {
  it('无起点时只显示时长', () => {
    expect(formatSelfDriveLabel({ hours: 6 })).toBe('自驱 · 6 小时');
  });

  it('有起点时显示起点', () => {
    expect(formatSelfDriveLabel({ hours: 6, fromStoryTime: '深夜' })).toBe('自驱 · 深夜起 6 小时');
  });

  it('气泡徽章含分段进度', () => {
    expect(formatSelfDriveBadge({ hours: 2 })).toBe('自驱 · 2 小时');
    expect(formatSelfDriveBadge({ hours: 2, segmentIndex: 1, segmentTotal: 3 })).toBe('自驱 · 2 小时（1/3）');
  });
});

describe('splitSegments', () => {
  it('均分且总和等于总时长', () => {
    expect(splitSegments(6, 3)).toEqual([2, 2, 2]);
    expect(splitSegments(24, 4)).toEqual([6, 6, 6, 6]);
  });

  it('不能整除时保持总和守恒（0.5 精度）', () => {
    const parts = splitSegments(5, 2);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(5);
    const thirds = splitSegments(10, 3);
    expect(Math.round(thirds.reduce((a, b) => a + b, 0) * 2) / 2).toBe(10);
    expect(thirds.every(h => h >= 0.5)).toBe(true);
  });

  it('单段时直接返回总时长', () => {
    expect(splitSegments(12, 1)).toEqual([12]);
  });
});

describe('buildSelfDrivePrompt', () => {
  const prompt = buildSelfDrivePrompt('莱西', '旅人', { hours: 6, fromStoryTime: '清晨' });

  it('声明这是自驱而非回复用户，并给出时长与起点', () => {
    expect(prompt).toContain('【角色自驱 · 时间轴推进】');
    expect(prompt).toContain('不是回复 旅人 的消息');
    expect(prompt).toContain('接下来 6 小时内');
    expect(prompt).toContain('时间起点：清晨');
  });

  it('禁止替用户说话/行动', () => {
    expect(prompt).toContain('不要替 旅人 说话、行动或做决定');
    expect(prompt).toContain('也不要等待 旅人 回应');
  });

  it('要求时间真实流动且有实质推进', () => {
    expect(prompt).toContain('时间要真实流动');
    expect(prompt).toContain('新的信息、新的处境或情绪变化');
  });

  it('保留系统标签约束', () => {
    expect(prompt).toContain('保留系统要求的末尾标签');
  });

  it('无起点时要求自行交代时间', () => {
    const noStart = buildSelfDrivePrompt('莱西', '旅人', { hours: 3 });
    expect(noStart).toContain('紧接上一条消息的剧情时间');
    expect(noStart).toContain('自行交代');
  });

  it('多段时只写当前段、不提前写后续', () => {
    const segmented = buildSelfDrivePrompt(
      '莱西',
      '旅人',
      { hours: 6 },
      { index: 2, total: 3, hours: 2 }
    );
    expect(segmented).toContain('第 2 段');
    expect(segmented).toContain('只写这 2 小时内');
    expect(segmented).toContain('不要提前写后续段落');
  });

  it('用户名缺失时回退 User', () => {
    const fallback = buildSelfDrivePrompt('莱西', '', { hours: 1 });
    expect(fallback).toContain('不是回复 User 的消息');
  });
});
