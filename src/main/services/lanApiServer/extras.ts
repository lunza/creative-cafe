/**
 * LAN 对话扩展能力（移动端对齐桌面端对话模式）[2026-12-19 v2.6.0]
 *
 * 提供：
 *  - 角色状态快照 / 手动调整 / 重置（对齐桌面端 StatePanel）
 *  - AI 代写用户回复（对齐桌面端「AI回复」按钮，支持第一/二/三人称）
 *  - 润色输入（对齐桌面端「润色输入」，支持第一/二/三人称）
 *  - 导出对话（Markdown / JSON）
 *
 * 提示词直接复用桌面端纯函数模块（userReplyPrompts），AI 调用复用 firstRound.ts 的
 * 引擎配置与一次性请求实现（callEngineOnce），保证与 PC 行为一致。
 */

import path from 'path';
import { characterService } from '../characterService';
import { getActiveTestChat } from './activeSessionChat';
import { getCharacterStateService } from '../characterStateService';
import { AFFINITY_STATE_DEF } from '../../../shared/characterState/presets';
import type { CharacterStateDef, RuntimeState, StageDef } from '../../../shared/characterState/types';
import { getScale, clampStateValue, stageOf } from '../../../shared/characterState/stageCalc';
import {
  buildUserReplySystemPrompt,
  buildPolishInputSystemPrompt,
} from '../../../renderer/components/Character/CharacterDialogueChat/userReplyPrompts';
import { stripThinkingTags } from '../../../renderer/components/Character/CharacterDialogueChat/utils/messageProcessor';
import type { CharacterInfoForPrompt } from '../../../renderer/components/Character/CharacterDialogueChat/promptTypes';
import type {
  UserPersona,
  ChatMessage,
} from '../../../renderer/components/Character/CharacterDialogueChat/CharacterDialogueChat.types';
import { getDialogueSessionService } from '../dialogueSessionService';
import { sessionConfigStore } from './sessionConfigStore';
import { findPersonaById } from './personas';
import { pickActiveEngine, callEngineOnce } from './firstRound';
import { getStorageService } from '../storageService';

// ==================== [2026-12-19 v2.8.0] AI 引擎切换（只读列表 + 切换已有引擎，禁止增删改） ====================

export interface AIEngineSummary {
  id: string;
  name: string;
  modelName: string;
  provider?: string;
  isActive: boolean;
}

function summarizeEngines(): { activeEngineId: string | null; engines: AIEngineSummary[] } {
  const settings: any = getStorageService().getSettings() || {};
  const rawEngines: any[] = Array.isArray(settings.aiEngines) ? settings.aiEngines : [];
  const engines: AIEngineSummary[] = rawEngines
    .filter((e: any) => e && typeof e.id === 'string' && e.id)
    .map((e: any) => {
      const id = String(e.id);
      return {
        id,
        name: String(e.name || e.model_name || id),
        modelName: String(e.model_name || ''),
        ...(e.provider ? { provider: String(e.provider) } : {}),
        isActive: false,
      };
    });
  const explicitId = typeof settings.activeEngineId === 'string' ? settings.activeEngineId : '';
  let activeEngineId: string | null = null;
  if (explicitId && engines.some(e => e.id === explicitId)) {
    activeEngineId = explicitId;
  } else if (engines.length > 0) {
    // 与 pickActiveEngine / PC 端逻辑一致：未设置或找不到时回退第一个引擎
    activeEngineId = engines[0].id;
  }
  for (const e of engines) {
    e.isActive = e.id === activeEngineId;
  }
  return { activeEngineId, engines };
}

/** 获取已有 AI 引擎列表（只读，绝不返回 api_key 等凭据） */
export function listAIEngines(): { activeEngineId: string | null; engines: AIEngineSummary[] } {
  return summarizeEngines();
}

/**
 * 切换当前激活引擎：只能选择已存在引擎的 id，仅更新 settings.activeEngineId。
 * 不修改任何引擎字段、不新增、不删除。引擎不存在时返回 { ok: false }。
 */
export async function setActiveAIEngine(
  engineId: string
): Promise<{ ok: true; activeEngineId: string | null; engines: AIEngineSummary[] } | { ok: false; message: string }> {
  const id = String(engineId || '').trim();
  if (!id) return { ok: false, message: '缺少引擎 id' };
  const storage = getStorageService();
  const settings: any = storage.getSettings() || {};
  const rawEngines: any[] = Array.isArray(settings.aiEngines) ? settings.aiEngines : [];
  if (!rawEngines.some((e: any) => e && String(e.id) === id)) {
    return { ok: false, message: '引擎不存在（只能切换已配置的引擎）' };
  }
  await storage.setSettingsAsync({ ...settings, activeEngineId: id });
  return { ok: true, ...summarizeEngines() };
}

