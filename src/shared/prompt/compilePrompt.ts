/**
 * 统一提示词编译器（桌面端 / LAN 唯一真源）。
 *
 * [2026-12-18] Spec: design-multi-model-orchestration-and-rp-prompt-audit / Task 2.1
 *
 * 输入 TurnContext + ModelProfile + AdaptationSettings，输出：
 * - systemPrompt：静态前缀（角色身份/规则/风格护栏/方言/输出契约）+ 动态上下文区 + 结尾约束/自驱指令
 * - staticPrompt：仅静态 Section 拼接（同会话多轮字节稳定，供前缀缓存与验收断言）
 * - sections：分节诊断报告（id/zone/volatility/chars/trimmed）
 *
 * 纯函数：不读 IPC/文件、不调模型，桌面端与 LAN 共用。
 */
import type {
  AdaptationRuntimeConfig,
  CompileResult,
  CompiledSectionReport,
  ModelAdaptationSettings,
  ModelProfile,
  PromptSection,
  TaskKind,
  TurnContext,
} from '../modelAdaptation/types';
import { normalizeAdaptationSettings } from '../modelAdaptation/matchProfile';
import { buildDialectSections } from './dialects';
import { buildStyleSections } from './styleArbiter';
import { applyBudget, estimateTokens } from './budget';
import { createSection, isSectionApplicable, renderSection, SECTION_PRIORITY } from './sections';

/** 默认总预算（token）：超出时才裁剪低优先动态段，正常对话不裁剪 */
const DEFAULT_PROMPT_BUDGET_TOKENS = 16000;

const DIALOGUE_FALLBACK_TEMPLATE = (charName: string, userName: string, characterContext: string, personaSection: string): string =>
  `【主要任务类型：角色扮演对话】

【对话任务说明】
你正在扮演 ${charName} 这个角色，与 ${userName} 进行角色扮演对话。
在提示词中，{{char}} 代表 ${charName}，${userName} 代表当前对话用户。
你需要完全代入角色，以角色的身份与用户进行自然的交流。

【对话方式】
1. 你就是 ${charName}，以你的身份思考、说话、行动——不是助手，不是系统
2. 像真人一样交流：句子有长有短，会犹豫、会开玩笑、会跑题；不必回应每一个问题，也不必刻意展示设定；情绪不同，说话的节奏也不同
3. 对话内容用英文双引号（" "）包裹；动作、神态、心理描写用星号（* *）包裹；台词与动作自然融合在同一段落里，不要机械地一句动作一段、一句台词一段

【角色信息】
${characterContext}
${personaSection}`;

const CONTINUATION_FALLBACK_TEMPLATE = (charName: string, userName: string, characterContext: string, personaSection: string): string =>
  `【任务类型：内容续写】

【续写任务说明】
你需要续写以下角色的叙述内容。请仔细阅读前文，然后自然地继续写下去，保持风格和上下文的连贯性。
在提示词中，{{char}} 代表 ${charName}，${userName} 代表当前对话用户。

【续写约束规则】
1. 自然地从已有内容继续，不要重复已写过的部分
2. 保持与原文相同的叙述风格、语气和节奏
3. 确保续写内容与前面的情节逻辑衔接
4. 严格遵守角色设定，不偏离角色性格
5. 像小说作者一样续写，直接输出故事内容
6. 在回复中使用 ${charName} 代替 {{char}}，使用 ${userName} 代替 {{user}}
7. 【强制要求】角色直接说出的对话内容必须用标准英文双引号（" "）完整包裹，确保引号准确包裹对话文本的起始与结束位置

【严格禁止】
- 禁止添加任何标签、前缀或格式标记（如"Plain:"、"Article:"、"Terminate:"等）
- 禁止输出任何元说明文字（如"续写"、"继续"、"接下来"等）
- 禁止输出技术术语、模型名称
- 禁止输出与故事无关的任何内容
- 禁止解释、评论或总结已写内容
- 禁止输出任何随机字符或无意义字符串
- 禁止在输出中包含 {{char}} 或 {{user}} 等模板变量
- 禁止在角色对话中使用其他引号格式（如中文引号"「」"、"『』'等），必须使用英文双引号

【白名单例外 - 必须遵守】
以下标签为系统功能所需的特殊格式，【不属于禁止范围】，当系统提示词中出现相关指令时你必须按要求输出：
- <<<EXPRESSION>>>情绪键名<<<END_EXPRESSION>>> 是系统表情识别功能的必需格式（正文之后另起一行输出）
- <<<SUGGESTED_OPTIONS>>> 与 <<<END_OPTIONS>>> 是系统辅助模式推荐选项的必需格式

【输出格式】
只输出纯粹的续写内容，不要有任何开场白、结束语或其他多余文字。直接从故事断点处继续叙述，保持原文的视角和时态。

【角色信息】
${characterContext}
${personaSection}`;

