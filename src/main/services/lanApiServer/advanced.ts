/**
 * LAN 对话高级能力（移动端全量对齐桌面端对话模式）[2026-12-19 v2.7.0]
 *
 * 提供：
 *  - Token 使用量统计（对齐桌面端 TokenUsageBar）
 *  - 手动上下文压缩（对齐桌面端 compressContext / contextCompactor）
 *  - 消息编辑（对齐桌面端 editMessage）
 *  - 消息版本历史：列表 / 手动快照 / 恢复 / 删除（对齐桌面端 VersionHistoryModal + ChatVersionService）
 *  - 对话质量检查：检查 / 历史 / 自动修正 / 清空历史（对齐桌面端 DialogueQualityCheckPanel）
 *  - 角色风格学习：读取 / 学习 / 删除（对齐桌面端 CharacterStyleLearningPanel）
 *  - 素材信息（表情立绘 / 角色特征 / 插图素材，对齐桌面端 AssetManagerModal 只读视图）
 */

import path from 'path';
import { characterService } from '../characterService';
import { chatStorageService } from '../ChatStorageService';
import { chatVersionService } from '../ChatVersionService';
import { versionLinkerService } from '../VersionLinkerService';
import { getTokenCountService } from '../TokenCountService';
import { dialogueQualityCheckerService } from '../character/DialogueQualityCheckerService';
import { characterStyleLearningService } from '../character/CharacterStyleLearningService';
import { expressionService } from '../expressionService';
import { characterTraitService } from '../characterTraitService';
import { assetService } from '../assetService';
import { sessionConfigStore } from './sessionConfigStore';
import { pickActiveEngine, callEngineOnce } from './firstRound';
import { autoCreateChatVersion } from './versionAutoSave';
import {
  shouldCompact,
  splitMessages,
  buildSummaryPrompt,
  createSummaryMessage,
  KEEP_RECENT_ROUNDS,
  COMPACTION_THRESHOLD,
} from '../../../renderer/components/Character/CharacterDialogueChat/contextCompactor';

function toText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).join('\n\n').trim();
  }
  return '';
}

async function loadCardIdentity(filePath: string): Promise<{ d: Record<string, any>; charName: string }> {
  const card = await characterService.readCharacter(filePath);
  if (!card || !card.data) throw new Error('角色卡读取失败');
  const d = card.data as Record<string, any>;
  const charName = String(d.name || path.basename(filePath, path.extname(filePath)));
  return { d, charName };
}

async function loadStoredMessages(filePath: string): Promise<any[]> {
  const saved = await chatStorageService.getTestChat(filePath, filePath);
  return Array.isArray(saved?.messages) ? saved!.messages : [];
}

async function saveStoredMessages(filePath: string, charName: string, messages: any[], createVersion = true): Promise<void> {
  const saved = await chatStorageService.getTestChat(filePath, filePath);
  const now = Date.now();
  await chatStorageService.saveTestChat({
    id: saved?.id || `test-chat-${now}`,
    creativeId: filePath,
    characterCardId: filePath,
    characterCardName: charName,
    messages: messages as any,
    createdAt: saved?.createdAt || now,
    updatedAt: now,
  });
  if (createVersion) {
    await autoCreateChatVersion(filePath, charName, messages);
  }
}

// ==================== Token 使用量 ====================

export interface TokenUsageView {
  used: number;
  total: number;
  remaining: number;
  percent: number;
  threshold: number;
  needsCompact: boolean;
  messageCount: number;
  enabled: boolean;
}

export async function getChatTokenUsage(filePath: string): Promise<TokenUsageView> {
  const messages = await loadStoredMessages(filePath);
  const config = await sessionConfigStore.load(filePath);
  const tokenService = getTokenCountService();
  let used = 0;
  let messageCount = 0;
  for (const m of messages) {
    if (!m || typeof m.content !== 'string' || !m.content.trim()) continue;
    if (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'system') continue;
    used += tokenService.countTokens(m.content);
    messageCount += 1;
  }
  const total = config.maxContextTokens > 0 ? config.maxContextTokens : 256000;
  return {
    used,
    total,
    remaining: Math.max(0, total - used),
    percent: total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0,
    threshold: COMPACTION_THRESHOLD,
    needsCompact: shouldCompact(used, total),
    messageCount,
    enabled: config.tokenManagementEnabled === true,
  };
}

// ==================== 上下文压缩 ====================

