/**
 * LAN 首轮初始化（对齐桌面端 CharacterDialogueChat.handleFirstRoundPersonaSelected）。
 *
 * [2026-12-19 v2.5.0] 移动端清空对话 / 首次进入空对话时，必须与 PC 一样走完整首轮流程：
 *   1. 记录用户所选人设（非通用 → 写回 LAN 会话配置 selectedPersonaId）
 *   2. 若角色卡初始值仍为出厂默认 → 调用 AI 定义角色初始值（与桌面端同一提示词/解析）
 *   3. 非通用人设 → AI 判定开局匹配关系，校验并得出初始数值（失败回退默认值）
 *   4. 初始数值落库（characterStateService.save(..., 'init')）
 *   5. 载入 first_mes（为空则 AI 生成开场白，含语音画像一致性重试），写入对话记录并记录开场叙事记忆
 *
 * 提示词与解析直接复用桌面端纯函数模块，保证两端行为一致；AI 调用在主进程内直接发引擎请求
 * （与 dialogue.ts 同一引擎配置/URL 拼装方式），不走渲染进程 IPC。
 */

import path from 'path';
import { characterService } from '../characterService';
import { getActiveTestChat, saveActiveTestChat } from './activeSessionChat';
import { getStorageService } from '../storageService';
import { getCharacterStateService } from '../characterStateService';
import { AFFINITY_STATE_DEF } from '../../../shared/characterState/presets';
import type { CharacterStateDef } from '../../../shared/characterState/types';
import {
  hasUnsetInitialValues,
  buildDefineInitialValuesPrompt,
  parseInitialValueResults,
} from '../../../shared/characterState/aiInitialValues';
import {
  buildPersonaMatchPrompt,
  parsePersonaMatchResult,
  validateMatchedInitialValues,
  defaultValuesFrom,
  type PersonaMatchKind,
} from '../../../shared/characterState/initialValueMatcher';
import {
  buildFirstMessagePrompt,
  sanitizeGeneratedFirstMessage,
  shouldGenerateFirstMessage,
} from '../../../renderer/components/Character/CharacterDialogueChat/firstMessagePrompts';
import { buildExampleVoiceProfile } from '../../../renderer/components/Character/CharacterDialogueChat/utils/exampleDialogueProfile';
import {
  checkVoiceConsistency,
  buildVoiceFeedback,
} from '../../../renderer/components/Character/CharacterDialogueChat/utils/voiceConsistency';
import { buildChatCompletionsUrl } from '../../../shared/utils/apiUrl';
import { getDialogueSessionService } from '../dialogueSessionService';
import { sessionConfigStore } from './sessionConfigStore';
import { findPersonaById, type PersonaRecord } from './personas';
import { ingestNarrativeMemory } from '../memory/narrativeIngest';
import { resolveMemoryMode } from './characterMemorySettings';

export interface FirstRoundInitResult {
  success: boolean;
  /** 人设-角色匹配类型 */
  kind: PersonaMatchKind;
  /** 最终落库的初始数值 */
  values: Record<string, number>;
  /** 已写入对话记录的开场白消息（无开场白时为 null） */
  firstMessage: { id: string; role: 'assistant'; content: string; timestamp: number } | null;
  /** 开场白来源：card=角色卡 first_mes / generated=AI 生成 / none=无 */
  greetingSource: 'card' | 'generated' | 'none';
  /** 回退/失败提示（不阻断流程，移动端以 Snackbar 展示） */
  warnings: string[];
}

export interface ActiveEngine {
  id?: string;
  api_url: string;
  model_name: string;
  api_key?: string;
  api_key_transmission?: string;
  temperature?: number;
  request_timeout?: number;
  [key: string]: unknown;
}

export function pickActiveEngine(): ActiveEngine | null {
  const settings = getStorageService().getSettings();
  const engines = Array.isArray((settings as any)?.aiEngines) ? (settings as any).aiEngines : [];
  const engine = ((settings as any)?.activeEngineId
    ? engines.find((e: any) => e.id === (settings as any).activeEngineId)
    : undefined) || engines[0];
  if (!engine || !engine.api_url || !engine.model_name) return null;
  return engine as ActiveEngine;
}

