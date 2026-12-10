/**
 * [2026-12-02] 20 阶段「AI 生成 / AI 润色」的用户自定义引导指令（纯函数，便于单测）。
 *
 * 与已有的「数值语义引导（stageHint）」区别：
 * - stageHint：定义这个数值**是什么**（方向、基准、双极含义），持久化到角色卡；
 * - customInstruction：告诉 AI **这次怎么写**（如「多写身体反应；不要心理独白」），
 *   用户选择「仅本次有效」，不写入角色卡，关闭阶段编辑器即清空。
 *
 * 注入位置：system prompt 末尾（近因效应最强），并要求在不违反输出格式的前提下落实，
 * 与其他要求冲突时以本指令为准。
 */

/** 指令长度上限（与 UI 的 maxLength 一致） */
export const STAGE_CUSTOM_INSTRUCTION_LIMIT = 300;

export function buildStageCustomInstructionSection(instruction?: string): string {
  const text = (instruction ?? '').trim().slice(0, STAGE_CUSTOM_INSTRUCTION_LIMIT);
  if (!text) return '';
  return `

【用户自定义引导指令（最高优先级）】
${text}
要求：在不违反输出格式（严格 JSON 数组、恰好 20 个元素、字段齐全）的前提下，把上述指令落实到每一个阶段；
若该指令与其它写作要求冲突，以本指令为准。`;
}
