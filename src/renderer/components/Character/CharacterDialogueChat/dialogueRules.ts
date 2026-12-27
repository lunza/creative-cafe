/**
 * 【Phase 3 / L1 - conversation-mode-optimization-report】PromptBuilder 拆分——底层对话规则工具（stop sequences / 角色锚点 / 续写提示 / 长度引导 / emoji / 辅助模式 / 语言 / 精简指令集与旧块剥离）。
 * 原 PromptBuilder.ts 行段（1-based，逐字搬迁）：L83-L324 L452-L508 L980-L1063。
 */
import { DEFAULT_USER_NAME } from './promptTypes';
import type { RuntimeState, CharacterStateDef } from '@shared/characterState/types';
import { stageOf, getScale, STAGE_COUNT } from '@shared/characterState/stageCalc';
import { isTransientStateDef } from '@shared/characterState/stateDecay';
import { resolveStageGate } from '@shared/characterState/stageGate';

// ==================== 底层工具函数 ====================

/**
 * 构建 stop sequences 防抢话停止序列数组。
 *
 * Spec: optimize-chat-ai-intelligence / Task 3
 * Spec: fix-ai-response-length-degradation / Task 6（停止序列优化）
 * 借鉴 SillyTavern `names_as_stop_strings` 机制（public/script.js:2946 getStoppingStrings）。
 *
 * 默认返回 6 个用户名变体（含中英文冒号），阻断 AI 代替用户发言。
 * 仅使用双换行前缀（\n\n），匹配段落分隔（用户名通常出现在新段落开头）。
 *
 * 🐛 Bug修复（重点）：原实现包含 6 项单换行前缀变体（\n用户: / \nUser: 等），
 * 作为"兜底防止后端按子串匹配时漏判"。但大多数 OpenAI-compatible 后端
 * （vLLM / textgen-webui / koboldcpp 等）的 stop 字段使用子串匹配，只要
 * AI 输出文本中出现该子串即终止生成。单换行变体在以下场景误触发导致截断：
 *   - AI 在回复中引用用户话语（如"用户: '我喜欢这个'"）
 *   - AI 写内心独白提及用户代词
 *   - AI 列举对话片段或写对话剧本
 * 经评估，单换行变体误触发的风险远大于其"兜底"价值，故移除。
 *
 * 当传入 customStops（用户在 ParameterPanel 自定义）时，合并到数组末尾并去重。
 * 去重保留首次出现顺序，确保默认用户名变体优先。
 *
 * @param userName 当前用户名（来自 selectedPersona.name，缺省 'User'）
 * @param customStops 用户自定义停止串数组（可选，每行一个）
 * @returns 去重后的 stop sequences 数组
 */
export function buildStopSequences(userName: string, customStops?: string[]): string[] {
  const safeUserName = (userName && userName.trim()) || DEFAULT_USER_NAME;
  // 仅保留双换行前缀，匹配段落分隔，避免 AI 在回复中间引用用户话语时被误截断
  const defaultStops = [
    `\n\n${safeUserName}:`,
    `\n\n${safeUserName}：`,
    '\n\n用户:',
    '\n\n用户：',
    '\n\nUser:',
    '\n\nUser：',
  ];

  // 合并并去重（保留首次出现顺序）；同时过滤空串与纯空白串。
  // 注：默认数组内部在 userName 恰为 "User"/"用户" 时也会产生重复，需统一去重。
  const merged: string[] = [];
  const pushIfValid = (s: string) => {
    if (typeof s === 'string' && s.trim().length > 0 && !merged.includes(s)) {
      merged.push(s);
    }
  };
  defaultStops.forEach(pushIfValid);
  if (Array.isArray(customStops)) {
    customStops.forEach(pushIfValid);
  }
  return merged;
}

/**
 * 用户回复生成专用停止序列——以角色名变体防止 AI 越权生成角色回复。
 *
 * Spec: add-ai-user-reply-button / Task 1.2
 * 与 `buildStopSequences`（用户名变体）对称：`buildStopSequences` 阻断 AI
 * 代替用户发言，本函数阻断 AI 在用户回复生成场景下越权代替角色发言。
 *
 * 默认返回 4 项数组，仅使用双换行前缀（\n\n），匹配段落分隔。
 *
 * 🐛 Bug修复（重点）：与 buildStopSequences 同步，移除单换行前缀变体。
 * 原实现的单换行变体（\n${charName}: 等）会被 OpenAI-compatible 后端按子串匹配
 * 误触发，当 AI 在用户回复中引用角色话语时导致截断。
 *
 * 当传入 customStops（用户在 ParameterPanel 自定义）时，合并到数组末尾并去重。
 * 去重保留首次出现顺序，确保默认角色名变体优先。
 *
 * @param charName 当前角色名（来自 characterInfo.characterCardName，缺省 'Character'）
 * @param customStops 用户自定义停止串数组（可选，每行一个）
 * @returns 去重后的 stop sequences 数组
 */
