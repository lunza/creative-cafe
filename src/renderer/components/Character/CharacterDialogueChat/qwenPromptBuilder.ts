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
 */

// [2026-10-25] 已删除 `qwenEmotionSymbols` 依赖：表情符号不再按情绪写死，
// 统一由 scene 层生成「适合某表情的符号，如没有可以不添加」。

// ==================== 特征人类可读化 ====================

/**
 * 只描述「人物数量 / 画面质量」的标签：在自然语言路径中不应出现在角色外貌描述里。
 * 人物数量改由 SCENE 模板的「画面中只有一位角色」表达；
 * 画质词（high quality 等）对 Qwen-Image 2.1 无正向收益，会挤占描述空间。
 */
const NON_VISUAL_TAG_PATTERNS: readonly RegExp[] = [
  /^[1-9]\+?(girl|boy|other|girls|boys)$/, // 1girl / 2girls
  /^(solo|multiple_(girls|boys|others)|no_humans|nobody)$/,
  /^(high|best|good|normal|worst|low|bad)_?(quality|res)$/,
  /^(masterpiece|best_quality|amazing_quality|very_aesthetic|absurdres|highres)$/,
  /^(score_\d|rating_\w+)$/,
  /^(jpeg_artifacts|blurry|low_quality|worst_quality|normal_quality)$/,
];

/** 常见 Danbooru 标签 → 中文短语词典（只收录高频人物特征，未知标签走通用人类可读化） */
const TAG_ZH_DICTIONARY: Readonly<Record<string, string>> = {
  // 发色
  silver_hair: '银色的长发', white_hair: '白色的头发', black_hair: '黑色的头发',
  blonde_hair: '金色的头发', brown_hair: '棕色的头发', red_hair: '红色的头发',
  // [2026-10-23] 补漏：用户角色卡用的是 `golden_hair`（Danbooru 中与 blonde_hair 是两个不同标签），
  // 原词典只收了 blonde_hair，导致「golden hair」原样泄漏进中文句子。
  golden_hair: '金色的头发', platinum_hair: '铂金色的头发', orange_hair: '橙色的头发',
  pink_hair: '粉色的头发', purple_hair: '紫色的头发', blue_hair: '蓝色的头发',
  green_hair: '绿色的头发', grey_hair: '灰色的头发', grey_eyes: '灰色的眼睛',
  // 瞳色
  blue_eyes: '蓝色的眼睛', red_eyes: '红色的眼睛', green_eyes: '绿色的眼睛',
  yellow_eyes: '黄色的眼睛', purple_eyes: '紫色的眼睛', golden_eyes: '金色的眼睛',
  heterochromia: '异色瞳',
  // 表情/视线
  looking_at_viewer: '注视着镜头', smile: '微笑着', open_mouth: '微微张口',
  closed_mouth: '嘴唇轻闭', blush: '脸颊泛红', tears: '眼含泪水',
  // 体型/物种
  long_hair: '长发', short_hair: '短发', twintails: '双马尾', ponytail: '马尾辫',
  cat_ears: '猫耳', dog_ears: '狗耳', fox_ears: '狐耳', elf: '精灵族',
  cat_girl: '猫娘', dog_girl: '犬娘', furry: '兽人形态',
  // 服装
  dress: '连衣裙', white_dress: '白色连衣裙', black_dress: '黑色连衣裙',
  school_uniform: '校服', kimono: '和服', hoodie: '连帽衫', armor: '铠甲',
  // 背景
  simple_background: '简洁的背景', white_background: '纯白色的背景',
  black_background: '纯黑色的背景', outdoors: '户外', indoors: '室内',
  // ===== [2026-10-23] 扩充：修复「标签原样泄漏进中文句子」=====
  // 用户实测提示词里出现了 `anthro` / `female` / `golden hair` / `tall` / `athletic` 等
  // 未翻译的英文标签，读起来是「兽人形态、anthro、female、golden hair、tall、athletic以及绿色的眼睛」。
  // 原因是原词典只覆盖发色/瞳色/服装，基础与体型分类几乎没收录，未知标签会走
  // 「下划线转空格后原样保留」的兜底。以下补齐高频项。
  // 基础/物种
  anthro: '拟人化的兽人', humanoid: '人形种族', human: '人类',
  female: '女性', male: '男性', androgynous: '中性外貌',
  kemono: '兽人', animal_ears: '兽耳', tail: '尾巴', wings: '翅膀',
  horns: '犄角', demon: '恶魔族', angel: '天使族', vampire: '吸血鬼',
  // 体型/身材
  tall: '身材高挑', short: '身材娇小', petite: '身材娇小',
  athletic: '体格健壮', muscular: '肌肉结实', slim: '体态纤细',
  curvy: '曲线丰满', chubby: '体型丰腴', thick_thighs: '大腿丰腴',
  toned_abs: '腹部线条紧实', large_breasts: '胸部丰满', huge_breasts: '胸部十分丰满',
  flat_chest: '胸部平坦', wide_hips: '胯部较宽',
  // 发型补充
  hair_bun: '丸子头', braid: '编发', side_ponytail: '侧马尾', bob_cut: '波波头',
  // 服装补充
  shirt: '衬衫', white_shirt: '白色衬衫', tshirt: 'T恤', jacket: '夹克',
  coat: '大衣', skirt: '裙子', pants: '长裤', shorts: '短裤',
  swimsuit: '泳装', one_piece_swimsuit: '连体泳装', lingerie: '内衣',
  sunglasses: '戴着墨镜', hat: '帽子', cape: '披风', gloves: '手套',
  // 姿势/状态
  sitting: '坐着', standing: '站着', kneeling: '跪着', lying: '躺着',
  crossing_legs: '双腿交叠', arms_crossed: '双臂交叉', hands_on_hips: '双手叉腰',
  looking_away: '看向别处', looking_down: '低着头', head_tilt: '微微歪头',
  sleeping: '正在熟睡', closed_eyes: '闭着眼睛',
};

