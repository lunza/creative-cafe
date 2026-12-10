/**
 * 发布前泄漏审计（spec 五、泄漏审计 / AnyWorld 借鉴）。
 *
 * 领域层纯函数：无 IO、无副作用，不依赖 React / electronAPI / zustand / fs。
 *
 * 已知局限（spec §五「明确声明审计局限」）：
 * - 本模块只做**字面子串包含**检测，**同义改写不会命中**（例如秘密里的「钥匙」
 *   被改写成「开锁的东西」，审计不会报警）。
 * - 因此它不是「完全防泄漏」，而是把「信任法官」变成「验证法官」的一道兜底；
 *   真正的隔离仍由 `InfoBroker` 的视图切片负责。
 *
 * [2026-11-10] 两项重要改动（真实会话 `gc-1794248543615-wa0mam.json` 取证）：
 * 1. **共享词豁免**：规则/玩法自带的词（`随机事件` / `隐秘判定` / `行动点` / `当前资金` …）
 *    不算秘密。此前 4 字窗口命中「随机事件」「隐秘判定」就把整条 `brief` / `ruling`
 *    降级为 judge —— 正常摘要被吞，是典型误伤（第 2 轮 brief、第 3 轮保罗 ruling）；
 * 2. 命中后**不再由本模块决定整条隐藏**：`auditLeaks` 只报告命中，隐藏/占位策略由
 *    调用方（执行器）按 `kind` 决定（见 `TrpgRoundExecutor.auditAndDegrade`）。
 */

/** 参与比对的最短片段长度默认值 */
const DEFAULT_MIN_FRAGMENT_LENGTH = 4;

/** 单条秘密最多提取的片段数默认值（防御性上限，避免超长文本拖慢审计） */
const DEFAULT_MAX_FRAGMENTS_PER_SECRET = 200;

/** 秘密来源全集，用于提前结束单条消息的扫描 */
const ALL_SOURCES: ReadonlyArray<AuditSecret['source']> = ['hidden', 'directed', 'private'];

/**
 * [2026-11-10] 共享词表：由本局规则 / 玩法定义的通用词，任何角色的正文里都会出现，
 * **不能作为「泄漏」的判据**。
 *
 * 只放「机制/属性名词」，不放具体行动名（`卖淫` 这类正是需要保护的信息，
 * 一旦豁免掉，秘密行动反而永远查不出来）。
 */
export const DEFAULT_SHARED_TERMS: readonly string[] = [
  // 行动与经济机制
  '随机事件',
  '行动点',
  '当前资金',
  '剩余资金',
  '剩余债务',
  '当前债务',
  '债务',
  '余额',
  '每日开销',
  '房租',
  '金额',
  // 判定与结算措辞
  '隐秘判定',
  '判定',
  '检定',
  '成功',
  '失败',
  '结算项',
  '本轮变化',
  '当前值',
  // 属性名词（effects key 本身就是公开信息）
  '好感度',
  '健康状态',
  '家庭地位',
  '怀孕概率',
  '性病概率',
  // 时间/单位
  '当前日期',
  '阶段',
  '美元',
];

/**
 * 句子级切分：除汉字、字母、数字之外的字符（中英文标点、空白、换行等）都视为分隔符。
 * 这样无需枚举具体标点，也不会把标点带进比对片段。
 */
const SENTENCE_SPLITTER = /[^\p{Script=Han}\p{L}\p{N}]+/u;

/** 待审计的候选消息（只审计 `public`） */
export interface AuditCandidate {
  id: string;
  content: string;
  /** 该条计划写入的可见性 */
  visibility: 'public' | 'directed' | 'private' | 'judge';
}

/** 需要防泄漏的秘密内容 */
export interface AuditSecret {
  /** 来源：hidden 幕后笔记 / directed 定向消息 / private 私密消息 */
  source: 'hidden' | 'directed' | 'private';
  content: string;
}

/** 单次命中事件（仅进法官日志，不进入任何角色视图） */
export interface LeakEvent {
  /** 命中的待公开消息 id */
  messageId: string;
  /** 命中的秘密来源 */
  source: AuditSecret['source'];
  /** 命中的片段（用于法官日志；不进入任何角色视图） */
  fragment: string;
}

export interface AuditResult {
  events: LeakEvent[];
  /** 需要从 public 降级为 judge 的消息 id（去重） */
  degradeIds: string[];
}

export interface AuditOptions {
  /** 参与比对的最短片段长度，默认 4 */
  minFragmentLength?: number;
  /** 单条秘密最多提取的片段数，默认 200（防御性上限） */
  maxFragmentsPerSecret?: number;
  /**
   * [2026-11-10] 共享词表（追加到 `DEFAULT_SHARED_TERMS`）。
   *
   * 传空数组表示「只用一个都不豁免」；缺省使用默认表。
   */
  sharedTerms?: string[];
  /** [2026-11-10] 是否禁用默认共享词表（缺省 false）。主要给单测用。 */
  disableDefaultSharedTerms?: boolean;
}

/** 倒排索引中的一条记录：该片段来自哪个来源 */
interface FragmentOrigin {
  source: AuditSecret['source'];
  /** 片段原文（与索引 key 相同，保留以便写入审计日志） */
  fragment: string;
}