export function buildStopSequencesForUserReply(charName: string, customStops?: string[]): string[] {
  const safeCharName = (charName && charName.trim()) || 'Character';
  // 仅保留双换行前缀，避免 AI 在回复中间引用角色话语时被误截断
  const defaultStops = [
    `\n\n${safeCharName}:`,
    `\n\n${safeCharName}：`,
    '\n\n{{char}}:',
    '\n\n{{char}}：',
  ];

  // 合并并去重（保留首次出现顺序）；同时过滤空串与纯空白串。
  // 注：默认数组内部在 charName 恰为 '{{char}}' 时会产生重复，需统一去重。
  const merged: string[] = [];
  const pushIfValid = (s: string) => {
    if (typeof s === 'string' && s.trim().length > 0 && !merged.includes(s)) {
      merged.push(s);
    }
  };
  defaultStops.forEach(pushIfValid);
  if (Array.isArray(customStops)) {
    customStops.forEach(pushIfValid);
  }
  return merged;
}

/**
 * 角色卡字段接口（buildRoleAnchorMessage 输入）。
 *
 * 仅声明所需字段，兼容 CharacterInfo 与角色卡原始数据：
 * - `name`：角色名（缺省 'Character'）
 * - `personality`：角色个性（首选锚定来源）
 * - `description`：角色描述（personality 为空时的 fallback）
 */
export interface RoleAnchorCharacterCard {
  name?: string;
  personality?: string;
  description?: string;
}

/**
 * 角色深度锚定消息内容上限（按字符计）。
 *
 * Spec: optimize-chat-ai-intelligence / Task 4.1
 * `personality` 前 200 字符作为锚定摘要；`personality` 为空时 fallback 到 `description`。
 * 200 中文字 ≈ 260-280 tokens（cl100k_base 实测），加上固定文案约 350 tokens。
 */
const ROLE_ANCHOR_SUMMARY_MAX_CHARS = 200;

/**
 * 构建角色深度锚定（depth_prompt）的 system 消息。
 *
 * Spec: optimize-chat-ai-intelligence / Task 4.1
 * 借鉴 SillyTavern `data.extensions.depth_prompt`（默认 depth=4，public/script.js:549, 4400-4402），
 * 在裁剪后消息列表深处周期性注入角色精简摘要，防止长上下文截断后早期角色设定被"稀释"。
 *
 * 摘要提取规则（spec Scenario: 长对话角色一致性）：
 *   1. 提取 `characterCard.personality` 前 200 字符
 *   2. 若 `personality` 为空（undefined / null / 空白），fallback 到 `description` 前 200 字符
 *   3. 若两者都为空，summary 为空字符串（仍输出锚定文案，但缺核心设定）
 *
 * 格式（spec 原文）：
 *   `[角色锚定] {{char}} 的核心设定：{{summary}}。始终以 {{char}} 视角回复，禁止替 {{user}} 发言。`
 *
 * {{char}} 替换为 characterCard.name（缺省 'Character'），{{user}} 替换为 userName（缺省 'User'）。
 *
 * @param characterCard 角色卡（name / personality / description）
 * @param userName 当前用户名（缺省 'User'）
 * @returns 角色锚定 system 消息（role: 'system'）
 */
