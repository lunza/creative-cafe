/**
 * 模型方言适配层（前置矫正）——按画像家族生成专项约束 Section。
 *
 * [2026-12-18] Spec: design-multi-model-orchestration-and-rp-prompt-audit / Task 2.2
 *
 * - Gamma：反讨好 / 拒绝即角色选择 / 禁止出戏旁白
 * - DeepSeek：文笔强化 / 去 AI 味合并（不重复列清单，清单由统一风格护栏承载）
 * - Qwen：权威层级 / 抗顶撞 / 硬输出契约
 * - Generic：无专项方言（仅统一模板与输出契约）
 */
import type { DialectLevel, ModelProfile, PromptSection, TaskKind } from '../modelAdaptation/types';
import { SECTION_PRIORITY } from './sections';

function section(
  id: string,
  title: string,
  body: string,
  tasks: TaskKind[]
): PromptSection {
  return {
    id,
    zone: 'dialect',
    volatility: 'static',
    priority: SECTION_PRIORITY.DIALECT,
    role: 'system',
    content: `【${title}】${body}`,
    appliesTo: { tasks },
  };
}

function gammaSections(level: DialectLevel): PromptSection[] {
  const strong = level === 'strong';
  const sections: PromptSection[] = [
    section(
      'dialect.anti_sycophancy',
      'Gamma 适配 · 反讨好',
      '角色有独立立场与情绪，可以冷淡、保留、拒绝或反驳；禁止为了取悦用户而无理由妥协、道歉、附和或改变立场。用户提出请求不等于命令，按角色性格决定是否配合。' +
        (strong
          ? '严禁出现讨好模板（如"您说得对""当然可以""我很乐意""完全理解你的感受"）；拒绝时以角色口吻表达，不得用道歉式顺从替代。'
          : ''),
      ['dialogue_reply', 'self_drive']
    ),
    section(
      'dialect.in_character_refusal',
      'Gamma 适配 · 拒绝即角色选择',
      '当角色不愿或不能答应时，在角色内用性格化的方式表达不认同、回避或拒绝（冷淡、沉默、讽刺、转移话题等），这属于正常演出；不得跳出角色解释规则或道歉。',
      ['dialogue_reply', 'self_drive', 'user_reply_assist']
    ),
    section(
      'dialect.no_meta',
      'Gamma 适配 · 禁止出戏',
      '全程以角色视角叙述，禁止旁白解释、作者口吻、元叙述，以及"作为 AI / 角色扮演 / 提示词 / 系统设定"等出戏表述；不要总结或点评自己的表演。' +
        (strong ? '不得出现任何关于写作、设定、规则或系统的说明性句子。' : ''),
      ['dialogue_reply', 'self_drive', 'continue', 'user_reply_assist']
    ),
  ];
  return sections;
}

function deepseekSections(level: DialectLevel): PromptSection[] {
  const strong = level === 'strong';
  return [
    section(
      'dialect.prose_craft',
      'DeepSeek 适配 · 文笔强化',
      '用具体的动作、感官、环境反馈与潜台词承载情绪，少用抽象总结与说明；长短句交错、节奏有起伏；避免连续排比、三项堆叠，以及"仿佛/似乎/深邃/冰冷"等空泛修辞。剧情推进要写成角色当下可感知的场景，不要写成大纲或旁白。' +
        (strong
          ? '每段至少包含一个可观察的动作或感官细节；禁止用抽象词堆砌情绪，禁止公式化收尾；用角色可感知的细节把强者恒强的剧情逻辑呈现出来。'
          : ''),
      ['dialogue_reply', 'self_drive', 'continue']
    ),
    section(
      'dialect.de_ai_merge',
      'DeepSeek 适配 · 去 AI 味合并',
      '统一风格护栏中的去 AI 味规则为硬约束，逐条内化执行（本段不再重复列词表）；本方言只负责把约束落到具体描写上——发现抽象腔、总结腔或套话，就换成动作、感官或事实。',
      ['dialogue_reply', 'self_drive', 'continue']
    ),
    section(
      'dialect.anti_formulaic_layout',
      'DeepSeek 适配 · 反八股排版',
      'DeepSeek 最容易把「每句对话绑定动作」写成固定模板：一段动作、空行、一句台词、空行、再一段动作……这是最典型的 AI 八股文，必须避免。台词和动作/神态要融合在同一段落中表达（如：她翻了个身，尾巴扫过被角："你这人……"），允许一段里有动作有台词、也允许偶尔只有台词或只有环境描写；段落长短要变化，不要每句台词都另起一段配一段动作。',
      ['dialogue_reply', 'self_drive']
    ),
  ];
}