/**
 * 把一个 tag 转成人类可读的短语。
 *
 * 规则（顺序敏感）：
 *  1. 命中数量/画质类 → 返回 null（丢弃）
 *  2. 命中词典 → 直接用中文短语
 *  3. 去掉 SDXL 权重语法 `(tag:1.2)` 的外壳
 *  4. 下划线 → 空格，去掉全角/半角括号
 *  5. 词典未命中：保留原文（英文短语在中文描述中同样可读，且不会像标签那样被误解为权重控制）
 */
export function humanizeTraitTag(rawText: string): string | null {
  const text = (rawText || '').trim();
  if (!text) return null;

  // 3. 剥离权重语法：(xxx:1.2) / (xxx) / {{xxx}}
  const stripped = text
    .replace(/^\(+|\)+$/g, '')
    .replace(/:[0-9.]+$/, '')
    .replace(/^\{+|\}+$/g, '')
    .trim();
  const key = stripped.toLowerCase().replace(/\s+/g, '_');

  // 1. 丢弃非视觉标签
  if (NON_VISUAL_TAG_PATTERNS.some((re) => re.test(key))) return null;

  // 2. 词典命中
  const zh = TAG_ZH_DICTIONARY[key];
  if (zh) return zh;

  // 4/5. 通用处理：下划线转空格，中文字符原样保留
  return stripped.replace(/_/g, ' ').replace(/\s+/g, ' ').trim() || null;
}

/**
 * [2026-10-23] 同义标签组：同一组内只保留第一个命中的短语，避免中文描述里出现同义重复。
 *
 * 用户实测出现的具体问题：角色特征同时含 `furry` 与 `anthro`，
 * 二者都被翻译后得到「兽人形态、拟人化的兽人」——语义完全重复，白白挤占描述空间。
 * 这类重复在标签体系里无感（标签本来就是冗余堆叠），但在自然语言句子里非常刺眼。
 */