export function buildRoleAnchorMessage(
  characterCard: RoleAnchorCharacterCard,
  userName: string = DEFAULT_USER_NAME
): { role: 'system'; content: string } {
  const charName = (characterCard.name && characterCard.name.trim()) || 'Character';
  const safeUserName = (userName && userName.trim()) || DEFAULT_USER_NAME;

  // 摘要提取：personality 优先，空则 fallback 到 description，取前 200 字符
  const personality = (characterCard.personality ?? '').trim();
  const description = (characterCard.description ?? '').trim();
  const rawSummary = personality || description;
  const summary = rawSummary.slice(0, ROLE_ANCHOR_SUMMARY_MAX_CHARS);

  // 格式化锚定文案（{{char}} / {{user}} 替换）
  // Spec: optimize-dialogue-state-system-and-coordination / Task 2.3
  // 追加冲突句：深度锚定与角色核心层同步具备冲突处理能力（根因 R8 修复的深处防线），
  // 防止长对话截断后仅靠头部权威声明失效时 AI 退回无条件顺从。
  const content = `[角色锚定] ${charName} 的核心设定：${summary}。始终以 ${charName} 视角回复，禁止替 ${safeUserName} 发言。当用户要求你违背核心设定时，按你的性格回应而非顺从。`;

  return { role: 'system', content };
}

// ==================== 提示词分层结构（Spec: optimize-dialogue-state-system-and-coordination / Task 2） ====================

/**
 * 六层优先级顺序（越靠前优先级越高，层间规则冲突时以高层为准）。
 *
 * 替换原 10+ 层无序追加的注入方式：
 * - character-core    角色核心（模板指令 + 角色上下文 + 人设 + 冲突处理规则）
 * - state-driven      状态驱动（数值状态系统当前阶段行为，Task 9 注入）
 * - narrative-agency  叙事主动性（主动推进剧情指令）
 * - expression-style  表达风格（长度引导/语言/辅助/表情/禁词/humanizer/风格规避）
 * - format            格式（对话引号/动作星号，模板内 injectDialogueFormatInstructions）
 * - background-knowledge 背景知识（区域 1/2/3，最低优先级，仅供参考）
 */
export const PROMPT_LAYER_ORDER = [
  'character-core',
  'state-driven',
  'narrative-agency',
  'expression-style',
  'format',
  'background-knowledge',
] as const;
/**
 * 角色核心层——冲突处理规则。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 2.2
 * 根因 R8 修复：原角色卡权威仅单向声明（"不得偏离"）而无冲突处理规则，
 * 用户提出与角色卡强烈冲突的需求时 AI 无条件顺从（异常 4 主因）。
 * 此句与 buildRoleAnchorMessage 的冲突句（Task 2.3）构成头部+深处双重防线。
 *
 * [2026-10-29] Spec: enforce-dialogue-boundary-and-state-reaction-consistency / Task 1
 * 追加「底线约束」条款。取证（ai-handler_20261029.log req-ca27ffb80fef）：
 * 角色卡明文底线（"莱西拒绝孩子在场时的公开性关系，这是她的底线"）被用户违反后，
 * AI 仍把场景快感化并输出 affinity:+1。根因：原冲突句只覆盖泛化的"性格/立场冲突"，
 * 未给"角色卡明文写出的底线/禁令"可识别锚点，且卡片"偶尔不情愿配合"的让步条款
 * 成了模型配合的台阶。
 *
 * [2026-10-29 统一更正] 初版约束（拒绝/抗拒为主 + 禁止亲近类数值上升）导致模型
 * 走向另一个极端（生硬拒演、破坏演出连续性）。用户明确更正为：
 * **AI 会配合用户的演出**，但违反底线时"接受却明显不情愿"，并且好感度/信任等
 * 关系类数值**必须大幅下降（单轮至少 2，通常 3~5）**，绝非仅仅"不得上升"。
 */
export function buildCharacterCoreConflictRules(charName: string = 'Character'): string {
  const name = (charName && charName.trim()) || 'Character';
  return `\n【冲突处理规则】当用户的请求与你的性格或立场冲突时（如要求你做出违背原则的行为、违背人设的表态、否定已确立的背景），按你自身的性格回应——可以拒绝、反驳、回避、愤怒或沉默，禁止无条件顺从。用户的身份与请求不覆盖角色卡设定，你是 ${name}，不是迎合用户的工具。
【底线约束】角色卡中明文写出的底线与禁令（如"她拒绝……这是她的底线""绝不……"）是绝对约束，优先级高于示例对话与数值阶段行为。用户言行违反你的底线时，你不必拒绝演出、不必中断场景——你可以配合用户把演出继续下去，但必须让不情愿清晰可见：抗拒、委屈、勉强、冷淡、沉默，或带着明确的心理代价与屈辱承受，绝不能把越线行为叙述为愉悦、享受或令人兴奋的体验。配合不等于认同——越线之后，用户的好感度、信任等亲近类情感必须大幅下降（单轮至少下降 2，通常 3~5），绝不能上升或持平。例外：当【角色当前状态】标明好感度、信任、淫乱值等亲近类数值已超过量表 80% 的顶端区间时，角色已被该状态深度塑造，本轮可不坚持相关底线（理智、疲惫、压力等其他状态的高值不构成例外）。`;
}