function buildNarrativeAgencyText(charName: string): string {
  const name = (charName || '').trim() || 'Character';
  return `【剧情推进】${name} 要主动推进剧情：主动引入话题、做出行动或制造悬念；需要时也可以主动提问。即使用户的输入很短，也要让故事向前发展一步，而不是被动等待用户引导、原地重复同一话题或同一动作模式。
【推进方式轮换】不要把"向用户提问"当成每轮的固定收尾：连续两轮不得都以问句结束，也不要把陈述句硬改成"……吗？"来制造互动。能用行动、新信息、环境变化或对方的反应推进时，优先用这些方式；一段回复里最多一个问句。
【状态描述边界】角色当前状态里的说话习惯（如"经常使用询问句""说话很小心"）是行为倾向，不是台词模板，不得据此让每轮结尾都变成问句。
推进的强度要服从当前剧情阶段——非高潮阶段缓步推进、留有余地，把最强烈的表达留给真正的高潮时刻。`;
}

const ENDING_GUARD_TEXT = `【台词收尾硬约束 - 优先级最高】
不要为了让台词"口语化"给陈述句添加"吗/呢/吧"；只有角色确实在询问时才使用问句，一段回复最多一个问句。
不要把"……？"改写成"……吗？"，也不要在每轮结尾都向用户提问。
此条优先于任何语气词、口语化示例与角色状态描述中的说话习惯。`;

/**
 * [2026-12-18 v2.4.4] 对话排版自然化规则：直接针对「八股文」式排版——
 * 一段动作 → 空行 → 一句台词 → 空行 → 一段动作 → 一句台词……（DeepSeek 等模型在
 * 「对话必须绑定动作」「两者可自然交替」等规则叠加下最容易写出的固定模板）。
 * 本条优先于去 AI 味 #30/#31 中被误解的写法，要求台词与动作/神态融合在同一段、
 * 段落长短交错、禁止每句台词都单独挂一段动作。
 */
const DIALOGUE_LAYOUT_RULE_TEXT = `【对话排版自然化 · 优先级最高】
真人对话不会把动作和台词机械拆成「一段动作 → 空行 → 一句台词 → 空行 → 一段动作」的固定模板。整条回复要有自然的变化和呼吸感：
1. 台词与动作、神态、心理尽量融合在同一段里：把动作穿插在台词前后，或夹在两句台词之间，而不是每句台词前单独挂一段动作描写。
   ✗ 八股写法（禁止）：
     （她把手机扣在胸口翻了个身，尾巴在被窝里扫了一下）

     "你这人说话……真会挑。"

     （她翻回来，手指在屏幕上敲了敲）

     "我这身肉，以前还嫌它碍事。"
   ✓ 自然写法：
     她把手机扣在胸口翻了个身，尾巴在被窝里扫了一下："你这人说话……真会挑。"停了两秒又翻回来，指尖在屏幕上慢慢敲："我这身肉，以前还嫌它碍事。"
2. 禁止每句台词都配一段动作描写，也禁止每句台词都单独成段加空行。允许连续两三句台词在同一段里自然接下去，也允许偶尔整段只有台词或只有动作——但同一个模式不要连续重复超过两轮。
3. 段落长短交错：有的段落两三句融合动作与对话，有的只是一句短台词，有的只有动作/环境；一条回复里至少要有一处「动作/神态与台词写在同一段」的写法。
4. 动作、神态描写服务于当前情绪和节奏，不要为了「每句话都要绑动作」而硬塞。
5. 本条优先于去 AI 味规则中「对话必须绑定动作」「对话各自成段」的字面写法：那些规则的意图是避免裸标签和碎片化，不是要求动作与台词分行轮流出现。`;