const SYNONYM_GROUPS: readonly string[][] = [
  ['furry', 'anthro', 'kemono'],
  ['female', 'girl', 'woman'],
  ['male', 'boy', 'man'],
  ['tall'],
  ['petite', 'short'],
  ['athletic', 'muscular', 'toned'],
];

/** 取短语所属的同义组下标（未命中返回 -1） */
function synonymGroupIndex(rawText: string): number {
  const key = (rawText || '').trim().toLowerCase().replace(/\s+/g, '_');
  return SYNONYM_GROUPS.findIndex((g) => g.includes(key));
}

/**
 * 批量把特征 tag 转成自然语言短语列表（已去重、已过滤空项）。
 * 去重为大小写不敏感，保留首次出现顺序（与标签路径的去重语义一致）。
 * [2026-10-23] 增加同义组去重（见 SYNONYM_GROUPS）。
 */
export function humanizeTraitTags(
  traits: Array<{ text: string; weight?: number }> | undefined,
): string[] {
  const seen = new Set<string>();
  const usedGroups = new Set<number>();
  const out: string[] = [];
  for (const t of traits || []) {
    const raw = t?.text ?? '';
    const phrase = humanizeTraitTag(raw);
    if (!phrase) continue;
    const key = phrase.toLowerCase();
    if (seen.has(key)) continue;

    // 同义组去重：该组已出现过短语则跳过
    const group = synonymGroupIndex(raw);
    if (group >= 0) {
      if (usedGroups.has(group)) continue;
      usedGroups.add(group);
    }

    seen.add(key);
    out.push(phrase);
  }
  return out;
}

// ==================== 画面类型模板 ====================
// 每个画面类型只描述「构图 / 景别 / 背景」这类自然语言层面的信息，
// 不产出任何标签串。角色外貌由 assembly 段统一注入。

/**
 * 画面类型。
 *
 * [2026-10-23] 新增 `expression`：表情图有**独立的构图语义**（面部特写），
 * 不能与 `general`（一般图像/场景插画）共用模板 —— 共用正是「表情生成出全身坐姿照」的根因。
 * 该类型不会被 SDXL 路径感知（SDXL 的景别由 `portrait` 标签表达）。
 */
export type QwenAssetSceneMode = 'illustration' | 'general' | 'three-view' | 'expression';
export type QwenThreeViewSlot = 'front' | 'side' | 'back' | 'front-nude' | 'side-nude' | 'back-nude';

export interface QwenSceneSpec {
  /** 画面类型的一句话描述（作为描述的开头语义） */
  intent: string;
  /** 构图/景别描述 */
  framing: string;
  /** 背景描述 */
  background: string;
  /** 额外的身体状态声明（目前仅三视图裸体变体使用，需要显式声明否则模型会补默认服装） */
  bodyState?: string;
}

/**
 * 三视图基础角度 → 自然语言视角短语（替代 front_view / side_view 这类标签）。
 * 裸体变体（*-nude）剥离后缀后复用同一条目，因此这里只登记 3 个基础角度。
 */
const THREE_VIEW_ANGLE_ZH: Readonly<Record<'front' | 'side' | 'back', string>> = {
  front: '从正面观看',
  side: '从侧面观看',
  back: '从背面观看',
};

/**
 * [2026-10-23] 身份来源声明：外观完全交给参考图。
 *
 * 用户实测结论：**Qwen 模式下不携带「角色特征」的提示词效果更好** ——
 * 角色卡里的文字内容与角色卡图片的实际内容不一定完全一致，
 * 把文字外观写进提示词等于让两套描述互相打架，结果是外观漂移。
 *
 * 所以提示词只声明「外观以参考图为准」，不再复述任何外观细节。
 * 这也顺带解决了「裸体声明把兽人毛皮洗成人类皮肤」——不再描述物种，
 * 也就不存在「提示词说人类 / 参考图是兽人」这种冲突。
 */