/**
 * 发布前泄漏审计：只审计 `visibility === 'public'` 的候选消息；
 * 检出即进入 `degradeIds`（由调用方按 `kind` 决定隐藏还是占位）。
 *
 * 算法：
 * 0. [2026-11-10] 先从秘密文本中剔除共享词（`随机事件` / `隐秘判定` …），
 *    避免通用机制词把整条摘要判成泄漏；
 * 1. 把每条秘密按标点/空白切成句子级片段，丢弃长度 < `minFragmentLength` 的片段；
 * 2. 对剩余片段做**固定窗口滑窗**（窗口 = `minFragmentLength`，步长 1），
 *    用 `Set` 去重后收进「片段 → 来源」倒排索引（单条秘密上限 `maxFragmentsPerSecret`）；
 * 3. 对每条 public 候选，用同样的窗口长度滑窗，逐窗口查倒排索引。
 *    秘密片段必然恰好是该长度的窗口，因此「命中索引」与「秘密片段被消息包含」等价，
 *    但单条消息只需 O(正文长度) 次哈希查找，不会随秘密规模线性放大。
 * 4. 同一消息命中多个来源时，每个来源各记一条事件；`degradeIds` 按消息去重。
 *
 * @param candidates 待发布的消息候选（非 public 直接跳过）
 * @param secrets 本轮需要防泄漏的秘密内容（空数组直接返回空结果）
 * @param options 片段长度 / 单条秘密片段上限 / 共享词
 * @returns 命中事件与需要处理的消息 id
 */
export function auditLeaks(
  candidates: AuditCandidate[],
  secrets: AuditSecret[],
  options: AuditOptions = {}
): AuditResult {
  const events: LeakEvent[] = [];
  const degradeIds: string[] = [];

  if (!candidates.length || !secrets.length) {
    return { events, degradeIds };
  }

  const minFragmentLength = resolvePositiveInt(
    options.minFragmentLength,
    DEFAULT_MIN_FRAGMENT_LENGTH
  );
  const maxFragmentsPerSecret = resolvePositiveInt(
    options.maxFragmentsPerSecret,
    DEFAULT_MAX_FRAGMENTS_PER_SECRET
  );
  const sharedTerms = resolveSharedTerms(options);

  const fragmentIndex = buildFragmentIndex(
    secrets,
    minFragmentLength,
    maxFragmentsPerSecret,
    sharedTerms
  );
  if (fragmentIndex.size === 0) {
    return { events, degradeIds };
  }

  const degraded = new Set<string>();

  for (const candidate of candidates) {
    if (candidate.visibility !== 'public') continue;

    const content = candidate.content;
    if (!content || content.length < minFragmentLength) continue;

    const hitSources = new Set<AuditSecret['source']>();

    for (let i = 0; i + minFragmentLength <= content.length; i += 1) {
      const origins = fragmentIndex.get(content.slice(i, i + minFragmentLength));
      if (!origins) continue;

      for (const origin of origins) {
        // 每个来源对同一条消息只记一次，避免日志被同一秘密刷屏
        if (hitSources.has(origin.source)) continue;
        hitSources.add(origin.source);
        events.push({
          messageId: candidate.id,
          source: origin.source,
          fragment: origin.fragment,
        });
      }

      if (hitSources.size === ALL_SOURCES.length) break;
    }

    if (hitSources.size > 0 && !degraded.has(candidate.id)) {
      degraded.add(candidate.id);
      degradeIds.push(candidate.id);
    }
  }

  return { events, degradeIds };
}

/**
 * 构建「片段 → 来源」倒排索引。
 * 片段一律为 `minFragmentLength` 长度的滑窗结果，因此天然去重收敛。
 */
function buildFragmentIndex(
  secrets: AuditSecret[],
  minFragmentLength: number,
  maxFragmentsPerSecret: number,
  sharedTerms: readonly string[]
): Map<string, FragmentOrigin[]> {
  const index = new Map<string, FragmentOrigin[]>();

  for (const secret of secrets) {
    if (!secret || typeof secret.content !== 'string') continue;

    const seen = new Set<string>();
    let added = 0;
    const sanitized = stripSharedTerms(secret.content, sharedTerms);

    for (const sentence of sanitized.split(SENTENCE_SPLITTER)) {
      if (sentence.length < minFragmentLength) continue;

      for (let i = 0; i + minFragmentLength <= sentence.length; i += 1) {
        const fragment = sentence.slice(i, i + minFragmentLength);
        if (seen.has(fragment)) continue;
        seen.add(fragment);

        const origins = index.get(fragment);
        if (origins) {
          // 同一片段来自同一来源时无需重复记录
          if (!origins.some((origin) => origin.source === secret.source)) {
            origins.push({ source: secret.source, fragment });
          }
        } else {
          index.set(fragment, [{ source: secret.source, fragment }]);
        }

        added += 1;
        if (added >= maxFragmentsPerSecret) break;
      }

      if (added >= maxFragmentsPerSecret) break;
    }
  }

  return index;
}

/** 解析共享词表：默认表 + 调用方追加；长词优先（避免短词先替换破坏长词）。 */
function resolveSharedTerms(options: AuditOptions): readonly string[] {
  const terms = new Set<string>();
  if (options.disableDefaultSharedTerms !== true) {
    for (const term of DEFAULT_SHARED_TERMS) terms.add(term);
  }
  for (const term of options.sharedTerms ?? []) {
    if (typeof term === 'string' && term.trim().length >= 2) terms.add(term.trim());
  }
  return Array.from(terms).sort((a, b) => b.length - a.length);
}

/**
 * 用空格替换共享词（空格同时是句子分隔符，故替换后跨词片段自然消失）。
 */
function stripSharedTerms(text: string, sharedTerms: readonly string[]): string {
  if (sharedTerms.length === 0) return text;
  let result = text;
  for (const term of sharedTerms) {
    if (!result.includes(term)) continue;
    result = result.split(term).join(' ');
  }
  return result;
}

/** 读取正整型选项，非法值回退默认值 */
function resolvePositiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.floor(value);
}
