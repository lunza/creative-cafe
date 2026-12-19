/**
 * [2026-10-23] Qwen-Image 2.1 自然语言提示词构建模块。
 *
 * Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75
 *       （任务 Task 5 / TR-5.1 / TR-5.2 / NFR-3）
 *
 * 【重点标记 - 为什么必须独立成文件】
 * Qwen-Image 2.1 的控制方式是**自然语言描述**，SDXL 的控制方式是 **Danbooru 风格标签**。
 * 两者不是同一个东西的两种写法，而是两种控制范式：
 *   - 标签路径：`solo, {traits}, white_background, high quality`（逗号分词、下划线、权重语法）
 *   - 自然语言：`画面中只有一位角色。她有一头及腰的银色长发……背景是纯白色。`
 * 把标签拼装「包一层中文壳子」交给 qwen 是本 spec 明确禁止的做法（AC-10 anchor=1）。
 * 因此本模块**不 import** 任何一方的构建函数：
 *   - `expressionPrompts.ts`（buildExpressionGenerationPrompt / buildNLExpressionPrompt）
 *   - `assetPromptTemplates.ts`（buildAssetPromptTemplate）
 * 唯一共用的是情绪**语义**数据（EMOTION_PRESETS 的 key → 中文标签），不共用任何标签拼装逻辑。
 *
 * 【设计链】
 *   角色特征 tag ──(人类可读化)──> 视觉特征短语（去下划线 / 去权重语法 / 去数量与质量标签）
 *   情绪 key ─────(EMOTION_PRESETS)──> 情绪中文短语
 *   画面类型 ─────(本模块模板)──> 景别 / 构图 / 背景 的自然语言句子
 *   以上三段 ─────(assemble)──> 完整自然语言描述（可直接编辑）
 *
 * 输出为**中文自然语言**：Qwen-Image 系列对中英文提示词均有较强遵循能力，
 * 而本项目用户使用中文，可读可改的自然语言描述比英文模板更利于「围绕自然语言编写与调整」
 * 这一 AC-10 要求。负面描述同样以「画面中不要出现……」的自然语言给出。
 *
 * 【P1-3 拆分】原文件 934 行按职责拆为：
 *   - `qwenTraitHumanizer.ts`：特征 tag 人类可读化（词典/过滤/同义组去重）
 *   - `qwenSceneTemplates.ts`：画面类型模板与参考图声明常量
 *   - `qwenEmotion.ts`：情绪 → 中文神态短语
 *   - 本文件：组装逻辑 + 再导出以下全部原公共符号（外部调用方与测试无需改动）。
 */

// [2026-10-25] 已删除 `qwenEmotionSymbols` 依赖：表情符号不再按情绪写死，
// 统一由 scene 层生成「适合某表情的符号，如没有可以不添加」。

import { humanizeTraitTags } from './qwenTraitHumanizer';
import {
  buildQwenSceneSpec,
  IDENTITY_FROM_REFERENCE_STATE,
  STYLE_FROM_REFERENCE_STATE,
} from './qwenSceneTemplates';
import type { QwenAssetSceneMode, QwenThreeViewSlot } from './qwenSceneTemplates';
import { describeEmotion } from './qwenEmotion';

export { humanizeTraitTag, humanizeTraitTags } from './qwenTraitHumanizer';
export {
  buildQwenSceneSpec,
  describeThreeViewAngle,
  type QwenAssetSceneMode,
  type QwenThreeViewSlot,
  type QwenSceneSpec,
} from './qwenSceneTemplates';
export { describeEmotion } from './qwenEmotion';

// ==================== 组装 ====================

