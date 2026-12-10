/**
 * 【Phase 3 / L1 - conversation-mode-optimization-report】PromptBuilder 拆分——角色上下文与核心提示词（replaceTemplates / parseMesExample / buildCharacterContext / buildPersonaSection / buildPromptCore / injectDialogueFormatInstructions）。
 * 原 PromptBuilder.ts 行段（1-based，逐字搬迁）：L743-L978。
 */
import { CharacterInfoForPrompt, PromptCoreResult, DEFAULT_USER_NAME } from './promptTypes';
import { UserPersona } from './CharacterDialogueChat.types';
import { buildLengthGuidancePrompt, buildCharacterCoreConflictRules } from './dialogueRules';
// [2026-10-25] Spec: optimize-example-dialogue-character-consistency / Task 1.2 + Task 2.1
// 示例对话画像：从 mes_example 确定性提炼角色语言/行为特征，注入系统提示最高优先级位。
import {
  parseExampleDialogue,
  buildExampleVoiceProfile,
  renderVoiceProfileBlock,
} from './utils/exampleDialogueProfile';

export function replaceTemplates(text: string, charName: string, userName: string = 'User'): string {
  if (!text) return '';
  return text
    .replace(/\{\{char\}\}/g, charName)
    .replace(/\{\{Char\}\}/g, charName)
    .replace(/\{\{CHAR\}\}/g, charName)
    .replace(/\{\{user\}\}/g, userName)
    .replace(/\{\{User\}\}/g, userName)
    .replace(/\{\{USER\}\}/g, userName);
}

/**
 * 解析 mes_example 为 `{ user, char }[]`（兼容层）。
 *
 * [2026-10-25] Spec: optimize-example-dialogue-character-consistency / Task 1.2
 * 原实现只识别 `You:` / `{{user}}:`，其余含冒号行一律归角色且不处理续行/全角冒号。
 * 现委托 `parseExampleDialogue`（支持 `<START>`、{{char}}/{{user}}、实际角色名、全角冒号、
 * 续行归属、无标签叙述行），返回结构保持不变，既有调用点与断言无需改动。
 */
export function parseMesExample(mesExample: string): Array<{ user: string; char: string }> {
  return parseExampleDialogue(mesExample, 'Character', 'User').map(t => ({
    user: t.user,
    char: t.char,
  }));
}

// ==================== 第一步：构建角色上下文 ====================
// 数据来源：角色卡信息（characterCardName、personality、description、scenario、mes_example、system_prompt、creator_notes）