/**
 * 模型方言：DeepSeek 等模型最易把「用动作承载情绪」执行成固定排版，
 * 方言里显式补一条反八股约束，避免只用规则标题层级压。
 */
function buildLayoutSection(): PromptSection {
  return createSection({
    id: 'rules.dialogue_layout',
    zone: 'rules',
    volatility: 'static',
    priority: SECTION_PRIORITY.STYLE_GUARD + 1,
    role: 'system',
    content: DIALOGUE_LAYOUT_RULE_TEXT,
    required: true,
    appliesTo: { tasks: ['dialogue_reply', 'self_drive', 'continue'] },
  });
}

const CONTINUE_NUDGE_TEXT = '[Continue your last message without repeating its original content.]';

function buildExpressionContract(charName: string, keys: string[]): string {
  const name = charName || 'Character';
  return `【表情显示】${name} 的回复末尾另起一行输出情绪标签：<<<EXPRESSION>>>情绪键名<<<END_EXPRESSION>>>；
情绪键名必须从以下可用列表中选择，不得自创（中性用 neutral）：${keys.join(', ')}。
此标记对用户不可见，系统会自动解析并剥离。`;
}

function buildAssistContract(charName: string, userName: string): string {
  const name = charName || 'Character';
  const user = (userName || '').trim() || 'User';
  return `【辅助模式】在回复正文完成后，${name} 必须在末尾附加 3 个推荐对话选项，供用户选择后作为「用户」的消息发送。

【视角硬约束 - 优先级最高】
- 3 个选项必须全部由用户（${user}）说出或做出，以用户第一人称「我」书写。
- 严禁在选项里替 ${name} 说话、行动、做决定或推进 ${name} 的剧情；选项不是 ${name} 的台词。
- 自检：把任意一个选项直接作为用户消息发送，读起来必须是自然的用户发言；如果它读起来像 ${name} 会说的话或会做的动作，就是错误选项，必须重写。

错误示例（替角色说话，禁止）：
✗ (${name}微微一笑)"让我来教你吧。"
✗ (${name}转身走向门口)"那就跟我来。"

正确示例（用户视角，允许）：
✓ (向前一步)"我想听你继续说下去。"
✓ (拉住衣角)"等等，你刚才那句话是什么意思？"

三个选项必须各有侧重：1. 稳妥推进；2. 平衡探索；3. 发散创新。
选项内容格式：用圆括号()包裹用户动作/状态，用双引号""包裹用户语言/心理；主语是「我」（用户），不是 ${name}。
在正文之后另起一行，严格按以下格式输出（包含开始和结束标记），不要额外解释：
<<<SUGGESTED_OPTIONS>>>
1. (动作描写)"对话内容"
2. (动作描写)"对话内容"
3. (动作描写)"对话内容"
<<<END_OPTIONS>>>
注意：选项内容应简洁（通常 10-50 字），三个选项必须内容不同、方向各异。此选项块对用户不可见，系统会自动解析并展示为可点击按钮。`;
}