const IDENTITY_FROM_REFERENCE_STATE =
  '角色的长相、体形、发色、瞳色、物种与毛发皮肤等全部外观特征，'
  + '都严格以参考图片中的角色为准，保持不变；不要替换成其他角色，也不要改变外观风格。';

/**
 * [2026-10-23] 画风来源声明：**线条与整体画风**也交给参考图。
 *
 * ============ 为什么需要单独一段（用户报障） ============
 *
 * 用户实测：「目前生成图片的特征是正确的，但是画风和参考图不一样」
 * —— 角色长相对了，但出图变成了写实/三维感的渲染，而角色卡原图是动漫插画。
 *
 * 根因有两点：
 *  1. 上面的 `IDENTITY_FROM_REFERENCE_STATE` 只声明了「外观特征」，
 *     句尾那句「不要改变外观风格」说的是**角色长相的风格**，模型并不会把它理解为
 *     「使用参考图的绘画技法」；
 *  2. Qwen-Image 2.1 的基座训练数据**写实偏置很强**：没有显式画风指令时，
 *     它会默认把参考图"理解"成人物的长相，再用自己的写实渲染重画一遍 ——
 *     参考图提供的是 identity，不是 rendering style。
 *
 * 所以必须**显式、分层地**把画风拽回参考图：
 *  ① 明确说"线条/笔触/上色方式"这些**技法维度**都要照抄，而不只是长相；
 *  ② 给出可对照的具体维度（勾线粗细、平涂还是厚涂、阴影怎么打、眼睛头发怎么画、
 *     色彩饱和度与整体色调），比抽象地说"同一种画风"更可执行；
 *  ③ 用"同一部作品、同一位画师"这种强语义锚点，让模型把两张图归为同一出处；
 *  ④ **显式否掉写实分支**（写实摄影、三维渲染、油腻塑料质感），
 *     因为这才是它实际跑偏的方向；
 *  ⑤ 用「不要重新演绎／不要提升完成度」堵住"我帮你画得更精致"这种自作主张的改风格。
 */
const STYLE_FROM_REFERENCE_STATE =
  '画面风格必须严格遵循参考图，线条与画风要和参考图完全一致：'
  + '沿用参考图相同的勾线方式与线条粗细，相同的上色技法（平涂、厚涂、赛璐璐或水彩等）、'
  + '相同的阴影与高光处理、相同的眼睛与头发的画法，以及相同的色彩倾向与饱和度。'
  + '这两张图必须看起来出自同一部作品、同一位画师之手，是同一种绘画风格。'
  // [2026-10-23] 第二轮加强：A/B 实测发现，只说「照抄画风」时模型仍会自作主张地
  // 叠加它惯用的"精致化"处理 —— 夸大的光泽高光、油亮质感、背景光斑虚化、立体打光。
  // 这些正是让成图偏离参考图（尤其平涂/赛璐璐风格）的主因，必须逐项否掉。
  + '不要给人物叠加夸张的光泽高光或油亮质感，不要用背景光斑虚化代替参考图的背景处理，'
  + '不要额外增加立体打光与环境反光，保持与参考图相同的平涂或厚涂程度。'
  + '不要把它重新演绎成写实照片质感，不要使用三维渲染或塑料感的光泽材质，'
  + '不要柔化或抹掉线条，也不要为了「更精致」而改变画风。';

