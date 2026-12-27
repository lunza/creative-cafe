/**
 * [2026-12-24] 「AI 生成增减条件」共享纯逻辑（提示词构造 / 输出解析）。
 *
 * 背景：角色卡状态配置的「增减条件（adjustRule）」字段支持手写，用户要求和其他内容一样
 * 提供 AI 一键生成。抽成纯函数便于直接用调用断言锁定行为（本仓库不保留测试文件）。
 *
 * 与既有 AI 能力的分工：
 * - 20 阶段定义（aiGenerateStages）：描述「处于该数值时角色怎么表现」；
 * - 初始值（aiInitialValues）：给一个符合角色设定的起点数值；
 * - 增减条件（本模块）：用自然语言说明「什么剧情下该数值应该增加、什么情况下应该减少」，
 *   作为对话内的状态更新规则提示词引导 AI 调整数值。
 */
import { getScale, STAGE_COUNT } from './stageCalc';
import type { CharacterStateDef } from './types';

/** 增减条件建议字数上限（仅用于提示词引导，不做硬截断） */
export const ADJUST_RULE_SUGGEST_MAX_CHARS = 160;

/** 容错清理：去 markdown 围栏、包裹引号与首尾空白 */
function cleanRuleText(raw: string): string {
  let text = raw.replace(/```(?:json|text)?/gi, '').replace(/```/g, '').trim();
  text = text.replace(/^["“「『]([\s\S]*)["”」』]$/, '$1').trim();
  return text.replace(/\s+/g, ' ');
}

/**
 * 构造「AI 生成增减条件」的 system/user 提示词。
 * @param def 当前状态定义（提供 label/key/范围/阶段两端含义）
 * @param characterCardContext 角色卡全部内容（可选；全局状态模板场景无角色卡上下文）
 * @param existingRule 该状态已有的增减条件（可选，非空时要求在此基础上重写优化）
 */
export function buildAdjustRulePrompt(
  def: CharacterStateDef,
  characterCardContext?: string,
  existingRule?: string
): { system: string; user: string } {
  const sc = getScale(def);
  const s1 = def.stages?.[0]?.name ?? '（未定义）';
  const s20 = def.stages?.[STAGE_COUNT - 1]?.name ?? '（未定义）';
  const midpoint = Math.round((sc.min + sc.max) / 2);
  const stageHint = typeof def.stageHint === 'string' ? def.stageHint.trim() : '';
  const current = typeof existingRule === 'string' ? existingRule.trim() : '';
  const contextDesc = characterCardContext && characterCardContext.trim()
    ? `\n\n角色卡背景（增减条件要贴合这个角色的性格、身份、关系模式与处境）：\n${characterCardContext.trim()}`
    : '';
  const hintDesc = stageHint
    ? `\n\n数值语义引导（用户说明，必须遵循——它定义了这个数值的真实语义与增减方向）：\n${stageHint}`
    : '';
  const existingDesc = current
    ? `\n\n该状态当前的增减条件（用户已填写，请在此基础上重写优化，保留正确方向、补全缺失的方向）：\n${current}`
    : '';
  const system = `你是角色扮演平台的数值状态规则设计师。用户给出一个数值状态（名称、标识键、数值范围与最低/最高阶段的含义）${characterCardContext ? '以及角色卡内容' : ''}，你要为这个状态写一条「增减条件」——用自然语言明确告诉扮演该角色的 AI：什么情况下这个数值应该增加、什么情况下应该减少。

核心要求（最重要）：增减条件必须是【共性判据】，不是剧情清单。你无法穷举所有剧情，所以要把"该升/该降的情形"归纳为按性质、意图或处境划分的一类情况（例如"被尊重、被善意对待或被认可其主体性之类的情形增加；被贬低、被欺骗或被侵犯底线之类的情形减少"），让 AI 能把任意新剧情归类判断。可以在每条判据后用括号补 1~2 个典型例子帮助理解，但例子只是说明、不是必须字面命中的清单，严禁只罗列具体事件或把条件绑定到一次性剧情。

写作要求：
1. 必须同时写清两个方向：什么共性情况【增加】、什么共性情况【减少】；若该状态按其语义只能单向变化（如理智只会降低），也要说明另一方向如何处理或明确不可逆。
2. 每条都先写共性判据、再用括号补典型例子（例子只是帮助理解，可省略）：判据要具体到可判定（说的是哪一类行为/意图/处境及其性质），禁止空泛表述（如「根据剧情合理调整」），也禁止只写例子不写共性。
3. 贴合该数值的真实语义（${def.label}，范围 ${sc.min}~${sc.max}，阶段 1 =「${s1}」，阶段 ${STAGE_COUNT} =「${s20}」，中位约 ${midpoint}），不要机械套用「数值越高越好」。
4. 只写增减方向与条件，不写具体增减点数（幅度由系统规则决定），不写输出格式说明。
5. 用一句或两句话写清（建议不超过 ${ADJUST_RULE_SUGGEST_MAX_CHARS} 字），优先用分号分隔「增加」与「减少」两类条件。
6. 只输出严格 JSON 对象，键为状态标识键，值为增减条件字符串，形如 { "${def.key}": "凡属被关心、被帮助或被真诚交流之类的情形增加（如主动关怀、认真倾听）；凡属被冷落、被欺骗、被背叛或触碰底线之类的情形减少（如当面羞辱、言而无信）" }。不要输出任何多余文字、解释、markdown 或代码块标记。${hintDesc}${contextDesc}`;
  const user = `数值状态：${def.label}（标识键：${def.key}）。范围为 ${sc.min}~${sc.max}，阶段 1 =「${s1}」，阶段 ${STAGE_COUNT} =「${s20}」。请为这个状态写一条增减条件。${existingDesc}`;
  return { system, user };
}