function buildLengthText(minChars: number, strengthen: boolean, charName: string): string {
  const name = charName || 'Character';
  let text = `【回复要求】${name} 每次回复不少于 ${minChars} 字（硬性下限）；靠新的情节点、新信息与自然情绪流动达成，禁止重复描写、堆砌形容词、复述上文或空泛抒情凑字数。`;
  if (strengthen) {
    text += `\n【重要提醒】你最近连续多轮回复过短；本轮必须至少 ${minChars} 字，不足视为未完成。展开动作、神态、台词与内心活动推进剧情，但不得重复上文或堆砌修饰。`;
  }
  return text;
}

function buildRandomCheckText(value: number): string {
  return `<random-check>
本回合判定点数：${value}（1-100，系统公平生成，全回合唯一）
如果本回合剧情中出现任何带概率的不确定事件（概率写在角色卡、设定或前文中，例如「怀孕概率 50%」），必须直接用该点数判定：
点数 > 100 - 概率 视为事件发生，否则视为不发生。
（例：概率 50% → 51-100 发生、1-50 不发生；概率 10% → 91-100 发生；概率 90% → 11-100 发生）
禁止自行编造或改动概率、禁止重新掷点；判定结果自然融入叙述，且不要向用户透露点数、百分比或判定规则。
</random-check>`;
}

function formatKnowledgeBlock(items: TurnContext['context']['knowledgeItems']): string {
  if (!items || items.length === 0) return '';
  const body = items
    .map((item) => {
      const meta = item.metadata || {};
      if (meta.source === 'worldbook' || meta.matchType) {
        const entryName = meta.entryName || meta.entryComment || '世界书条目';
        const matchedKeys = meta.matchedKeys && meta.matchedKeys.length > 0 ? meta.matchedKeys.join(', ') : '';
        const triggerAttr = matchedKeys ? ` trigger="${matchedKeys}"` : '';
        return `<entry name="${entryName}"${triggerAttr}>\n${item.content}\n</entry>`;
      }
      return `<entry source="${item.source}" relevance="${(item.score * 100).toFixed(1)}%">\n${item.content}\n</entry>`;
    })
    .join('\n\n');
  return `<reference_materials readonly type="knowledge">
（以下为从知识库检索的相关背景信息，只读参考——不要逐字引用或复述原文，用它提供的信息去构造场景与情节，用于保证角色关系与事实一致性）
${body}
</reference_materials>`;
}

function formatChatHistoryBlock(items: TurnContext['context']['chatHistoryItems']): string {
  if (!items || items.length === 0) return '';
  const body = items
    .map((item) => `<entry type="chat_history" relevance="${(item.score * 100).toFixed(1)}%">\n${item.content}\n</entry>`)
    .join('\n\n');
  return `<reference_materials readonly type="chat_history">
（以下为本会话历史片段，只读参考——不是当前对话的一部分，只用于回忆与衔接，不要重复其中的句子与动作描写）
${body}
</reference_materials>`;
}

function formatMemoryBlock(memoryText?: string): string {
  if (!memoryText || !memoryText.trim()) return '';
  return `<reference_materials readonly type="memory">
（以下为已记录的记忆，只读参考——不要逐字引用或复述记忆条目，用它保证角色关系、事实与时间的一致性；若含【当前剧情时间】，本轮必须从该时间点延续）
${memoryText}
</reference_materials>`;
}

function buildStateProtocolText(turn: TurnContext, taskKind: TaskKind): string {
  if (!turn.runtime.stateDrivenEnabled) return '';
  if (taskKind !== 'dialogue_reply' && taskKind !== 'self_drive') return '';
  return String(turn.context.stateUpdateInstruction || '').trim();
}

function buildMemoryProtocolText(runtime: AdaptationRuntimeConfig, taskKind: TaskKind): string {
  if (!runtime.memoryNarrativeEnabled || !runtime.memoryAutoRecord) return '';
  if (taskKind === 'polish' || taskKind === 'user_reply_assist') return '';
  return buildMemoryWriteInstructionText(runtime.memoryWriteLevel);
}

