/**
 * tagEffects 单元测试（标签效果统一抽象）
 *
 * Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 5.4
 * 验证：runTagEffects 按序剥离 / 无标签原样返回 / 单 effect apply 抛错不阻断后续 /
 *       剥离标志仅在内容实际变化时汇总；以及真实 state/expression 效果的解析正确性。
 */
import { describe, it, expect } from 'vitest';
import { runTagEffects, stateEffect, expressionEffect, optionsEffect, type TagEffect, type TagEffectCtx } from '../tagEffects';

function makeCtx(overrides: Partial<TagEffectCtx> = {}): TagEffectCtx {
  return {
    chatId: 'chat-1',
    addLog: () => {},
    stateDefs: [],
    stateMaxDelta: 10,
    stateDecay: null,
    characterStateUpdate: async () => ({ state: { chatId: 'chat-1', values: {}, updatedAt: 0 }, logs: [] }),
    ...overrides,
  };
}

describe('runTagEffects', () => {
  it('按序剥离多个标签，前一 cleanedContent 作为后一输入', async () => {
    const stripA: TagEffect<string> = {
      id: 'a', strippedFlagKey: 'a',
      parse: (c) => c.includes('<<A>>x<<END_A>>') ? { payload: 'x', cleanedContent: c.replace('<<A>>x<<END_A>>', ''), matched: true } : { payload: null, cleanedContent: c, matched: false },
      apply: () => {},
    };
    const stripB: TagEffect<string> = {
      id: 'b', strippedFlagKey: 'b',
      parse: (c) => c.includes('<<B>>y<<END_B>>') ? { payload: 'y', cleanedContent: c.replace('<<B>>y<<END_B>>', ''), matched: true } : { payload: null, cleanedContent: c, matched: false },
      apply: () => {},
    };
    const { cleanedContent, strippedFlags } = await runTagEffects('hello <<A>>x<<END_A>> world <<B>>y<<END_B>>', [stripA, stripB], makeCtx());
    // fake 效果不 trim（真实效果的解析器会 trim）；Runner 原样返回最后一步的 cleanedContent
    expect(cleanedContent.trim()).toBe('hello  world');
    expect(strippedFlags).toEqual(['a', 'b']);
  });

  it('无匹配标签时原样返回、无剥离标志', async () => {
    const { cleanedContent, strippedFlags } = await runTagEffects('plain text', [stateEffect, expressionEffect], makeCtx());
    expect(cleanedContent).toBe('plain text');
    expect(strippedFlags).toEqual([]);
  });

  it('某 effect apply 抛错不阻断后续 effect', async () => {
    const boom: TagEffect<string> = {
      id: 'boom', strippedFlagKey: 'boom',
      parse: (c) => c.includes('<<BOOM>>') ? { payload: 'p', cleanedContent: c.replace('<<BOOM>>', ''), matched: true } : { payload: null, cleanedContent: c, matched: false },
      apply: () => { throw new Error('apply fail'); },
    };
    const after: TagEffect<string> = {
      id: 'after', strippedFlagKey: 'after',
      parse: (c) => c.includes('<<OK>>') ? { payload: 'ok', cleanedContent: c.replace('<<OK>>', ''), matched: true } : { payload: null, cleanedContent: c, matched: false },
      apply: () => {},
    };
    const { cleanedContent, strippedFlags } = await runTagEffects('<<BOOM>> mid <<OK>>', [boom, after], makeCtx());
    expect(cleanedContent).toBe(' mid ');
    expect(strippedFlags).toEqual(['boom', 'after']); // 两者都剥离，boom apply 抛错不影响 after
  });

  it('内容未实际变化时不汇总剥离标志', async () => {
    const noOp: TagEffect<string> = {
      id: 'noop', strippedFlagKey: 'noop',
      parse: (c) => ({ payload: 'x', cleanedContent: c, matched: true }), // 匹配但 cleanedContent 不变
      apply: () => {},
    };
    const { strippedFlags } = await runTagEffects('text', [noOp], makeCtx());
    expect(strippedFlags).toEqual([]);
  });
});

describe('stateEffect / expressionEffect 解析', () => {
  it('stateEffect 解析 STATE_UPDATE 标签并剥离', () => {
    const r = stateEffect.parse('正文 <<<STATE_UPDATE>>>affinity:5<<<END_STATE_UPDATE>>>');
    expect(r.matched).toBe(true);
    expect(r.payload).toEqual([{ key: 'affinity', delta: 5 }]);
    expect(r.cleanedContent).toBe('正文');
  });

  it('stateEffect 无标签时 matched=false', () => {
    const r = stateEffect.parse('普通正文');
    expect(r.matched).toBe(false);
    expect(r.payload).toBeNull();
  });

  it('expressionEffect 解析表情标签并剥离', () => {
    const r = expressionEffect.parse('正文 <<<EXPRESSION>>>desire<<<END_EXPRESSION>>>');
    expect(r.matched).toBe(true);
    expect(r.payload).toBe('desire');
    expect(r.cleanedContent).toBe('正文');
  });

  it('optionsEffect 解析推荐选项并剥离（编号格式）', () => {
    const r = optionsEffect.parse('正文 <<<SUGGESTED_OPTIONS>>>1. 选项甲\n2. 选项乙\n3. 选项丙<<<END_OPTIONS>>>');
    expect(r.matched).toBe(true);
    expect(r.payload).toEqual(['选项甲', '选项乙', '选项丙']);
    expect(r.cleanedContent).toBe('正文');
  });
});