/**
 * 容错解析 AI 输出的增减条件。
 * 支持三种形态：
 * - 严格 JSON 对象：{ "affinity": "被关心时增加；被欺骗时减少" }
 * - 带围栏/前后说明文字（定位首个 { ... } 解析）
 * - 弱模型直接输出纯文本（无 JSON 结构时按原文清理后兜底采用）
 * 返回清理后的增减条件文本（空串/非法时返回 null）。
 */
export function parseAdjustRuleResult(raw: string, key: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const stripped = raw.trim();
  if (!stripped) return null;
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start !== -1 && end !== -1 && end > start) {
    try {
      const obj = JSON.parse(stripped.slice(start, end + 1).replace(/```(?:json|text)?/gi, '').trim());
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const val = (obj as Record<string, unknown>)[key]
          ?? (obj as Record<string, unknown>)[Object.keys(obj as Record<string, unknown>)[0] ?? ''];
        if (typeof val === 'string' && val.trim()) {
          const cleaned = cleanRuleText(val);
          return cleaned || null;
        }
      }
    } catch {
      /* 继续走纯文本兜底 */
    }
  }
  // 弱模型直接输出自然语言：若仍含 JSON 结构残片则不冒险采用
  if (/[{}[\]]/.test(stripped)) return null;
  const cleaned = cleanRuleText(stripped);
  return cleaned || null;
}

/** 条件变更解析结果：基础增减条件（可选）+ 条件变更列表 */
export interface AdjustRuleVariantsParseResult {
  baseRule?: string;
  variants: Array<{ condition: string; rule: string }>;
}

/**
 * [2026-12-24] 构造「AI 生成增减条件 + 条件变更」的 system/user 提示词。
 * 输出要求：严格 JSON 对象 { "<key>": { "rule": "基础增减条件", "variants": [{ "condition": "触发条件", "rule": "变更后规则" }] } }。
 */
export function buildAdjustRuleVariantsPrompt(
  def: CharacterStateDef,
  characterCardContext?: string
): { system: string; user: string } {
  const sc = getScale(def);
  const s1 = def.stages?.[0]?.name ?? '（未定义）';
  const s20 = def.stages?.[STAGE_COUNT - 1]?.name ?? '（未定义）';
  const midpoint = Math.round((sc.min + sc.max) / 2);
  const stageHint = typeof def.stageHint === 'string' ? def.stageHint.trim() : '';
  const baseRule = typeof def.adjustRule === 'string' ? def.adjustRule.trim() : '';
  const existingVariants = (Array.isArray(def.adjustRuleVariants) ? def.adjustRuleVariants : [])
    .map(v => ({ condition: String(v?.condition ?? '').trim(), rule: String(v?.rule ?? '').trim() }))
    .filter(v => v.condition && v.rule);
  const contextDesc = characterCardContext && characterCardContext.trim()
    ? `\n\n角色卡背景（条件变更要贴合这个角色的性格、身份、关系模式与可能遭遇的剧情变故）：\n${characterCardContext.trim()}`
    : '';
  const hintDesc = stageHint
    ? `\n\n数值语义引导（用户说明，必须遵循——它定义了这个数值的真实语义与方向）：\n${stageHint}`
    : '';
  const currentDesc = [
    baseRule ? `当前的基础增减条件：${baseRule}` : '',
    existingVariants.length > 0
      ? `当前已配置的条件变更：\n${existingVariants.map(v => `- 当【${v.condition}】成立时 → ${v.rule}`).join('\n')}`
      : '',
  ].filter(Boolean).join('\n');
  const existingSection = currentDesc ? `\n\n该状态已有的增减条件配置（请在此基础上重写优化，补全更合理的条件变更）：\n${currentDesc}` : '';
  const system = `你是角色扮演平台的数值状态规则设计师。用户给出一个数值状态（名称、标识键、数值范围与最低/最高阶段的含义）${characterCardContext ? '以及角色卡内容' : ''}。你要为这个状态写两部分规则：

1. rule（基础增减条件）：用自然语言说明在常态下，什么情况这个数值应该增加、什么情况应该减少。
2. variants（条件变更）：列出「当某个阈值或处境/心态类变故成立后，增减条件发生变更、甚至方向完全相反」的情形。每个变体包含 condition（触发条件）与 rule（条件成立后生效的增减条件）。

核心要求（最重要）：无论是基础条件还是变体的触发条件与变更后规则，都必须是【共性判据】，不是剧情清单。你无法穷举所有剧情，所以要把"该升/该降的情形"和"触发变故"归纳为按性质、意图或处境划分的一类情况，让 AI 能把任意新剧情归类判断；可以在判据后用括号补 1~2 个典型例子帮助理解，但例子只是说明、不是必须字面命中的清单，严禁只罗列具体事件或把条件绑定到一次性剧情。
   - 触发条件可以写数值阈值（结合该状态的范围与阶段，如「达到量表顶端区间/某阶段以上」），也可以写处境或心态的质变（如「经历当头羞辱或信念崩塌之后，自尊防线瓦解」这类共性处境）。
   - 条件成立后规则可以与基础条件相反或部分相反（如原本在公开场合被亲昵会增加，堕落后同类情形反而减少，呈现「破罐破摔」）。
   - 变体数量根据该数值的性质决定：通常 1~3 条，若该数值不会发生方向反转可不生成本条或生成阈值型渐进变化。

写作要求：
- 判据要具体到可判定（说的是哪一类行为/意图/处境及其性质），禁止空泛表述（如「根据剧情合理调整」），也禁止只写例子不写共性。
- 贴合该数值的真实语义（${def.label}，范围 ${sc.min}~${sc.max}，阶段 1 =「${s1}」，阶段 ${STAGE_COUNT} =「${s20}」，中位约 ${midpoint}），不要机械套用「数值越高越好」。
- 只写增减方向与条件，不写具体增减点数，不写输出格式说明。
- 每条文字精炼（建议不超过 ${ADJUST_RULE_SUGGEST_MAX_CHARS} 字），优先用分号分隔「增加」与「减少」两类条件。
- 只输出严格 JSON 对象，键为状态标识键，形如：
{ "${def.key}": { "rule": "常态基础增减条件（共性判据 + 括号例子）", "variants": [{ "condition": "触发条件（阈值或处境/心态质变的共性判据）", "rule": "条件成立后的增减条件（共性判据 + 括号例子）" }] } }
不要输出任何多余文字、解释、markdown 或代码块标记。${hintDesc}${contextDesc}${existingSection}`;
  const user = `数值状态：${def.label}（标识键：${def.key}）。范围为 ${sc.min}~${sc.max}，阶段 1 =「${s1}」，阶段 ${STAGE_COUNT} =「${s20}」。请生成它的基础增减条件与「条件变更」列表。`;
  return { system, user };
}

/**
 * 容错解析 AI 输出的「增减条件 + 条件变更」。
 * 支持：
 * - 严格 JSON：{ "<key>": { "rule": "...", "variants": [{ "condition": "...", "rule": "..." }] } }
 * - 键不匹配时取第一个键的值兜底
 * - variants 可为空数组；无效条目（缺 condition 或 rule）剔除
 * - 无任何可用内容返回 null
 */
export function parseAdjustRuleVariantsResult(raw: string, key: string): AdjustRuleVariantsParseResult | null {
  if (!raw || typeof raw !== 'string') return null;
  const stripped = raw.trim();
  if (!stripped) return null;
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(stripped.slice(start, end + 1).replace(/```(?:json|text)?/gi, '').trim());
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const record = obj as Record<string, unknown>;
    const node = (record[key] && typeof record[key] === 'object' && !Array.isArray(record[key])
      ? record[key]
      : record[Object.keys(record)[0] ?? '']) as { rule?: unknown; variants?: unknown } | undefined;
    if (!node || typeof node !== 'object' || Array.isArray(node)) return null;
    const baseRule = typeof node.rule === 'string' ? cleanRuleText(node.rule) : '';
    const variants: Array<{ condition: string; rule: string }> = [];
    if (Array.isArray(node.variants)) {
      for (const item of node.variants) {
        if (!item || typeof item !== 'object') continue;
        const cond = typeof (item as { condition?: unknown }).condition === 'string'
          ? cleanRuleText((item as { condition: string }).condition)
          : '';
        const rule = typeof (item as { rule?: unknown }).rule === 'string'
          ? cleanRuleText((item as { rule: string }).rule)
          : '';
        if (cond && rule) variants.push({ condition: cond, rule });
      }
    }
    if (!baseRule && variants.length === 0) return null;
    return { ...(baseRule ? { baseRule } : {}), variants };
  } catch {
    return null;
  }
}