/** 内联叙事记忆写入协议（与 shared/utils/narrativeMemoryProtocol 保持同源文案） */
function buildMemoryWriteInstructionText(level: 'lite' | 'structured'): string {
  const common = `【记忆写入格式 - 必须严格遵守】
本轮结束后，把「本轮新发生、且值得长期记住」的剧情写进 <memoryEdit> 标签内的 JSON。
【输出顺序 - 最重要】先写正文，紧接着输出 <memoryEdit>{...}</memoryEdit>，然后再输出
<<<STATE_UPDATE>>>、<<<SUGGESTED_OPTIONS>>>、<<<EXPRESSION>>> 等系统标签。
绝对不要把 <memoryEdit> 放在这些标签之后：回复可能被长度限制截断，导致记忆丢失。
要求：
1. 用第三人称叙事，一条事件一句话，包含「谁 + 做了什么 + 结果」，不超过 60 字；
2. 每条事件都必须带 when：写剧情内的时间点（如「深夜」「次日清晨」「三天后的午后」），
   不要写现实日期或系统时间；时间必须延续注入的【当前剧情时间】，除非剧情明确推进、
   跨越或回忆，不得无故跳回更早的时段；
3. 只写本轮真实发生的内容，不推测、不重复已有事件、不写心理描写；
4. 没有值得记录的内容就输出 {"events":[]}；`;
  if (level === 'lite') {
    return `${common}
5. 只输出事件；summary 与 when 必填，其它字段可省略。

示例（正确顺序）：
正文……（角色表演）
<memoryEdit>
{"events":[{"summary":"莱西在仓库把钥匙交给了尼克","when":"深夜"}]}
</memoryEdit>
<<<STATE_UPDATE>>>affinity:1<<<END_STATE_UPDATE>>>`;
  }
  return `${common}
5. 每条事件 when 必填；who / where / importance 可选（0 日常、1 重要、2 关键）；
6. 事实档案只记录「会长期成立」的稳定信息（身份、关系、持有物、位置、伤势等），
   字段名用简短中文，同一实体同一字段只保留最新值。

示例（正确顺序）：
正文……（角色表演）
<memoryEdit>
{"events":[{"summary":"莱西在仓库把钥匙交给了尼克","who":["莱西","尼克"],"where":"仓库","when":"深夜","importance":2}],
 "facts":[{"entity":"莱西","field":"持有物","value":"仓库钥匙（已交给尼克）"}]}
</memoryEdit>
<<<STATE_UPDATE>>>affinity:1<<<END_STATE_UPDATE>>>`;
}

const LANG_NAMES: Record<string, string> = { zh: '中文', en: '英文', ja: '日文' };

/**
 * 编译一轮角色扮演提示词。
 */
