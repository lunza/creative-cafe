/**
 * [2026-10-24] 角色信息审计：AI 聚合结果解析 / 建议合并（纯函数）。
 *
 * Spec: audit-character-info-from-images
 *
 * ## [2026-10-24] 架构调整（用户明确要求）
 * 原实现用代码做「整串精确相等」计票聚合，真实运行时 4 张图返回的是自由文本
 * （「紫红色马尾，齐刘海」/「紫色长发高马尾」/…），**一句都不相同**，
 * 共性永远为空 → 用户看到「0 条建议」，故：
 * 1. **共性聚合改由 AI 完成**：逐图特征结果全部交给模型交叉比对，代码不再去重/计票
 *    （`aggregateImageFeatures` / `buildFieldSuggestions` 已删除）；
 * 2. 本文件只做**契约校验与安全兜底**：解析 AI 的 JSON、过滤字段/类型/幻觉原文、
 *    生成稳定唯一 id，确保「只修冲突 + 只补缺失，不删除原文」这条用户硬约束
 *    即使模型输出越界也不会破坏原有内容。
 *
 * 设计边界（刻意保守）：
 *  - 只对「图片能推断」的字段（描述 / 标签）产出建议；个性、场景、名称等不参与；
 *  - `conflict` 的 original 必须逐字存在于字段文本，否则丢弃该条（防止幻觉替换 / 误删）；
 *  - `missing` 若字段已包含建议值则丢弃（不做重复追加）。
 *
 * 无副作用、无 IO，主进程与渲染进程共用；单测见 `__tests__/characterInfoAudit.test.ts`。
 */

/** 共性所需最少图片数（提示词中的约束，供 AI 聚合使用）。 */
export const CONSENSUS_MIN_IMAGES = 2;

/** 共性所需最低占比（提示词中的约束，供 AI 聚合使用）。 */
export const CONSENSUS_MIN_RATIO = 0.5;

/** 单次聚合最多采纳的建议条数（防止模型刷出超长列表拖垮审核界面）。 */
export const MAX_SUGGESTIONS = 40;

/** 已知特征键 → 中文名（AI 返回自定义键时优先用 AI 给的 label）。 */
export const AUDIT_FEATURE_LABELS: Readonly<Record<string, string>> = {
  species: '物种',
  hair: '头发',
  eyes: '眼睛',
  body: '体型',
  outfit: '服装',
  markings: '标志性特征',
  style: '画风',
};

export type AuditField = 'description' | 'tags';
export type SuggestionKind = 'conflict' | 'missing';

/** 单张图片的结构化特征（由多模态模型输出，键为中文部位名）。 */
export interface ImageFeatureSet {
  imageId: string;
  label: string;
  features: Record<string, string>;
}

/** 共性结论中的偏差证据。 */
export interface FeatureOutlier {
  imageId: string;
  label: string;
  value: string;
}

/** 多图共性特征（由 AI 聚合得出，代码只做校验）。 */
export interface ConsensusFeature {
  key: string;
  value: string;
  /** 支持该值的图片 ID 列表 */
  supportImages: string[];
  /** 参与分析的图片总数 */
  totalAnalyzed: number;
  /** 支持率（0–1） */
  ratio: number;
  /** 少数派取值（保留以便回溯，不驱动建议） */
  outliers: FeatureOutlier[];
}

/** 一条字段修正建议。 */
export interface FieldSuggestion {
  id: string;
  field: AuditField;
  kind: SuggestionKind;
  featureKey: string;
  /** 特征中文名（AI 返回；缺省时界面回退 AUDIT_FEATURE_LABELS / featureKey） */
  featureLabel?: string;
  /** 原字段中被判定冲突的片段（缺失建议为空串） */
  original: string;
  /** 建议写入的内容 */
  suggested: string;
  /** 差异说明（给用户看） */
  reason: string;
  evidence: Array<{ imageId: string; label: string; value: string; ratio: number }>;
}

/** 可被建议修改的字段集合。 */
export interface AuditFields {
  description: string;
  tags: string;
}

/** 审核后的采用项（suggested 可能被用户编辑过）。 */
export interface AcceptedSuggestion {
  id: string;
  field: AuditField;
  kind: SuggestionKind;
  original: string;
  suggested: string;
}

/** 聚合结果解析时用于校验图片 id 的上下文。 */
export interface AggregationImageRef {
  imageId: string;
  label: string;
}

/** 聚合结果解析入参。 */
export interface ParseAggregationOptions {
  /** 参与聚合的图片（按 id 校验 AI 引用的证据，并按总数计算支持率） */
  analyzed: AggregationImageRef[];
  /** 当前字段（用于校验冲突原文真实存在、缺失值尚未包含） */
  fields: AuditFields;
}