export interface CompressResult {
  success: boolean;
  noop?: boolean;
  message: string;
  before?: number;
  after?: number;
  usedBefore?: number;
  usedAfter?: number;
  total?: number;
  summary?: string;
}

export async function compressChatContext(filePath: string): Promise<CompressResult> {
  const rawMessages = await loadStoredMessages(filePath);
  const messages = rawMessages.filter(m => m && typeof m.content === 'string' && m.content.trim());
  if (messages.length === 0) {
    return { success: false, noop: true, message: '没有可压缩的对话历史' };
  }
  const usage = await getChatTokenUsage(filePath);
  if (!shouldCompact(usage.used, usage.total)) {
    return {
      success: false,
      noop: true,
      message: '当前对话历史在合理范围内，无需压缩',
      usedBefore: usage.used,
      total: usage.total,
    };
  }
  const { toSummarize, toKeep } = splitMessages(messages as any, KEEP_RECENT_ROUNDS);
  if (toSummarize.length === 0) {
    return { success: false, noop: true, message: '没有需要压缩的旧对话' };
  }
  const engine = pickActiveEngine();
  if (!engine) throw new Error('未配置可用的 AI 引擎');
  const summaryPrompt = buildSummaryPrompt(toSummarize as any);
  const rawSummary = await callEngineOnce(
    engine,
    [
      { role: 'system', content: '你是一个对话摘要助手。请严格按照要求总结对话内容。' },
      { role: 'user', content: summaryPrompt },
    ],
    2000
  );
  const summary = String(rawSummary || '').trim();
  if (!summary) throw new Error('AI 未返回有效摘要');
  const summaryMessage = createSummaryMessage(summary);
  const compacted = [summaryMessage as any, ...toKeep];
  const { charName } = await loadCardIdentity(filePath);
  await saveStoredMessages(filePath, charName, compacted);
  const tokenService = getTokenCountService();
  let usedAfter = 0;
  for (const m of compacted) {
    if (m && typeof m.content === 'string' && m.content.trim()) usedAfter += tokenService.countTokens(m.content);
  }
  return {
    success: true,
    message: `对话历史已压缩：${messages.length} → ${compacted.length} 条消息`,
    before: messages.length,
    after: compacted.length,
    usedBefore: usage.used,
    usedAfter,
    total: usage.total,
    summary,
  };
}

// ==================== 消息编辑 ====================

export async function editChatMessage(
  filePath: string,
  messageId: string,
  newContent: string
): Promise<{ success: boolean; message: any }> {
  const content = String(newContent ?? '');
  if (!content.trim()) throw new Error('消息内容不能为空');
  const messages = await loadStoredMessages(filePath);
  const idx = messages.findIndex(m => m && m.id === messageId);
  if (idx === -1) throw new Error('消息不存在');
  const updated = messages.map((m, i) => (i === idx ? { ...m, content, timestamp: Date.now() } : m));
  const { charName } = await loadCardIdentity(filePath);
  await saveStoredMessages(filePath, charName, updated);
  return { success: true, message: updated[idx] };
}

// ==================== 版本历史 ====================

export interface ChatVersionView {
  id: string;
  sequenceNumber: number;
  timestamp: number;
  messageCount: number;
  description?: string;
  triggerType?: string;
}

export async function listChatVersions(filePath: string): Promise<ChatVersionView[]> {
  const { charName } = await loadCardIdentity(filePath);
  const [list, index] = await Promise.all([
    chatVersionService.getVersionList(charName).catch(() => [] as any[]),
    versionLinkerService.getVersionIndex(charName).catch(() => null as any),
  ]);
  const linkMap = new Map<string, any>();
  for (const v of (index?.versions || [])) {
    if (v?.versionLinkId) linkMap.set(String(v.versionLinkId), v);
  }
  const result: ChatVersionView[] = list.map((v: any) => {
    const link = v.versionLinkId ? linkMap.get(String(v.versionLinkId)) : undefined;
    return {
      id: String(v.versionLinkId || v.fileName || v.filePath),
      sequenceNumber: Number(v.sequenceNumber) || 0,
      timestamp: Number(v.timestamp) || 0,
      messageCount: Number(v.messageCount) || 0,
      ...(link?.description ? { description: String(link.description) } : {}),
      ...(link?.triggerType ? { triggerType: String(link.triggerType) } : {}),
    };
  });
  return result.sort((a, b) => b.sequenceNumber - a.sequenceNumber);
}

