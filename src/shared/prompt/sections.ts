/**
 * PromptSection 模型与通用工具（Section 化统一提示词编译器基础）。
 *
 * [2026-12-18] Spec: design-multi-model-orchestration-and-rp-prompt-audit / Task 2.1
 */
import type { PromptSection, TaskKind, ModelFamily } from '../modelAdaptation/types';

export function createSection(section: PromptSection): PromptSection {
  return section;
}

/** 按任务 / 模型家族过滤适用 Section */
export function isSectionApplicable(
  section: PromptSection,
  taskKind: TaskKind,
  family?: ModelFamily
): boolean {
  const applies = section.appliesTo;
  if (!applies) return true;
  if (Array.isArray(applies.tasks) && !applies.tasks.includes(taskKind)) return false;
  if (Array.isArray(applies.family) && family && !applies.family.includes(family)) return false;
  return true;
}

/** 渲染单个 Section（统一去尾部空白） */
export function renderSection(section: PromptSection): string {
  return String(section.content ?? '').trim();
}

export const SECTION_PRIORITY = {
  HARD_CONSTRAINT: 100,
  OUTPUT_CONTRACT: 95,
  STYLE_GUARD: 90,
  GLOBAL_RULE: 85,
  DIALECT: 70,
  CONTEXT_STATE: 70,
  CONTEXT_MEMORY: 60,
  STYLE_PROFILE: 60,
  CONTEXT_KNOWLEDGE: 55,
  CONTEXT_HISTORY: 50,
  NARRATIVE_AGENCY: 50,
  ASSIST: 45,
  LENGTH: 40,
  STYLE_ROTATION: 38,
  RANDOM_CHECK: 35,
  LANGUAGE: 30,
  ROLE_ANCHOR: 30,
} as const;