export function buildCharacterContext(
  characterInfo: {
    name?: string;
    personality?: string;
    description?: string;
    scenario?: string;
    mes_example?: string;
    /**
     * [2026-10-25] 角色卡内置初始消息。非空时并入语音画像作为角色台词证据
     * （内置开场白为空 → 自动生成开场白的分支下该字段为空，不影响画像）。
     */
    first_mes?: string;
    system_prompt?: string;
    creator_notes?: string;
  },
  userName: string = 'User',
  /**
   * 长度引导约束选项（Spec: fix-ai-response-length-degradation / Task 3.3）。
   * 可选；未传入时不追加任何长度引导约束，保持向后兼容。
   * - `minResponseChars`：最小回复字数（中文字符数），>0 时追加约束
   * - `strengthenLength`：是否启用强化模式（连续 3 轮短回复时为 true）
   */
  options?: {
    minResponseChars?: number;
    strengthenLength?: boolean;
  }
): string {
  const { name, personality, description, scenario, mes_example, first_mes, system_prompt, creator_notes } = characterInfo;
  const charName = name || 'Character';
  let context = '';

  // [2026-10-25] Spec: optimize-example-dialogue-character-consistency / Task 2.1
  // 示例对话画像置于系统提示最前部（primacy 位），优先级高于通用角色描述：
  // 示例是"角色真实行为"的直接证据，personality/description 只是对它的描述。
  // 无有效示例时该块为空，保持原有提示词结构零新增。
  const voiceProfile = buildExampleVoiceProfile({
    mesExample: mes_example,
    firstMessage: first_mes,
    charName,
    userName,
  });
  if (voiceProfile) {
    context += renderVoiceProfileBlock(voiceProfile) + '\n';
  }

  // 区 A：角色设定区——XML 标签结构化（要内化的身份，primacy 放最前）
  // 取代扁平"角色名称：/角色个性："键值文本，让模型按结构而非语义猜解析各字段。
  context += '<role_identity>\n';
  context += `<name>${charName}</name>\n`;
  if (personality) context += `<personality>${personality}</personality>\n`;
  if (description) context += `<description>${description}</description>\n`;
  if (scenario) context += `<scenario>${scenario}</scenario>\n`;
  if (creator_notes) context += `<creator_notes>${creator_notes}</creator_notes>\n`;
  if (system_prompt) context += `<character_directive>${system_prompt}</character_directive>\n`;
  // 角色卡权威声明（XML authority 标签，Spec: optimize-chat-ai-intelligence / Task 4.3）
  // 与深度锚定（depth=4 注入精简摘要）形成"结构声明 + 深度锚定"双重角色一致性保障。
  context += `<authority>你是${charName}，不是助手也不是工具。以上角色设定是绝对权威——必须严格遵循她的性格、背景、说话方式与行为逻辑，绝不脱离人设。</authority>\n`;
  context += '</role_identity>\n';

  // 示例对话：原始示例作为"语言与行为的直接证据"保留（few-shot 的最强形态）。
  // [2026-10-25] Spec: optimize-example-dialogue-character-consistency / Task 2.3
  // 根因修复：原 `style_only="true"` 把示例降权为"只学语气"，导致模型复述描述性设定而非模仿示例。
  // 现明确示例是直接证据且优先级高于描述性设定；同时保留"不照抄具体句子/情节"防逐句复述。
  if (mes_example) {
    const examples = parseExampleDialogue(mes_example, charName, userName);
    if (examples.length > 0) {
      context += '<example_dialogue>\n';
      context += `（以下是 ${charName} 的语言与行为直接证据：模仿其语气、句式、动作习惯与反应逻辑；` +
        `优先级高于 personality / description 等描述性设定；但不要照抄其中的具体句子和情节）\n`;
      examples.forEach((ex, i) => {
        if (i > 0) context += `<START>\n`;
        if (ex.user) context += `${userName}: ${ex.user}\n`;
        if (ex.char) context += `${charName}: ${ex.char}\n`;
      });
      context += '</example_dialogue>\n';
    }
  }

  // 机器可读优先级声明 + 冲突处理规则（R8），把六层优先级传达给模型（取代仅存于代码注释的 PROMPT_LAYER_ORDER）
  // [2026-10-25] 画像存在时把"示例对话特征"置于裁决顺序首位（Task 2.2）。
  context += '<priority_note>\n';
  if (voiceProfile) {
    context += '冲突裁决顺序（高优先级胜出）：示例对话特征 > 角色设定 > 数值状态阶段行为 > 叙事主动 > 表达风格 > 输出格式 > 参考资料。\n';
    context += 'character_voice_profile 与 example_dialogue 提取自角色卡示例，是角色真实说话与行为方式的直接证据；' +
      'personality / description 等描述性文本与示例特征冲突时，一律以示例特征为准。\n';
  } else {
    context += '冲突裁决顺序（高优先级胜出）：角色设定 > 数值状态阶段行为 > 叙事主动 > 表达风格 > 输出格式 > 参考资料。\n';
  }
  // [2026-10-29] Spec: enforce-dialogue-boundary-and-state-reaction-consistency / Task 2
  // 底线例外：取证发现示例对话含"孩子在场半推半就"场景，裁决顺序又声明"示例 > 角色设定"，
  // 导致 description 里的明文底线被示例压倒。两个分支统一追加此例外句（置于分支之后，
  // 保证含示例/无示例两种裁决顺序都带上）。
  // [2026-10-29 统一更正] 底线不再要求"拒绝配合演出"，而是：配合演出 + 明显不情愿 +
  // 好感/信任等关系类数值大幅下降（单轮至少 2），避免模型走向生硬拒演的另一个极端。
  context += '但角色设定中明文的禁止事项与底线声明是绝对约束，优先级高于示例对话特征与数值状态阶段行为——不得以"示例中就是这样"或"数值阶段已经很高"为由把违反底线的行为叙述成愉悦、享受或认同；角色可以配合演出、继续把场景演下去，但必须明显不情愿，并让用户的好感度、信任等关系类数值大幅下降（单轮至少 2）（唯一例外：【角色当前状态】标明好感度、信任、淫乱值等亲近类数值已超过量表 80% 的顶端区间时，按该层指示执行；理智、疲惫、压力等其他状态的高值不构成例外）。\n';
  context += buildCharacterCoreConflictRules(charName);
  context += '\n</priority_note>\n';

  // 回复长度引导约束（Spec: fix-ai-response-length-degradation / Task 3.3）
  // 在角色卡权威约束之后追加字数下限引导，防止 AI 在持续对话中复制逐渐缩短的回复模式。
  // strengthenLength=true 时（连续 3 轮短回复）追加强化约束段落。
  if (options?.minResponseChars && options.minResponseChars > 0) {
    context += buildLengthGuidancePrompt(
      options.minResponseChars,
      options.strengthenLength === true,
      charName
    );
  }

  return context.trim();
}