export interface QwenPromptContext {
  /** 角色名（用于「名称为…的角色」这样的主语锚定，可空） */
  characterName?: string;
  /**
   * 角色视觉特征（原始 tag 数组，内部会人类可读化）。
   *
   * [2026-10-23] **必须携带 `categoryId`**：新版组装逻辑按分类决定用途
   * （衣物/饰品/动作/表情/背景进提示词；外观类 basic/head/body 被丢弃）。
   * 不带 categoryId 的特征会被视为「无分类」而**不进入提示词**，
   * 这是刻意的：宁可漏用，也不让外观混进去破坏参考图一致性。
   */
  traits?: Array<{ text: string; weight?: number; categoryId?: string }>;
  /**
   * [2026-10-23] 角色外观描述（自然语言原文，来自特征 Tab 的「角色外观描述」）。
   *
   * 与 traits 的关系（Spec: qwen-image-2-1-… / AC-10）：
   *  - traits 是**数据源**（角色外观的客观事实），两种引擎共用；
   *  - 该字段是**已经组织成自然语言的描述**，Qwen 路径优先使用它，
   *    因为它比「把 N 个标签逐个翻译再拼接」更连贯、信息更完整；
   *  - 二者同时存在时：描述作为主体，traits 中**未被描述覆盖**的补充项追加其后。
   *    这样用户手写的描述不会被标签淹没，同时也不会丢失标签里有而描述没提到的特征。
   */
  appearanceDescription?: string;
  /** 情绪 key（表情/对话场景使用；立绘与一般图像可不传） */
  emotionKey?: string;
  /** 自定义情绪的显示标签 */
  emotionLabel?: string;
  /** 用户在「画面补充描述」里写的自由文本（最高优先级，原样附加） */
  extraDescription?: string;
  /** 是否包含情绪描写（对话模式默认包含） */
  includeEmotion?: boolean;
  /**
   * [2026-10-23] 是否裸体。
   *
   * 用于立绘（illustration）场景 —— 三视图的裸体由 `targetSlot` 的 `-nude` 后缀表达，
   * 立绘没有槽位概念，需独立传参。用户实测「立绘下体没有生成」，根因就是立绘从未声明裸露。
   * 仅在 mode='illustration' 时生效（其它场景忽略），避免误伤表情/场景插画。
   * 另一重作用是**过滤衣物特征**：裸体时若还带着「连衣裙」，模型会在遮挡与暴露间摇摆。
   */
  nude?: boolean;
  /**
   * [2026-10-23] 本次生成是否携带参考图。
   *
   * 为真时：外观**完全不写进提示词**，只声明「以参考图为准」（用户实测效果更好）。
   * 为假时：退回用 `traits` 里的外观分类 + `appearanceDescription` 描述外观，
   *         因为此时没有任何其它身份来源，不写外观就等于随机画一个人。
   *
   * 由调用方（AssetGenerateModal）依据「Qwen 引擎 + 参考图开关 + 实际选出的参考图数量」决定。
   */
  identityFromReference?: boolean;
  /**
   * [2026-10-23] 角色个性 / 气质线索（自然语言短语，来自角色卡的「性格 / 描述」）。
   *
   * ============ 为什么需要单独一段（用户报障） ============
   * 用户实测：Lynne 的角色卡明确写「懒散、总是半闭着眼仿佛没睡醒」，
   * 但生成的表情完全没有体现 —— 全是通用情绪模板（睁大眼睛 / 灿烂笑容）。
   *
   * 根因：提示词此前**只含情绪/构图**，从未携带任何角色性格信息；
   * 而参考图是全身照，眼睛只占几个像素，模型也无法从图中读出「半闭眼」。
   *
   * [2026-10-24] 用户要求「换个角色卡也要自动生效、并融合进各种图片生成」：
   * 提取逻辑泛化到 `qwenPersonaCues.ts`（不再只认 Lynne 那类关键词），
   * 本 builder 也从「仅 expression」扩展到**四种模式都注入**，各用各的措辞。
   * 一律放在提示词**最后一句**（近因效应）：此前末尾是手部动作，把性格与情绪都压了过去。
   */
  personaClause?: string;
}

