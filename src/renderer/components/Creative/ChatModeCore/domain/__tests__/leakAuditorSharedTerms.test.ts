/**
 * [2026-11-10] 泄漏审计「共享词豁免」单测。
 *
 * 背景：真实会话第 2 轮 `brief` 因命中「随机事件」、第 3 轮保罗 `ruling` 因命中
 * 「隐秘判定」被整条降级为 judge（用户看不到本轮摘要 / 自己行动的结果）。
 * 这些是规则自带的通用机制词，不是秘密。
 */
import { describe, expect, it } from 'vitest';
import { auditLeaks, DEFAULT_SHARED_TERMS } from '../leakAuditor';

describe('共享词豁免', () => {
  it('第 2 轮 brief 形态：只重合「随机事件 / 50美元」→ 不再判为泄漏', () => {
    const candidates = [
      {
        id: 'r2:brief',
        content: '两人尝试随机事件，保罗被勒索50美元，克莱尔捡漏获利80美元。',
        visibility: 'public' as const,
      },
    ];
    const secrets = [{ source: 'hidden' as const, content: '保罗随机事件判定：-50美元（勒索）' }];
    expect(auditLeaks(candidates, secrets).degradeIds).toEqual([]);
  });

  it('第 3 轮 ruling 形态：只重合「隐秘判定」→ 不再判为泄漏', () => {
    const candidates = [
      {
        id: 'r3:ruling:0',
        content: '保罗：隐秘判定成功，戴套卖淫获得200美元，但健康与地位下降。（success）',
        visibility: 'public' as const,
      },
    ];
    const secrets = [
      {
        source: 'hidden' as const,
        content: '保罗隐秘判定：1d100=34 (成功)，克莱尔隐秘判定：1d100=12 (成功)。两人均未发现对方的秘密。',
      },
    ];
    expect(auditLeaks(candidates, secrets).degradeIds).toEqual([]);
  });

  it('真泄漏仍然命中（共享词豁免不能把整段比对废掉）', () => {
    const candidates = [
      { id: 'r3:narration:0', content: '你注意到门后藏着线人张三的影子。', visibility: 'public' as const },
    ];
    const secrets = [{ source: 'hidden' as const, content: '门后藏着线人张三。' }];
    const result = auditLeaks(candidates, secrets);
    expect(result.degradeIds).toEqual(['r3:narration:0']);
    expect(result.events[0].source).toBe('hidden');
  });

  it('关闭默认共享词表后，同一组样例确实会命中（证明豁免才是差异来源）', () => {
    const candidates = [
      {
        id: 'r2:brief',
        content: '两人尝试随机事件，保罗被勒索50美元。',
        visibility: 'public' as const,
      },
    ];
    const secrets = [{ source: 'hidden' as const, content: '保罗随机事件判定：-50美元（勒索）' }];
    expect(
      auditLeaks(candidates, secrets, { disableDefaultSharedTerms: true }).degradeIds,
    ).toEqual(['r2:brief']);
  });

  it('共享词表只含机制/属性名词，不含具体行动名（避免把秘密行动一起豁免）', () => {
    expect(DEFAULT_SHARED_TERMS).toContain('随机事件');
    expect(DEFAULT_SHARED_TERMS).toContain('隐秘判定');
    expect(DEFAULT_SHARED_TERMS).not.toContain('卖淫');
    expect(DEFAULT_SHARED_TERMS).not.toContain('卵子');
  });

  it('调用方可追加自定义共享词', () => {
    const candidates = [
      { id: 'x', content: '房东上门收租。', visibility: 'public' as const },
    ];
    const secrets = [{ source: 'hidden' as const, content: '房东上门收租。' }];
    // 缺省不豁免 → 4 字窗口命中「房东上门」
    expect(auditLeaks(candidates, secrets).degradeIds).toEqual(['x']);
    // 追加为共享词后整段被剔除 → 不再判为泄漏
    expect(auditLeaks(candidates, secrets, { sharedTerms: ['房东上门收租'] }).degradeIds).toEqual([]);
  });
});
