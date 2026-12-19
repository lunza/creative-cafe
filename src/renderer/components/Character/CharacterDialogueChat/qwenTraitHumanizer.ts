/**
 * [2026-10-23] Qwen-Image 2.1 特征 tag 人类可读化。
 *
 * 从 `qwenPromptBuilder.ts` 拆出（P1-3 巨型文件拆分），行为与拆分前完全一致。
 * 负责把 Danbooru 风格标签转成中文自然语言短语：数量/画质类丢弃、
 * 高频词典映射、权重语法剥离、同义组去重。
 */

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