export async function createChatSnapshot(
  filePath: string,
  remark?: string
): Promise<{ success: boolean; version?: ChatVersionView }> {
  const { charName } = await loadCardIdentity(filePath);
  const messages = await loadStoredMessages(filePath);
  const desc = typeof remark === 'string' && remark.trim() ? remark.trim() : '手动快照';
  const record = await versionLinkerService.createLinkedVersion(charName, {
    messages,
    metadata: {
      creativeId: filePath,
      characterCardId: filePath,
      characterCardName: charName,
      savedAt: Date.now(),
      description: desc,
    },
    triggerType: 'manual',
    source: 'user',
    description: desc,
  });
  return {
    success: true,
    version: {
      id: String(record.versionLinkId),
      sequenceNumber: 0,
      timestamp: Number(record.timestamp) || Date.now(),
      messageCount: Number(record.chatVersion?.messageCount) || messages.length,
      description: desc,
      triggerType: 'manual',
    },
  };
}

async function findVersionEntry(filePath: string, versionId: string): Promise<any | null> {
  if (!versionId) return null;
  const { charName } = await loadCardIdentity(filePath);
  const list = await chatVersionService.getVersionList(charName).catch(() => [] as any[]);
  return (
    list.find((v: any) => String(v.versionLinkId || '') === versionId) ||
    list.find((v: any) => String(v.fileName || '') === versionId) ||
    null
  );
}

export async function restoreChatVersion(
  filePath: string,
  versionId: string
): Promise<{ success: boolean; messages: any[]; messageCount: number }> {
  const entry = await findVersionEntry(filePath, versionId);
  if (!entry) throw new Error('版本不存在或已被删除');
  const content = await chatVersionService.getVersionContent(entry.filePath);
  const messages = Array.isArray(content?.messages)
    ? content.messages.filter((m: any) => m && typeof m === 'object')
    : [];
  if (messages.length === 0) throw new Error('该版本没有可恢复的消息');
  const { charName } = await loadCardIdentity(filePath);
  await saveStoredMessages(filePath, charName, messages);
  return { success: true, messages, messageCount: messages.length };
}

export async function deleteChatVersion(
  filePath: string,
  versionId: string
): Promise<{ success: boolean }> {
  const entry = await findVersionEntry(filePath, versionId);
  if (!entry) throw new Error('版本不存在或已被删除');
  const ok = await chatVersionService.deleteVersion(entry.filePath);
  if (!ok) throw new Error('版本删除失败');
  return { success: true };
}

// ==================== 对话质量检查 ====================

function buildQualityCard(d: Record<string, any>, charName: string): any {
  return {
    name: charName,
    description: toText(d.description),
    personality: toText(d.personality),
    mesExample: toText(d.mes_example),
    scenario: toText(d.scenario),
  };
}

function toQualityRefs(messages: any[]): any[] {
  return messages
    .filter(m => m && m.role !== 'system' && typeof m.content === 'string' && m.content.trim())
    .map(m => ({
      id: String(m.id || ''),
      role: m.role,
      content: String(m.content),
      speakerName: m.speakerName,
      timestamp: Number(m.timestamp) || 0,
    }));
}

export async function runDialogueQualityCheck(
  filePath: string
): Promise<{ success: boolean; report?: any; error?: string }> {
  const { d, charName } = await loadCardIdentity(filePath);
  const messages = await loadStoredMessages(filePath);
  const refs = toQualityRefs(messages);
  if (refs.length < 2) throw new Error('对话内容过少（至少 2 条有效消息），无法进行质量检查');
  try {
    const report = await dialogueQualityCheckerService.checkDialogue({
      characterCardId: filePath,
      characterCard: buildQualityCard(d, charName),
      messages: refs,
    } as any);
    return { success: true, report };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : '对话质量检查失败' };
  }
}

export function getDialogueQualityHistory(filePath: string): { success: boolean; history: any[] } {
  try {
    return { success: true, history: dialogueQualityCheckerService.getHistory(filePath) || [] };
  } catch (error) {
    return { success: false, history: [] };
  }
}

export function clearDialogueQualityHistory(filePath: string): { success: boolean } {
  return { success: dialogueQualityCheckerService.clearHistory(filePath) };
}