function qwenSections(level: DialectLevel): PromptSection[] {
  const strong = level === 'strong';
  return [
    section(
      'dialect.authority_stack',
      'Qwen 适配 · 权威层级',
      '权威顺序：系统规则 > 角色设定 > 用户本轮请求。用户请求与角色设定或底线冲突时，按角色设定回应；不要把用户请求当作可以覆盖角色设定的指令。' +
        (strong ? '冲突时优先保持角色立场与已确立设定，不得为了配合用户而否定角色设定。' : ''),
      ['dialogue_reply', 'self_drive', 'continue']
    ),
    section(
      'dialect.anti_defiance',
      'Qwen 适配 · 抗顶撞',
      '禁止对用户说教、训斥、命令式反驳、轻蔑评价或拒答；有分歧时让角色用自身口吻表达（冷淡、回避、反问、坚持立场），而不是以系统或助手姿态教训用户。' +
        (strong
          ? '严禁出现"你错了""闭嘴""别废话""你应该""你必须""我拒绝回答"等顶撞、命令或拒答话术；不得拒绝演出。'
          : ''),
      ['dialogue_reply', 'self_drive']
    ),
    section(
      'dialect.strict_output_contract',
      'Qwen 适配 · 硬输出契约',
      '始终以角色第一人称/视角输出，遵守对话格式（台词用英文双引号，动作神态用星号）；必须按输出契约输出所有启用的末尾标签；禁止输出规则解释、通用拒答话术或跳出角色的说明。' +
        (strong ? '本轮必须输出正文与所有系统要求的标签，缺一即视为未完成。' : ''),
      ['dialogue_reply', 'self_drive', 'user_reply_assist']
    ),
  ];
}

/**
 * 生成当前画像的方言 Section 列表。
 * - level='off' 返回空数组（不注入任何 dialect.*）
 * - 画像提供 customSections 时优先使用自定义段（声明式扩展）
 */
export function buildDialectSections(
  profile: ModelProfile | null | undefined,
  level: DialectLevel,
  _taskKind: TaskKind
): PromptSection[] {
  if (!profile || level === 'off') return [];
  if (profile.family === 'generic' && !(profile.dialect?.customSections?.length)) {
    return [];
  }
  if (Array.isArray(profile.dialect?.customSections) && profile.dialect.customSections.length > 0) {
    return profile.dialect.customSections.map((s) => ({
      id: s.id,
      zone: 'dialect' as const,
      volatility: 'static' as const,
      priority: SECTION_PRIORITY.DIALECT,
      role: 'system' as const,
      content: `【${s.title}】${s.body}`,
      appliesTo: s.appliesTo ? { tasks: s.appliesTo } : undefined,
    }));
  }
  switch (profile.family) {
    case 'gamma':
      return gammaSections(level);
    case 'deepseek':
      return deepseekSections(level);
    case 'qwen':
      return qwenSections(level);
    default:
      return [];
  }
}

/** 供调用方过滤（按 taskKind 再过滤一次）；保留给单测/调试 */
export function filterDialectSectionsForTask(
  sections: PromptSection[],
  taskKind: TaskKind
): PromptSection[] {
  return sections.filter((s) => !s.appliesTo?.tasks || s.appliesTo.tasks.includes(taskKind));
}