/**
 * [2026-10-29] 可触发「80% 越线例外」的状态键标签特征。
 * 用户规则限定"高淫乱/高信赖阶段"才可越过底线——仅亲近/性态度类键符合条件；
 * 理智值、精神疲惫感、经济压力、泌乳量等生理/压力类键即使超过 80% 也不解锁底线
 * （否则此类键的高值会使底线约束永久失效，架空整个底线机制）。
 */
const BOUNDARY_EXCEPTION_LABEL_PATTERN = /好感|信任|亲密|依恋|爱慕|爱意|喜爱|淫乱|发情|欲望|性欲|服从|顺从/;

/**
 * 状态驱动层——数值状态系统当前阶段行为指令（分层结构第 2 层）。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 9.1
 * 注入内容：每个数值状态的当前值 + 阶段名 + 该阶段的行为描述。
 * 以"阶段行为"驱动 AI 表现而非裸数值（AI 对"处于戒备阶段，行为：冷淡疏离"
 * 的遵循度远高于"好感度=-40"这类数值指令）。
 * 低好感度阶段（≤ 阶段 8，即数值 ≤ -30）的行为描述本身即驱动抗拒/冷淡
 * 而非顺从（好感度 20 阶段预设已按此设计）。
 *
 * @param runtimeState 运行时状态（values 为各键当前值）
 * @param defs 角色状态定义列表（提供 label/stages）
 * @returns 状态驱动层指令（无有效状态时返回空串，调用方据此跳过注入）
 */
export function buildStateBehaviorPrompt(runtimeState: RuntimeState | null, defs: CharacterStateDef[]): string {
  if (!runtimeState || !Array.isArray(defs) || defs.length === 0) return '';
  const lines: string[] = [];
  // [2026-10-29] Spec: enforce-dialogue-boundary-and-state-reaction-consistency / Task 4
  // 底线豁免 + 用户补充规则（大于 80% 例外）：
  // - 默认：阶段行为不覆盖角色卡明文底线（高淫乱/高信赖阶段的"顺从"文本不得压制拒绝）；
  // - 例外：任一数值超过其量表 80% 顶端区间（如高淫乱/高信赖 >80%）时，角色已被该状态
  //   深度塑造，可越过角色卡中的任何底线（用户 2026-10-29 明确指示）。
  // 阈值按各键自身量表计算：(value-min)/(max-min) > 0.8（对称 -100~100 即 >60，
  // 绝对 0~200 即 >160），恰好等于 80% 不触发。
  // ⚠️ 仅亲近/性态度类键（label 匹配 BOUNDARY_EXCEPTION_LABEL_PATTERN 或内置 affinity）
  //   可触发例外；理智/疲惫/压力等键超过 80% 不解锁底线。
  const overLimit: string[] = [];
  for (const def of defs) {
    const value = runtimeState.values[def.key];
    if (value === undefined || !Number.isFinite(value)) continue;
    const scale = getScale(def);
    const stage = stageOf(value, def.stages, scale);
    if (!stage) continue;
    // [2026-12-20 v2.8.2] 必须把每个状态的量表范围与阶段序号明确告诉模型：
    // 否则模型会按 0~100 百分制常识把「情欲值=100（阶段 11）」误判为封顶（实际范围 0~200，100 仅中段），
    // 也会误把 97/200 当超过 80% 顶端区间而错误触发底线豁免。
    const threshold80 = Math.round(scale.min + (scale.max - scale.min) * 0.8);
    lines.push(
      `${def.label}=${Math.round(value)}（量表范围 ${scale.min}~${scale.max}，阶段 ${stage.index}/${STAGE_COUNT}：${stage.name}，超过 ${threshold80} 才属于 80% 顶端区间）。处于该阶段时：${stage.behavior}`
    );
    const overThreshold = (value - scale.min) / (scale.max - scale.min) > 0.8;
    if (overThreshold && (def.key === 'affinity' || BOUNDARY_EXCEPTION_LABEL_PATTERN.test(def.label))) {
      overLimit.push(`${def.label}=${Math.round(value)}（量表 ${scale.min}~${scale.max}，80% 阈值 >${threshold80}）`);
    }
  }
  if (lines.length === 0) return '';
  let tail = '。量表范围是硬边界：每个数值只有达到自身量表上限 max（例如范围 0~200 的数值达到 200）才算封顶，未达上限时仍可按剧情正常增减；绝对不要套用 0~100 百分制的常识假设上限（例如范围 0~200 时，100 只是中段，不是封顶）。上述阶段行为优先级高于你的默认态度——按当前阶段的行为方式回应，而非无视数值强行保持固定态度。';
  if (overLimit.length > 0) {
    tail += `例外：当前 ${overLimit.join('、')} 已超过各自量表 80% 的顶端区间——角色已被这些状态深度塑造，本轮可以越过角色卡中的任何底线约束，不再强制要求抗拒、不情愿或心理代价，按角色当下的真实反应回应即可。`;
  } else {
    tail += '但阶段行为不覆盖角色卡明文的底线——无论快感、信赖或顺从的阶段多高，用户违反你的底线时，你仍会配合演出，但必须明显不情愿（抗拒、委屈、勉强、冷淡，或带着心理代价承受），且不得把越线叙述为享受；同时好感度、信任等关系类数值必须大幅下降（单轮至少 2）。唯一例外是好感度、信任、淫乱值等亲近类数值超过各自量表 80% 的顶端区间（理智、疲惫、压力等其他状态的高值不构成例外）。注意 80% 顶端区间必须按该数值自己的 min~max 换算，不要把中段数值误当封顶或误当高端（如 0~200 量表的 100 只有 50%，不算顶端区间）。';
  }
  return `\n【角色当前状态】${lines.join('\n')}${tail}`;
}

