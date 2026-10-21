/**
 * 写作模式阶段化节奏控制单测。
 *
 * 验证目标（Spec: optimize-dialogue-state-system-and-coordination / Task 11.4）：
 * 1. deriveStoryPhase 推导正确性（20 章全书：第1/5/10/13/15/19章 → 铺垫/发展/转折/高潮/高潮/收尾）
 * 2. storyArc 缺失 / 总章数非法 → 回退 null（不注入阶段约束）
 * 3. buildPhaseConstraintPrompt：铺垫/发展禁极端词清单，高潮允许但克制，收尾收敛
 * 4. buildStoryPhasePrompt 组合助手：空串回退 + 注入内容断言
 * 5. EXTREME_WORDS 清单覆盖 spec 要求的极端词
 */

import { describe, it, expect } from 'vitest';
import {
  deriveStoryPhase,
  buildPhaseConstraintPrompt,
  buildStoryPhasePrompt,
  getPhaseBudget,
  EXTREME_WORDS,
} from '../storyPhase';

const ARC = {
  beginning: '主角登场，建立世界观',
  development: '冲突逐步升级',
  climax: '核心对决爆发',
  resolution: '冲突消解，结局收束',
};

describe('deriveStoryPhase 阶段推导（Task 11.4）', () => {
  it('20 章全书：第 1 章 → 铺垫', () => {
    expect(deriveStoryPhase(ARC, 0, 20)).toBe('铺垫');
  });
  it('20 章全书：第 5 章 → 发展', () => {
    expect(deriveStoryPhase(ARC, 4, 20)).toBe('发展');
  });
  it('20 章全书：第 11 章（pos 0.5）→ 转折', () => {
    expect(deriveStoryPhase(ARC, 10, 20)).toBe('转折');
  });
  it('20 章全书：第 14 章（pos 0.65）→ 高潮', () => {
    expect(deriveStoryPhase(ARC, 13, 20)).toBe('高潮');
  });
  it('20 章全书：第 15 章 → 高潮（高潮区间覆盖全书峰值）', () => {
    expect(deriveStoryPhase(ARC, 14, 20)).toBe('高潮');
  });
  it('20 章全书：第 19 章 → 收尾', () => {
    expect(deriveStoryPhase(ARC, 18, 20)).toBe('收尾');
  });
  it('20 章全书：第 18 章（pos 0.85）→ 收尾', () => {
    expect(deriveStoryPhase(ARC, 17, 20)).toBe('收尾');
  });
  it('10 章全书：边界章正确落位', () => {
    expect(deriveStoryPhase(ARC, 0, 10)).toBe('铺垫');
    expect(deriveStoryPhase(ARC, 5, 10)).toBe('转折');
    expect(deriveStoryPhase(ARC, 7, 10)).toBe('高潮');
    expect(deriveStoryPhase(ARC, 9, 10)).toBe('收尾');
  });
});

describe('storyArc 缺失回退（Task 11.4）', () => {
  it('storyArc = null → null', () => {
    expect(deriveStoryPhase(null, 0, 20)).toBeNull();
  });
  it('storyArc = undefined → null', () => {
    expect(deriveStoryPhase(undefined, 0, 20)).toBeNull();
  });
  it('总章数 < 2 → null', () => {
    expect(deriveStoryPhase(ARC, 0, 0)).toBeNull();
    expect(deriveStoryPhase(ARC, 0, 1)).toBeNull();
  });
  it('总章数非法（NaN/负数）→ null', () => {
    expect(deriveStoryPhase(ARC, 0, NaN)).toBeNull();
    expect(deriveStoryPhase(ARC, 0, -5)).toBeNull();
  });
  it('章节序号非法（负数/NaN）→ null', () => {
    expect(deriveStoryPhase(ARC, -1, 20)).toBeNull();
    expect(deriveStoryPhase(ARC, NaN, 20)).toBeNull();
  });
  it('buildStoryPhasePrompt 回退 → 空串（不注入约束）', () => {
    expect(buildStoryPhasePrompt(null, 0, 20)).toBe('');
    expect(buildStoryPhasePrompt(ARC, 0, 0)).toBe('');
  });
});

describe('buildPhaseConstraintPrompt 阶段约束（Task 11.4）', () => {
  it('铺垫阶段：禁极端词清单 + 铺垫写作要点', () => {
    const p = buildPhaseConstraintPrompt('铺垫');
    expect(p).toContain('铺垫阶段');
    expect(p).toContain('禁用');
    for (const w of EXTREME_WORDS) expect(p).toContain(w);
    expect(p).toContain('克制');
  });

  it('发展阶段：禁极端词清单 + 递进写作要点', () => {
    const p = buildPhaseConstraintPrompt('发展');
    expect(p).toContain('发展阶段');
    expect(p).toContain('禁用');
    expect(p).toContain('最终');
    expect(p).toContain('绝望');
  });

  it('转折阶段：允许极端词但克制（至多 1 次）', () => {
    const p = buildPhaseConstraintPrompt('转折');
    expect(p).toContain('转折阶段');
    expect(p).toContain('至多 1 次');
    expect(p).toContain('铺垫');
  });

  it('高潮阶段：允许极端词但克制（至多 2 次）', () => {
    const p = buildPhaseConstraintPrompt('高潮');
    expect(p).toContain('高潮阶段');
    expect(p).toContain('至多 2 次');
    expect(p).toContain('余韵');
  });

  it('收尾阶段：禁极端词 + 收敛要点', () => {
    const p = buildPhaseConstraintPrompt('收尾');
    expect(p).toContain('收尾阶段');
    expect(p).toContain('禁用');
    expect(p).toContain('避免再次堆砌');
  });

  it('null 阶段 → 空串', () => {
    expect(buildPhaseConstraintPrompt(null)).toBe('');
  });
});

describe('getPhaseBudget 预算规则（Task 11.4）', () => {
  it('铺垫/发展/收尾禁极端词（cap=0）', () => {
    expect(getPhaseBudget('铺垫').allowExtreme).toBe(false);
    expect(getPhaseBudget('铺垫').extremeCap).toBe(0);
    expect(getPhaseBudget('发展').allowExtreme).toBe(false);
    expect(getPhaseBudget('收尾').allowExtreme).toBe(false);
  });
  it('转折 cap=1，高潮 cap=2', () => {
    expect(getPhaseBudget('转折').extremeCap).toBe(1);
    expect(getPhaseBudget('高潮').extremeCap).toBe(2);
  });
  it('null 阶段回退：不施加极端词限制', () => {
    const b = getPhaseBudget(null);
    expect(b.allowExtreme).toBe(true);
    expect(b.extremeCap).toBe(99);
  });
});

describe('EXTREME_WORDS 极端词清单（Task 11.3）', () => {
  it('覆盖 spec 要求的核心极端词', () => {
    for (const w of ['最终', '疯狂', '极致', '难以置信', '爆发', '彻底', '毁灭', '绝望']) {
      expect(EXTREME_WORDS).toContain(w);
    }
  });
});

describe('buildStoryPhasePrompt 组合助手（Task 11.4）', () => {
  it('高潮章节 → 注入"当前章节剧情阶段：高潮阶段"', () => {
    const p = buildStoryPhasePrompt(ARC, 13, 20);
    expect(p).toContain('当前章节剧情阶段：高潮阶段');
    expect(p).toContain('至多 2 次');
  });
  it('铺垫章节 → 注入禁极端词约束', () => {
    const p = buildStoryPhasePrompt(ARC, 0, 20);
    expect(p).toContain('当前章节剧情阶段：铺垫阶段');
    expect(p).toContain('禁用');
  });
});