/**
 * [2026-10-23] 裸体身体状态声明（单一真源）。
 *
 * 三视图 nude 变体与立绘裸露共用这一句，避免两处措辞漂移。
 * 语义要求（用户实测「下体没有生成」的教训）：
 *   - 只写「未穿衣服」不够，模型仍会回避生殖部位细节 → 必须显式声明该部位完整可见；
 *   - 同时要说明这是角色设定图用途，避免模型当成不当内容而过度裁剪或遮挡。
 *
 * 【重点标记 - 2026-10-23 两轮回归后的最终形态：物种一律交给参考图】
 *
 * 第一版：「解剖结构完整呈现」→ 该措辞在 Qwen 语义里强烈指向人体，
 *         把兽人毛皮洗成了人类皮肤（头兽人身）。
 * 第二版：从特征里推断物种（`inferSpeciesCoat`）再声明毛皮 → 缓解了症状，但方向仍不对：
 *         角色卡文字与角色卡图片**不一定一致**，靠文字推断物种本身就是在赌。
 * 第三版（当前）：**不再描述物种，只声明「以参考图为准」**。
 *         参考图是唯一可信的身份来源，提示词不再与它争抢对外观的定义权。
 *
 * 同时移除「解剖结构」一词，避免再次诱导模型走人类先验。
 */
const NUDE_BODY_STATE_BASE =
  '角色未穿任何衣物，全身裸露，胸部与下体清晰完整地呈现，'
  + '身体的物种、皮肤或毛发外观完全以参考图为准，不要改成人类皮肤，'
  + '不要用头发、手部、阴影或遮挡物盖住身体，不要添加衣物';

/**
 * 取得三视图槽位的视角短语（裸体变体剥离 -nude 后缀后取角度）。
 */
export function describeThreeViewAngle(slot: QwenThreeViewSlot): string {
  const base = slot.replace('-nude', '') as 'front' | 'side' | 'back';
  return THREE_VIEW_ANGLE_ZH[base] ?? THREE_VIEW_ANGLE_ZH.front;
}

/**
 * [2026-10-23] 构建某画面类型的自然语言画面说明。
 *
 * 【重点标记 - 修复「表情生成出全身坐姿照 + 画面模糊」】
 *
 * 用户实测反馈：生成「钦佩」表情，结果不是面部特写，而是照抄角色卡的全身坐姿照，且画面模糊。
 *
 * 根因：`QwenAssetSceneMode` 只有 illustration / general / three-view 三种，**没有 expression**。
 * 表情生成被迫借用 `general` 场景，其 framing 是「构图完整，人物清晰可见，画面有明确的场景氛围」——
 * 这是一个**完全不含景别约束**的句子。而参考图是「角色的坐姿全身照」，
 * Qwen 拿不到任何「要画特写」的指令，只能顺着参考图的构图生成全身。
 * 同时全身主体被塞进 1024×1024、面部只占很小区域 → 面部细节不足 → 表现为「模糊」。
 *
 * SDXL 侧没有这个问题，因为它有显式的标签 `portrait, looking_at_viewer`
 * （见 AssetGenerateModal.getCameraDefaultForMode 的 single-expression 分支）。
 * 也就是说：**标签引擎靠 `portrait` 标签表达景别，自然语言引擎换皮后把这个语义丢了。**
 *
 * 修复：新增独立 `expression` 场景，显式、强烈地约束为面部特写/胸像，
 * 并明确否定「全身」「坐姿」等来自参考图的构图延续。
 *
 * 【2026-10-23 补充 - 立绘裸露声明】
 * 用户实测：生成角色立绘（illustration）时「下体没有生成」，但期望是裸露的角色设定图。
 * 原因：原 `illustration` 场景**没有任何身体状态声明**，而三视图的 nude 变体通过
 * `bodyState` 显式声明「全身裸露」——两者差别就在这一句。
 * 现在 `illustration` 也支持 `bodyState`：由调用方（AssetGenerateModal）决定是否裸体，
 * 与三视图 nude 变体的机制完全一致（同一套参数、同一套措辞），不新增第二条路径。
 *
 * @param mode        画面类型
 * @param targetSlot  三视图槽位（mode='three-view' 时必填）
 * @param nude        是否裸露（illustration 生效；three-view 由 targetSlot 的 -nude 后缀决定）
 */
