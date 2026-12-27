/**
 * 群聊整套设定生成（主进程）。
 *
 * 需求：用户输入一段描述，AI 自动判断模式（free / script / trpg），
 * 并生成场景、全局目标、规则、边界、法官、角色席位与剧本大纲。
 *
 * 设计：
 * - 复用 AIService.callChatAPI（与 GroupChatOutlineService 同一套调用方式）；
 * - 模型输出要求严格 JSON，解析失败 / 结构非法统一返回 success:false，绝不抛异常；
 * - 归一化层负责兜底脏数据（模式白名单、角色数 2-6、重名去重、状态值夹紧、字符串截断）；
 * - 角色先作为会话内席位（characterCardId 为空），不写入角色卡库。
 */
import { aiService, type ChatMessage } from '../AIService';
import { DEFAULT_ENGINE_PARAMS } from '../../../shared/settingDefaults';
import { characterService } from '../characterService';
import { worldBookService } from '../worldBookService';
import type {
  GroupChatGenerateSetupRequest,
  GroupChatGenerateSetupResult,
  GroupChatGeneratedMode,
  GroupChatGeneratedOutlineNode,
  GroupChatGeneratedRole,
  GroupChatGeneratedSetup,
  GroupChatGeneratedStateDef,
  GroupChatSetupModePreference,
} from '../../../shared/types/groupChat.types';
import type { CharacterStateDef } from '../../../shared/characterState/types';
import { addLog } from '../memory/chatLogService';

const SETUP_TIMEOUT_MS = 300000;
const DEFAULT_ROLE_COUNT = 4;
const MIN_ROLE_COUNT = 2;
const MAX_ROLE_COUNT = 6;
const MAX_STATE_DEFS = 4;
/** 单角色最多保留的 AI 扩展状态数（角色卡自带状态不计入） */
const MAX_AI_EXTRA_STATE_DEFS = 3;
/**
 * [2026-11-10] 状态 key 里必须剔除的字符：空白、引号、路径分隔符、标点。
 * 汉字 / 字母 / 数字 / 下划线 / 连字符一律保留（旧实现连汉字一起清掉，是 stateDefs 全空的真因之一）。
 */
const STATE_KEY_INVALID_CHARS = /[^\p{L}\p{N}_-]/gu;
const DEFAULT_JUDGE_NAME = '守秘人';

/** 字符串长度上限（按字段区分，约束模型输出的脏数据） */
const LIMITS = {
  title: 40,
  scene: 1200,
  globalGoal: 1200,
  // [2026-11-09] 从 800 提到 4000：实测用户设定里仅「规则 + 地点 + NPC + 结算表」就超过 1900 字，
  // 800 会被截断，直接导致 NPC 名单、剧情触发、结算表字段整段丢失。
  globalRules: 4000,
  boundaries: 2000,
  roleName: 20,
  roleDescription: 1200,
  systemPrompt: 800,
  firstMes: 400,
  personality: 400,
  outlineGoal: 300,
  outlineTitle: 60,
  keyEvent: 200,
  reasoning: 800,
} as const;

/** 模式判定关键词（按 TRPG → 剧本 → 自由 的优先级匹配描述文本） */
const TRPG_KEYWORDS = ['跑团', '回合', '裁定', '主持人', '调查', '检定'];
const SCRIPT_KEYWORDS = ['剧本', '章节', '剧情推进', '多幕'];

// ==================== 参考角色卡 / 世界书（2026-12-04 新增） ====================

/** 最多读取的参考角色卡数量 */
const MAX_REFERENCE_CARDS = 6;
/** 最多读取的参考世界书数量 */
const MAX_REFERENCE_WORLD_BOOKS = 3;
/** 单本世界书最多取用条目数 */
const MAX_WB_ENTRIES_PER_BOOK = 30;
/** 单本世界书内容字符上限 */
const MAX_WB_BOOK_CHARS = 2500;
/** 参考材料总字符上限（防止提示词被材料撑爆） */
const MAX_REFERENCE_CHARS = 9000;

export interface SetupReferenceContext {
  /** 拼好的参考材料文本（角色卡 + 世界书） */
  text: string;
  /** 已被采纳的角色卡名称 */
  characterNames: string[];
  /** 已被采纳的世界书名称 */
  worldBookNames: string[];
  /** 角色卡自带状态定义（按卡片显示名索引），用于生成后完整继承 */
  characterStates: Record<string, CharacterStateDef[]>;
  warnings: string[];
}

