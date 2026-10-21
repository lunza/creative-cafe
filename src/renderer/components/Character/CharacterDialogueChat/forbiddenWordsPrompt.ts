/**
 * 禁词提示词生成 — forbiddenWordsPrompt
 *
 * [2026-10-19] 从 pipeline/providers/ForbiddenWordsPromptProvider.ts 迁出的纯函数，
 * 供活跃路径 CharacterDialogueChat.hooks.ts 直接调用 buildForbiddenWordsPrompt。
 * 原 Provider 类与休眠 pipeline 一并删除
 * （Spec: unify-prompt-injection-and-remove-dead-pipeline）。
 *
 * 在系统 prompt 注入「Forbidden Word List (Strict Constraints)」指令块，
 * 让 AI 在生成回复时主动避开指定词汇，而非事后过滤。禁词列表为开口示例（非穷举）。
 */

import type { ForbiddenWordsConfig, ForbiddenWordCategory } from '@shared/types/forbiddenWords';

/**
 * 生成单个类别的指令段落（开口禁词表 — Including but not limited to）。
 * 类别名称与描述构成语义约束核心，列举禁词仅为引导示例。
 */
export function buildCategoryInstruction(category: ForbiddenWordCategory): string {
  // 过滤空词，去重
  const words = Array.from(new Set(category.words.map(w => w.trim()).filter(w => w.length > 0)));

  const avoidList = words.map(w => `"${w}"`).join(', ');
  const avoidSentence = words.length > 0
    ? ` Forbidden terms include but are not limited to: ${avoidList}, etc.`
    : '';

  const head = `No ${category.name}: ${category.description}${avoidSentence}`;

  if (category.note && category.note.trim()) {
    return `${head}\nNote: ${category.note.trim()}`;
  }
  return head;
}

/**
 * 生成完整的禁词指令块。
 * @returns 完整指令块（多个类别以空行分隔）；功能禁用或类别为空时返回空字符串
 */
export function buildForbiddenWordsPrompt(config: ForbiddenWordsConfig): string {
  if (!config.enabled || config.categories.length === 0) {
    return '';
  }

  // 仅保留有内容的类别
  const sections: string[] = [];
  for (const category of config.categories) {
    if (!category.name.trim() || !category.description.trim()) {
      continue; // 名称或描述为空时跳过
    }
    sections.push(buildCategoryInstruction(category));
  }

  if (sections.length === 0) {
    return '';
  }

  return `Forbidden Word List (Strict Constraints):\n\n${sections.join('\n\n')}`;
}