export function buildQwenSceneSpec(
  mode: QwenAssetSceneMode,
  targetSlot?: QwenThreeViewSlot,
  nude?: boolean,
  emotionLabel?: string,
): QwenSceneSpec {
  switch (mode) {
    case 'illustration':
      return {
        intent: '一张角色立绘，画中的角色全身入镜，站姿自然，正对镜头。',
        framing: '全身景别，人物占据画面主体位置，构图干净、居中。',
        background: '背景是纯净的单色，没有其它人物与杂物。',
        // [2026-10-23] 立绘裸露声明：与三视图 nude 变体复用同一套措辞。
        // 不加这句时模型会自行补默认服装 / 或省略生殖部位细节，用户实测「下体没有生成」。
        // [2026-10-23 三版迭代后] 物种不再从特征推断，一律声明「以参考图为准」。
        ...(nude ? { bodyState: NUDE_BODY_STATE_BASE } : {}),
      };
    case 'three-view': {
      const slot = targetSlot || 'front';
      const isNude = slot.endsWith('-nude');
      return {
        intent: `一张角色设定图，${describeThreeViewAngle(slot)}，画面中只有这一位角色。`,
        framing: '全身景别，角色保持自然站立的中性姿势，四肢完整可见。',
        background: '背景是纯白色，没有任何道具、文字或第二个视角，只呈现这一个角度。',
        ...(isNude ? { bodyState: NUDE_BODY_STATE_BASE } : {}),
      };
    }
    case 'expression':
      // 【2026-10-23 第四次调整 - 删除手部动作（用户实测三个问题后的最终方案）】
      //
      // 历史：v1.8.0 为了「像 SDXL 一样强化情绪」，把表情景别放宽到上半身，
      // 并按情绪逐条注入**手部动作**（双手交握、抱胸、掩脸、挠后颈、比 V、擦眼角…）。
      // 用户实跑后出现：
      //  ① 画风与参考图差异很大；② 角色性格（Lynne：懒散、总是半闭眼）没有体现；
      //  ③ 手部影响过大，甚至遮住面部。
      //
      // 根因不在「动作写得不够好」，而在「动作不该出现」：
      //  - 参考图是全身，手部只有几十像素，模型没有可复现的细节，只能凭空发明；
      //  - 表情图的目标是面部，手一旦入镜就抢走构图重心与细节预算；
      //  - 「双手的动作是：…」放在提示词末尾，近因效应会压过情绪与角色性格。
      //
      // 因此本版**删除全部手部动作**，景别收窄为头肩/胸像（面部为唯一重点），
      // [2026-10-25] 逐情绪写死的符号也已删除，只保留一句通用符号提示（见下）。
      // 仍保留「不许全身 / 不许照搬参考构图」的强约束：参考图构图极强，
      // 只松掉景别而不锁构图，会立刻退回照抄角色卡的全身照（历史 bug）。
      {
        // [2026-10-25] 用户要求：**不再按情绪写死符号**。
        // 旧版从 `qwenEmotionSymbols` 取「两三颗闪亮的小星形光点与一道柔和光线」这类具体描写，
        // 结果是 31 张表情里符号比脸更抢眼、不同情绪只靠符号区分。现统一改为
        // 「适合某表情的符号，如没有可以不添加」，把符号的种类与有无交还给模型。
        const label = (emotionLabel || '').trim();
        const symbolHint = label
          ? `画面中可以添加适合「${label}」表情的符号，如没有可以不添加。`
          : '画面中可以添加适合当前表情的符号，如没有可以不添加。';
        return {
          intent: '一张角色的表情图，采用头肩特写构图，画面只呈现头部与肩部，面部表情是画面的唯一重点。',
          framing:
            '头肩/胸像景别（胸部以上的紧凑构图），镜头靠近角色，面部占据画面主要面积。'
            + symbolHint
            // [2026-10-24] 不再禁止手/手臂：上半身出现手臂与手是自然的，写死只会抢注意力
            // （病因是「逐情绪写死手部动作」，不是「画面里出现手」）。
            + '不要画成全身像，不要出现坐姿或站姿的完整身体，不要照搬原图的构图，'
            + '不要出现文字或对白框，背景简洁柔和，不出现其它人物与杂物。'
            // [2026-10-24] 区分度约束：用户实测 31 张表情「只靠符号区分、脸是同一张」，
            // 明确要求嘴形与眉眼必须随情绪变化，符号不能替代面部表演。
            + '不同情绪之间必须有清晰可辨的面部差异：嘴形（张口、露齿、闭唇、嘴角上扬或下撇）'
            + '与眉眼方向（挑眉、皱眉、睁大、半眯、眼角下垂）都要随情绪明显变化，'
            + '不能只靠画面里的符号区分情绪。',
          background: '背景简洁柔和、轻微虚化，不干扰情绪的表达。',
        };
      }
    case 'general':
    default:
      return {
        intent: '一张带有角色互动的场景插画，画面中只有这一位角色。',
        // [2026-10-25] 用户纠正：一般图像被错误地继承了表情图的「半身景别 + 面部是重点」约束，
        // 导致无论用户写不写描述，出图都被锁成半身特写。
        // 一般图像的自由度应最大：景别 / 视角 / 构图 / 动作都不限定；
        // 有「画面补充描述」时由该段（extraDescription）具体化，没有时交给模型自行设计。
        framing: '景别（全身、半身或特写均可）、视角、构图与角色的动作都不做限定；'
          // [2026-10-25] 用户补充：一般图像允许对用户输入做**细节润色**（背景 / 动作 / 表情 / 氛围），
          // 例如用户只写「角色正在洗澡」，可补成「角色正在卫生间里洗澡，浴室弥漫水汽…」。
          // 前提：不改变用户写明的核心内容（主体、动作、场景意图）。
          + '下文给出了场景描述时以它为准，并在不改变其核心内容的前提下补充合理的背景、'
          + '动作、表情与氛围细节；没有给出时请自行设计一个自然、有叙事感、'
          + '符合角色设定的场景与动作。',
        background: '背景与人物协调，不出现其它无关角色。',
      };
  }
}