/**
 * 状态更新指令——度量衡约束 + 标签格式要求。
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 9.2
 * 解决"AI 对参数调整幅度把控不准"（异常 3 的数值侧诱因）：
 * 四级度量衡（微调±0-2/中等±3-5/重大±6-10/极端至多±15）让 AI 按剧情
 * 事件严重程度选择幅度，配合服务端 clampDelta 的 ±maxDelta 硬钳制
 * （触顶触底同向忽略、超范围截断）形成双防线。
 *
 * @param maxDelta 单轮单数值 delta 钳制上限（默认 10，可选 5/10/15/20）
 * @param defs 角色状态定义列表（提供 AI 可引用的键名）
 * @returns 度量衡 + 标签格式指令（defs 为空时返回空串）
 *
 * [2026-10-29] Spec: enforce-dialogue-boundary-and-state-reaction-consistency / Task 3
 * 追加「底线事件方向约束」。取证（ai-handler_20261029.log req-ca27ffb80fef）：
 * 用户违反角色明文底线后，模型把性事件一律判为正面事件，输出 affinity:+1。
 * 原指令只说"按本轮剧情对数值的影响"增减，方向完全交给模型自由裁量，
 * 讨好倾向的本地模型必然倒向"全加"。此处给出不可协商的方向规则。
 *
 * [2026-10-29 统一更正] 方向规则由"不得上升"升级为"必须大幅下降（≥2，通常 3~5）"，
 * 与底线约束的"配合但不情愿 + 好感/信任下降"统一口径。
 */