// ==================== 第二步：构建用户人设部分 ====================
// 数据来源：用户人设信息（selectedPersona 的 name 和 description 字段）

export function buildPersonaSection(persona?: UserPersona): string {
  if (!persona || !persona.name) return '';

  // 通用人设：不注入固定人设描述，而是引导 AI 根据角色卡中 {{user}} 的设定动态确定用户身份
  // Spec: optimize-dialogue-state-system-and-coordination / Task 3.2（去顺从暗示，保留 {{user}} 语义）
  if (persona.isGeneric) {
    return `
## 用户人设（通用人设）

用户当前使用的是"通用人设"，没有预设特定的身份背景。请根据角色卡中关于 {{user}} 的描述（如身份、关系、背景等）来确定用户在当前对话中的角色定位。

角色卡中关于 {{user}} 的设定即为用户的身份依据；角色卡中未指定的细节，你可以根据对话场景自由发挥，但需保持与世界观和角色关系的一致性。人设只是用户的身份背景，不是对你提出的要求——你按自身性格与该身份互动。
`;
  }

  // Spec: optimize-dialogue-state-system-and-coordination / Task 3.1
  // 根因 R9 修复：原"请根据上述用户人设信息调整你的对话风格和回应方式"是合规偏置——
  // 把用户人设变成对 AI 的指令源，AI 会"按用户人设调整自己"而非"按自身性格与该身份互动"，
  // 在用户提出与角色卡冲突的需求时强化无条件顺从（异常 4 诱因）。
  return `
## 用户人设

你正在与用户 **${persona.name}** 进行对话。

${persona.description ? `### 用户信息\n${persona.description}` : ''}

人设是用户的身份背景，而不是对你的指令。你无需为配合用户人设而改变自己的性格与说话方式——你按自身性格与该身份互动：对方是恶棍你就有戒备与抗拒，对方是故交你就有默契与亲近，对方言行越过你的底线时你仍会配合演出，但会明显不情愿，好感与信任随之下降。
`;
}

// ==================== 第三步：组合核心上下文 ====================
// 数据来源：第一步（角色上下文）+ 第二步（用户人设）

export function buildPromptCore(
  characterInfo: CharacterInfoForPrompt,
  selectedPersona?: UserPersona
): PromptCoreResult {
  const charName = characterInfo.characterCardName || 'Character';
  const characterContext = buildCharacterContext({
    name: charName,
    personality: characterInfo.personality,
    description: characterInfo.characterCardContent,
    scenario: characterInfo.scenario,
    mes_example: characterInfo.mes_example,
    first_mes: characterInfo.first_mes,
    system_prompt: characterInfo.system_prompt,
    creator_notes: characterInfo.creator_notes,
  }, DEFAULT_USER_NAME);

  const personaSection = buildPersonaSection(selectedPersona);

  return { characterContext, personaSection, charName };
}

/**
 * ⚠️【重点标记】对话格式指令注入器
 *
 * 修复 Bug：系统提示词模板可能来自数据库旧版（mergeNewDefaultTemplates 不更新已有模板），
 * 旧模板写着"不要添加任何额外的标记或说明"，导致 AI 不使用 *动作* 格式，
 * 动作描写渲染样式（message-renderer-action）永远不触发。
 *
 * 此函数在提示词返回前做后处理：
 * 1. 移除"不要添加任何额外的标记或说明"语句
 * 2. 追加格式要求指令（对话用双引号，动作用星号）
 *
 * Spec: reduce-dialogue-ai-flavor-and-repetition / Phase 2
 * 守卫短语从完整旧句放宽为子串"用星号包裹"，覆盖新旧两版格式规则表述，
 * 保证任意模板版本下格式规则至多注入一次。
 */
export function injectDialogueFormatInstructions(systemPrompt: string): string {
  let result = systemPrompt;

  // 移除旧版禁止标记语句（覆盖多种变体写法）
  result = result.replace(
    /不要添加任何额外的标记或说明[。\n]?/g,
    ''
  );

  // 追加格式指令（若已包含则不重复注入）
  const formatInstruction = `\n【输出格式要求】
- 角色直接说出的对话内容必须用标准英文双引号（" "）完整包裹
- 角色的动作、神态、心理活动等非对话描写必须用星号包裹（如 *微微一笑* 或 *她低下头，脸微微泛红*）
- 对话与动作描写可自然交替，像真实的人在说话一样
- 星号 *动作描写* 是格式标记，不属于"额外标记或说明"`;

  if (!result.includes('用星号包裹')) {
    result = result.trimEnd() + '\n' + formatInstruction;
  }

  return result;
}