export function compilePrompt(
  turn: TurnContext,
  profile: ModelProfile,
  settings?: ModelAdaptationSettings | null
): CompileResult {
  const start = Date.now();
  const normalized = normalizeAdaptationSettings(settings as any);
  const taskKind: TaskKind = turn.taskKind;
  const runtime = turn.runtime;
  const charName = (turn.charName || '').trim() || 'Character';
  const userName = (turn.userName || '').trim() || 'User';
  const dialectLevel = normalized.enabled ? normalized.dialectLevel : 'off';
  const family = profile?.family || 'generic';

  const sections: PromptSection[] = [];
  const push = (sec: PromptSection | null | undefined) => {
    if (!sec) return;
    if (!isSectionApplicable(sec, taskKind, family)) return;
    if (!String(sec.content || '').trim()) return;
    sections.push(sec);
  };

  // ===== 静态核心：identity =====
  const fallbackTemplate = taskKind === 'continue'
    ? CONTINUATION_FALLBACK_TEMPLATE(charName, userName, turn.characterContext || '', turn.personaSection || '')
    : DIALOGUE_FALLBACK_TEMPLATE(charName, userName, turn.characterContext || '', turn.personaSection || '');
  const taskText = (turn.templatePrompt && turn.templatePrompt.trim())
    ? turn.templatePrompt.trim()
    : fallbackTemplate;
  sections.push(createSection({
    id: 'identity.task',
    zone: 'identity',
    volatility: 'static',
    priority: SECTION_PRIORITY.HARD_CONSTRAINT,
    role: 'system',
    content: taskText,
    required: true,
    appliesTo: { tasks: ['dialogue_reply', 'self_drive', 'continue', 'user_reply_assist', 'polish'] },
  }));

  // ===== 风格仲裁（风格档案 / 单一风格护栏 / 动态轮换） =====
  const styleBundle = buildStyleSections(runtime, turn.context);
  push(styleBundle.styleProfile);

  // ===== 静态规则 =====
  const globalSystemPromptRaw = turn.globalSystemPrompt?.trim() || '';
  if (globalSystemPromptRaw) {
    push(createSection({
      id: 'rules.global',
      zone: 'rules',
      volatility: 'static',
      priority: SECTION_PRIORITY.GLOBAL_RULE,
      role: 'system',
      content: globalSystemPromptRaw,
      appliesTo: { tasks: ['dialogue_reply', 'self_drive', 'continue', 'user_reply_assist', 'polish'] },
    }));
  }
  push(styleBundle.styleGuard);
  // [2026-12-18 v2.4.4] 反「八股文」排版规则：全局常驻（即使关闭去 AI 味也生效）
  push(buildLayoutSection());

  push(createSection({
    id: 'rules.narrative_agency',
    zone: 'rules',
    volatility: 'static',
    priority: SECTION_PRIORITY.NARRATIVE_AGENCY,
    role: 'system',
    content: buildNarrativeAgencyText(charName),
    appliesTo: { tasks: ['dialogue_reply', 'self_drive'] },
  }));

  if (taskKind === 'continue') {
    push(createSection({
      id: 'rules.continue_nudge',
      zone: 'rules',
      volatility: 'static',
      priority: SECTION_PRIORITY.GLOBAL_RULE,
      role: 'system',
      content: `【续写去重约束】\n${CONTINUE_NUDGE_TEXT}`,
      appliesTo: { tasks: ['continue'] },
    }));
  }

  if (runtime.language && runtime.language !== 'zh') {
    const langName = LANG_NAMES[runtime.language] || '中文';
    push(createSection({
      id: 'rules.language',
      zone: 'rules',
      volatility: 'static',
      priority: SECTION_PRIORITY.LANGUAGE,
      role: 'system',
      content: `【语言要求】你的回复必须使用${langName}。无论用户使用什么语言提问，都应当使用${langName}回复。`,
      appliesTo: { tasks: ['dialogue_reply', 'self_drive', 'continue'] },
    }));
  }

  // ===== 模型方言（前置矫正） =====
  const dialectSections = buildDialectSections(profile, dialectLevel, taskKind);
  for (const sec of dialectSections) {
    push(sec);
  }

  // ===== 输出契约（静态） =====
  const stateProtocol = buildStateProtocolText(turn, taskKind);
  if (stateProtocol) {
    push(createSection({
      id: 'output_contract.state_protocol',
      zone: 'output_contract',
      volatility: 'static',
      priority: SECTION_PRIORITY.OUTPUT_CONTRACT,
      role: 'system',
      content: stateProtocol,
      appliesTo: { tasks: ['dialogue_reply', 'self_drive'] },
    }));
  }

  const memoryProtocol = buildMemoryProtocolText(runtime, taskKind);
  if (memoryProtocol) {
    push(createSection({
      id: 'output_contract.memory_protocol',
      zone: 'output_contract',
      volatility: 'static',
      priority: SECTION_PRIORITY.OUTPUT_CONTRACT,
      role: 'system',
      content: memoryProtocol,
      appliesTo: { tasks: ['dialogue_reply', 'self_drive', 'continue'] },
    }));
  }

  if (runtime.expressionEnabled && Array.isArray(runtime.expressionKeys) && runtime.expressionKeys.length > 0) {
    push(createSection({
      id: 'output_contract.expression',
      zone: 'output_contract',
      volatility: 'static',
      priority: SECTION_PRIORITY.OUTPUT_CONTRACT,
      role: 'system',
      content: buildExpressionContract(charName, runtime.expressionKeys),
      appliesTo: { tasks: ['dialogue_reply', 'self_drive', 'continue'] },
    }));
  }

  if (runtime.assistMode) {
    push(createSection({
      id: 'output_contract.options',
      zone: 'output_contract',
      volatility: 'static',
      priority: SECTION_PRIORITY.OUTPUT_CONTRACT,
      role: 'system',
      content: buildAssistContract(charName, userName),
      appliesTo: { tasks: ['dialogue_reply', 'self_drive', 'continue'] },
    }));
  }

  // ===== 动态上下文（per_turn，放静态前缀之后） =====
  if (turn.context.stateBehavior && turn.context.stateBehavior.trim()) {
    push(createSection({
      id: 'context.state_behavior',
      zone: 'context',
      volatility: 'per_turn',
      priority: SECTION_PRIORITY.CONTEXT_STATE,
      role: 'system',
      content: turn.context.stateBehavior.trim(),
      appliesTo: { tasks: ['dialogue_reply', 'self_drive'] },
    }));
  }

  if (turn.context.triggeredWorldbookPrompt && turn.context.triggeredWorldbookPrompt.trim()) {
    push(createSection({
      id: 'context.triggered_worldbook',
      zone: 'context',
      volatility: 'per_turn',
      priority: SECTION_PRIORITY.CONTEXT_STATE - 5,
      role: 'system',
      content: turn.context.triggeredWorldbookPrompt.trim(),
      appliesTo: { tasks: ['dialogue_reply', 'self_drive'] },
    }));
  }

  const knowledgeBlock = formatKnowledgeBlock(turn.context.knowledgeItems);
  if (knowledgeBlock) {
    push(createSection({
      id: 'context.knowledge',
      zone: 'context',
      volatility: 'per_turn',
      priority: SECTION_PRIORITY.CONTEXT_KNOWLEDGE,
      role: 'system',
      content: knowledgeBlock,
      appliesTo: { tasks: ['dialogue_reply', 'self_drive', 'continue'] },
    }));
  }

  const historyBlock = formatChatHistoryBlock(turn.context.chatHistoryItems);
  if (historyBlock) {
    push(createSection({
      id: 'context.chat_history',
      zone: 'context',
      volatility: 'per_turn',
      priority: SECTION_PRIORITY.CONTEXT_HISTORY,
      role: 'system',
      content: historyBlock,
      appliesTo: { tasks: ['dialogue_reply', 'self_drive'] },
    }));
  }

  const memoryBlock = formatMemoryBlock(turn.context.memoryContextText);
  if (memoryBlock) {
    push(createSection({
      id: 'context.memory',
      zone: 'context',
      volatility: 'per_turn',
      priority: SECTION_PRIORITY.CONTEXT_MEMORY,
      role: 'system',
      content: memoryBlock,
      appliesTo: { tasks: ['dialogue_reply', 'self_drive', 'continue'] },
    }));
  }

  const pendingRoll = turn.context.pendingRandomRoll;
  if (taskKind === 'dialogue_reply' && typeof pendingRoll === 'number' && Number.isFinite(pendingRoll)) {
    push(createSection({
      id: 'context.random_check',
      zone: 'context',
      volatility: 'per_turn',
      priority: SECTION_PRIORITY.RANDOM_CHECK,
      role: 'system',
      content: buildRandomCheckText(pendingRoll),
      appliesTo: { tasks: ['dialogue_reply'] },
    }));
  }

  const minChars = Number(runtime.minResponseChars) || 0;
  if (minChars > 0 && taskKind !== 'polish') {
    push(createSection({
      id: 'context.length',
      zone: 'context',
      volatility: 'per_turn',
      priority: SECTION_PRIORITY.LENGTH,
      role: 'system',
      content: buildLengthText(minChars, runtime.strengthenLength === true, charName),
      appliesTo: { tasks: ['dialogue_reply', 'self_drive', 'continue'] },
    }));
  }

  push(styleBundle.styleRotation);

  if (turn.context.roleAnchorText && turn.context.roleAnchorText.trim()) {
    push(createSection({
      id: 'context.role_anchor',
      zone: 'context',
      volatility: 'per_turn',
      priority: SECTION_PRIORITY.ROLE_ANCHOR,
      role: 'system',
      content: turn.context.roleAnchorText.trim(),
      appliesTo: { tasks: ['dialogue_reply', 'self_drive'] },
    }));
  }

  // ===== 末尾任务段（互斥）：台词收尾约束 vs 角色自驱指令 =====
  let finalSection: PromptSection | null = null;
  if (taskKind === 'dialogue_reply') {
    finalSection = createSection({
      id: 'output_contract.ending_guard',
      zone: 'output_contract',
      volatility: 'static',
      priority: SECTION_PRIORITY.OUTPUT_CONTRACT,
      role: 'system',
      content: ENDING_GUARD_TEXT,
      required: true,
      appliesTo: { tasks: ['dialogue_reply'] },
    });
  } else if (taskKind === 'self_drive' && turn.context.selfDriveInstruction && turn.context.selfDriveInstruction.trim()) {
    finalSection = createSection({
      id: 'context.self_drive',
      zone: 'context',
      volatility: 'per_turn',
      priority: SECTION_PRIORITY.HARD_CONSTRAINT,
      role: 'system',
      content: turn.context.selfDriveInstruction.trim(),
      required: true,
      appliesTo: { tasks: ['self_drive'] },
    });
  }

  // ===== 预算裁剪（仅超限时裁剪低优先动态段） =====
  const budget = applyBudget(sections, DEFAULT_PROMPT_BUDGET_TOKENS);
  const keptSections = budget.sections;
  const trimmedSet = new Set(budget.trimmedIds);

  const staticCoreSections = keptSections.filter((s) => s.volatility === 'static');
  const dynamicSections = keptSections.filter((s) => s.volatility === 'per_turn');

  const staticCoreText = staticCoreSections.map(renderSection).filter(Boolean).join('\n\n');
  const dynamicText = dynamicSections.map(renderSection).filter(Boolean).join('\n\n');
  const finalText = finalSection ? renderSection(finalSection) : '';

  const parts: string[] = [];
  if (staticCoreText) parts.push(staticCoreText);
  if (dynamicText) parts.push(`<dynamic_context>\n${dynamicText}\n</dynamic_context>`);
  if (finalText) parts.push(finalText);

  let systemPrompt = parts.join('\n\n');
  // 通配符统一替换（桌面端原有最后一步替换收敛到此，双端一致）
  systemPrompt = systemPrompt
    .split('{{char}}').join(charName)
    .split('{{user}}').join(userName);

  const allRendered = [...keptSections, ...(finalSection ? [finalSection] : [])];
  // 去重（finalSection 可能已在 sections？不会：ending/self_drive 未 push 进 sections）
  const report: CompiledSectionReport[] = allRendered.map((s) => ({
    id: s.id,
    zone: s.zone,
    volatility: s.volatility,
    role: s.role,
    chars: String(s.content || '').length,
    trimmed: trimmedSet.has(s.id) || undefined,
  }));

  const staticPrompt = [
    ...staticCoreSections.map(renderSection),
    ...(finalSection && finalSection.volatility === 'static' ? [renderSection(finalSection)] : []),
  ].filter(Boolean).join('\n\n')
    .split('{{char}}').join(charName)
    .split('{{user}}').join(userName);

  return {
    systemPrompt,
    contextMessages: [],
    sections: report,
    staticPrompt,
    profileId: profile?.id || 'generic-default',
    family,
    dialectLevel,
    estimatedTokens: estimateTokens(systemPrompt),
    buildMs: Date.now() - start,
  };
}