export type PersonPerspective = 'first' | 'second' | 'third';

function toText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).join('\n\n').trim();
  }
  return '';
}

function normalizePerson(value: unknown): PersonPerspective {
  return value === 'second' || value === 'third' ? value : 'first';
}

async function loadCardIdentity(filePath: string): Promise<{ d: Record<string, any>; charName: string; chatId: string }> {
  const card = await characterService.readCharacter(filePath);
  if (!card || !card.data) throw new Error('角色卡读取失败');
  const d = card.data as Record<string, any>;
  const charName = String(d.name || path.basename(filePath, path.extname(filePath)));
  // [2026-12-27] 多会话：跟随当前活动会话（与桌面端同一份会话索引）
  const chatId = await getDialogueSessionService().getActiveChatId(filePath, charName);
  return { d, charName, chatId };
}

/** 读取角色状态定义（无自定义时回退内置好感度态，与对话/首轮一致） */
async function resolveStateDefs(filePath: string): Promise<CharacterStateDef[]> {
  try {
    const defs = await characterService.getCharacterState(filePath);
    if (Array.isArray(defs) && defs.length > 0) return defs;
  } catch {
    /* 回退内置 */
  }
  return [AFFINITY_STATE_DEF];
}

// ==================== 角色状态 ====================

export interface StateStageView {
  index: number;
  anchorValue: number;
  name: string;
}

export interface StateDefView {
  key: string;
  label: string;
  defaultValue: number;
  min: number;
  max: number;
  stages: StateStageView[];
}

export interface StateSnapshot {
  defs: StateDefView[];
  runtime: RuntimeState;
  /** 当前值所处阶段的名称/行为描述（按 key） */
  stages: Record<string, { name: string; behavior: string } | null>;
}

function toStageViews(stages: StageDef[]): StateStageView[] {
  return (stages || []).map(s => ({ index: s.index, anchorValue: s.anchorValue, name: s.name }));
}

export async function getStateSnapshot(filePath: string): Promise<StateSnapshot> {
  const { chatId } = await loadCardIdentity(filePath);
  const fullDefs = await resolveStateDefs(filePath);
  const runtime = await getCharacterStateService().load(chatId, fullDefs);
  const defs: StateDefView[] = fullDefs.map(def => {
    const scale = getScale(def);
    return {
      key: def.key,
      label: def.label || def.key,
      defaultValue: def.defaultValue,
      min: scale.min,
      max: scale.max,
      stages: toStageViews(def.stages),
    };
  });
  const stages: StateSnapshot['stages'] = {};
  for (const def of fullDefs) {
    const value = runtime.values[def.key] ?? def.defaultValue;
    const st = stageOf(value, def.stages, getScale(def));
    stages[def.key] = st ? { name: st.name, behavior: st.behavior } : null;
  }
  return { defs, runtime, stages };
}

export async function applyManualState(filePath: string, rawValues: unknown): Promise<StateSnapshot> {
  const { chatId } = await loadCardIdentity(filePath);
  const defs = await resolveStateDefs(filePath);
  const current = await getCharacterStateService().load(chatId, defs);
  const patch = rawValues && typeof rawValues === 'object' && !Array.isArray(rawValues)
    ? (rawValues as Record<string, unknown>)
    : {};
  const nextValues: Record<string, number> = { ...current.values };
  for (const def of defs) {
    if (!(def.key in patch)) continue;
    const num = Number(patch[def.key]);
    if (!Number.isFinite(num)) continue;
    nextValues[def.key] = clampStateValue(num, getScale(def));
  }
  await getCharacterStateService().save(
    { ...current, chatId, values: nextValues, updatedAt: Date.now() },
    'manual'
  );
  return getStateSnapshot(filePath);
}

export async function resetState(filePath: string): Promise<StateSnapshot> {
  const { chatId } = await loadCardIdentity(filePath);
  const defs = await resolveStateDefs(filePath);
  await getCharacterStateService().reset(chatId, defs);
  return getStateSnapshot(filePath);
}

// ==================== AI 代写 / 润色 ====================

function cleanAiOutput(raw: string): string {
  let text = stripThinkingTags(String(raw || '')).trim();
  // 去掉整体包裹的中英文引号（模型常把生成回复包成一句话）
  text = text.replace(/^["“「『]([\s\S]*)["”」』]$/, '$1').trim();
  return text;
}

