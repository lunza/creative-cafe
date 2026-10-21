/**
 * 标签效果统一抽象 —— "AI 返回标签 → 解析 → 落库/store → 剥离" 公共方法
 *
 * Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 5
 *
 * onComplete 中状态 / 表情 / 选项三处"解析标签 → 剥离 → 应用"的手写逻辑收敛于此：
 *  - TagEffect<T>：{ id, parse(content)->{payload, cleanedContent, matched}, apply(payload, ctx), strippedFlagKey? }
 *  - runTagEffects：按注册顺序执行，前一 effect 的 cleanedContent 作为后一 effect 的输入（逐层剥离），
 *    汇总剥离标志供内容保护检查，单 effect 异常不阻断后续。
 *
 * 新增同类"AI 标签调整数据"功能（如未来表格某列调整）仅需实现一个 TagEffect 并注册进 effects 数组，
 * 无需改动 onComplete 主流程。tableEdit（8 种正则 + 异步整理）复杂，暂不迁移，作为后续扩展点。
 */
import { parseStateUpdateTag } from '../../../../shared/characterState/stateTagParser';
import { parseExpressionFromContent } from './expressionPrompts';
import type { CharacterStateDef, RuntimeState, StateUpdate } from '../../../../shared/characterState/types';

export interface TagParseResult<T> {
  /** 解析出的载荷；无匹配时为 null（此时不触发 apply） */
  payload: T | null;
  /** 剥离标签后的内容（作为下一个 effect 的输入） */
  cleanedContent: string;
  /** 是否匹配到本 effect 的标签 */
  matched: boolean;
}

export interface TagEffectCtx {
  chatId: string;
  addLog: (msg: string, level?: any, options?: any) => void;
  // —— 状态效果依赖 ——
  stateDefs: CharacterStateDef[];
  stateMaxDelta: number;
  stateDecay: { enabled: boolean; step: number } | null;
  statePrevValues?: Record<string, number>;
  characterStateUpdate: (
    chatId: string,
    defs: CharacterStateDef[],
    deltas: StateUpdate[],
    maxDelta: number,
    decay: { enabled: boolean; step: number } | null
  ) => Promise<{ state: RuntimeState; logs: string[] }>;
  /** 状态落库后的下游副作用钩子（如跨阶段世界书触发），由 hooks 提供（持有相应 ref） */
  onStateApplied?: (prevValues: Record<string, number>, newValues: Record<string, number>) => void;
  // —— 表情效果依赖 ——
  applyExpression?: (emotion: string) => void;
  // —— 选项效果依赖 ——
  applyOptions?: (options: string[]) => void;
}

export interface TagEffect<T = unknown> {
  id: string;
  parse: (content: string) => TagParseResult<T>;
  apply: (payload: T, ctx: TagEffectCtx) => Promise<void> | void;
  /** 剥离标志键（如 'stateTag' / 'emotion' / 'options'），供内容保护检查跳过 */
  strippedFlagKey?: string;
}

/**
 * 按注册顺序执行标签效果。
 * 返回 { cleanedContent: 逐层剥离后的内容, strippedFlags: 实际发生剥离的标志键数组 }。
 */
export async function runTagEffects(
  content: string,
  effects: TagEffect<any>[],
  ctx: TagEffectCtx
): Promise<{ cleanedContent: string; strippedFlags: string[] }> {
  let current = content;
  const strippedFlags: string[] = [];
  for (const effect of effects) {
    let result: TagParseResult<any>;
    try {
      result = effect.parse(current);
    } catch (e) {
      ctx.addLog(`[TagEffects] ${effect.id} parse 异常: ${e instanceof Error ? e.message : String(e)}`, 'warn');
      continue;
    }
    if (!result.matched) continue;
    const before = current;
    current = result.cleanedContent;
    if (current !== before && effect.strippedFlagKey) {
      strippedFlags.push(effect.strippedFlagKey);
    }
    if (result.payload !== null) {
      try {
        await effect.apply(result.payload, ctx);
      } catch (e) {
        ctx.addLog(`[TagEffects] ${effect.id} apply 异常: ${e instanceof Error ? e.message : String(e)}`, 'warn');
      }
    }
  }
  return { cleanedContent: current, strippedFlags };
}

// ==================== 具体效果 ====================

