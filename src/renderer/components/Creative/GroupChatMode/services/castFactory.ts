import {
  GROUP_CHAT_ROLE_COLORS,
  createDefaultGroupChatConfig,
  createDefaultGroupChatMemory,
  createDefaultGroupChatOutline,
  createDefaultGroupChatRuntime,
  findJudgeRole,
  GROUP_CHAT_SCHEMA_VERSION,
  TRPG_DEFAULT_JUDGE_NAME,
  TRPG_JUDGE_ROLE_ID,
  type GroupChatGeneratedRole,
  type GroupChatGeneratedSetup,
  type GroupChatRole,
  type GroupChatSession,
} from '../../../../../shared/types/groupChat.types';
import type { CharacterStateDef, StageDef } from '../../../../../shared/characterState/types';
import { loadCharacterAvatar } from '../../../../../shared/utils/avatarLoader';
import type { TrpgRuleField } from '../../ChatModeCore/domain/ruleFields';

/**
 * 角色卡 → 群聊席位工厂。
 * Spec: add-group-chat-mode / Task 4.2
 */

export interface NewGroupChatSessionInput {
  title: string;
  scene: string;
  globalGoal: string;
  userName: string;
  characterPaths: string[];
}

function normalizeMesExample(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.filter(Boolean).join('\n');
  if (typeof value === 'string') return value;
  return undefined;
}

export async function buildGroupChatRole(
  characterPath: string,
  order: number
): Promise<GroupChatRole> {
  const card = (await window.electronAPI.character.read(characterPath)) || {};
  const [avatarDataUrl, stateDefs] = await Promise.all([
    loadCharacterAvatar(characterPath).catch(() => null),
    window.electronAPI.character.getCharacterState(characterPath).catch(() => []),
  ]);

  const name = card.name || characterPath.replace(/\\/g, '/').split('/').pop()?.replace(/\.png$/i, '') || '未命名角色';

  return {
    id: `role-${Date.now()}-${order}`,
    characterCardId: characterPath,
    characterCardName: name,
    characterCardContent: card.description || '',
    personality: card.personality || '',
    scenario: card.scenario || '',
    first_mes: card.first_mes || '',
    mes_example: normalizeMesExample(card.mes_example),
    system_prompt: card.system_prompt || '',
    creator_notes: card.creator_notes || card.creatorcomment || '',
    tags: Array.isArray(card.tags) ? card.tags : [],
    avatarDataUrl: avatarDataUrl || undefined,
    displayName: card.nickname || name,
    color: GROUP_CHAT_ROLE_COLORS[order % GROUP_CHAT_ROLE_COLORS.length],
    enabled: true,
    order,
    params: {
      temperature: 0.85,
      max_tokens: 900,
      responseHintChars: 300,
    },
    stateDefs: Array.isArray(stateDefs) ? stateDefs : [],
    memory: {
      enabled: false,
      autoOrganize: false,
      organizeMode: 'sync',
    },
    knowledgeBaseIds: [],
  };
}

/**
 * 确保会话中存在法官席位（纯函数，不改动入参）。
 *
 * - 已有法官席位（config.trpg.judgeRoleId 或 kind='judge'）→ 复用并回填 judgeRoleId；
 * - 否则追加固定 id 的法官席位（order=-1，排在最前）。
 */
export function ensureTrpgJudge(
  session: GroupChatSession,
  displayName: string = TRPG_DEFAULT_JUDGE_NAME
): GroupChatSession {
  const existing = findJudgeRole(session);
  if (existing) {
    return {
      ...session,
      config: {
        ...session.config,
        trpg: {
          ...session.config.trpg,
          judgeRoleId: existing.id,
          judgeName: existing.displayName || displayName,
        },
      },
    };
  }

  const name = displayName.trim() || TRPG_DEFAULT_JUDGE_NAME;
  const judge: GroupChatRole = {
    id: TRPG_JUDGE_ROLE_ID,
    characterCardId: '',
    characterCardName: name,
    displayName: name,
    color: '#f59e0b',
    enabled: true,
    order: -1,
    params: {},
    stateDefs: [],
    memory: createDefaultGroupChatMemory(),
    knowledgeBaseIds: [],
    kind: 'judge',
  };

  return {
    ...session,
    cast: [...session.cast, judge],
    config: {
      ...session.config,
      trpg: {
        ...session.config.trpg,
        judgeRoleId: judge.id,
        judgeName: name,
      },
    },
  };
}

