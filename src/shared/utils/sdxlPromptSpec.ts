/**
 * SDXL 角色特征提示词锁定规范（纯函数，零依赖）
 *
 * Spec: implement-sdxl-character-consistency-pipeline / Task 4.1~4.2
 *
 * 为什么需要这一层：
 * - 本机 Forge 的 IP-Adapter 只有 SD1.5 变体、SDXL 变体缺失（见 spec 的运行时实证），
 *   因此「文本特征」在降级路径上是**唯一**的身份锚点，必须可预测地排序与加权；
 * - 兽人 / 拟人角色无法用 InsightFace 类人脸方案（InstantID / FaceID / PuLID 均依赖人脸检测），
 *   五官特征只能靠 tag：核心特征前置 + 轻度加权（1.15~1.5）才不会被底模先验冲淡；
 * - IP-Adapter 生效时图像条件已经提供了强身份信号，文本权重再拉高（>1.3）会与图像条件
 *   叠加导致过饱和 / 塑料感，故上限必须随 IPA 状态联动（1.3 vs 1.5）。
 */

export type TraitBucket =
  | 'identity'
  | 'face'
  | 'hair'
  | 'outfit'
  | 'body'
  | 'expression'
  | 'camera'
  | 'quality';

export interface ConsistencyTraitInput {
  text: string;
  weight?: number;
  category?: string;
}

/** 负面词基线（逗号分隔）。低质量 / 畸形 / 多人物 / 文字水印是 SDXL 一致性场景的高频污染源。 */
export const SDXL_NEGATIVE_BASELINE: string =
  'lowres, bad anatomy, bad hands, extra fingers, missing fingers, extra digits, ' +
  'deformed, mutated, worst quality, low quality, normal quality, jpeg artifacts, ' +
  'blurry, watermark, text, signature, username, extra limbs, duplicated, ' +
  'multiple girls, multiple boys, 2girls, 3girls, 低质量, 畸形, 多人物, 文字, 水印';

/** 固定优先级：身份 → 面部 → 发型 → 服饰 → 体态 → 表情 → 镜头 → 质量词 */
const BUCKET_ORDER: TraitBucket[] = [
  'identity',
  'face',
  'hair',
  'outfit',
  'body',
  'expression',
  'camera',
  'quality',
];

const BUCKET_RANK: Record<TraitBucket, number> = {
  identity: 0,
  face: 1,
  hair: 2,
  outfit: 3,
  body: 4,
  expression: 5,
  camera: 6,
  quality: 7,
};

/**
 * 关键词表（中英混排，英文按小写匹配）。
 *
 * 注意匹配顺序 = BUCKET_ORDER 顺序，先命中先归类：
 * - `兽耳娘` 属于 identity，而 `兽耳` 属于 hair，故 identity 必须先检查；
 * - `full body` / `close-up` 属于镜头，body 桶刻意不收录单独的 `body` 一词，避免误吞。
 */
const BUCKET_KEYWORDS: Record<TraitBucket, string[]> = {
  identity: [
    'dog girl', 'dog boy', 'cat girl', 'cat boy', 'wolf girl', 'fox girl',
    'rabbit girl', 'anthro', 'kemono', 'furry', 'fur', '兽人', '兽耳娘',
    '1girl', '1boy', '1other', 'solo',
  ],
  face: [
    'eyes', 'eye color', 'eye colour', 'eyebrow', 'nose', 'muzzle', 'snout',
    '瞳孔', '瞳色', '眉毛', '鼻子', '吻部', '口鼻',
  ],
  hair: [
    'hair', 'bangs', 'braid', 'ponytail', 'twintails', '发', '刘海', '马尾', '兽耳', '耳朵',
  ],
  outfit: [
    'clothes', 'clothing', 'dress', 'skirt', 'uniform', 'shirt', 'pants', 'socks',
    'shoes', 'necklace', 'earrings', 'hat',
    '裙', '衣', '裤', '袜', '鞋', '项链', '耳环', '帽子',
  ],
  body: [
    'tail', 'body type', 'muscular', 'slim', 'curvy',
    '尾巴', '身材', '胸', '体格', '身高', '肌肉',
  ],
  expression: [
    'smile', 'smirk', 'expression', 'blush', 'crying', 'angry',
    '表情', '神情', '皱眉', '闭眼',
  ],
  camera: [
    'from above', 'from below', 'wide shot', 'close-up', 'full body', 'cowboy shot',
    'angle', 'perspective', '镜头', '视角', '构图',
  ],
  quality: [
    'masterpiece', 'best quality', 'high quality', '8k', 'detailed', 'absurdres', '高清',
  ],
};

/** 显式权重下限；低于 0.1 的 tag 基本等于没写，反而占位 */
const MIN_TRAIT_WEIGHT = 0.1;
/** 核心特征（身份 / 面部）在无显式权重时的默认权重 */
const CORE_DEFAULT_WEIGHT = 1.15;
/** IPA 生效时的权重上限（图像条件 + 文本叠加易过饱和） */
const IPA_TRAIT_WEIGHT_CAP = 1.3;
/** 无图像条件（降级路径）时的权重上限：文本是唯一锚点，可放宽 */
const FALLBACK_TRAIT_WEIGHT_CAP = 1.5;