/** 把视觉特征短语串成一句中文外貌描写 */
function describeAppearance(phrases: string[]): string {
  if (phrases.length === 0) return '';
  if (phrases.length === 1) return `角色最显著的特征是${phrases[0]}。`;
  const head = phrases.slice(0, -1).join('、');
  const tail = phrases[phrases.length - 1];
  return `角色的外貌特征包括：${head}以及${tail}。`;
}

/**
 * [2026-10-23] 优先使用「已组织好的自然语言外观描述」，标签只作补充。
 *
 * 背景（用户反馈）：特征 Tab 的 AI 生成产出的是 37 个 Danbooru 标签，
 * 直接逐条翻译拼接得到的是「角色的外貌特征包括：金色的头发、高挑、健壮……」这种罗列句，
 * 不是 Qwen-Image 2.1 期望的自然语言。而服务端本来就会额外返回一段
 * 2~4 句的中文外观描述（`appearanceDescription`），那才是自然语言本身。
 *
 * 合并策略：
 *  1. 无描述 → 退回纯标签拼接（行为与之前一致）；
 *  2. 有描述 → 描述作为主体；
 *  3. 有描述且有标签 → 找出**描述里没提到**的标签短语，作为「此外还有…」补充，
 *     避免丢失描述未覆盖的特征（例如描述只说发色，标签里还有服饰）。
 *     判断「提到」用短语的核心词包含关系（大小写不敏感），宁可多补充也不漏。
 */
function describeAppearancePreferringDescription(
  phrases: string[],
  appearanceDescription?: string,
): string {
  const desc = (appearanceDescription || '').trim();
  if (!desc) return describeAppearance(phrases);

  // 描述原样使用（保证句末标点）
  const base = desc.endsWith('。') || desc.endsWith('.') ? desc : `${desc}。`;

  if (phrases.length === 0) return base;

  // 找出描述中未提及的短语
  const descLower = desc.toLowerCase();
  const missing = phrases.filter((p) => {
    const key = p.toLowerCase();
    return key.length > 0 && !descLower.includes(key);
  });
  if (missing.length === 0) return base;

  return `${base}此外，角色还有以下特征：${missing.join('、')}。`;
}

/**
 * [2026-10-23] 按分类把特征分成四组，供提示词分段落叙述。
 *
 * 设计依据（用户实测结论）：**Qwen 模式下不该携带「角色特征」**，
 * 因为角色卡的文字内容与角色卡图片的实际内容不一定一致，两者打架时反而劣化。
 * 所以这里只挑出「可变、可控」的部分：
 *  - 衣物（top/bottom/underwear）→ 裸体开关可关闭
 *  - 饰品（accessories）→ 裸体时保留
 *  - 动作（pose）/ 背景（background）→ 用户自行决定
 * 外观类（basic/head/body）在这里被**直接丢弃**，外观一律交给参考图。
 */
export interface QwenTraitGroups {
  /** 衣物短语（裸体时为空） */
  clothing: string[];
  /** 饰品短语 */
  accessories: string[];
  /** 动作/姿势短语 */
  pose: string[];
  /** 表情短语（表情模式下由情绪 key 驱动，此组会被忽略） */
  expression: string[];
  /** 背景短语 */
  background: string[];
  /** 外观短语（仅在「不依赖参考图」时才会使用） */
  appearance: string[];
}

const TRAIT_CATEGORY_SET = {
  appearance: new Set(['basic', 'head', 'body']),
  clothing: new Set(['top', 'bottom', 'underwear']),
  accessories: new Set(['accessories']),
  pose: new Set(['pose']),
  expression: new Set(['expression']),
  background: new Set(['background']),
};

/**
 * 把带分类的特征按用途分组。
 *
 * @param traits 带 categoryId 的特征（未翻译的原始 tag）
 * @param nude   是否裸体：为真时**不产出衣物组**（裸体与衣物描述冲突会让模型在遮挡/暴露间摇摆）
 */