/** 状态效果：STATE_UPDATE 标签 → 度量衡钳制落库（含版本记录）→ 剥离。 */
export const stateEffect: TagEffect<StateUpdate[]> = {
  id: 'state',
  strippedFlagKey: 'stateTag',
  parse: (content) => {
    const { deltas, cleanedContent, matchedPattern } = parseStateUpdateTag(content);
    return { payload: matchedPattern ? deltas : null, cleanedContent, matched: !!matchedPattern };
  },
  apply: async (payload, ctx) => {
    if (!payload || payload.length === 0) return;
    ctx.addLog(`[CharacterDialogueChat] 状态标签解析，解析到 ${payload.length} 个增量`, 'info');
    const { state, logs } = await ctx.characterStateUpdate(ctx.chatId, ctx.stateDefs, payload, ctx.stateMaxDelta, ctx.stateDecay);
    for (const l of logs) ctx.addLog(`[CharacterDialogueChat] 状态更新: ${l}`, 'info');
    ctx.onStateApplied?.(ctx.statePrevValues ?? {}, state.values);
  },
};

/** 表情效果：EXPRESSION 标签 → 设置活动表情 → 剥离。 */
export const expressionEffect: TagEffect<string> = {
  id: 'expression',
  strippedFlagKey: 'emotion',
  parse: (content) => {
    const { emotion, cleanedContent } = parseExpressionFromContent(content);
    return { payload: emotion ?? null, cleanedContent, matched: !!emotion };
  },
  apply: (payload, ctx) => {
    if (!payload) return;
    ctx.applyExpression?.(payload);
    ctx.addLog(`[CharacterDialogueChat] 表情系统：设置活动表情为 ${payload}`, 'info');
  },
};

/** 选项效果：SUGGESTED_OPTIONS 标签（多格式容错）→ 解析推荐选项 → 剥离。 */
const OPTION_PATTERNS: Array<{ regex: RegExp; name: string }> = [
  { regex: /<<<SUGGESTED_OPTIONS>>>\s*([\s\S]*?)<<<END_OPTIONS>>>/i, name: 'text-marker' },
  { regex: /<<<SUGGESTED_OPTIONS>>>\s*([\s\S]*?)$/i, name: 'text-marker-unclosed' },
  { regex: /<<<[^>]*OPTIONS[^>]*>>>\s*([\s\S]*?)<<<[^>]*END[^>]*OPTIONS[^>]*>>>/i, name: 'text-marker-corrupted' },
  { regex: /<<<[^>]*OPTIONS[^>]*>>>\s*([\s\S]*?)$/i, name: 'text-marker-corrupted-unclosed' },
  { regex: /<!--\s*<suggestedOptions>([\s\S]*?)<\/suggestedOptions>\s*-->/i, name: 'html-comment' },
  { regex: /<suggestedOptions>([\s\S]*?)$/i, name: 'plain-tag-unclosed' },
  { regex: /<suggestedOptions>([\s\S]*?)<\/suggestedOptions>/i, name: 'plain-tag' },
  { regex: /\[suggested_options\]\s*([\s\S]*?)\[\/suggested_options\]/i, name: 'bracket-tag' },
];

export const optionsEffect: TagEffect<string[]> = {
  id: 'options',
  strippedFlagKey: 'options',
  parse: (content) => {
    for (const pattern of OPTION_PATTERNS) {
      pattern.regex.lastIndex = 0;
      const m = content.match(pattern.regex);
      if (m) {
        const options = m[1]
          .split('\n')
          .map((line) =>
            line
              .replace(/^[①②③④⑤⑥⑦⑧⑨⑩]\s*/, '')
              .replace(/^\d+[\.\)、\)]\s*/, '')
              .replace(/^[-\*]\s*/, '')
              .replace(/^\(\d+\)\s*/, '')
              .trim()
          )
          .filter((line) => line.length > 0 && !/^<<<|^<!--|^<suggestedOptions|^<\/suggestedOptions|^\[\/?suggested|^<<<END/i.test(line))
          .slice(0, 3);
        const cleanedContent = content.replace(m[0], '').trim();
        return { payload: options, cleanedContent, matched: true };
      }
    }
    return { payload: null, cleanedContent: content, matched: false };
  },
  apply: (payload, ctx) => {
    ctx.applyOptions?.(payload);
    ctx.addLog(`[CharacterDialogueChat] 辅助模式：解析到 ${payload.length} 个推荐选项`, 'info');
  },
};