export async function createGroupChatSession(
  input: NewGroupChatSessionInput
): Promise<GroupChatSession> {
  if (input.characterPaths.length < 2) {
    throw new Error('群聊至少需要 2 个角色');
  }

  const cast = await Promise.all(
    input.characterPaths.map((path, index) => buildGroupChatRole(path, index))
  );
  const config = createDefaultGroupChatConfig();
  config.userName = input.userName.trim() || 'User';
  config.rules.scene = input.scene.trim();
  config.rules.globalGoal = input.globalGoal.trim();

  const now = Date.now();
  return {
    schemaVersion: GROUP_CHAT_SCHEMA_VERSION,
    id: `gc-${now}-${Math.random().toString(36).slice(2, 8)}`,
    title: input.title.trim() || `${cast.map((role) => role.displayName).join(' × ')} 的群聊`,
    createdAt: now,
    updatedAt: now,
    cast,
    config,
    messages: [],
    outline: createDefaultGroupChatOutline(),
    runtime: createDefaultGroupChatRuntime(),
  };
}

// ==================== AI 生成设定 → 会话（席位不落角色卡库） ====================

export interface NewGeneratedSessionInput {
  setup: GroupChatGeneratedSetup;
  userName?: string;
}

/** AI 只给 key/label/数值区间，这里补齐 CharacterStateDef 必需的 20 阶段定义 */
function buildGeneratedStages(label: string, min: number, max: number): StageDef[] {
  const width = (max - min) / 20;
  return Array.from({ length: 20 }, (_, index) => {
    const anchorValue = Math.round(min + index * width);
    return {
      index: index + 1,
      anchorValue,
      name: `${label}阶段${index + 1}`,
      behavior: `当前${label}处于第 ${index + 1}/20 阶段（数值约 ${anchorValue}），按该水平自然表现。`,
    };
  });
}

function buildGeneratedStateDefs(role: GroupChatGeneratedRole): CharacterStateDef[] {
  return role.stateDefs
    // 人工审核：取消勾选的状态在创建会话时剔除
    .filter((def) => def.enabled !== false)
    .map((def) => {
      const min = typeof def.min === 'number' ? def.min : 0;
      const max = typeof def.max === 'number' ? def.max : 100;
      const rawInitial = typeof def.initial === 'number' ? def.initial : 50;
      const defaultValue = Math.min(max, Math.max(min, rawInitial));
      // [2026-12-04] 角色卡继承的完整 20 阶段原样保留；AI 扩展状态没有 stages 时生成通用阶段
      const stages = Array.isArray(def.stages) && def.stages.length === 20
        ? def.stages.map((stage) => ({ ...stage }))
        : buildGeneratedStages(def.label, min, max);
      return {
        key: def.key,
        label: def.label,
        defaultValue,
        isBuiltin: false,
        min,
        max,
        stages,
        // [2026-12-23] 角色卡状态配置的「增减条件」带入席位状态定义，供对话提示词注入
        ...(typeof def.adjustRule === 'string' && def.adjustRule.trim() ? { adjustRule: def.adjustRule.trim() } : {}),
        // [2026-12-27] 阶段瓶颈 / 回落参数一并继承，保证群聊与角色卡数值行为一致
        ...(typeof def.stageGate === 'number' && Number.isFinite(def.stageGate) ? { stageGate: def.stageGate } : {}),
        ...(typeof def.decayStep === 'number' && Number.isFinite(def.decayStep) ? { decayStep: def.decayStep } : {}),
        ...(typeof def.decayTarget === 'number' && Number.isFinite(def.decayTarget) ? { decayTarget: def.decayTarget } : {}),
        // [2026-12-24] 增减条件的条件变更原样带入
        ...(Array.isArray(def.adjustRuleVariants) && def.adjustRuleVariants.length > 0
          ? {
              adjustRuleVariants: def.adjustRuleVariants
                .map((v) => ({ condition: String(v?.condition ?? '').trim(), rule: String(v?.rule ?? '').trim() }))
                .filter((v) => v.condition && v.rule),
            }
          : {}),
      };
    });
}