/** 聚合结果解析输出。 */
export interface AggregationParseResult {
  consensus: ConsensusFeature[];
  suggestions: FieldSuggestion[];
  /** 被安全兜底丢弃的原始条目数（写入日志便于排查） */
  dropped: number;
}

/** 规范化：小写、去掉空白与「的」，便于中文短语比较。 */
function normalize(text: string): string {
  return (text || '').toLowerCase().replace(/[\s的]/g, '');
}

/** 文本里是否已包含某内容（规范化后比较）。 */
function containsNormalized(haystack: string, needle: string): boolean {
  return !!normalize(needle) && normalize(haystack).includes(normalize(needle));
}

/** 从模型响应里取出 JSON 对象（容忍代码块包裹与前后噪声）。 */
function extractJsonObject(content: string): any | null {
  if (!content) return null;
  const text = content.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 解析 AI 聚合结果。
 *
 * AI 期望输出：
 * ```json
 * {
 *   "consensus": [{ "key":"头发", "value":"紫红色长发", "supportImages":["card"], "outlierImages":["general:x"] }],
 *   "suggestions": [{ "field":"description", "kind":"conflict", "key":"头发", "label":"头发",
 *                     "original":"栗色的短发", "suggested":"紫红色长发", "reason":"…", "supportImages":["card"] }]
 * }
 * ```
 *
 * 返回 `null` 表示响应无法解析为 JSON（调用方按失败处理）；
 * 解析成功但条目全部不合法时返回空结果（表示「无问题」）。
 */
export function parseAggregationResponse(
  content: string,
  options: ParseAggregationOptions,
): AggregationParseResult | null {
  const parsed = extractJsonObject(content);
  if (!parsed) return null;

  const analyzed = options?.analyzed || [];
  const fields = options?.fields || { description: '', tags: '' };
  const validIds = analyzed.map((item) => item.imageId);
  const labelOf = (imageId: string) =>
    analyzed.find((item) => item.imageId === imageId)?.label || imageId;
  const total = analyzed.length;

  const toIdList = (raw: any, exclude: string[] = []): string[] => {
    if (!Array.isArray(raw)) return [];
    const out: string[] = [];
    for (const item of raw) {
      const id = String(item ?? '').trim();
      if (!id || !validIds.includes(id) || exclude.includes(id) || out.includes(id)) continue;
      out.push(id);
    }
    return out;
  };

  const consensus: ConsensusFeature[] = [];
  const rawConsensus = Array.isArray(parsed?.consensus) ? parsed.consensus : [];
  for (const item of rawConsensus) {
    if (!item || typeof item !== 'object') continue;
    const key = String(item.key ?? item.featureKey ?? '').trim();
    const value = String(item.value ?? item.suggested ?? '').trim();
    if (!key || !value) continue;
    const supportImages = toIdList(item.supportImages);
    if (supportImages.length === 0) continue;
    consensus.push({
      key,
      value,
      supportImages,
      totalAnalyzed: total,
      ratio: total > 0 ? supportImages.length / total : 0,
      outliers: toIdList(item.outlierImages, supportImages).map((imageId) => ({
        imageId,
        label: labelOf(imageId),
        value: '',
      })),
    });
  }

  const suggestions: FieldSuggestion[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  const rawSuggestions = Array.isArray(parsed?.suggestions) ? parsed.suggestions : [];

  for (const item of rawSuggestions) {
    if (suggestions.length >= MAX_SUGGESTIONS) {
      dropped += 1;
      continue;
    }
    if (!item || typeof item !== 'object') {
      dropped += 1;
      continue;
    }

    const field: AuditField | null =
      item.field === 'tags' ? 'tags' : item.field === 'description' ? 'description' : null;
    const kind: SuggestionKind | null =
      item.kind === 'conflict' ? 'conflict' : item.kind === 'missing' ? 'missing' : null;
    const suggested = String(item.suggested ?? item.value ?? '').trim();
    const original = String(item.original ?? '').trim();
    if (!field || !kind || !suggested) {
      dropped += 1;
      continue;
    }

    const fieldText = fields[field] || '';
    if (kind === 'conflict') {
      // 安全兜底：冲突词必须真实存在于字段，避免模型幻觉导致替换到不相干内容
      if (!original || !fieldText.includes(original)) {
        dropped += 1;
        continue;
      }
    } else if (containsNormalized(fieldText, suggested)) {
      // 已包含该内容，无需追加
      dropped += 1;
      continue;
    }

    const dedupeKey = `${field}|${kind}|${original}|${suggested}`;
    if (seen.has(dedupeKey)) {
      dropped += 1;
      continue;
    }
    seen.add(dedupeKey);

    const featureKey = String(item.key ?? item.featureKey ?? 'feature').trim() || 'feature';
    const featureLabel = String(item.label ?? item.featureLabel ?? '').trim() || undefined;
    const supportImages = toIdList(item.supportImages);
    const ratio = total > 0 ? supportImages.length / total : 0;

    suggestions.push({
      id: `${featureKey}:${kind}:${suggestions.length}`,
      field,
      kind,
      featureKey,
      featureLabel,
      original: kind === 'conflict' ? original : '',
      suggested,
      reason: String(item.reason ?? '').trim()
        || (kind === 'conflict'
          ? `图片中多张素材共同呈现「${suggested}」，与字段里的「${original}」不一致（仅替换该片段，其余原文保留）。`
          : `图片中多张素材共同呈现「${suggested}」，字段里没有提到（仅在末尾追加，不改动原有内容）。`),
      evidence: supportImages.map((imageId) => ({
        imageId,
        label: labelOf(imageId),
        value: suggested,
        ratio,
      })),
    });
  }

  return { consensus, suggestions, dropped };
}

/**
 * 计算冲突替换文本：若命中词后面已经带了与建议值相同的后缀（如「黑色长发」→ 建议「银色长发」），
 * 只替换差异部分（「银色」），避免出现「银色长发长发」。
 */
function buildReplacement(text: string, original: string, suggested: string): string {
  const idx = text.indexOf(original);
  if (idx < 0) return suggested;
  const after = text.slice(idx + original.length);
  for (let len = suggested.length - 1; len >= 1; len--) {
    const tail = suggested.slice(suggested.length - len);
    if (after.startsWith(tail)) return suggested.slice(0, suggested.length - len);
  }
  return suggested;
}

/**
 * 解析 AI「自然融合」应用结果（[2026-10-24] 新增）。
 *
 * 用户要求：点击「应用 N 条到角色信息」时，由 AI 把已确认的条目**自然融合**进
 * 描述 / 标签，而不是逐条机械替换。主进程只做契约校验：
 *  - 响应必须是 `{"description":"…","tags":"…"}` 对象；
 *  - `description` 必须是字符串；原文非空时结果不允许为空（防止模型清空正文）；
 *  - `tags` 缺失或非字符串时沿用原标签（标签允许保持不变）；
 *  - 超长输出视为异常（防止模型复读整段历史）。
 *
 * 返回 `null` 表示不可采用，调用方回退到 `applyAcceptedSuggestions` 的本地合并。
 */
export function parseMergedFields(content: string, before: AuditFields): AuditFields | null {
  const parsed = extractJsonObject(content);
  if (!parsed || typeof parsed !== 'object') return null;

  if (typeof parsed.description !== 'string') return null;
  const description = parsed.description.trim();
  const beforeDescription = (before?.description || '').trim();
  // 原文非空而结果为空 → 视为内容被清空，拒绝采用
  if (!description && beforeDescription) return null;
  if (description.length > 20000) return null;

  const tags = typeof parsed.tags === 'string' ? parsed.tags.trim() : (before?.tags || '');
  if (tags.length > 4000) return null;

  return { description, tags };
}

/**
 * 把采用项合并回字段（不改原对象）。
 *
 * [2026-10-24] 用户要求：只修冲突 + 只补缺失，**不删除任何原有内容**。
 * 现作为 AI 融合失败时的**本地兜底**（正常路径已改为主进程 AI 融合，见
 * `characterInfoAuditService.mergeSuggestions`）。
 * - `description`：冲突项只替换冲突词本身（找不到时退化为追加）；缺失项追加；
 * - `tags`：按中英文逗号拆分，冲突项替换同名 token，缺失项追加并去重；
 * - 未采用 / 未提及的内容原样保留。
 */
export function applyAcceptedSuggestions(
  fields: AuditFields,
  accepted: AcceptedSuggestion[],
): AuditFields {
  let description = fields?.description || '';
  let tags = fields?.tags || '';

  for (const item of accepted || []) {
    const value = (item.suggested || '').trim();
    if (!value) continue;

    if (item.field === 'description') {
      if (item.kind === 'conflict' && item.original && description.includes(item.original)) {
        const replacement = buildReplacement(description, item.original, value);
        description = description.split(item.original).join(replacement);
      } else if (!containsNormalized(description, value)) {
        description = description.trim()
          ? `${description.trim().replace(/[，,。]+$/, '')}，${value}`
          : value;
      }
    } else {
      const tokens = tags
        .split(/[，,、]/)
        .map((t) => t.trim())
        .filter(Boolean);
      if (item.kind === 'conflict' && item.original) {
        const idx = tokens.findIndex((t) => t === item.original || containsNormalized(t, item.original));
        if (idx >= 0) tokens.splice(idx, 1, value);
        else if (!tokens.some((t) => containsNormalized(t, value))) tokens.push(value);
      } else if (!tokens.some((t) => containsNormalized(t, value))) {
        tokens.push(value);
      }
      tags = tokens.join('，');
    }
  }

  return { description, tags };
}
