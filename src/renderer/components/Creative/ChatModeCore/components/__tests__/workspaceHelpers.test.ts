import { describe, expect, it } from 'vitest';
import { ROUND_PHASES, type RoundPhase, type ScriptOutline } from '../../../../../../shared/types/chatMode.types';
import { getRoundPhaseLabel, getStepLabel, type WorkspaceStatus } from '../ControlDeck';
import { flattenOutline } from '../ScriptPanel';
import { getAvailableSidePanels, requiresModeSwitchConfirm } from '../WorkspaceShell';

/** 中文断言：命中常用汉字区间。 */
const CJK = /[\u4e00-\u9fa5]/;

describe('getRoundPhaseLabel', () => {
  it('10 个阶段全覆盖且全部为中文', () => {
    expect(ROUND_PHASES).toHaveLength(10);
    ROUND_PHASES.forEach((phase) => {
      expect(getRoundPhaseLabel(phase)).toMatch(CJK);
    });
  });

  it('每个阶段的标签互不相同', () => {
    const labels = ROUND_PHASES.map((phase) => getRoundPhaseLabel(phase));
    expect(new Set(labels).size).toBe(ROUND_PHASES.length);
  });

  it('关键阶段文案正确', () => {
    expect(getRoundPhaseLabel('IDLE')).toBe('空闲');
    expect(getRoundPhaseLabel('DECLARING')).toBe('申报');
    expect(getRoundPhaseLabel('INTERRUPTED')).toBe('已中断');
    expect(getRoundPhaseLabel('FAILED')).toBe('失败');
  });
});

describe('getStepLabel', () => {
  it('10 个阶段均返回中文文案', () => {
    ROUND_PHASES.forEach((phase) => {
      const label = getStepLabel(phase);
      expect(label.length).toBeGreaterThan(0);
      expect(label).toMatch(CJK);
    });
  });

  it('可推进的 7 个阶段文案随阶段变化且互不相同', () => {
    const steppable: RoundPhase[] = [
      'IDLE',
      'SETUP',
      'ROUND_OPEN',
      'DECLARING',
      'ADJUDICATING',
      'PUBLISHING',
      'ROUND_CLOSE',
    ];
    const labels = steppable.map((phase) => getStepLabel(phase));
    expect(new Set(labels).size).toBe(steppable.length);
    labels.forEach((label) => {
      expect(label).toContain('单步');
    });
  });

  it('终态阶段回落为通用「单步」', () => {
    const terminal: RoundPhase[] = ['ENDED', 'INTERRUPTED', 'FAILED'];
    terminal.forEach((phase) => {
      expect(getStepLabel(phase)).toBe('单步');
    });
  });
});

describe('requiresModeSwitchConfirm', () => {
  it('running / paused / interrupted 需要二次确认', () => {
    const needConfirm: WorkspaceStatus[] = ['running', 'paused', 'interrupted'];
    needConfirm.forEach((status) => {
      expect(requiresModeSwitchConfirm(status)).toBe(true);
    });
  });

  it('idle / ended / failed 不需要二次确认', () => {
    const noConfirm: WorkspaceStatus[] = ['idle', 'ended', 'failed'];
    noConfirm.forEach((status) => {
      expect(requiresModeSwitchConfirm(status)).toBe(false);
    });
  });

  it('六个状态均返回布尔值', () => {
    const all: WorkspaceStatus[] = ['idle', 'running', 'paused', 'interrupted', 'ended', 'failed'];
    all.forEach((status) => {
      expect(typeof requiresModeSwitchConfirm(status)).toBe('boolean');
    });
  });
});

describe('getAvailableSidePanels', () => {
  it('trpg：法官 / 剧本 / 隔离三种面板全部可用', () => {
    expect(getAvailableSidePanels('trpg')).toEqual(['judge', 'script', 'isolation']);
  });

  it('free：没有法官面板，也没有隔离面板', () => {
    expect(getAvailableSidePanels('free')).toEqual(['script']);
  });

  it('script：保留法官与剧本面板，去掉隔离面板', () => {
    expect(getAvailableSidePanels('script')).toEqual(['judge', 'script']);
  });

  it('任何模式的返回值都不重复且是 trpg 的子集', () => {
    const all = getAvailableSidePanels('trpg');
    (['free', 'script', 'trpg'] as const).forEach((mode) => {
      const panels = getAvailableSidePanels(mode);
      expect(new Set(panels).size).toBe(panels.length);
      panels.forEach((panel) => {
        expect(all).toContain(panel);
      });
    });
  });
});

/** 构造剧本大纲（三节：已完成 / 进行中 / 待开始）。 */
function outline(patch: Partial<ScriptOutline> = {}): ScriptOutline {
  return {
    enabled: true,
    nodes: [
      { id: 'n1', title: '序幕', goal: '介绍小镇', status: 'done' },
      { id: 'n2', title: '迷雾', goal: '发现线索', status: 'active' },
      { id: 'n3', title: '真相', goal: '揭开阴谋', status: 'pending' },
    ],
    updatedAt: 1,
    ...patch,
  };
}

describe('flattenOutline', () => {
  it('null / undefined / 空节点返回空列表', () => {
    expect(flattenOutline(null)).toEqual([]);
    expect(flattenOutline(undefined)).toEqual([]);
    expect(flattenOutline(outline({ nodes: [] }))).toEqual([]);
  });

  it('保持节点原始顺序与标题，深度恒为 0（v3 大纲为扁平结构）', () => {
    expect(flattenOutline(outline())).toEqual([
      { id: 'n1', title: '序幕', depth: 0, isCurrent: false },
      { id: 'n2', title: '迷雾', depth: 0, isCurrent: true },
      { id: 'n3', title: '真相', depth: 0, isCurrent: false },
    ]);
  });

  it('currentNodeId 命中时只标记该节点为当前', () => {
    const result = flattenOutline(outline({ currentNodeId: 'n3' }));
    expect(result.filter((item) => item.isCurrent).map((item) => item.id)).toEqual(['n3']);
  });

  it('currentNodeId 缺失时用 currentScene 标题匹配', () => {
    const result = flattenOutline(outline({ nodes: [
      { id: 'n1', title: '序幕', goal: '', status: 'done' },
      { id: 'n2', title: '迷雾', goal: '', status: 'pending' },
    ] }), '  迷雾  ');
    expect(result.filter((item) => item.isCurrent).map((item) => item.id)).toEqual(['n2']);
  });

  it('currentNodeId 与 currentScene 同时存在时以 currentNodeId 为准', () => {
    const result = flattenOutline(outline({ currentNodeId: 'n3' }), '迷雾');
    expect(result.filter((item) => item.isCurrent).map((item) => item.id)).toEqual(['n3']);
  });

  it('currentNodeId 缺失且无 active 时回落到第一个 pending', () => {
    const result = flattenOutline(outline({ nodes: [
      { id: 'n1', title: '序幕', goal: '', status: 'done' },
      { id: 'n2', title: '迷雾', goal: '', status: 'pending' },
      { id: 'n3', title: '真相', goal: '', status: 'pending' },
    ] }));
    expect(result.filter((item) => item.isCurrent).map((item) => item.id)).toEqual(['n2']);
  });

  it('当前节点至多一个', () => {
    const result = flattenOutline(outline());
    expect(result.filter((item) => item.isCurrent).length).toBe(1);
  });
});