export function groupQwenTraits(
  traits: Array<{ text: string; weight?: number; categoryId?: string }> | undefined,
  nude?: boolean,
): QwenTraitGroups {
  const buckets: Record<keyof QwenTraitGroups, Array<{ text: string; weight?: number }>> = {
    clothing: [], accessories: [], pose: [], expression: [], background: [], appearance: [],
  };

  for (const t of traits || []) {
    if (!t?.text) continue;
    const cat = t.categoryId || '';
    let matched = false;
    for (const key of Object.keys(TRAIT_CATEGORY_SET) as Array<keyof QwenTraitGroups>) {
      if (TRAIT_CATEGORY_SET[key].has(cat)) {
        buckets[key].push({ text: t.text, weight: t.weight });
        matched = true;
        break;
      }
    }
    // [2026-10-23] 未知 / 缺失分类 → 归入外观组（而不是丢弃）。
    // 理由：调用方（如对话模式的 buildConversationPrompts）历史上只传 text，
    // 若在此静默丢弃会造成「提示词里外观凭空消失」的隐性回归（实测于单元测试）。
    // 归入外观组后：
    //  - 有参考图（identityFromReference）时外观组整体不用 → 天然不会污染提示词；
    //  - 无参考图时按旧行为描述外观 → 行为与改造前一致。
    if (!matched) {
      buckets.appearance.push({ text: t.text, weight: t.weight });
    }
  }

  const humanize = (list: Array<{ text: string; weight?: number }>) => humanizeTraitTags(list);

  return {
    clothing: nude ? [] : humanize(buckets.clothing),
    accessories: humanize(buckets.accessories),
    pose: humanize(buckets.pose),
    expression: humanize(buckets.expression),
    background: humanize(buckets.background),
    appearance: humanize(buckets.appearance),
  };
}

/**
 * 构建 Qwen-Image 2.1 的完整自然语言提示词。
 *
 * 段落顺序（自然语言叙述逻辑，而非标签堆叠）：
 *   1. 画面意图（这是一张什么图）
 *   2. 主体（角色名）
 *   3. 身份来源（参考图存在时：外观以参考图为准；否则退回特征里的外观描述）
 *   4. 身体状态（裸体声明）
 *   5. 穿着（衣物 + 饰品）
 *   6. 动作 / 神态
 *   7. 构图与背景
 *   8. 用户补充描述
 * 每段都是一句完整的中文句子，未提供的段落整段省略（不留下「无内容」的空壳句子）。
 */