function truncateReference(text: string, limit: number): string {
  const value = (text ?? '').replace(/\r\n/g, '\n').trim();
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

/**
 * 读取用户选择的角色卡与世界书，拼成提示词可用的参考材料。
 * 失败项只记 warning，不阻断生成（与既有「绝不把服务错误变成用户白干」一致）。
 */
export async function collectSetupReferenceContext(
  request: GroupChatGenerateSetupRequest,
): Promise<SetupReferenceContext> {
  const characterPaths = (request.referenceCharacterPaths ?? []).filter(Boolean).slice(0, MAX_REFERENCE_CARDS);
  const worldBookPaths = (request.referenceWorldBookPaths ?? []).filter(Boolean).slice(0, MAX_REFERENCE_WORLD_BOOKS);
  const result: SetupReferenceContext = { text: '', characterNames: [], worldBookNames: [], characterStates: {}, warnings: [] };

  const cardBlocks: string[] = [];
  for (const filePath of characterPaths) {
    try {
      const spec = await characterService.readCharacter(filePath);
      const data = (spec as { data?: Record<string, unknown> } | null)?.data;
      if (!data) {
        result.warnings.push(`角色卡读取失败：${filePath}`);
        continue;
      }
      const name = readText(data.name, LIMITS.roleName, 'card.name') || '未命名角色';
      const description = truncateReference(String(data.description ?? ''), 1200);
      const personality = truncateReference(String(data.personality ?? ''), 400);
      const scenario = truncateReference(String(data.scenario ?? ''), 600);
      const firstMes = truncateReference(String(data.first_mes ?? ''), 300);
      const tags = Array.isArray(data.tags) ? data.tags.map((t) => String(t)).join('、') : '';
      // [2026-12-04] 角色卡自带状态（含 20 阶段）：生成后完整继承，AI 只负责追加跑团专属状态
      const cardStateDefs = await characterService.getCharacterState(filePath).catch(() => []);
      if (cardStateDefs.length > 0) {
        result.characterStates[name] = cardStateDefs;
      }
      const stateSummary = cardStateDefs
        .map((def) => `${def.label}(${def.key}, ${def.min ?? -100}~${def.max ?? 100}, 初始${def.defaultValue})`)
        .join('、');
      cardBlocks.push(
        [
          `- 名称：${name}`,
          description ? `  描述：${description}` : '',
          personality ? `  性格：${personality}` : '',
          scenario ? `  场景：${scenario}` : '',
          firstMes ? `  开场白：${firstMes}` : '',
          tags ? `  标签：${tags}` : '',
          stateSummary ? `  已有状态：${stateSummary}` : '',
        ].filter(Boolean).join('\n'),
      );
      result.characterNames.push(name);
    } catch (error) {
      result.warnings.push(`角色卡读取异常（${filePath}）：${(error as Error).message}`);
    }
  }

  const worldBlocks: string[] = [];
  for (const filePath of worldBookPaths) {
    try {
      const book = await worldBookService.readWorldBook(filePath);
      if (!book) {
        result.warnings.push(`世界书读取失败：${filePath}`);
        continue;
      }
      const bookName = String((book as { name?: string }).name ?? '').trim() || filePath;
      const entriesRaw = (book as { entries?: Record<string, unknown> }).entries ?? {};
      const entries = Object.values(entriesRaw)
        .filter((entry) => entry && typeof entry === 'object')
        .map((entry) => entry as Record<string, unknown>)
        .filter((entry) => entry.disable !== true)
        .slice(0, MAX_WB_ENTRIES_PER_BOOK);

      const lines: string[] = [];
      let used = 0;
      for (const entry of entries) {
        const title = String(entry.comment ?? entry.name ?? '').trim() || '未命名条目';
        const content = String(entry.content ?? '').replace(/\s+/g, ' ').trim();
        if (!content) continue;
        const line = `- ${title}：${content}`;
        if (used + line.length > MAX_WB_BOOK_CHARS) break;
        lines.push(line);
        used += line.length;
      }
      if (lines.length === 0) continue;
      worldBlocks.push(`《${bookName}》\n${lines.join('\n')}`);
      result.worldBookNames.push(bookName);
    } catch (error) {
      result.warnings.push(`世界书读取异常（${filePath}）：${(error as Error).message}`);
    }
  }

  const sections: string[] = [];
  if (cardBlocks.length > 0) {
    sections.push(`【参考角色卡（必须作为角色使用）】\n${cardBlocks.join('\n')}`);
  }
  if (worldBlocks.length > 0) {
    sections.push(`【参考世界书（世界观与设定依据）】\n${worldBlocks.join('\n\n')}`);
  }
  let text = sections.join('\n\n');
  if (text.length > MAX_REFERENCE_CHARS) {
    text = `${text.slice(0, MAX_REFERENCE_CHARS)}\n（参考内容过长，其余部分已省略）`;
  }
  result.text = text;
  return result;
}

const SYSTEM_PROMPT =
  '你是资深跑团主持人（KP / 守秘人）与互动叙事策划，擅长把一段模糊的设想扩展成可直接开团的角色、场景与剧情结构。只输出 JSON。';

/** 剧本模式下模型未给出有效节点时的通用三节点兜底 */
const SCRIPT_FALLBACK_OUTLINE: GroupChatGeneratedOutlineNode[] = [
  {
    title: '开场',
    goal: '建立场景与人物关系，抛出核心悬念',
    keyEvents: ['主要角色登场', '引出第一个疑点'],
  },
  {
    title: '推进',
    goal: '围绕核心矛盾展开冲突，获取关键线索',
    keyEvents: ['矛盾爆发', '获得关键线索'],
  },
  {
    title: '收束',
    goal: '推动剧情走向阶段高潮，完成本阶段目标',
    keyEvents: ['冲突激化', '阶段目标达成'],
  },
];

/** 从模型输出中提取 JSON（容忍 ```json 围栏与前后解释文字） */
function extractJson(raw: string): unknown {
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : raw;
  const start = candidate.search(/[[{]/);
  if (start < 0) return null;
  const endObj = candidate.lastIndexOf('}');
  const endArr = candidate.lastIndexOf(']');
  const end = Math.max(endObj, endArr);
  if (end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * [2026-11-10] 设定生成的 max_tokens 下限。
 * 实测：1603 字设定 ≈ 3400 token（1.8 token/原文字），加上角色/大纲段，6000 是安全下界。
 */
const MIN_SETUP_MAX_TOKENS = 6000;

/** 读取字符串并 trim + 截断（命中上限时记 warn，写明字段 / 原长 / 保留长） */
function readText(value: unknown, limit: number, field = '未命名字段'): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (trimmed.length <= limit) return trimmed;
  addLog(`【截断】${field} 超长：原 ${trimmed.length} 字 → 保留前 ${limit} 字（其余内容已丢弃）`, 'warn');
  return trimmed.slice(0, limit);
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asStringArray(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean)
    .map((item) => item.slice(0, limit));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 模式：显式偏好优先，其次输出白名单，最后按描述关键词回退 */
function normalizeMode(
  raw: unknown,
  description: string,
  preference?: GroupChatSetupModePreference,
): GroupChatGeneratedMode {
  if (preference && preference !== 'auto') return preference;
  if (raw === 'free' || raw === 'script' || raw === 'trpg') return raw;
  if (TRPG_KEYWORDS.some((keyword) => description.includes(keyword))) return 'trpg';
  if (SCRIPT_KEYWORDS.some((keyword) => description.includes(keyword))) return 'script';
  return 'free';
}

/** 角色名去重：重名追加序号（保持 ≤20 字且不无限循环） */
function uniqueName(base: string, used: Set<string>): string {
  let name = base;
  let suffix = 2;
  while (used.has(name) && suffix < 100) {
    name = `${base.slice(0, 16)}-${suffix}`;
    suffix += 1;
  }
  used.add(name);
  return name;
}

/**
 * 状态定义归一化：最多 4 条，key 允许汉字，min<max，initial 夹紧在区间内。
 *
 * [2026-11-10] 修复「中文 key 被静默清空 → stateDefs 全空」：
 * 旧实现用 `/[^a-zA-Z0-9_-]/g` 清洗 key，而中文规则里的属性名（健康状态 / 家庭地位 /
 * 怀孕概率）**本来就是中文**，洗完变成空串后被 `if (!key …) continue;` 无声丢弃 ——
 * 结果 AI 明明给了状态，会话里的三个席位 stateDefs 全是 `[]`，法官的 effects 逐条被
 * `effectValidator` 丢弃，而任何日志里都看不到原因。
 *
 * 现在只剔除「空白 / 引号 / 路径分隔符 / 标点」等真正会破坏 key 的字符，保留汉字；
 * 每条被丢弃的定义都写 warn 日志（可追查），不再静默吞掉。
 */
/**
 * 合并「角色卡状态」与「AI 扩展状态」。
 *
 * 规则（2026-12-04 用户需求）：
 *  - 角色卡状态优先且完整保留（含 20 阶段），source='card'；
 *  - AI 只能追加不重复的跑团专属状态，单角色最多 3 个，source='ai'；
 *  - 全部默认 enabled=true，交给向导中的人工审核取消。
 */
export function mergeStateDefs(
  aiDefs: GroupChatGeneratedStateDef[],
  cardDefs: CharacterStateDef[] = [],
): GroupChatGeneratedStateDef[] {
  const result: GroupChatGeneratedStateDef[] = [];
  const used = new Set<string>();

  for (const def of cardDefs) {
    const key = String(def.key ?? '').trim();
    if (!key || used.has(key)) continue;
    used.add(key);
    result.push({
      key,
      label: String(def.label ?? key).trim() || key,
      initial: Number.isFinite(def.defaultValue) ? def.defaultValue : 50,
      min: Number.isFinite(def.min) ? (def.min as number) : -100,
      max: Number.isFinite(def.max) ? (def.max as number) : 100,
      stages: Array.isArray(def.stages) ? def.stages.map((stage) => ({ ...stage })) : undefined,
      // [2026-12-23] 角色卡状态的「增减条件」原样继承（提示词注入用）
      ...(typeof def.adjustRule === 'string' && def.adjustRule.trim() ? { adjustRule: def.adjustRule.trim() } : {}),
      // [2026-12-27] 阶段瓶颈 / 回落参数同样继承，避免群聊侧数值行为与角色卡不一致
      ...(typeof def.stageGate === 'number' && Number.isFinite(def.stageGate) ? { stageGate: def.stageGate } : {}),
      ...(typeof def.decayStep === 'number' && Number.isFinite(def.decayStep) ? { decayStep: def.decayStep } : {}),
      ...(typeof def.decayTarget === 'number' && Number.isFinite(def.decayTarget) ? { decayTarget: def.decayTarget } : {}),
      // [2026-12-24] 增减条件的条件变更原样继承
      ...(Array.isArray(def.adjustRuleVariants) && def.adjustRuleVariants.length > 0
        ? {
            adjustRuleVariants: def.adjustRuleVariants
              .map((v) => ({ condition: String(v?.condition ?? '').trim(), rule: String(v?.rule ?? '').trim() }))
              .filter((v) => v.condition && v.rule),
          }
        : {}),
      source: 'card',
      enabled: true,
    });
  }

  let extra = 0;
  for (const def of aiDefs) {
    if (extra >= MAX_AI_EXTRA_STATE_DEFS) break;
    if (!def.key || used.has(def.key)) continue;
    used.add(def.key);
    extra += 1;
    result.push({ ...def, source: 'ai', enabled: true });
  }

  return result;
}

/**
 * AI 输出状态归一化 + 与角色卡状态合并。
 * 保留既有校验（key 允许汉字、min<max、initial 夹紧），并剔除与卡片重复的 AI 状态。
 */
function normalizeStateDefs(
  raw: unknown,
  cardDefs: CharacterStateDef[] = [],
): GroupChatGeneratedRole['stateDefs'] {
  const parsed: GroupChatGeneratedStateDef[] = [];
  if (!Array.isArray(raw)) {
    return mergeStateDefs([], cardDefs);
  }
  const usedKeys = new Set<string>();

  for (const item of raw) {
    if (parsed.length >= MAX_STATE_DEFS) break;
    const record = asRecord(item);
    if (!record) {
      addLog('【AI 设定】状态定义被丢弃：条目不是对象', 'warn');
      continue;
    }

    const sourceKey = typeof record.key === 'string' ? record.key : String(record.key ?? '');
    const key = sourceKey.replace(STATE_KEY_INVALID_CHARS, '').slice(0, 40);
    const label = readText(record.label, 30, 'label');
    if (!key || !label) {
      addLog(
        `【AI 设定】状态定义被丢弃：key=${sourceKey || '(空)'}，label=${label || '(空)'}（key 或 label 为空）`,
        'warn',
      );
      continue;
    }
    if (usedKeys.has(key)) {
      addLog(`【AI 设定】状态定义被丢弃：key=${key} 重复`, 'warn');
      continue;
    }
    usedKeys.add(key);

    let min = readNumber(record.min, 0);
    let max = readNumber(record.max, 100);
    if (!(min < max)) {
      min = 0;
      max = 100;
    }
    const initial = clamp(readNumber(record.initial, 50), min, max);

    parsed.push({ key, label, initial, min, max });
  }

  return mergeStateDefs(parsed, cardDefs);
}

/** 角色归一化：无名角色丢弃；name / displayName 均 ≤20 字 */
function normalizeRole(
  raw: unknown,
  usedNames: Set<string>,
  cardStates: Record<string, CharacterStateDef[]>,
): GroupChatGeneratedRole | null {
  const record = asRecord(raw);
  if (!record) return null;

  const baseName = readText(record.name, LIMITS.roleName, 'roleName') || readText(record.displayName, LIMITS.roleName, 'roleName');
  if (!baseName) return null;

  const name = uniqueName(baseName, usedNames);
  const displayName = readText(record.displayName, LIMITS.roleName, 'roleName') || name;
  const cardDefs = cardStates[displayName] ?? cardStates[baseName] ?? cardStates[name] ?? [];

  return {
    name,
    displayName,
    personality: readText(record.personality, LIMITS.personality, 'personality'),
    description: readText(record.description, LIMITS.roleDescription, 'roleDescription'),
    scenario: readText(record.scenario, LIMITS.scene, 'scene'),
    firstMes: readText(record.firstMes, LIMITS.firstMes, 'firstMes'),
    systemPrompt: readText(record.systemPrompt, LIMITS.systemPrompt, 'systemPrompt'),
    tags: asStringArray(record.tags, 20),
    stateDefs: normalizeStateDefs(record.stateDefs, cardDefs),
  };
}

function createDefaultJudge(): GroupChatGeneratedRole {
  return {
    name: DEFAULT_JUDGE_NAME,
    displayName: DEFAULT_JUDGE_NAME,
    personality: '冷静严谨、公正克制，擅长营造悬念与压迫感',
    description: '本场游戏的守秘人（主持人），负责描述环境、扮演 NPC、裁定玩家行动的结果。',
    scenario: '',
    firstMes: '',
    systemPrompt:
      '你是本场游戏的主持人（守秘人）。你负责描述场景与环境、扮演所有 NPC、裁定角色行动的结果，' +
      '并依据规则公平推进剧情；不替玩家角色做决定，不泄露未公开的剧情信息。',
    tags: ['主持人'],
    stateDefs: [],
  };
}

/** 法官归一化：缺失 / 非法时给默认「守秘人」+ 通用主持规则 */
function normalizeJudge(raw: unknown): GroupChatGeneratedRole {
  const fallback = createDefaultJudge();
  const record = asRecord(raw);
  if (!record) return fallback;

  const name = readText(record.name, LIMITS.roleName, 'roleName') || fallback.name;
  return {
    name,
    displayName: readText(record.displayName, LIMITS.roleName, 'roleName') || name,
    personality: readText(record.personality, LIMITS.personality, 'personality') || fallback.personality,
    description: readText(record.description, LIMITS.roleDescription, 'roleDescription') || fallback.description,
    scenario: readText(record.scenario, LIMITS.scene, 'scene'),
    firstMes: readText(record.firstMes, LIMITS.firstMes, 'firstMes'),
    systemPrompt: readText(record.systemPrompt, LIMITS.systemPrompt, 'systemPrompt') || fallback.systemPrompt,
    tags: asStringArray(record.tags, 20),
    stateDefs: [],
  };
}

/** 大纲归一化：去除空节点（title 与 goal 均为空） */
function normalizeOutline(raw: unknown): GroupChatGeneratedOutlineNode[] {
  const record = asRecord(raw);
  const list = Array.isArray(raw)
    ? raw
    : record && Array.isArray(record.nodes)
      ? (record.nodes as unknown[])
      : [];

  const nodes: GroupChatGeneratedOutlineNode[] = [];
  for (const item of list) {
    const node = asRecord(item);
    if (!node) continue;
    const title = readText(node.title, LIMITS.outlineTitle, 'outlineTitle');
    const goal = readText(node.goal, LIMITS.outlineGoal, 'outlineGoal');
    if (!title && !goal) continue;
    nodes.push({
      title: title || `节点 ${nodes.length + 1}`,
      goal,
      keyEvents: asStringArray(node.keyEvents, LIMITS.keyEvent),
    });
  }
  return nodes;
}

/** 角色数下限兜底用（模型给出的有效角色不足 2 个时补位，避免会话无法开聊） */
function createFallbackRole(order: number, usedNames: Set<string>): GroupChatGeneratedRole {
  const name = uniqueName(`同行者${order + 1}`, usedNames);
  return {
    name,
    displayName: name,
    personality: '沉稳寡言，习惯先观察再行动',
    description: '与主角同行的伙伴，具体背景可在会话中逐步补充。',
    scenario: '',
    firstMes: '',
    systemPrompt: '',
    tags: [],
    stateDefs: [],
  };
}

/** 整体归一化：把模型输出转成结构完整、长度受控的设定 */
function normalizeSetup(
  parsed: Record<string, unknown>,
  request: GroupChatGenerateSetupRequest,
  description: string,
  reference?: SetupReferenceContext,
): GroupChatGeneratedSetup {
  const mode = normalizeMode(parsed.mode, description, request.modePreference);

  const requestedCount =
    typeof request.roleCount === 'number' && Number.isFinite(request.roleCount)
      ? clamp(Math.round(request.roleCount), MIN_ROLE_COUNT, MAX_ROLE_COUNT)
      : undefined;

  const usedNames = new Set<string>();
  const roles: GroupChatGeneratedRole[] = [];
  const cardStates = reference?.characterStates ?? {};
  if (Array.isArray(parsed.roles)) {
    for (const rawRole of parsed.roles) {
      const role = normalizeRole(rawRole, usedNames, cardStates);
      if (role) roles.push(role);
    }
  }

  // 上限：未指定 roleCount 时按 6 夹紧；指定时以指定值为目标
  const upperBound = requestedCount ?? MAX_ROLE_COUNT;
  if (roles.length > upperBound) roles.length = upperBound;
  // 下限：至少 2 个角色，否则群聊无法成立
  while (roles.length < MIN_ROLE_COUNT) {
    roles.push(createFallbackRole(roles.length, usedNames));
  }

  // [2026-12-04] 用户显式选择的角色卡必须出现在最终设定中（模型改名/漏角色时补位）
  const requiredNames = reference?.characterNames ?? [];
  if (requiredNames.length > 0) {
    const existing = new Set(roles.map((role) => role.displayName || role.name));
    for (const name of requiredNames) {
      if (existing.has(name)) continue;
      const unique = uniqueName(name, usedNames);
      roles.unshift({
        name: unique,
        displayName: name,
        personality: '',
        description: '来自所选参考角色卡（模型未在 roles 中给出，已自动补位；细节可在会话配置中补充）',
        scenario: '',
        firstMes: '',
        systemPrompt: '',
        tags: ['参考角色卡'],
        stateDefs: mergeStateDefs([], reference?.characterStates[name] ?? []),
      });
      existing.add(name);
    }
    const keepAtLeast = Math.max(upperBound, requiredNames.length);
    if (roles.length > keepAtLeast) roles.length = keepAtLeast;
  }

  const judge = normalizeJudge(parsed.judge);

  let outline = normalizeOutline(parsed.outline);
  if (mode === 'script' && outline.length === 0) {
    outline = SCRIPT_FALLBACK_OUTLINE.map((node) => ({ ...node, keyEvents: [...node.keyEvents] }));
  }

  const reasoning = readText(parsed.reasoning, LIMITS.reasoning, 'reasoning');

  return {
    title: readText(parsed.title, LIMITS.title, 'title') || '新的群聊设定',
    mode,
    scene: readText(parsed.scene, LIMITS.scene, 'scene'),
    globalGoal: readText(parsed.globalGoal, LIMITS.globalGoal, 'globalGoal'),
    globalRules: readText(parsed.globalRules, LIMITS.globalRules, 'globalRules'),
    boundaries: readText(parsed.boundaries, LIMITS.boundaries, 'boundaries'),
    judge,
    roles,
    outline,
    ...(reasoning ? { reasoning } : {}),
    // [2026-11-09] 保留用户原文：模型结构化时会概括改写，
    // 地点 / NPC / 剧情触发 / 结算表等细节容易丢，原文作为权威底稿一并带回。
    ...(description.trim() ? { sourceRules: description.trim() } : {}),
  };
}

/**
 * 构建设定生成提示词。
 * 导出以便单测锁定「参考角色卡 / 世界书 / 目标模式」是否真正进入提示词。
 */
export function buildSetupPrompt(
  request: GroupChatGenerateSetupRequest,
  description: string,
  reference?: SetupReferenceContext,
): string {
  const roleCount = clamp(
    Math.round(readNumber(request.roleCount, DEFAULT_ROLE_COUNT)),
    MIN_ROLE_COUNT,
    MAX_ROLE_COUNT
  );
  const userName = (request.userName || '').trim() || '用户';
  const requirement = (request.requirement || '').trim() || '（无）';
  const modePreference = request.modePreference ?? 'auto';
  const modeInstruction =
    modePreference === 'auto'
      ? '按下方规则判定'
      : `必须为 "${modePreference}"（忽略关键词判定）`;
  const referenceSection = reference?.text
    ? `
${reference.text}

【参考材料使用要求 - 必须遵守】
1. 参考角色卡中的人物必须作为 roles 出现，name 沿用卡片名称，保留其身份、性格、关系与能力，不得改名、替换或改写核心设定；
2. 若参考角色数量少于期望角色数，可以补充新角色，但不得挤掉或改写已给出的角色；
3. 世界书中的世界观、地点、组织、NPC、规则与数值以参考世界书为准，不得编造与之冲突的设定；
4. 参考材料只用于生成设定，不要在 roles / globalRules 中整段照抄原文；
5. 【状态属性】角色卡"已有状态"必须原样出现在该角色的 stateDefs 里（key / label / initial / min / max 照抄，不得改名、不得重复定义）；跑团模式下每个角色还可以追加 1-3 个跑团专属状态（如生命 / 理智 / 行动点），并标记在数组末尾。不需要输出 stages —— 阶段定义由系统从角色卡继承或自动生成。
`
    : '';

  return `请根据下面的用户描述与参考材料，生成一套完整的多角色群聊 / 跑团设定。

【用户描述】
${description || '（用户未填写文字描述，请根据参考角色卡与世界书自行设计一局可玩的设定）'}

【期望角色数】${roleCount}
【用户身份名】${userName}
【补充要求】${requirement}
【目标模式】${modeInstruction}
${referenceSection}
模式判定规则（必须遵守，按顺序判断）：
1. 描述中包含「回合、裁定、主持人、调查、检定、跑团」等词 → mode 必须为 "trpg"；
2. 描述中包含「章节、剧情推进、多幕、剧本」等词 → mode 必须为 "script"；
3. 其余情况 → mode 必须为 "free"；
4. 若【目标模式】已指定，则以【目标模式】为准，忽略上述关键词判定。
- trpg：必须给出 judge（主持人）的完整设定；
- script：必须给出 3-5 个按顺序推进的 outline 节点；
- free：judge 可给一个通用主持人占位（不算正式席位），outline 可为空数组。

字段要求：
- name：角色标识，≤20 字，所有角色不得重名；displayName：展示名；
- personality：性格与说话风格；description：背景与能力；
- scenario：该角色在本场景中的处境；firstMes：角色开场白；
- systemPrompt：该角色的扮演规则；tags：2-4 个标签；
- stateDefs：0-4 个数值状态（如生命 / 理智 / 好感），key 只用字母、数字、下划线或连字符，
  initial 必须落在 [min, max] 内；
- scene / globalGoal / globalRules / boundaries：场景、全局目标、全局规则、剧情边界。

【最重要：必须保留用户设定的全部可玩内容】
用户给的设定是**游戏设计文档**，不是小说梗概。你负责把它整理成结构化字段，
但**不得删减、概括、合并或用「等等 / 其余略」跳过任何具体内容**。
下列内容必须**原样保留**（数字、价格、初始值、上限、触发天数一律照抄，不得改写或四舍五入）：
- 所有**地点 / 设施**及其可用行为与价格；
- 所有 **NPC** 的名字、身份、关系、以及对玩家的作用；
- 所有**剧情触发点**（第几天、什么条件、触发什么）；
- 所有**结束条件 / 结局规则 / 提前达成条件**；
- 所有**禁止事项**与**惩罚数值**；
- 所有**经济数值**（收入、开销、罚款、售价、概率）；
- 所有**属性**的名称、初始值、上限、增减规则；
- 结算表/每轮回显需要输出的**全部字段**。
字段长度允许写到上限（scene / globalGoal 上限 1200 字，globalRules 上限 4000 字，
boundaries 上限 2000 字），**宁可写满也不要省略**。
若某字段容量确实不够，优先把细节放进 globalRules，绝不允许丢弃。

严格要求：只输出一个 JSON 对象，不要任何解释文字或 Markdown 围栏，格式：
{"title":"...","mode":"trpg|script|free","scene":"...","globalGoal":"...","globalRules":"...","boundaries":"...","judge":{"name":"...","displayName":"...","personality":"...","description":"...","systemPrompt":"..."},"roles":[{"name":"...","displayName":"...","personality":"...","description":"...","scenario":"...","firstMes":"...","systemPrompt":"...","tags":["..."],"stateDefs":[{"key":"hp","label":"生命","initial":100,"min":0,"max":100}]}],"outline":[{"title":"...","goal":"...","keyEvents":["..."]}],"reasoning":"为什么选这个模式"}`;
}

/**
 * [2026-11-10] 跑团设定「没有任何数值状态」时的显式告警。
 *
 * 跑团的状态结算完全依赖角色 `stateDefs`：一个 key 都没有时，
 * 法官的 `effects` 会被 `effectValidator` 逐条丢弃（白名单为空），
 * 结算表照写、状态却永远不落地 —— 用户看不出原因。
 * UI 侧的可见提示见 `GroupChatNewSessionWizard`（TODO：等产品定文案）。
 */
function warnOnMissingStateDefs(setup: GroupChatGeneratedSetup): void {
  if (setup.mode !== 'trpg') return;
  const roles = Array.isArray(setup.roles) ? setup.roles : [];
  if (roles.length === 0) return;

  const emptyRoles = roles.filter((role) => (role.stateDefs ?? []).length === 0);
  if (emptyRoles.length === 0) return;

  if (emptyRoles.length === roles.length) {
    addLog(
      '【AI 设定】警告：本局为跑团模式，但没有任何角色生成数值状态 —— ' +
        '法官的状态结算（effects）将全部被丢弃（可结算 key 白名单为空）。' +
        '请重新生成，或在会话配置中补充状态定义。',
      'warn',
    );
    return;
  }

  addLog(
    `【AI 设定】警告：${emptyRoles.map((role) => role.displayName || role.name).join('、')} ` +
      '没有生成数值状态，其 effects 将被丢弃。',
    'warn',
  );
}

/** 用户只选了角色卡/世界书、没写描述时，用一份简短说明参与模式判定与兜底 */
function buildReferenceOnlyDescription(reference: SetupReferenceContext): string {
  const parts: string[] = [];
  if (reference.characterNames.length > 0) parts.push(`角色：${reference.characterNames.join('、')}`);
  if (reference.worldBookNames.length > 0) parts.push(`世界书：${reference.worldBookNames.join('、')}`);
  return `根据所选参考材料设计一局可玩的群聊或跑团设定。${parts.join('；')}`;
}

export class GroupChatSetupGeneratorService {
  async generateSetup(request: GroupChatGenerateSetupRequest): Promise<GroupChatGenerateSetupResult> {
    let reference: SetupReferenceContext | undefined;
    try {
      const rawDescription = (request?.description || '').trim();
      reference = await collectSetupReferenceContext(request ?? ({} as GroupChatGenerateSetupRequest));
      if (reference.warnings.length > 0) {
        addLog(`【AI 设定】参考材料部分不可用：${reference.warnings.join('；')}`, 'warn');
      }
      if (!rawDescription && !reference.text) {
        return { success: false, error: '请先输入设定描述，或至少选择一个角色卡 / 世界书' };
      }
      // 只选材料不写描述时，用材料名称生成一份最小描述（供模式判定与兜底使用）
      const description = rawDescription || buildReferenceOnlyDescription(reference);

      const config = await aiService.getConfig();
      const engineConfig = await aiService.getEngineConfig();

      // [2026-11-09] 重试一次：本地模型偶发输出非法 JSON（实测出现过
      // `Expected double-quoted property name`），单次失败就判死会让用户白等。
      let raw = '';
      let parsed: Record<string, unknown> | null = null;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const messages: ChatMessage[] = [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: buildSetupPrompt(request, description, reference) },
        ];
        raw = await aiService.callChatAPI(messages, {
          model: config.model,
          temperature: 0.7,
          // [2026-11-10] 设定生成的 JSON 很长（实测 1603 字设定 ≈ 3400 token，1.8 token/原文字），
          // 用户把引擎 maxTokens 调小会让整份 JSON 在 roles 段被截断（finish=length）→ 解析失败。
          // 这里给一个下限兜底：至少 6000，宁可贵一点也不能整份作废。
          maxTokens: Math.max(
            engineConfig.maxTokens ?? DEFAULT_ENGINE_PARAMS.maxTokens,
            MIN_SETUP_MAX_TOKENS,
          ),
          timeoutMs: SETUP_TIMEOUT_MS,
        });
        parsed = asRecord(extractJson(raw));
        if (parsed) break;
        addLog(`【AI 设定】第 ${attempt} 次输出无法解析为 JSON，${attempt < 2 ? '重试中' : '改用兜底设定'}`, 'warn');
      }

      if (!parsed) {
        // [2026-11-09] 兜底：模型彻底不给合法 JSON 时，仍用**用户原文**构造一份可用设定。
        // 原文包含全部玩法细节（地点 / NPC / 触发 / 结算表），比「生成失败、什么都没得到」有价值得多。
        const fallback = buildFallbackSetup(description, request, reference);
        addLog('【AI 设定】已使用用户原文/参考材料作为兜底设定');
        warnOnMissingStateDefs(fallback);
        return { success: true, setup: fallback };
      }

      const setup = normalizeSetup(parsed, request, description, reference);
      addLog(`【AI 设定】生成完成：模式=${setup.mode}，角色 ${setup.roles.length} 名，大纲 ${setup.outline.length} 节`);
      warnOnMissingStateDefs(setup);
      return { success: true, setup };
    } catch (error) {
      addLog(`【AI 设定】生成失败：${error instanceof Error ? error.message : String(error)}`, 'error');
      // [2026-11-09] 调用异常同样兜底：绝不把「服务出错」变成「用户设定白写」
      try {
        const description = (request?.description || '').trim()
          || (reference ? buildReferenceOnlyDescription(reference) : '');
        if (description) {
          const fallback = buildFallbackSetup(description, request, reference);
          warnOnMissingStateDefs(fallback);
          return { success: true, setup: fallback };
        }
      } catch {
        /* 兜底失败则走原始错误 */
      }
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}

/**
 * [2026-11-09] 兜底设定：不依赖模型，直接用用户原文生成可用会话。
 *
 * 生成的 `globalRules` 就是用户原文（不再压缩），`sourceRules` 同样保存原文，
 * 创建会话时会并进 `trpg.scenarioRules`——细节 100% 保留。
 */
function buildFallbackSetup(
  description: string,
  request: GroupChatGenerateSetupRequest,
  reference?: SetupReferenceContext,
): GroupChatGeneratedSetup {
  const mode = normalizeMode(undefined, description, request.modePreference);
  const roleCount = clamp(
    Math.round(readNumber(request.roleCount, 2)),
    MIN_ROLE_COUNT,
    MAX_ROLE_COUNT,
  );
  const usedNames = new Set<string>();
  const roles: GroupChatGeneratedRole[] = [];
  // [2026-12-04] 优先使用参考角色卡的名称占位，保证「选了卡但模型失败」时角色仍是用户选的
  const presetNames = reference?.characterNames ?? [];
  while (roles.length < roleCount) {
    const presetName = presetNames[roles.length];
    if (presetName) {
      const name = uniqueName(presetName, usedNames);
      roles.push({
        name,
        displayName: presetName,
        personality: '',
        description: '来自所选参考角色卡（模型生成失败时的兜底席位，可在会话配置中补充细节）',
        scenario: '',
        firstMes: '',
        systemPrompt: '',
        tags: ['参考角色卡'],
        stateDefs: mergeStateDefs([], reference?.characterStates[presetName] ?? []),
      });
      continue;
    }
    roles.push(createFallbackRole(roles.length, usedNames));
  }

  const referenceText = reference?.text ?? '';
  const combinedSource = [description, referenceText].filter(Boolean).join('\n\n');

  return {
    title: readText(description.split('\n')[0], LIMITS.title, 'title') || '新的群聊设定',
    mode,
    scene: readText(description || referenceText, LIMITS.scene, 'scene'),
    globalGoal: '',
    // 原文 + 参考材料直接作为全局规则，不做任何改写
    globalRules: readText(combinedSource, LIMITS.globalRules, 'globalRules'),
    boundaries: '',
    judge: normalizeJudge(undefined),
    roles,
    outline: [],
    sourceRules: combinedSource,
  };
}

export const groupChatSetupGeneratorService = new GroupChatSetupGeneratorService();