function buildGeneratedRole(role: GroupChatGeneratedRole, order: number): GroupChatRole {
  return {
    id: `role-${Date.now()}-${order}`,
    characterCardId: '',
    characterCardName: role.name,
    displayName: role.displayName || role.name,
    characterCardContent: role.description,
    personality: role.personality,
    scenario: role.scenario,
    first_mes: role.firstMes,
    system_prompt: role.systemPrompt,
    tags: role.tags,
    color: GROUP_CHAT_ROLE_COLORS[order % GROUP_CHAT_ROLE_COLORS.length],
    enabled: true,
    order,
    params: {
      temperature: 0.85,
      max_tokens: 900,
      responseHintChars: 300,
    },
    stateDefs: buildGeneratedStateDefs(role),
    memory: createDefaultGroupChatMemory(),
    knowledgeBaseIds: [],
    avatarDataUrl: undefined,
  };
}

function buildGeneratedJudge(judge: GroupChatGeneratedRole): GroupChatRole {
  return {
    id: TRPG_JUDGE_ROLE_ID,
    kind: 'judge',
    characterCardId: '',
    characterCardName: judge.name,
    displayName: judge.displayName || judge.name,
    characterCardContent: judge.description,
    personality: judge.personality,
    scenario: judge.scenario,
    first_mes: judge.firstMes,
    system_prompt: judge.systemPrompt,
    tags: judge.tags,
    color: '#f59e0b',
    enabled: true,
    order: -1,
    params: {
      temperature: 0.85,
      max_tokens: 900,
      responseHintChars: 300,
    },
    stateDefs: [],
    memory: createDefaultGroupChatMemory(),
    knowledgeBaseIds: [],
    avatarDataUrl: undefined,
  };
}

/**
 * 由 AI 生成的设定直接组装会话（角色先作为会话内席位，一键存卡由 UI 另行提供）。
 *
 * - trpg：附法官席位（order=-1）并启用 config.trpg；
 * - script：把生成的大纲写入 session.outline 且 enabled=true，首节点 active；
 * - free：大纲保持默认（enabled=false）。
 * schemaVersion 保持 v2，打开会话时由既有迁移转为 v3。
 */
/**
 * [2026-11-09] 把新建向导里的场景 / 目标 / 规则 / 边界拼成跑团规则全文。
 *
 * 顺序刻意固定：用户原文 → 场景 → 目标 → 规则 → 边界 → 结算表要求。
 * 用户原文放最前，保证「模型概括后丢掉的细节」仍有一条权威底稿兜底。
 */
/** `composeTrpgScenarioRules` 的产物：规则全文 + 已并入的字段台账。 */
export interface ComposedTrpgRules {
  /** 逐字拼好的规则全文（写入 `trpg.scenarioRules`） */
  text: string;
  /**
   * [2026-11-10] 真正并进 `text` 的全局设定字段名（写入 `trpg.scenarioRuleFields`）。
   *
   * 下游据此**不重复注入**同一段文本；不确定（老会话没有台账 / 规则全文被改写）时
   * 一律照旧注入，绝不因为「以为已覆盖」而丢规则。
   */
  mergedFields: TrpgRuleField[];
}