export function buildQwenAssetPrompt(
  mode: QwenAssetSceneMode,
  ctx: QwenPromptContext,
  targetSlot?: QwenThreeViewSlot,
): string {
  // [2026-10-23] nude 仅对 illustration 生效：表情/场景插画传了也会被 buildQwenSceneSpec 忽略。
  const scene = buildQwenSceneSpec(mode, targetSlot, ctx.nude, ctx.emotionLabel);

  const groups = groupQwenTraits(ctx.traits, mode === 'illustration' ? ctx.nude : undefined);
  const isThreeView = mode === 'three-view';
  const parts: string[] = [scene.intent];

  const subject = ctx.characterName
    ? `画面中的角色名叫${ctx.characterName}。`
    : '画面中只有一位角色。';
  parts.push(subject);

  // ---- 3. 身份来源 ----
  if (ctx.identityFromReference) {
    // 【重点标记】外观不写进提示词，只声明「以参考图为准」。
    // 这样既避免与参考图打架，也避免把角色卡里与图片不符的文字画进图里。
    parts.push(IDENTITY_FROM_REFERENCE_STATE);
    // [2026-10-23] 画风单独声明：只写「外观以参考图为准」时，Qwen 会保留角色长相
    // 但换成自己的写实渲染（用户实测「特征正确、画风不对」），故必须显式锁画风。
    // [2026-10-24] 这里只产出**基础提示词**；真正的物种/画风依据由生成前的
    // 「AI 融合管线」（characterFormAnchorService.compose）按参考图实际内容重写。
    // 该融合失败时才原样使用这段基础提示词（含此通用画风锁），保证不阻断出图。
    parts.push(STYLE_FROM_REFERENCE_STATE);
  } else {
    // 没有参考图时（例如未启用参考图、或对话模式直出），只能退回特征里的外观描述
    const appearance = describeAppearancePreferringDescription(groups.appearance, ctx.appearanceDescription);
    if (appearance) parts.push(appearance);
  }

  // ---- 4. 身体状态（裸体声明） ----
  if (scene.bodyState) parts.push(`${scene.bodyState}。`);

  // ---- 5. 穿着 ----
  const worn = [...groups.clothing, ...groups.accessories];
  if (worn.length > 0) {
    parts.push(`角色身上穿着与佩戴的物品包括：${worn.join('、')}。`);
  }

  // ---- 6. 动作 / 神态 ----
  // 三视图必须中性站姿，用户填的 pose 会破坏设定图规范性 → 忽略用户 pose
  if (!isThreeView && groups.pose.length > 0) {
    parts.push(`角色的动作与姿态是：${groups.pose.join('、')}。`);
  }
  if (ctx.includeEmotion !== false) {
    const emotion = describeEmotion(ctx.emotionKey, ctx.emotionLabel);
    // [2026-10-23] 修复语病：原为 `角色的${emotion}。`，当 emotion 以「带着…」「神情…」开头时
    // 会拼出「角色的带着仰慕的神情。」这种病句。改为直接让神态短语作谓语从句。
    if (emotion) parts.push(`${emotion}。`);
  }
  // 非表情模式下，用户可以在「人物表情」分类里自己写表情
  if (mode !== 'expression' && ctx.includeEmotion === false && groups.expression.length > 0) {
    parts.push(`角色的神情是：${groups.expression.join('、')}。`);
  }

  // ---- 7. 构图与背景 ----
  parts.push(scene.framing);
  // 三视图必须纯白背景 → 忽略用户 background
  if (!isThreeView && groups.background.length > 0) {
    parts.push(`背景是：${groups.background.join('、')}。`);
  } else {
    parts.push(scene.background);
  }

  const extra = (ctx.extraDescription || '').trim();
  if (extra) parts.push(extra.endsWith('。') || extra.endsWith('.') ? extra : `${extra}。`);

  // ---- 9. 角色个性 / 气质（固定放在最后一句；四种模式都注入） ----
  // [2026-10-23] 顺序是功能的一部分：自然语言模型对末尾内容最敏感（近因效应）。
  // v1.8.0 把「双手的动作是：…」放在这里，结果手部动作压过了情绪与性格；
  // 现在末尾改为角色气质，让情绪与姿态都收敛到角色本身的设定上。
  // [2026-10-24] 从「仅表情」扩展到立绘 / 一般图像 / 三视图：用户要求换任意角色卡都自动生效。
  // 三视图单独降级为「表情保持中性」—— 设定图是后续生成的参考，表情化会污染一致性。
  const persona = (ctx.personaClause || '').trim();
  if (persona) {
    if (mode === 'expression') {
      // [2026-10-24] 用户实测 31 张表情「几乎是同一张脸」后的重写。
      // 旧句「幅度克制，不要夸张地睁大眼睛、不要做出与这一基调不符的表情」
      // 把气质当成了硬约束，且是提示词最后一句（近因效应最强），
      // 结果 Lynne 的「慵懒半闭眼」压平了全部情绪，只能靠问号/爱心/汗滴区分。
      // 新定位：气质只决定**浓度**，不决定面部肌肉动作；眉眼与嘴形必须服从情绪。
      parts.push(
        `角色的神态基调始终是${persona}；这个基调只决定表情的浓度与气质，`
        + '不得削平当前情绪必须有的面部动作——眉眼的方向、眼睛的开合、嘴的形状都要清晰对应情绪，'
        + '该睁大眼睛、该皱眉、该张口露齿时都要做出来。'
        + '不要因为气质慵懒就把所有情绪都画成同一种半闭眼、闭着嘴的神态。',
      );
    } else if (mode === 'three-view') {
      parts.push(
        `角色的整体气质始终是${persona}；但三视图中的面部表情保持平静中性，`
        + '不要画成情绪化或夸张的表情，以免影响后续参考。',
      );
    } else if (mode === 'illustration') {
      parts.push(
        `角色的整体气质始终是${persona}；立绘的姿态与神情应当自然体现这一气质，`
        + '但不要因此加入夸张表情，也不要改变角色的外观特征与画面画风。',
      );
    } else {
      parts.push(
        `画面中角色的整体气质始终是${persona}；神情与姿态应当自然体现这一气质，`
        + '但不要因此加入夸张表情。',
      );
    }
  }

  return parts.filter(Boolean).join('');
}

