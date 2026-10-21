/**
 * 写作模式阶段化节奏控制——剧情阶段推导与极端词预算纯函数。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 11
 * 位置：src/shared/writing/ —— 主进程 PromptBuilder 注入与测试共用的单一事实来源。
 *
 * 治理目标（根因 R7）：非高潮阶段提前大量使用「最终」「疯狂」等极端化表述，
 * 导致真正高潮章节无有效内容输出。本模块按章节在全书中的位置推导阶段，
 * 并给出阶段化表述预算：铺垫/发展禁极端词，高潮允许但克制，收尾收敛。
 */

/** 剧情五阶段（起承转合拆分） */
export type StoryPhase = '铺垫' | '发展' | '转折' | '高潮' | '收尾';

/** 各阶段表述预算规则（提示词注入用） */
export interface PhaseBudget {
  /** 是否允许使用极端词 */
  allowExtreme: boolean;
  /** 允许的极端词次数上限（全书单章）；0 = 禁用 */
  extremeCap: number;
  /** 阶段写作要点 */
  guidance: string;
}

/** 极端词清单常量（Task 11.3，可配置——后续可接入全局设置覆盖） */
export const EXTREME_WORDS: readonly string[] = [
  '最终', '疯狂', '极致', '难以置信', '爆发', '彻底', '毁灭', '绝望', '崩溃', '终极', '史无前例', '倾尽所有',
];

const PHASE_BUDGETS: Record<StoryPhase, PhaseBudget> = {
  铺垫: {
    allowExtreme: false,
    extremeCap: 0,
    guidance: '克制平实地建立人物与世界观，埋设伏笔，情绪留白，为后续冲突积蓄势能',
  },
  发展: {
    allowExtreme: false,
    extremeCap: 0,
    guidance: '让冲突自然升级、矛盾层层递进，用细节与节奏推进而非用词夸张，把极端张力留给转折与高潮',
  },
  转折: {
    allowExtreme: true,
    extremeCap: 1,
    guidance: '打破既有平衡制造意外与反转，张力骤升但仍需铺垫支撑，转折须合乎逻辑',
  },
  高潮: {
    allowExtreme: true,
    extremeCap: 2,
    guidance: '全书情感与冲突的顶点，集中释放前期积累的张力，极端表述须有充分铺垫与代价，释放后须留余韵',
  },
  收尾: {
    allowExtreme: false,
    extremeCap: 0,
    guidance: '冲突消解、情绪回落、余韵收束，避免再次堆砌极端词，给人物与故事一个沉淀',
  },
};

/**
 * 从大纲 storyArc 推导当前章节的剧情阶段。
 *
 * 分段规则（totalChapters 为全书总章数，chapterIndex 从 0 起）：
 * - 0 ~ 14%      → 铺垫（起）
 * - 15% ~ 49%    → 发展（承）
 * - 50% ~ 64%    → 转折（转的开端）
 * - 65% ~ 84%    → 高潮（转的顶点，全书张力峰值）
 * - 85% ~ 100%   → 收尾（合）
 *
 * 回退：storyArc 缺失 / totalChapters 非法（< 2）时返回 null，调用方不注入阶段约束（不阻断生成）。
 *
 * @param storyArc 大纲的故事弧线（beginning/development/climax/resolution），可为 null/undefined
 * @param chapterIndex 当前章节序号（0 起）
 * @param totalChapters 全书总章数
 */
export function deriveStoryPhase(
  storyArc: { beginning: string; development: string; climax: string; resolution: string } | null | undefined,
  chapterIndex: number,
  totalChapters: number,
): StoryPhase | null {
  if (!storyArc) return null;
  if (!Number.isFinite(totalChapters) || totalChapters < 2) return null;
  if (!Number.isFinite(chapterIndex) || chapterIndex < 0) return null;
  const pos = chapterIndex / totalChapters;
  if (pos < 0.15) return '铺垫';
  if (pos < 0.5) return '发展';
  if (pos < 0.65) return '转折';
  if (pos < 0.85) return '高潮';
  return '收尾';
}

/**
 * 取阶段表述预算（极端词清单 + 次数上限 + 写作要点）。
 * 极端词清单以常量 EXTREME_WORDS 注入，便于测试与未来配置化。
 */
export function getPhaseBudget(phase: StoryPhase | null): PhaseBudget {
  if (!phase) {
    // 回退：无阶段约束时不施加极端词限制（保持现状行为，不阻断）
    return { allowExtreme: true, extremeCap: 99, guidance: '按章节大纲自然推进节奏' };
  }
  return PHASE_BUDGETS[phase];
}

/**
 * 构建阶段约束提示词段落（Task 11.2）。
 * 注入"当前章节处于{阶段}阶段" + 阶段化表述预算。
 *
 * @param phase 推导出的剧情阶段（null → 返回空串，调用方不注入）
 */
export function buildPhaseConstraintPrompt(phase: StoryPhase | null): string {
  if (!phase) return '';
  const budget = PHASE_BUDGETS[phase];
  const extremeList = EXTREME_WORDS.join('、');
  const parts: string[] = [`## 当前章节剧情阶段：${phase}阶段`];
  if (budget.allowExtreme) {
    parts.push(`本章允许使用极端化表述，但每章至多 ${budget.extremeCap} 次，且必须前有充分铺垫、后有代价或余韵。`);
  } else {
    parts.push(`本章**禁用**极端化表述——禁止出现以下词汇：${extremeList}。`);
  }
  parts.push(`写作要点：${budget.guidance}。`);
  return parts.join('\n');
}

/** 故事弧线输入结构（与 StoryLine.storyArc 同形，避免循环依赖） */
export interface StoryArcInput {
  beginning: string;
  development: string;
  climax: string;
  resolution: string;
}

/**
 * 组合助手：从大纲弧线 + 章节位置推导阶段并产出约束提示词。
 * storyArc 缺失或章节位置非法 → 返回空串（不注入阶段约束，不阻断生成）。
 */
export function buildStoryPhasePrompt(
  storyArc: StoryArcInput | null | undefined,
  chapterIndex: number,
  totalChapters: number,
): string {
  return buildPhaseConstraintPrompt(deriveStoryPhase(storyArc, chapterIndex, totalChapters));
}
