/**
 * [2026-11-10] 角色输出闸门：剥离「角色越权结算」段。
 *
 * 背景（真实会话取证 `appData/data/groupchats/gc-1794248543615-wa0mam.json`）：
 * 3 轮 6 条 `declare` **全部**由角色自己写了 `**【当前状态结算】**` / `**【结算表】**`
 * 段（含资金、债务、好感度、行动点），与法官的 `effects` 体系完全脱钩，且角色之间
 * 数值互相矛盾（第 1 轮保罗写「好感 80」、克莱尔写「好感 100」）。
 * 这些文本还会经 `buildHistoryBlock` 回流进下一轮提示词，形成「模型照样板复制」的自我强化。
 *
 * 设计约束：
 * - 领域层纯函数，零副作用，不 import React / electronAPI / zustand；
 * - **按小节剥离，不整段删**：真实输出里结算段后面紧跟 `**【保罗的行动申报】**`，
 *   一刀切会把「这轮到底要做什么」一起删掉，所以遇到下一个 `【…】` 小节必须恢复保留；
 * - 只认 `【…】` 包裹的小标题，**不按关键字删行**：正常叙事里出现「结算」二字
 *   （如「伙计说去柜台结算」）不得被删。
 */

/** 任意「【…】」小节标题行（可带 markdown 前缀）。用于判定「结算段到此为止」。 */
const SECTION_HEADER = /^[\s>*_`~+-]*【[^】\n]{1,24}】/;

/**
 * 越权结算段的小标题：`状态…` 与 `结算…` 两个家族。
 *
 * 覆盖实测出现的 `【当前状态结算】` / `【结算表】` / `【当前状态】` / `【状态结算】`，
 * 但**不**匹配 `【我的行动申报】` / `【保罗的行动申报】` / `【行动】`（这些必须保留）。
 */
const SETTLEMENT_HEADER =
  /^[\s>*_`~+-]*【\s*(?:当前|本轮|我的|人物|角色)?\s*(?:状态[^】]{0,12}|结算[^】]{0,12})】/;

/** 闸门结果。 */
export interface RoleOutputGateResult {
  /** 剥离后的正文（可能为空串：整条输出只有结算表 → 本轮视为无有效申报） */
  content: string;
  /** 被剥离的小节标题（用于审计事件与日志；不含正文） */
  removed: string[];
}

/**
 * 剥离角色正文里的「当前状态结算 / 结算表 / 当前状态」小节。
 *
 * 规则：
 * 1. 命中结算标题 → 开始丢弃后续行；
 * 2. 遇到任意**其他** `【…】` 小节标题 → 停止丢弃并从该行恢复保留；
 * 3. 其余行原样保留（含正文、对白、动作描写）；
 * 4. 收尾清理：行尾空白、连续空行、以及被删段留下的尾部 `***` / `---` 分隔线。
 *
 * @param content 角色原始输出
 * @returns 剥离后的正文与被剥离的小节标题；无命中时原样返回（`removed` 为空）
 */
export function stripRoleSettlementSections(content: string): RoleOutputGateResult {
  if (typeof content !== 'string' || content.trim() === '') {
    return { content: content ?? '', removed: [] };
  }

  const lines = content.split(/\r?\n/);
  const kept: string[] = [];
  const removed: string[] = [];
  let skipping = false;

  for (const line of lines) {
    if (SECTION_HEADER.test(line)) {
      if (SETTLEMENT_HEADER.test(line)) {
        skipping = true;
        removed.push(line.trim());
        continue;
      }
      // 其他小节（行动申报 / 场景 / 备注…）→ 恢复保留
      skipping = false;
      kept.push(line);
      continue;
    }
    if (skipping) continue;
    kept.push(line);
  }

  if (removed.length === 0) return { content, removed: [] };

  return { content: tidyStrippedText(kept.join('\n')), removed };
}

/** 清理剥离后的空白与残留分隔线（不改变语义内容）。 */
function tidyStrippedText(text: string): string {
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/(?:\n\s*(?:\*{3,}|-{3,}|_{3,})\s*)+$/g, '')
    .trim();
}
