/**
 * [2026-11-30] 「AI 分析角色推荐状态」提示词构建（纯函数，便于单测）。
 *
 * 背景：用户要求该按钮旁支持输入引导语，用来决定 AI 推荐哪些状态。
 * 提取为纯函数的原因（项目约束）：本仓库没有 React 测试库，组件内逻辑无法单测，
 * 因此把「提示词长什么样」抽成纯函数，用单测锁定（见 __tests__/stateRecommendPrompts.test.ts）。
 *
 * 语义约定：
 * - `guidance` 为空 / 纯空白 → 输出与未加该功能前**完全一致**（不得凭空多出引导段）；
 * - `guidance` 非空 → 以【最高优先级】注入 system：点名的状态必须覆盖（除非与已有状态重复），
 *   未点名的可按角色特点补充；输出 JSON 格式不变。
 */

/** 用户引导语长度上限（与 UI 的 maxLength 保持一致） */
export const STATE_RECOMMEND_GUIDANCE_LIMIT = 500;

export interface BuildStateRecommendPromptsArgs {
  /** 角色卡全部内容（名称/描述/个性/场景/开场白等拼接） */
  characterCardContext: string;
  /** 本卡已有状态键（调用方已去掉内置 affinity） */
  existingKeys: string[];
  /** 全局状态模板的键（与本卡一起参与去重提示） */
  globalKeys: string[];
  /** 用户引导语（可为空；空白视为未提供） */
  guidance?: string;
}

const BASE_SYSTEM_PROMPT = `你是角色扮演平台的角色数值状态设计师。用户会给出一个角色卡的全部内容，你要分析这个角色的性格、身份、关系模式与剧情特征，推荐在扮演该角色时应该追踪哪些影响角色行为、表现、状态的数值属性（如：淫乱值、理智值、饥饿度、健康度、受孕程度、羞耻心、阴道使用程度等——完全依据角色特点，不要泛泛而谈）。
要求：
1. 推荐多个状态（根据角色复杂度灵活决定，不强求凑数），每个给出：名称（label，2-10 字中文）、标识键（key，英文小写单词，如 trust / fear / hunger）、一句推荐理由（reason，说明该角色为什么需要这个数值），以及数值范围类型 scale——判断这个数值是【双极态度型】还是【单极量型】：有正负两端、两端代表相反含义的（如好感/厌恶、恐惧/安心、羞耻/坦然）用 "symmetric"（-100~100）；只有高低、没有正负的（如理智、健康、饥饿、受孕程度、信任积累，从 0 或低值一路升到满值）用 "absolute"（0~200）。
2. 不要推荐"好感度"（affinity 是内置状态，所有角色已有）。
3. 不要推荐用户已列出的已有状态。
4. 只输出严格 JSON 数组，每个元素形如 { "label": "状态名", "key": "英文键", "reason": "推荐理由", "scale": "symmetric" 或 "absolute" }。不要输出任何多余文字、解释、markdown 或代码块标记。`;

/**
 * [2026-11-30] 引导语切分规则：用半角 `;` 或全角 `；` 分隔，**每一段代表一个独立状态**。
 * - 空段忽略、前后空白裁剪、完全相同的条目去重（保留首次出现顺序）；
 * - 不做「、」「，」切分：逗号常出现在一句描述内部（如「战斗压力（面对丈夫质疑时）」），
 *   若也当分隔符会把一个状态拆成两条，与用户语义不符。
 */
export const splitGuidanceItems = (guidance?: string): string[] => {
  const raw = (guidance ?? '').slice(0, STATE_RECOMMEND_GUIDANCE_LIMIT);
  if (!raw.trim()) return [];
  const seen = new Set<string>();
  const items: string[] = [];
  for (const part of raw.split(/[;；]/)) {
    const item = part.trim();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    items.push(item);
  }
  return items;
};

/** 引导段：仅在用户真的输入了有效条目时出现（逐项编号，要求一条状态对应一项） */
const buildGuidanceSection = (guidance?: string): string => {
  const items = splitGuidanceItems(guidance);
  if (items.length === 0) return '';
  const numbered = items.map((item, i) => `${i + 1}. ${item}`).join('\n');
  return `

【用户引导（最高优先级）】
用户希望生成以下状态（用分号分隔，**每一项代表一个独立状态**）：
${numbered}
要求：
- 上述每一项都必须对应**一条独立的状态推荐**（label / key / reason / scale 字段完整），不得把多项合并成一条，也不得遗漏任何一项；
- 若某项与已有状态重复则跳过该项，其余项照常输出；
- 每项的 label 应直接采用该项表达的状态含义，reason 说明它与该项的关系；
- 未列出的方向可按角色特点补充。引导只决定"推荐哪些状态与侧重"，输出格式与字段要求不变。`;
};

export function buildStateRecommendPrompts(
  args: BuildStateRecommendPromptsArgs
): { system: string; user: string } {
  const { characterCardContext, existingKeys, globalKeys, guidance } = args;

  const system = `${BASE_SYSTEM_PROMPT}${buildGuidanceSection(guidance)}`;

  const existingText = `已有状态（本卡 + 全局模板，勿重复推荐）：affinity${existingKeys
    .map((k) => `、${k}`)
    .join('')}${globalKeys.length > 0 ? `、${globalKeys.join('、')}` : ''}`;

  const user = `${existingText}

角色卡内容：
${characterCardContext}

请分析这个角色应该具备哪些数值属性。`;

  return { system, user };
}