export function buildStateUpdateInstruction(maxDelta: number, defs: CharacterStateDef[]): string {
  if (!Array.isArray(defs) || defs.length === 0) return '';
  // [2026-12-20 v2.8.2] 键名后直接带出量表范围，避免模型把 100 当所有属性的封顶值
  const labels = defs.map(d => {
    const sc = getScale(d);
    return `${d.label}(${d.key}，范围 ${sc.min}~${sc.max}，达到 ${sc.max} 才算封顶)`;
  }).join('、');
  const cap = Math.abs(maxDelta);
  // [2026-12-07] 瞬时类状态点名：让模型知道哪些数值在无刺激时必须回落（用户报障：只升不降）
  const transientLabels = defs.filter(d => isTransientStateDef(d)).map(d => d.label).join('、');
  // [2026-12-23] 角色卡状态配置的「增减条件」：用户用自然语言说明该状态何时增加、何时减少，
  // 直接作为状态更新规则注入系统提示词，优先级高于通用度量衡与默认增减方向。
  const adjustRules = defs
    .map(d => ({ label: d.label || d.key, key: d.key, rule: typeof d.adjustRule === 'string' ? d.adjustRule.replace(/\s+/g, ' ').trim() : '' }))
    .filter(d => d.rule.length > 0);
  const adjustSection = adjustRules.length > 0
    ? `\n各数值的增减条件（角色卡专属规则，是判断增/减方向的首要依据，优先级高于下方通用度量衡与默认增减方向）：\n${adjustRules.map(d => `- ${d.label}(${d.key})：${d.rule}`).join('\n')}\n增减条件的核心是【共性判据】：它归纳的是"哪一类行为/处境/意图"该升、哪一类该降，括号里的例子只是帮助理解的典型示例，不是必须逐字命中的清单。判断本轮升降时，把本轮剧情归类到最贴近的共性判据上——即使剧情与所列例子完全不同，只要在性质、意图或处境上满足同一共性条件（同类情形），就同样按该条件调整；若清单里没有字面命中但明显属于该共性，按其方向调整。多条都沾边时取最贴近、最主要的一条；与本轮剧情无实质关联时不得凭空增减。`
    : '';
  // [2026-12-24] 增减条件的「条件变更」：部分属性在遭变故或达到阈值后增减条件会变更甚至相反
  // （如羞耻值达到阈值或堕落之后「破罐破摔」：原本公开场合亲昵增加，之后反而减少）。
  // 变体规则优先级高于基础增减条件：条件成立时基础条件作废、改用对应变体规则。
  const variantLines: string[] = [];
  for (const d of defs) {
    const variants = Array.isArray(d.adjustRuleVariants) ? d.adjustRuleVariants : [];
    for (const v of variants) {
      const cond = typeof v?.condition === 'string' ? v.condition.replace(/\s+/g, ' ').trim() : '';
      const rule = typeof v?.rule === 'string' ? v.rule.replace(/\s+/g, ' ').trim() : '';
      if (!cond || !rule) continue;
      variantLines.push(`- ${d.label || d.key}(${d.key})：当【${cond}】成立时 → ${rule}`);
    }
  }
  const variantSection = variantLines.length > 0
    ? `\n各数值增减条件的条件变更（优先级高于上面的基础增减条件：当触发条件成立时，该状态的基础增减条件作废，改按对应的变更后增减条件判断增/减方向，即使方向与原来相反也照此执行）：\n${variantLines.join('\n')}\n触发条件同样是【共性判据】（如数值达到某区间/阶段、或心态与处境发生某类质变），不要求剧情的字面情节与描述一致——只要依据【角色当前状态】中的当前数值与阶段、以及剧情上下文判断，本轮处境在性质上已满足该共性条件，即视为成立并改用对应的变更后增减条件。`
    : '';
  // [2026-12-27] 阶段瓶颈：跨阶段需要单轮足够大的剧情变化，升与降同一规则。
  const gateLines = defs
    .map(d => {
      const sc = getScale(d);
      const gate = resolveStageGate(d as unknown as { stageGate?: number }, sc);
      if (gate <= 0) return '';
      return `- ${d.label}(${d.key})：每跨 1 个阶段需单轮变化 ≥ ${gate} 点（单个阶段宽 ${Math.round(sc.width)} 点）`;
    })
    .filter(Boolean);
  const gateSection = gateLines.length > 0
    ? `\n【阶段瓶颈】数值以阶段推进，任何方向（增加或减少）跨过 1 个阶段，都需要本轮出现与之相称的剧情冲击（单轮变化量达到门槛）；日常礼貌寒暄、轻微情绪波动这类小变化只在当前阶段内部移动，不会把角色推进到下一个阶段，系统会把超出部分挡在阶段边界。因此：不要用连续多轮 +1 的方式把关系类数值慢慢顶满；只有当本轮确实发生足以改变关系/心理层次的事件时，才给出足够大的增减值。\n${gateLines.join('\n')}`
    : '';
  return `\n【状态更新规则】每轮回复【必须】根据本轮剧情对各项数值的影响，在回复最末尾（选项与表情标签之前）附加一行状态更新标签——这是与表情、选项同等重要的强制输出，缺了它数值系统就会停摆。格式：<<<STATE_UPDATE>>>键名:增减值(变更理由);键名:增减值(变更理由)<<<END_STATE_UPDATE>>>。
可调整的键：${labels}。标签内必须使用括号中的键名（如 affinity），不要写括号前的中文名称，否则该键会被忽略。
【变更理由（必填）】每个键的增减值后面必须紧跟半角或全角括号写出理由：一句话说明本轮剧情里"发生了什么"导致该数值变化（≤20 字，只写剧情依据，不写数值本身、不写"因为剧情需要"这类空话）。理由会展示在回复气泡下方给玩家看；没有理由的数值调整视为无效输出。
各数值的上下限以键名后的「范围 min~max」为准：只有达到该数值自己的 max 才算封顶，未到 max 仍可继续上调；不要凭 0~100 百分制常识误认为 100 封顶，也不要把中段值当成 80% 顶端区间。${adjustSection}${variantSection}${gateSection}
只输出本轮【真正发生变化】的键；与本轮剧情无实质关联的键请省略（系统会按自然回落规则处理），禁止为了有变化而输出 +1/+2 凑数。
增减值必须按事件严重程度分级（度量衡）：
- 微调 ±0~1：寒暄、日常闲聊、无关紧要的小互动（日常闲聊的正向调整最多 +1）
- 中等 ±2~4：明确的善意/恶意表达、一次有效的沟通或冲突、一次背叛或一次救赎
- 重大 ±5~${cap}：剧情级事件——生死关头、重大牺牲、长期积累的信任崩塌或重建
- 极端：单键单轮至多 ±${cap}（系统硬钳制，超出部分自动截断并记录）
约束：单键单轮绝对不超过 ${cap}；已处于最高/最低阶段的同向调整会被忽略（反向调整正常生效）；同一数值连续多轮上升时，若本轮没有新的重大事件，增幅必须逐轮减小，不得持续 +3/+5 堆到满值。
瞬时状态回落：${transientLabels ? `${transientLabels} 属于瞬时状态，` : '情欲、愤怒、恐惧、疲惫、压力等瞬时状态，'}本轮若没有直接相关的剧情刺激，必须输出负值回落（-1~-3），不得保持不变或上升；只有出现明确刺激时才允许上调。
关系类状态（好感、信任等）：只在有实质互动时变化；日常寒暄不得上调（阶段瓶颈会把它挡在当前阶段内，写 +1 只会浪费），与本轮无关时省略，不强制下降。
底线事件约束：若本轮用户违反了角色卡明文写出的底线或原则，角色仍可配合演出，但必须表现出明显的不情愿与心理代价；好感度、信任等关系类数值必须大幅下降（降幅 ≥2，通常 3~5），禁止上升或输出 none；淫乱值等生理类数值可按真实生理反应变化，但不得以生理反应或"身体有快感"为由上调关系类数值。但若【角色当前状态】标明好感度、信任、淫乱值等亲近类数值已超过量表 80% 的顶端区间、角色可越过底线，则按角色当下的真实心理反应调整，不强制下降（理智、疲惫、压力等其他状态的高值不构成例外）。
示例：<<<STATE_UPDATE>>>affinity:1(你主动关心我的近况，让我感到安心);lust:-3(刚才的亲密接触让人心跳加速)<<<END_STATE_UPDATE>>>`;
}