const TRAITS_PLACEHOLDER = '{traits}';

/** 归类单个特征词；无法识别时默认 identity（优先保证身份词在前） */
export function classifyTrait(text: string): TraitBucket {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return 'identity';
  for (const bucket of BUCKET_ORDER) {
    for (const keyword of BUCKET_KEYWORDS[bucket]) {
      if (normalized.includes(keyword)) return bucket;
    }
  }
  return 'identity';
}

/**
 * 按固定桶顺序稳定排序 + 去重。
 *
 * - 去重 key = `text.trim().toLowerCase()`，保留首次出现的项及其权重；
 * - 同桶保持输入顺序（显式记录原下标，不依赖引擎 sort 稳定性）；
 * - 不修改入参数组。
 */
export function orderTraitsForConsistency(
  traits: ConsistencyTraitInput[]
): ConsistencyTraitInput[] {
  const seen = new Set<string>();
  const kept: Array<{ trait: ConsistencyTraitInput; index: number }> = [];

  for (const trait of traits) {
    const key = trait.text.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({ trait, index: kept.length });
  }

  kept.sort((a, b) => {
    const rankA = BUCKET_RANK[classifyTrait(a.trait.text)];
    const rankB = BUCKET_RANK[classifyTrait(b.trait.text)];
    if (rankA !== rankB) return rankA - rankB;
    return a.index - b.index;
  });

  return kept.map((item) => item.trait);
}

export interface TraitWeightCapOptions {
  ipAdapterActive: boolean;
  ipAdapterWeight?: number;
}

/** IPA 生效 → 1.3；降级路径 → 1.5。ipAdapterWeight 仅用于调用方审计，不参与上限计算。 */
export function resolveTraitWeightCap(opts: TraitWeightCapOptions): number {
  return opts.ipAdapterActive ? IPA_TRAIT_WEIGHT_CAP : FALLBACK_TRAIT_WEIGHT_CAP;
}

function formatWeight(weight: number): string {
  const rounded = Math.round(weight * 100) / 100;
  return String(rounded);
}

/**
 * 输出 `white fur, (dog girl:1.25), ...` 语法。
 *
 * 规则：
 * - 显式权重超出 [0.1, cap] 时钳到边界；恰好 1 时输出裸词（不加括号，避免无意义加权）；
 * - 无权重时：identity / face 给默认 1.15，其余桶为 1.0（同样不加括号）；
 * - 文本内部已含括号（调用方自己写好的加权或组合词）按原样保留，不二次包裹。
 */
export function buildConsistencyTraitTags(
  traits: ConsistencyTraitInput[],
  opts: TraitWeightCapOptions
): string {
  const cap = resolveTraitWeightCap(opts);
  const ordered = orderTraitsForConsistency(traits);
  const tags: string[] = [];

  for (const trait of ordered) {
    const text = trait.text.trim();
    if (!text) continue;
    // 已带括号的文本视为调用方已处理，不做二次包裹
    if (/[()]/.test(text)) {
      tags.push(text);
      continue;
    }

    const bucket = classifyTrait(text);
    const hasExplicitWeight =
      typeof trait.weight === 'number' && Number.isFinite(trait.weight);

    let weight: number;
    if (hasExplicitWeight) {
      weight = Math.min(Math.max(trait.weight as number, MIN_TRAIT_WEIGHT), cap);
    } else if (bucket === 'identity' || bucket === 'face') {
      weight = Math.min(CORE_DEFAULT_WEIGHT, cap);
    } else {
      weight = 1;
    }

    tags.push(weight === 1 ? text : `(${text}:${formatWeight(weight)})`);
  }

  return tags.join(', ');
}

/** 清理占位符删除后产生的多余逗号 / 空白 */
function tidyTagSeparators(value: string): string {
  return value
    .replace(/\s*,\s*/g, ', ')
    .replace(/(?:,\s*){2,}/g, ', ')
    .replace(/^[\s,]+/, '')
    .replace(/[\s,]+$/, '');
}

/**
 * 把一致性特征注入 prompt。
 *
 * - 含 `{traits}` → 原位替换（模板顺序由调用方决定，其余内容保持不变）；
 * - 不含 `{traits}` → 从开头前插 `tags, `，prompt 其余内容逐字不变；
 * - traits 为空 → 含占位符时删占位符并清理多余逗号，否则原样返回。
 */
export function applyConsistencyToPrompt(
  prompt: string,
  traits: ConsistencyTraitInput[],
  opts: TraitWeightCapOptions
): string {
  const tags = buildConsistencyTraitTags(traits, opts);

  if (prompt.includes(TRAITS_PLACEHOLDER)) {
    const replaced = prompt.split(TRAITS_PLACEHOLDER).join(tags);
    return tidyTagSeparators(replaced);
  }

  if (!tags) return prompt;
  return prompt.trim() ? `${tags}, ${prompt}` : tags;
}