/**
 * [2026-10-23] 画风锁的负向补充句（与正向 `STYLE_FROM_REFERENCE_STATE` 配套）。
 *
 * Qwen-Image 2.1 的写实偏置是**默认行为**，正向要求「照抄线条画风」有时压不住，
 * 所以再从负向堵一次它实际跑偏的方向。
 */
export const QWEN_STYLE_NEGATIVE_CLAUSE =
  '不要出现写实摄影质感、三维渲染、塑料光泽材质，也不要改变参考图中的线条与上色方式。';

/**
 * 向已有负面提示词追加画风锁（幂等：已包含则不重复追加）。
 *
 * 用「追加」而不是重建，是因为各模式（表情/素材/三视图）的负面词来源不同
 * （用户自定义、默认、三视图结构约束），在最后一步统一补画风锁最不容易漏。
 */
export function applyQwenStyleGuard(text: string | undefined): string {
  const base = (text || '').trim();
  if (base.includes(QWEN_STYLE_NEGATIVE_CLAUSE)) return base;
  if (!base) return QWEN_STYLE_NEGATIVE_CLAUSE;
  const sep = /[。，,.;；]$/.test(base) ? '' : '，';
  return `${base}${sep}${QWEN_STYLE_NEGATIVE_CLAUSE}`;
}

/**
 * 构建 Qwen-Image 2.1 的自然语言负面提示词。
 *
 * 与 SDXL 的 `deformed, bad_anatomy, extra_digits` 标签串不同，
 * 这里使用完整的否定句，qwen 的自然语言遵循能力可以直接理解「不要出现……」
 * 这类指令，比标签更不容易被当作画风提示词。
 *
 * @param extra 额外要排除的内容（如三视图必须排除多视角：'同一个角色的多个角度'）
 * @param userNegative 用户在设置里自定义的负面描述（非空时优先，与 SDXL 路径语义一致）
 * @param styleFromReference [2026-10-23] 有参考图时追加「不要跑偏成写实/三维」的排除句。
 *   用户实测「特征正确但画风不对」：正向已要求照抄参考图的线条画风，负向再堵一次。
 */
export function buildQwenNegativePrompt(
  extra?: string,
  userNegative?: string,
  styleFromReference?: boolean,
): string {
  const trimmedUser = (userNegative || '').trim();
  // 画风排除属于「与参考图对齐」的硬约束，即使用户自定义了负面词也必须保留，
  // 否则用户一填自定义负面描述就会把画风锁丢掉。
  const styleClause = styleFromReference ? QWEN_STYLE_NEGATIVE_CLAUSE : '';
  // 用户自定义时整体替换默认负面描述（与 SDXL 路径 customNegativePrompt 优先的语义一致），
  // 但三视图的「单视角」约束属于结构约束，仍需追加（对应 SDXL 路径的 threeViewExtraNegative）。
  if (trimmedUser) {
    return [trimmedUser, styleClause, extra].filter(Boolean).join('，');
  }
  const base = '画面中不要出现多余的手指、畸形的肢体、扭曲的面部、模糊的画质、文字与水印。';
  return [base, styleClause, extra ? `不要出现${extra}。` : ''].filter(Boolean).join('');
}