// ==================== 情绪 → 自然语言 ====================

/**
 * 情绪 key → 面部神态的自然语言短语。
 *
 * 与表达式路径（EMOTION_NL_PROMPT_MAP）的区别：
 * 后者输出英文短语（"a joyful expression with a bright smile"），是给英文模板用的；
 * 这里输出中文神态描写，遵循「整段描述使用同一种自然语言」的原则，避免中英混排。
 * 未收录的自定义情绪用 label 兜底（「{label}的神情」）。
 */
const EMOTION_ZH_PHRASE: Readonly<Record<string, string>> = {
  // [2026-10-24] 按「31 张表情实测审核」重写：原条目只写「神情 / 眼神」，
  // 没有嘴形与眉毛，模型只能画成同一张半闭眼+闭嘴的脸，靠符号区分情绪。
  // 现每条固定给出三要素：眼睛开合 / 眉毛方向 / 嘴形（必要时再加头部姿态），
  // 相邻情绪（愤怒-恼怒-不满、悲伤-悲痛-愧疚、愉悦-喜悦-开朗…）刻意用相反的面部动作拉开差异。
  default: '神情平静自然，眼睛自然睁开，眉毛放松，嘴角平直',
  neutral: '神情平静从容，眼睛自然睁开，眉毛舒展，双唇闭合',
  admiration: '带着仰慕的神情，眼睛睁大、眼里闪着亮光，眉毛微微上扬，嘴唇微张、嘴角上扬',
  amusement: '神情愉悦，眼角含笑，眼睛弯成月牙，张开嘴笑出声来',
  anger: '眉头紧锁，目光锐利地怒视，眼睛睁大瞪人，咧开嘴露出咬紧的牙齿',
  annoyance: '微微皱眉，露出些许不耐烦，一侧眉毛高挑，眼睛半眯斜视，嘴角向一侧撇下',
  approval: '神情赞许，温和地微笑，眼睛明亮地直视对方，眉毛轻抬，嘴角清晰地向上扬起',
  caring: '眼神温柔，笑意柔和，眉毛放松、眼角微微下垂，嘴角柔和上扬',
  confusion: '歪着头，露出困惑的神色，眉毛一高一低，眼睛睁大茫然，嘴唇微张',
  curiosity: '睁大眼睛，充满好奇，眉毛上扬，身体微微前倾，嘴唇张开',
  desire: '目光炽热，带着渴望，眼睑微垂但瞳孔放大，脸颊泛红，嘴唇微启',
  disappointment: '垂下眼帘，笑容有些落寞，眉毛与眼角一同下垂，嘴角明显下撇',
  disapproval: '眉头皱起，神情严肃，眼睛半眯审视，双唇紧闭、嘴角下压',
  disgust: '皱着鼻子，露出嫌恶的表情，上唇提起、露出牙齿，眼睛眯成细缝',
  embarrassment: '双颊泛红，视线躲闪，眼睛睁大游移，嘴角僵住，额头冒汗',
  excitement: '张开嘴大笑，眼睛闪闪发光，眉毛高扬，笑得露出牙齿',
  fear: '瞪大眼睛，脸色发白，瞳孔收缩，眉毛内侧上挑，嘴角向后拉开',
  gratitude: '温柔地笑着，眼里含泪，眉毛放松，嘴角上扬',
  grief: '泪眼朦胧，神情悲痛，眉头深锁、内端上挑，嘴角明显下垂，泪水成串滑落',
  joy: '笑容灿烂，神采飞扬，眼睛弯成月牙，露出牙齿大笑',
  love: '目光柔和水润，笑意温柔，脸颊泛红，嘴角柔和上扬',
  nervousness: '咬着嘴唇，眼神不安，眉毛内侧上挑，视线飘忽',
  optimism: '扬起希望的笑容，眉毛上扬，眼睛明亮，嘴角自信地上扬',
  pride: '下巴微抬，露出自信的笑，眼睛自上而下地看人，单侧嘴角上扬',
  realization: '眼睛睁大，嘴巴微张，恍然的样子，眉毛高高挑起',
  relief: '松了一口气，放松地微笑，眉毛舒展，眼睛微闭，嘴角放松上扬',
  remorse: '眼神低垂，面露愧疚，眉头紧皱，眼角下垂含泪，嘴角向下',
  sadness: '眼眶泛红，嘴角下垂，神情悲伤，眉头内端上挑，眼泪盈眶',
  surprise: '睁大眼睛，张着嘴，一脸惊讶，眉毛高高翘起',
  cheerfulness: '笑容明快，神采奕奕，眼睛弯起，露出牙齿',
  in_heat: '双颊潮红，呼吸急促，眼神迷离，气息不稳，嘴唇微启',
};

export function describeEmotion(emotionKey: string | undefined, label?: string): string {
  if (!emotionKey) return '';
  const phrase = EMOTION_ZH_PHRASE[emotionKey];
  const name = (label || '').trim();
  // [2026-10-24] 用户严厉批评的修复：原实现命中词典时把 label 整个丢掉，
  // 提示词里只剩「带着仰慕的神情，眼神发亮」这类描写，模型从头到尾没被告知
  // 「要画的是哪一种表情」。改为**先给表情名称、再给神态描写**，
  // 让模型既有明确指令（画什么），又有可执行的细节（怎么画）。
  if (!phrase) return name ? `${name}的神情` : '';
  return name ? `表情是「${name}」，${phrase}` : phrase;
}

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