export function composeTrpgScenarioRules(setup: {
  scene?: string;
  globalGoal?: string;
  globalRules?: string;
  boundaries?: string;
  sourceRules?: string;
}): ComposedTrpgRules {
  const sections: string[] = [];
  const mergedFields: TrpgRuleField[] = [];
  const push = (title: string, body?: string, field?: TrpgRuleField): void => {
    const text = (body ?? '').trim();
    if (!text) return;
    sections.push(`【${title}】\n${text}`);
    if (field) mergedFields.push(field);
  };

  push('用户原始设定（权威底稿，细节以此为准）', setup.sourceRules);
  push('场景', setup.scene, 'scene');
  push('全局目标', setup.globalGoal, 'globalGoal');
  push('游戏规则', setup.globalRules, 'globalRules');
  push('剧情边界与禁止事项', setup.boundaries, 'boundaries');

  return { text: sections.join('\n\n'), mergedFields };
}

export async function createGeneratedGroupChatSession(
  input: NewGeneratedSessionInput
): Promise<GroupChatSession> {
  const { setup } = input;
  const cast: GroupChatRole[] = [];
  if (setup.mode === 'trpg') cast.push(buildGeneratedJudge(setup.judge));
  setup.roles.forEach((role, index) => {
    cast.push(buildGeneratedRole(role, index));
  });

  const config = createDefaultGroupChatConfig();
  config.userName = (input.userName || '').trim() || 'User';
  config.rules.scene = setup.scene;
  config.rules.globalGoal = setup.globalGoal;
  config.rules.globalRules = setup.globalRules;
  config.rules.boundaries = setup.boundaries;

  let outline = createDefaultGroupChatOutline();
  if (setup.mode === 'trpg') {
    // [2026-11-10] 一次装配同时拿到「规则全文」与「已并入字段台账」
    const composedRules = composeTrpgScenarioRules(setup);
    config.trpg = {
      ...config.trpg,
      enabled: true,
      judgeRoleId: TRPG_JUDGE_ROLE_ID,
      judgeName: setup.judge.displayName || setup.judge.name || TRPG_DEFAULT_JUDGE_NAME,
      // [2026-11-09] 关键修复：跑团规则必须落到 `trpg.scenarioRules`。
      //
      // 此前场景/目标/规则/边界只写进 `config.rules`，而跑团执行器读的是
      // `config.trpg.scenarioRules`——两者之间**没有任何同步**，
      // 结果用户输入（含地点、NPC、剧情触发、结局条件）全部进不了法官与角色提示词，
      // 跑团退化成「按角色卡自由发挥」。这里把向导内容按固定结构拼成规则全文，
      // 并保留用户原文（setup.sourceRules）作为权威底稿置于最前。
      scenarioRules: composedRules.text,
      // [2026-11-10] 合并台账：下游据此跳过重复注入（缺失则照旧注入）
      scenarioRuleFields: composedRules.mergedFields,
    };
  } else if (setup.mode === 'script') {
    const now = Date.now();
    outline = {
      ...createDefaultGroupChatOutline(),
      enabled: true,
      nodes: setup.outline.map((node, index) => ({
        id: `node-${now}-${index}`,
        title: node.title,
        goal: node.goal,
        keyEvents: node.keyEvents,
        branchOptions: [],
        preferredSpeakerIds: [],
        status: index === 0 ? 'active' : 'pending',
      })),
    };
  }

  const now = Date.now();
  return {
    schemaVersion: GROUP_CHAT_SCHEMA_VERSION,
    id: `gc-${now}-${Math.random().toString(36).slice(2, 8)}`,
    title: setup.title.trim() || '新的群聊',
    createdAt: now,
    updatedAt: now,
    cast,
    config,
    messages: [],
    outline,
    runtime: createDefaultGroupChatRuntime(),
  };
}
