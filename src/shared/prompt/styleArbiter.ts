/**
 * 风格仲裁器 —— 合并禁词 / 去 AI 味 / 角色风格档案 / 风格规避，消除互相否定。
 *
 * [2026-12-18] Spec: design-multi-model-orchestration-and-rp-prompt-audit / Task 2.3
 *
 * 仲裁优先级：内容红线/禁词 > 去 AI 味硬规则 > 角色风格档案（口癖/常用词的
 * "优先选择"而非"每句必须复用"）> 风格指纹规避（只约束非口癖的临时表达）。
 * 合并后输出单一风格护栏块 + 软化后的角色风格块，不再出现
 * 「要求使用口癖」与「禁止重复该口癖」同时存在的矛盾。
 */
import type { CharacterStyleProfile } from '../types/characterStyle.types';
import type { ForbiddenWordsConfig } from '../types/forbiddenWords';
import { HUMANIZER_DIALOGUE_RULES } from '../prompts/humanizerPolish';
import type { AdaptationRuntimeConfig, PromptSection, TurnContextContext } from '../modelAdaptation/types';
import { SECTION_PRIORITY } from './sections';

/** 与渲染层 forbiddenWordsPrompt 保持同一输出格式（此处为共享实现） */
function buildForbiddenWordsBlock(config: ForbiddenWordsConfig): string {
  if (!config?.enabled || !Array.isArray(config.categories) || config.categories.length === 0) {
    return '';
  }
  const sections: string[] = [];
  for (const category of config.categories) {
    if (!category || !String(category.name || '').trim() || !String(category.description || '').trim()) continue;
    const words = Array.from(
      new Set((category.words || []).map((w) => String(w).trim()).filter(Boolean))
    );
    const avoidSentence = words.length > 0
      ? ` Forbidden terms include but are not limited to: ${words.map((w) => `"${w}"`).join(', ')}, etc.`
      : '';
    let line = `No ${category.name}: ${category.description}${avoidSentence}`;
    if (category.note && category.note.trim()) {
      line += `\nNote: ${category.note.trim()}`;
    }
    sections.push(line);
  }
  if (sections.length === 0) return '';
  return `Forbidden Word List (Strict Constraints):\n\n${sections.join('\n\n')}`;
}

function collectForbiddenTerms(config?: ForbiddenWordsConfig): string[] {
  if (!config?.enabled || !Array.isArray(config.categories)) return [];
  const terms: string[] = [];
  for (const category of config.categories) {
    for (const w of category.words || []) {
      const t = String(w || '').trim();
      if (t) terms.push(t);
    }
  }
  return terms;
}

function conflictsWithForbidden(text: string, forbiddenTerms: string[]): boolean {
  if (!text) return false;
  if (forbiddenTerms.length === 0) return false;
  return forbiddenTerms.some((w) => w && (text === w || text.includes(w) || w.includes(text)));
}

function buildStyleProfileSection(
  profile: CharacterStyleProfile | null | undefined,
  forbiddenTerms: string[]
): PromptSection | null {
  if (!profile) return null;
  const lines: string[] = [];
  const speakingStyle = String(profile.speakingStyle || '').trim();
  if (speakingStyle) lines.push(`- 说话风格：${speakingStyle}`);
  const vocabulary = (profile.vocabulary || [])
    .map((v) => String(v).trim())
    .filter((v) => v && !conflictsWithForbidden(v, forbiddenTerms))
    .slice(0, 12);
  if (vocabulary.length > 0) lines.push(`- 常用词汇（优先参考）：${vocabulary.join('、')}`);
  const patterns = (profile.sentencePatterns || [])
    .map((v) => String(v).trim())
    .filter(Boolean)
    .slice(0, 8);
  if (patterns.length > 0) lines.push(`- 句式特征：${patterns.join('；')}`);
  const emotional = String(profile.emotionalExpression || '').trim();
  if (emotional) lines.push(`- 情感表达：${emotional}`);
  const signature = (profile.signaturePhrases || [])
    .map((v) => String(v).trim())
    .filter((v) => v && !conflictsWithForbidden(v, forbiddenTerms))
    .slice(0, 10);
  if (signature.length > 0) lines.push(`- 口癖 / 标志性短语（优先参考，适度使用，不要每句重复）：${signature.join('、')}`);
  const taboo = (profile.tabooPatterns || [])
    .map((v) => String(v).trim())
    .filter(Boolean)
    .slice(0, 10);
  if (taboo.length > 0) lines.push(`- 避免使用的表达：${taboo.join('、')}`);
  if (lines.length === 0) return null;
  return {
    id: 'identity.style_profile',
    zone: 'identity',
    volatility: 'static',
    priority: SECTION_PRIORITY.STYLE_PROFILE,
    role: 'system',
    content:
      '【角色语言风格档案】（由历史对话学习得到，作为表达倾向的优先参考，不是每句必须套用的模板；不要提及本档案）\n' +
      '仲裁说明：与禁词 / 统一风格护栏冲突时以护栏与禁词为准；口癖与常用词适度自然使用，不必每句复用。\n' +
      lines.join('\n'),
    appliesTo: { tasks: ['dialogue_reply', 'self_drive'] },
  };
}

export interface StyleSectionsBundle {
  styleProfile?: PromptSection;
  styleGuard?: PromptSection;
  styleRotation?: PromptSection;
}

export function buildStyleSections(
  runtime: AdaptationRuntimeConfig,
  context: TurnContextContext
): StyleSectionsBundle {
  const bundle: StyleSectionsBundle = {};
  const forbiddenTerms = collectForbiddenTerms(runtime.forbiddenWords);

  const profileSection = buildStyleProfileSection(context.styleProfile, forbiddenTerms);
  if (profileSection) bundle.styleProfile = profileSection;

  const guardParts: string[] = [];
  const forbiddenBlock = runtime.forbiddenWords
    ? buildForbiddenWordsBlock(runtime.forbiddenWords)
    : '';
  if (forbiddenBlock) guardParts.push(forbiddenBlock);
  if (runtime.deAiEnabled) {
    guardParts.push(HUMANIZER_DIALOGUE_RULES.trim());
  }
  if (guardParts.length > 0) {
    bundle.styleGuard = {
      id: 'rules.style_guard',
      zone: 'rules',
      volatility: 'static',
      priority: SECTION_PRIORITY.STYLE_GUARD,
      role: 'system',
      content:
        '【统一风格护栏】优先级：内容红线/禁词 > 去 AI 味硬规则 > 角色风格档案；以下规则合并执行，不得互相否定。\n\n' +
        guardParts.join('\n\n'),
      appliesTo: { tasks: ['dialogue_reply', 'self_drive', 'continue', 'user_reply_assist'] },
    };
  }

  const rotationParts: string[] = [];
  const avoidance = String(context.styleAvoidancePrompt || '').trim();
  const rotation = String(context.creativeRotationPrompt || '').trim();
  if (avoidance) rotationParts.push(avoidance);
  if (rotation) rotationParts.push(rotation);
  if (rotationParts.length > 0) {
    bundle.styleRotation = {
      id: 'context.style_rotation',
      zone: 'context',
      volatility: 'per_turn',
      priority: SECTION_PRIORITY.STYLE_ROTATION,
      role: 'system',
      content:
        '【表达变化建议】（仅约束非角色口癖的临时表达；角色档案中的口癖/常用词不受此限）\n' +
        rotationParts.join('\n'),
      appliesTo: { tasks: ['dialogue_reply', 'self_drive'] },
    };
  }

  return bundle;
}