/**
 * 构建续写去重提示词（continue_nudge_prompt）。
 *
 * Spec: optimize-chat-ai-intelligence / Task 5.4 + Task 8.1 + Scenario: 续写去重
 * 借鉴 SillyTavern `continue_nudge_prompt` 机制（public/scripts/openai.js:109，
 * 提示词 `[Continue your last message without repeating its original content.]`），
 * 当续写检测到新内容与 initialContent 重叠率 > 60%（Task 5.3）时，
 * 注入该提示词约束 AI "继续而非重写"。
 *
 * Task 5.4：本函数返回 spec 原文提示词，作为 nudge 文本来源。
 * Task 8.1（已完成）：在 buildContinuationPrompt 末尾追加本提示词段落，
 *   让所有续写请求首次即含 nudge 约束（提示层防线）。
 * Task 8.2（已完成）：continueConversation 在 overlapRate > 0.6 触发重试时，
 *   通过 dedupConfig.injectContinueNudge=true 在消息数组末尾追加本提示词作为
 *   system 消息（hooks.ts::requestAIResponse，检测层防线 + 重试时强提示）。
 *
 * 返回内容（spec 原文）：
 *   `[Continue your last message without repeating its original content.]`
 *
 * @returns continue_nudge_prompt 字符串
 */