/**
 * 主进程一次性 AI 文本调用（流式累积 delta.content；非流式 JSON 响应同样兼容）。
 */
export async function callEngineOnce(
  engine: ActiveEngine,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  maxTokens = 2048,
  timeoutMs?: number
): Promise<string> {
  const baseUrl = String(engine.api_url).trim().replace(/\/+$/, '');
  if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
    throw new Error(`无效的 API URL: ${engine.api_url}`);
  }
  const apiUrl = buildChatCompletionsUrl(baseUrl);
  const requestBody: Record<string, unknown> = {
    model: engine.model_name,
    temperature: typeof engine.temperature === 'number' ? Math.min(1.2, Math.max(0, engine.temperature)) : 0.7,
    max_tokens: maxTokens,
    stream: true,
    messages,
  };
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (engine.api_key) {
    const trimmedKey = String(engine.api_key).trim();
    if (engine.api_key_transmission === 'body') {
      requestBody.api_key = trimmedKey;
    } else {
      headers['Authorization'] = trimmedKey.startsWith('Bearer ') ? trimmedKey : `Bearer ${trimmedKey}`;
    }
  }

  const controller = new AbortController();
  const effectiveTimeout = timeoutMs
    ?? (typeof engine.request_timeout === 'number' && engine.request_timeout > 0 ? engine.request_timeout : 300000);
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);
  try {
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status} ${response.statusText}${errText ? ` - ${errText.slice(0, 200)}` : ''}`);
    }
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const json: any = await response.json();
      return String(json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.text ?? '');
    }
    const reader = response.body?.getReader();
    if (!reader) return '';
    const decoder = new TextDecoder();
    let buffer = '';
    let acc = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const json = JSON.parse(payload);
          const delta = json?.choices?.[0]?.delta?.content
            ?? json?.choices?.[0]?.message?.content
            ?? json?.choices?.[0]?.text;
          if (typeof delta === 'string') acc += delta;
        } catch {
          /* 忽略非 JSON 行 */
        }
      }
    }
    return acc;
  } finally {
    clearTimeout(timer);
  }
}

function toText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).join('\n\n').trim();
  }
  return '';
}

/**
 * 执行首轮初始化（与桌面端 handleFirstRoundPersonaSelected 同等步骤）。
 * @param characterFilePath 角色卡绝对路径
 * @param rawPersonaId 用户所选人设 id（null = 通用设定）
 */
export async function initFirstRound(
  characterFilePath: string,
  rawPersonaId: string | null | undefined
): Promise<FirstRoundInitResult> {
  const warnings: string[] = [];
  const card = await characterService.readCharacter(characterFilePath);
  if (!card || !card.data) throw new Error('角色卡读取失败');
  const d = card.data as Record<string, any>;
  const charName = String(d.name || path.basename(characterFilePath, path.extname(characterFilePath)));
  const chatId = await getDialogueSessionService().getActiveChatId(characterFilePath, charName);

  // ---- 1. 人设：非通用人设写回 LAN 会话配置（对齐桌面端 updateConfig({ selectedPersonaId })） ----
  let persona: PersonaRecord | null = rawPersonaId ? await findPersonaById(rawPersonaId) : null;
  let config = await sessionConfigStore.load(characterFilePath);
  if (persona && !persona.isGeneric && config.selectedPersonaId !== persona.id) {
    const next = { ...config, selectedPersonaId: persona.id, lastUpdated: Date.now() };
    try {
      await sessionConfigStore.save(characterFilePath, next);
      config = next;
    } catch {
      warnings.push('保存所选人设失败（不阻断首轮初始化）');
    }
  }
  if (!persona || persona.isGeneric) {
    // 通用设定：不做人设匹配，沿用角色卡默认初始值
    if (persona?.isGeneric) persona = null;
  }

  // ---- 2. 角色状态定义（旧卡回退内置好感度态）----
  let defs: CharacterStateDef[] = [AFFINITY_STATE_DEF];
  try {
    const cardDefs = await characterService.getCharacterState(characterFilePath);
    if (Array.isArray(cardDefs) && cardDefs.length > 0) defs = cardDefs;
  } catch {
    /* 回退内置好感度态 */
  }

  const engine = pickActiveEngine();

  // ---- 3. 出厂默认初始值 → AI 定义角色初始值（与桌面端同一提示词，仅用于本次首轮，不写回角色卡）----
  if (hasUnsetInitialValues(defs)) {
    if (!engine) {
      warnings.push('未配置可用 AI 引擎，本轮沿用角色卡默认初始值');
    } else {
      try {
        const cardContext = [
          charName && `角色名称：${charName}`,
          toText(d.description) && `描述：${toText(d.description)}`,
          toText(d.personality) && `个性：${toText(d.personality)}`,
          toText(d.scenario) && `场景：${toText(d.scenario)}`,
          toText(d.first_mes) && `开场白：${toText(d.first_mes)}`,
          toText(d.mes_example) && `示例对话：${toText(d.mes_example)}`,
        ].filter(Boolean).join('\n\n');
        const { system, user } = buildDefineInitialValuesPrompt(cardContext, defs);
        const text = await callEngineOnce(
          engine,
          [{ role: 'system', content: system }, { role: 'user', content: user }],
          2048
        );
        const parsed = parseInitialValueResults(text, defs);
        if (parsed) {
          defs = defs.map(def => (parsed.values[def.key] !== undefined
            ? { ...def, defaultValue: parsed.values[def.key], initialValueReason: parsed.reasons[def.key] }
            : def));
        } else {
          warnings.push('AI 定义角色初始值解析失败，本次沿用角色卡默认初始值');
        }
      } catch {
        warnings.push('AI 定义角色初始值失败，本次沿用角色卡默认初始值');
      }
    }
  }

  // ---- 4. 人设-角色匹配（非通用人设）----
  let kind: PersonaMatchKind = 'neutral';
  let values = defaultValuesFrom(defs);
  if (persona && !persona.isGeneric) {
    if (!engine) {
      warnings.push('未配置可用 AI 引擎，已使用角色卡默认初始值');
    } else {
      try {
        const profile = `${toText(d.personality)} ${toText(d.scenario)}`.trim().slice(0, 500);
        const prompt = buildPersonaMatchPrompt(
          charName || 'Character',
          profile,
          persona.name,
          persona.description || '',
          defs
        );
        const text = await callEngineOnce(
          engine,
          [{ role: 'system', content: prompt }, { role: 'user', content: '请判定开局匹配关系并输出 JSON。' }],
          1024,
          30000
        );
        const parsed = parsePersonaMatchResult(text);
        if (parsed) {
          kind = parsed.kind;
          values = validateMatchedInitialValues(defs, parsed.kind, parsed.values);
        } else {
          warnings.push('AI 人设匹配输出不可解析，已使用角色卡默认初始值');
        }
      } catch {
        warnings.push('AI 人设匹配失败，已使用角色卡默认初始值');
      }
    }
  }

  // ---- 5. 运行时状态初始值落库 ----
  try {
    await getCharacterStateService().save({ chatId, values, updatedAt: Date.now() }, 'init');
  } catch {
    warnings.push('状态初始值落库失败（不阻断对话）');
  }

  // ---- 6. 开场白：first_mes，为空则 AI 生成（含语音画像一致性校验重试）----
  const now = Date.now();
  const firstMes = String(d.first_mes || '').trim();
  let openingText = '';
  let greetingSource: 'card' | 'generated' | 'none' = 'none';
  if (!shouldGenerateFirstMessage(firstMes)) {
    openingText = firstMes;
    greetingSource = 'card';
  } else if (!engine) {
    warnings.push('角色卡没有初始消息，且未配置可用 AI 引擎，无法自动生成开场白');
  } else {
    try {
      const character = {
        name: charName,
        description: toText(d.description),
        personality: toText(d.personality),
        scenario: toText(d.scenario),
        mesExample: d.mes_example as string | string[] | undefined,
        systemPrompt: toText(d.system_prompt),
        creatorNotes: toText(d.creator_notes),
        tags: Array.isArray(d.tags) ? (d.tags as unknown[]).filter((t): t is string => typeof t === 'string') : undefined,
      };
      const personaCtx = persona && !persona.isGeneric
        ? { name: persona.name, description: persona.description }
        : null;
      const personaName = personaCtx?.name?.trim() || '';
      const voiceProfile = buildExampleVoiceProfile({
        mesExample: character.mesExample,
        charName,
        userName: personaName || 'User',
      });
      const sanitize = (raw: string): string =>
        sanitizeGeneratedFirstMessage(raw, { characterName: charName, userName: personaName });
      const generateOnce = async (extraFeedback: string): Promise<string> => {
        const { system, user } = buildFirstMessagePrompt({ character, persona: personaCtx, personaMatchKind: kind });
        const text = await callEngineOnce(
          engine,
          [
            { role: 'system', content: system },
            { role: 'user', content: extraFeedback ? `${user}\n\n${extraFeedback}` : user },
          ],
          2048
        );
        return sanitize(text);
      };
      let generated = await generateOnce('');
      if (!generated) {
        warnings.push('开场白自动生成失败，你可以直接开始对话，或清空对话后重试');
      } else {
        if (voiceProfile) {
          const firstCheck = checkVoiceConsistency(generated, voiceProfile, { language: 'zh' });
          if (!firstCheck.clean) {
            try {
              const rewritten = await generateOnce(buildVoiceFeedback(firstCheck.violations, voiceProfile, charName));
              const retryCheck = rewritten ? checkVoiceConsistency(rewritten, voiceProfile, { language: 'zh' }) : null;
              if (rewritten && retryCheck && (retryCheck.clean || retryCheck.violations.length < firstCheck.violations.length)) {
                generated = rewritten;
              }
            } catch {
              /* 重写失败保留首版 */
            }
          }
        }
        openingText = generated;
        greetingSource = 'generated';
      }
    } catch {
      warnings.push('开场白自动生成失败，你可以直接开始对话，或清空对话后重试');
    }
  }

  // ---- 7. 开场白写入对话记录 + 开场叙事记忆事件（对齐桌面端 persistOpeningMemory）----
  let firstMessage: FirstRoundInitResult['firstMessage'] = null;
  if (greetingSource !== 'none' && openingText) {
    firstMessage = {
      id: (greetingSource === 'generated' ? 'first-auto-' : 'first-') + now,
      role: 'assistant',
      content: openingText,
      timestamp: now,
    };
    try {
      const savedChat = await getActiveTestChat(characterFilePath);
      await saveActiveTestChat({
        id: savedChat?.id || `test-chat-${now}`,
        creativeId: characterFilePath,
        characterCardId: characterFilePath,
        characterCardName: charName,
        messages: [firstMessage] as any,
        createdAt: savedChat?.createdAt || now,
        updatedAt: now,
      });
    } catch {
      warnings.push('开场白写入对话记录失败');
    }
    try {
      const memoryMode = resolveMemoryMode(config);
      if (memoryMode === 'narrative' && config.memoryTableAutoOrganize === true) {
        const flat = openingText.replace(/\s+/g, ' ').trim();
        if (flat) {
          await ingestNarrativeMemory(
            chatId,
            0,
            JSON.stringify({ events: [{ summary: `开场：${flat.slice(0, 120)}`, importance: 1 }] }),
            'lite',
            config.memoryCompactEveryTurns ?? 10,
            undefined,
            { maxContextTokens: config.maxContextTokens }
          );
        }
      }
    } catch {
      /* 开场记忆写入失败不阻断 */
    }
  }

  console.log(
    `[LanFirstRound] 首轮初始化完成: character=${charName}, kind=${kind}, source=${greetingSource}, ` +
    `values=${JSON.stringify(values)}, warnings=${warnings.length}`
  );
  return { success: true, kind, values, firstMessage, greetingSource, warnings };
}