/** 三视图必须排除的结构性内容（对应 SDXL 路径的 multiple_views / collage 等标签） */
export const QWEN_THREE_VIEW_NEGATIVE = '同一个角色的其它角度、分格画面、拼贴图、第二个角色';

/**
 * [2026-10-23] 表情图必须排除的**结构性**内容：只限制景别，不限制手。
 *
 * 历史：初版还写了「手部、手指、手势与手臂，用手遮挡面部」，
 * 2026-10-24 用户指出这太绝对 —— 上半身/胸像里出现手臂与手本来就是自然的，
 * 让模型自由发挥更好。而且负向里反复点名「手指」本身就是一种注意力提示
 * （见 LEARNINGS LRN-20261023-025：提到即加权），等于自己给自己挖坑。
 * 病因是「逐情绪写死手部动作」，已由 `qwenEmotionSymbols.ts` 删除，不必再对手围堵。
 *
 * 措辞与 `QWEN_THREE_VIEW_NEGATIVE` 保持一致（名词短语），
 * 这样在 `buildQwenNegativePrompt` 的无自定义分支里会被拼成「不要出现……。」，
 * 在自定义分支里也能直接以逗号连接，两种来源都不产生病句。
 */
export const QWEN_EXPRESSION_NEGATIVE = '全身像，坐姿或站姿的完整身体';

// ==================== 对话模式：情绪意图 → 自然语言补充描述 ====================

export interface QwenConversationContextArgs {
  /** 最近的对话内容（已拼接好的「用户: … / 角色: …」文本） */
  conversationContext: string;
  /** 当前气泡对应的情绪 */
  emotionKey?: string;
  emotionLabel?: string;
  characterName: string;
  /** AI 改写后的自然语言画面描述（可选；有则优先于原始对话） */
  rewrittenScene?: string;
  /** 用户主动输入的「画面补充描述」（对话图片卡片里的输入框） */
  extraDescription?: string;
}

/**
 * 对话模式的自然语言「上下文段落」。
 *
 * 与标签路径的差异（这是本 spec 对对话模式的核心重构）：
 *   - 标签路径：调 LLM 把对话上下文「翻译」成 Danbooru 标签（disembodied_hand 之类）
 *   - 自然语言路径：把对话内容整理成「此刻正在发生什么」的一段叙述。
 *
 * 三级来源优先级（高 → 低）：
 *   1. rewrittenScene：AI 根据对话改写出的画面描述（最贴合，见 useImageGeneration 的意图改写）
 *   2. extraDescription：用户手动输入的补充描述
 *   3. conversationContext：原始对话摘录，用「角色的这一幕发生在如下情境中」引出，
 *      只在没有改写结果时兜底（原始对话含大量与画面无关的台词，直接塞进图像模型会稀释构图）。
 *
 * 摘录长度上限 400 字：过长的上下文会淹没视觉描述，且 Qwen-Image 对超长提示词遵循度下降。
 */
export function buildQwenConversationScene(
  args: QwenConversationContextArgs,
  maxContextChars = 400,
): string {
  const rewritten = (args.rewrittenScene || '').trim();
  if (rewritten) return rewritten;

  const extra = (args.extraDescription || '').trim();
  if (extra) return extra;

  const raw = (args.conversationContext || '').trim();
  if (!raw) return '';
  const clipped = raw.length > maxContextChars ? `${raw.slice(-maxContextChars)}……` : raw;
  return `这一幕的情境是：${clipped}`;
}