async function loadPromptContext(
  filePath: string
): Promise<{ charInfo: CharacterInfoForPrompt; persona: UserPersona; history: ChatMessage[]; charName: string }> {
  const { d, charName } = await loadCardIdentity(filePath);
  const cfg = await sessionConfigStore.load(filePath);
  const record = await findPersonaById(cfg.selectedPersonaId || null);
  const persona: UserPersona | null = record?.persona
    || (record ? {
      id: record.id,
      name: record.name,
      description: record.description,
      avatarPath: record.avatarPath || '',
      createdAt: 0,
      updatedAt: 0,
      isGeneric: record.isGeneric,
      isSystem: record.isSystem,
    } : null);
  if (!persona || !persona.name || !persona.name.trim()) {
    throw new Error('尚未选择用户人设，请先在首轮人设弹窗中选择');
  }
  const saved = await getActiveTestChat(filePath);
  const rawMessages: any[] = Array.isArray(saved?.messages) ? saved!.messages : [];
  const history: ChatMessage[] = rawMessages
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map(m => ({
      id: String(m.id || ''),
      role: m.role,
      content: String(m.content),
      timestamp: Number(m.timestamp) || 0,
    }));
  const charInfo: CharacterInfoForPrompt = {
    characterCardName: charName,
    personality: toText(d.personality),
    characterCardContent: toText(d.description),
    scenario: toText(d.scenario),
    mes_example: toText(d.mes_example),
    first_mes: toText(d.first_mes),
    system_prompt: toText(d.system_prompt),
    creator_notes: toText(d.creator_notes),
  };
  return { charInfo, persona, history, charName };
}

/** AI 代写用户回复（结果填入输入框，不自动发送） */
export async function generateUserReply(
  filePath: string,
  opts: { instruction?: string; person?: unknown }
): Promise<{ content: string }> {
  const { charInfo, persona, history } = await loadPromptContext(filePath);
  const person = normalizePerson(opts?.person);
  const instruction = typeof opts?.instruction === 'string' ? opts.instruction.trim() : '';
  const system = buildUserReplySystemPrompt(charInfo, persona, person, instruction || undefined, history);
  if (!system) throw new Error('生成用户回复的提示词为空（请检查用户人设配置）');
  const engine = pickActiveEngine();
  if (!engine) throw new Error('未配置可用的 AI 引擎');
  const text = await callEngineOnce(
    engine,
    [
      { role: 'system', content: system },
      { role: 'user', content: '请生成用户侧的下一句回复（只输出回复正文，不要解释、不要加引号）。' },
    ],
    1024
  );
  const content = cleanAiOutput(text);
  if (!content) throw new Error('AI 未返回有效的用户回复内容');
  return { content };
}

/** 润色输入框文本（保持原意改写，结果替换输入框） */
export async function polishInput(
  filePath: string,
  opts: { text: string; person?: unknown }
): Promise<{ content: string }> {
  const original = String(opts?.text || '').trim();
  if (!original) throw new Error('请先输入需要润色的内容');
  const { charInfo, persona, history } = await loadPromptContext(filePath);
  const person = normalizePerson(opts?.person);
  const system = buildPolishInputSystemPrompt(charInfo, persona, original, person, history);
  if (!system) throw new Error('润色提示词为空（请检查用户人设配置）');
  const engine = pickActiveEngine();
  if (!engine) throw new Error('未配置可用的 AI 引擎');
  const text = await callEngineOnce(
    engine,
    [
      { role: 'system', content: system },
      { role: 'user', content: `请润色以下文本并只输出润色后的结果：\n${original}` },
    ],
    1024
  );
  const content = cleanAiOutput(text);
  if (!content) throw new Error('AI 未返回润色后的文本');
  return { content };
}

// ==================== 导出对话 ====================

export async function exportChatContent(
  filePath: string,
  format: 'md' | 'json'
): Promise<{ format: 'md' | 'json'; filename: string; content: string }> {
  const { charName } = await loadCardIdentity(filePath);
  const saved = await getActiveTestChat(filePath);
  const rawMessages: any[] = Array.isArray(saved?.messages) ? saved!.messages : [];
  const now = Date.now();
  if (format === 'json') {
    return {
      format,
      filename: `${charName}-对话记录.json`,
      content: JSON.stringify(
        {
          characterName: charName,
          exportedAt: new Date(now).toISOString(),
          messages: rawMessages
            .filter(m => m && typeof m.content === 'string')
            .map(m => ({
              role: m.role,
              content: m.content,
              timestamp: m.timestamp,
              emotion: m.emotion,
            })),
        },
        null,
        2
      ),
    };
  }
  const lines: string[] = [
    `# ${charName} 对话记录`,
    '',
    `导出时间：${new Date(now).toLocaleString()}`,
    '',
  ];
  for (const m of rawMessages) {
    if (!m || typeof m.content !== 'string' || !m.content.trim()) continue;
    const who = m.role === 'user' ? '用户' : m.role === 'assistant' ? charName : '系统';
    lines.push(`**${who}**：`, '', m.content, '');
  }
  return {
    format,
    filename: `${charName}-对话记录.md`,
    content: lines.join('\n').trim() + '\n',
  };
}