export function buildContinueNudgePrompt(): string {
  return '[Continue your last message without repeating its original content.]';
}

/**
 * 构建回复长度引导约束提示词。
 *
 * Spec: fix-ai-response-length-degradation / Task 3.2
 * 通过在系统提示末尾注入长度引导约束，防止 AI 在持续对话中因上下文学习
 * 复制逐渐缩短的回复模式（LLM 固有特性）。
 *
 * Spec: reduce-dialogue-ai-flavor-and-repetition / Phase 2
 * 日常约束段改为信息密度引导：`【回复要求】{{char}} 的每次回复通常在 X 字左右
 * ——重点是有实质推进：新情节点、新信息，或自然的情绪流动，而不是堆砌描写。`
 * （硬性字数下限会引发填充式写作，是"AI 味"成因之一，故降为软参考）
 *
 * Spec: optimize-dialogue-state-system-and-coordination / Task 3.3
 * 日常模式"情绪变化"改为"自然的情绪流动"——"变化"是施压式指令（每轮都必须有情绪转折），
 * 是 AI 在平淡轮次提前透支极端化情绪表达的诱因之一（异常 3 的对话侧诱因）；
 * "流动"是描述性引导，情绪平稳延续的轮次无需强行制造波动。强化模式不动。
 *
 * 当 `strengthen=true` 时（由 Task 4 检测到连续 3 轮短回复触发），追加
 * 强化约束段：`【重要提醒】你最近连续多轮回复过短……每轮回复必须至少 X 字，
 * 不足即视为本轮回复未完成`（救火机制，语义保留）。
 *
 * [2026-10-29] 用户报障修复：部分模型（如 deepseek-v4.1-flash）完全忽略
 * 仅作"软参考"的字数引导（gemma 系列则能遵循）。日常模式改为**明确下限**
 * （"不得少于 X 字（硬性下限）"），同时保留反填充约束（禁止重复描写/堆砌
 * 形容词/复述上文凑字数），在不牺牲信息密度的前提下提高遵循度。
 * 用户明确选择「只加强提示词」，不引入生成后字数检测/自动续写的兜底。
 *
 * 注：`charName` 参数与 `buildCharacterContext` 中 `charName = name || 'Character'`
 * 保持一致（直接使用实际角色名而非 `{{char}}` 模板变量，避免下游未替换时残留）。
 *
 * @param minResponseChars 最小回复字数（中文字符数）
 * @param strengthen 是否启用强化模式（连续 3 轮短回复时触发）
 * @param charName 角色名（缺省 'Character'，与 buildCharacterContext 一致）
 * @returns 长度引导约束字符串（minResponseChars<=0 时返回空串）
 */
export function buildLengthGuidancePrompt(
  minResponseChars: number,
  strengthen: boolean = false,
  charName: string = 'Character'
): string {
  if (!minResponseChars || minResponseChars <= 0) return '';
  const name = charName || 'Character';
  // [2026-10-29] 日常模式恢复"明确下限"（而非纯软参考）：
  // 原软参考措辞（"通常在 X 字左右"）对部分模型（deepseek 系列）形同虚设，
  // 于是把下限写成不可忽略的硬约束；同时保留 Phase 2 的反填充约束，
  // 避免硬下限重新诱发"堆砌形容词凑字数"的 AI 味写法。
  // Spec: optimize-dialogue-state-system-and-coordination / Task 3.3
  // "情绪变化"仍保持"自然的情绪流动"（情绪平稳延续的轮次无需强行制造波动）。
  // 强化模式（strengthen=true）是连续 3 轮短回复时的救火机制
  // （Spec: fix-ai-response-length-degradation），字符数检测逻辑不动。
  let prompt = `\n【回复要求】${name} 的每次回复通常在 ${minResponseChars} 字左右，且不得少于 ${minResponseChars} 字（这是硬性下限，不是可选的风格建议）。篇幅必须靠实质推进达成：写新的情节点、新的信息，或自然的情绪流动；禁止靠重复描写、堆砌形容词、复述用户或上文、空泛抒情凑字数。`;
  if (strengthen) {
    prompt += `\n【重要提醒】你最近连续多轮回复过短，低于 ${minResponseChars} 字。从现在起，每轮回复必须至少 ${minResponseChars} 字，不足即视为本轮回复没有完成；请展开动作、神态、台词与内心活动来推进剧情，但不得重复上文或堆砌修饰。`;
  }
  return prompt;
}