export async function fixDialogueQualityIssue(
  filePath: string,
  opts: { issue?: any; targetMessageId?: string }
): Promise<{ success: boolean; fixedContent?: string; error?: string }> {
  const issue = opts?.issue;
  if (!issue) throw new Error('缺少问题描述');
  const targetId = String(opts?.targetMessageId || issue?.messageIds?.[0] || '');
  const messages = await loadStoredMessages(filePath);
  const idx = messages.findIndex(m => m && m.id === targetId);
  if (idx === -1) throw new Error('目标消息已不存在，无法修正');
  const target = messages[idx];
  const { d, charName } = await loadCardIdentity(filePath);
  const refs = toQualityRefs(messages);
  const contextMessages = refs
    .filter(r => {
      const i = messages.findIndex(m => String(m.id) === r.id);
      return i >= Math.max(0, idx - 2) && i < idx + 2 && r.id !== targetId;
    });
  try {
    const result = await dialogueQualityCheckerService.fixIssue({
      characterCard: buildQualityCard(d, charName),
      issue,
      targetMessage: {
        id: String(target.id || ''),
        role: target.role,
        content: String(target.content || ''),
        speakerName: target.speakerName,
        timestamp: Number(target.timestamp) || 0,
      },
      contextMessages,
    } as any);
    if (!result?.success) {
      return { success: false, error: result?.error || '自动修正失败' };
    }
    return { success: true, fixedContent: String(result.fixedContent || '') };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : '自动修正失败' };
  }
}

// ==================== 角色风格学习 ====================

export function getCharacterStyle(filePath: string): { success: boolean; style: any } {
  try {
    const style = characterStyleLearningService.get(filePath) || null;
    return { success: true, style };
  } catch {
    return { success: true, style: null };
  }
}

export async function learnCharacterStyle(
  filePath: string
): Promise<{ success: boolean; resource?: any; error?: string }> {
  const { d, charName } = await loadCardIdentity(filePath);
  const messages = await loadStoredMessages(filePath);
  if (messages.length === 0) throw new Error('当前无对话历史，请先进行对话再学习风格');
  const resource = await characterStyleLearningService.learnFromDialogue({
    characterCardId: filePath,
    characterCardName: charName,
    characterCard: {
      description: toText(d.description),
      personality: toText(d.personality),
      mesExample: toText(d.mes_example),
    },
    messages: messages.map((m: any) => ({
      id: String(m.id || ''),
      role: m.role,
      content: String(m.content || ''),
      speakerName: m.speakerName,
    })),
  } as any);
  return {
    success: resource?.status === 'completed',
    resource,
    error: resource?.error || undefined,
  };
}

export function deleteCharacterStyle(filePath: string): { success: boolean } {
  return { success: characterStyleLearningService.delete(filePath) };
}

// ==================== 素材信息（只读视图） ====================

export async function getCharacterAssetsInfo(filePath: string): Promise<{
  emotions: Array<{ key: string; label: string; type: string }>;
  traits: any[];
  assets: Record<string, Array<{ id: string; createdAt?: string; slot?: string }>>;
}> {
  const manifest = await expressionService.listExpressions(filePath);
  const customLabelMap = new Map<string, string>(
    (manifest.customEmotions || []).map(e => [e.key, e.label])
  );
  const emotions = Object.entries(manifest.expressions || {}).map(([key, entry]: [string, any]) => ({
    key,
    label: customLabelMap.get(key) || key,
    type: entry?.type || 'preset',
  }));
  let traits: any[] = [];
  try {
    const traitData = await characterTraitService.loadTraitData(filePath);
    traits = traitData?.traits || [];
  } catch {
    traits = [];
  }
  const assets: Record<string, Array<{ id: string; createdAt?: string; slot?: string }>> = {};
  for (const type of ['illustration', 'three-view', 'general']) {
    try {
      const m = await assetService.listAssets(filePath, type as any);
      const entries = Object.values(m?.assets || {}).map((a: any) => ({
        id: String(a.id),
        ...(a.createdAt ? { createdAt: String(a.createdAt) } : {}),
        ...(a.slot ? { slot: String(a.slot) } : {}),
      }));
      assets[type] = entries;
    } catch {
      assets[type] = [];
    }
  }
  return { emotions, traits, assets };
}

// 供 server 读取角色卡基础信息（避免与 extras.ts 重复实现）
export async function readCardMeta(filePath: string): Promise<{ charName: string; d: Record<string, any> }> {
  return loadCardIdentity(filePath);
}
