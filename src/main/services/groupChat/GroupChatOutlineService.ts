/**
 * 群聊大纲生成与 AI 选人（主进程）。
 *
 * Spec: add-group-chat-mode / Task 6.1 / 6.3
 *
 * 设计：
 * - 复用 AIService.callChatAPI（内部统一流式聚合），不额外引入网络层；
 * - 模型输出要求严格 JSON，解析失败返回 success:false 由渲染层降级为可编辑空模板；
 * - 选人（director）失败时返回 success:false，引擎回退启发式选择。
 */
import { aiService, type ChatMessage } from '../AIService';
import { DEFAULT_ENGINE_PARAMS } from '../../../shared/settingDefaults';
import type {
  GroupChatDirectSpeakerRequest,
  GroupChatDirectSpeakerResult,
  GroupChatGenerateOutlineRequest,
  GroupChatGenerateOutlineResult,
  GroupOutlineNode,
} from '../../../shared/types/groupChat.types';
import { addLog } from '../memory/chatLogService';

const OUTLINE_TIMEOUT_MS = 300000;
const DIRECTOR_TIMEOUT_MS = 120000;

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

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item)).filter(Boolean) : [];
}

/** 分支走向：模型可能输出纯字符串或 {label,hint}，统一为结构化对象 */
function asBranchOptions(value: unknown): GroupOutlineNode['branchOptions'] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item, index) => {
      if (typeof item === 'string') {
        return item.trim() ? { id: `branch-${index}`, label: item.trim() } : null;
      }
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        const label = String(record.label || record.title || '').trim();
        if (!label) return null;
        return {
          id: String(record.id || `branch-${index}`),
          label,
          hint: record.hint ? String(record.hint) : undefined,
        };
      }
      return null;
    })
    .filter((branch): branch is { id: string; label: string; hint?: string } => branch !== null);
}

function normalizeNodes(raw: unknown): GroupOutlineNode[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).nodes)
      ? ((raw as Record<string, unknown>).nodes as unknown[])
      : [];

  const nodes: GroupOutlineNode[] = [];
  list.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const record = item as Record<string, unknown>;
    const title = String(record.title || '').trim();
    const goal = String(record.goal || '').trim();
    if (!title && !goal) return;
    nodes.push({
      id: String(record.id || `node-${Date.now()}-${index}`),
      title: title || `节点 ${index + 1}`,
      goal,
      keyEvents: asStringArray(record.keyEvents),
      branchOptions: asBranchOptions(record.branchOptions ?? record.branches),
      preferredSpeakerIds: asStringArray(record.preferredSpeakerIds),
      status: 'pending',
    });
  });
  return nodes;
}

function buildOutlinePrompt(request: GroupChatGenerateOutlineRequest): string {
  const castText = request.cast
    .map((role, index) => {
      const parts = [
        `${index + 1}. ${role.name}`,
        role.personality ? `   性格：${role.personality}` : '',
        role.description ? `   设定：${role.description.slice(0, 400)}` : '',
        role.scenario ? `   场景关联：${role.scenario.slice(0, 200)}` : '',
      ].filter(Boolean);
      return parts.join('\n');
    })
    .join('\n');

  return `请为以下多角色群聊设计一份剧情大纲。

【参与角色】
${castText || '（未提供角色信息）'}

【场景】${request.scene || '（未指定）'}
【全局目标】${request.globalGoal || '（未指定）'}
【全局规则】${request.rules || '（无）'}
【剧情边界】${request.boundaries || '（无）'}
【用户补充要求】${request.requirement || '（无）'}

要求：
1. 输出 ${request.nodeCount || 5} 个按时间顺序推进的剧情节点，首尾连贯，能由多个角色对话自然达成；
2. 每个节点给出 title（简短标题）、goal（该节点要达成什么）、keyEvents（2-4 条关键事件）、
   branchOptions（可选分支走向，0-2 条）、preferredSpeakerIds（可选，留空数组）；
3. 严格输出 JSON，不要任何解释文字，格式：
{"nodes":[{"title":"...","goal":"...","keyEvents":["..."],"branchOptions":["..."],"preferredSpeakerIds":[]}]}`;
}

export class GroupChatOutlineService {
  async generateOutline(request: GroupChatGenerateOutlineRequest): Promise<GroupChatGenerateOutlineResult> {
    try {
      const config = await aiService.getConfig();
      const engineConfig = await aiService.getEngineConfig();
      const messages: ChatMessage[] = [
        {
          role: 'system',
          content: '你是专业的互动叙事策划，擅长为多角色群聊设计既有目标又能自然生长的剧情大纲。只输出 JSON。',
        },
        { role: 'user', content: buildOutlinePrompt(request) },
      ];

      const raw = await aiService.callChatAPI(messages, {
        model: config.model,
        temperature: 0.7,
        maxTokens: engineConfig.maxTokens ?? DEFAULT_ENGINE_PARAMS.maxTokens,
        timeoutMs: OUTLINE_TIMEOUT_MS,
      });

      const nodes = normalizeNodes(extractJson(raw));
      if (nodes.length === 0) {
        addLog('【群聊大纲】模型输出无法解析为节点', 'warn');
        return { success: false, error: 'AI 输出无法解析为大纲节点，请重试或手动编辑' };
      }
      if (nodes.length > 0) nodes[0].status = 'active';
      addLog(`【群聊大纲】生成 ${nodes.length} 个节点`, 'info');
      return { success: true, nodes };
    } catch (error) {
      addLog(`【群聊大纲】生成失败：${error instanceof Error ? error.message : String(error)}`, 'error');
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  async pickNextSpeaker(request: GroupChatDirectSpeakerRequest): Promise<GroupChatDirectSpeakerResult> {
    try {
      const config = await aiService.getConfig();
      const engineConfig = await aiService.getEngineConfig();
      const participants = request.participants
        .map((item) => `- id=${item.id} | 名称=${item.name} | 设定=${item.persona || '（无）'}`)
        .join('\n');
      const recent = request.recentMessages
        .map((message) => `${message.speakerName}：${message.content}`)
        .join('\n');

      const messages: ChatMessage[] = [
        {
          role: 'system',
          content: '你是群聊导演，只负责选择下一位最应该发言的角色。严格输出 JSON：{"speakerId":"...","reason":"..."}。',
        },
        {
          role: 'user',
          content: `【场景】${request.scene || '（未指定）'}
【大纲当前节点】${request.outlineHint || '（无）'}
【上一位发言人】${request.lastSpeakerId || '（无）'}
【参与角色】
${participants}

【最近对话】
${recent || '（对话刚开始）'}

请选择下一位发言者（不要选上一位，除非对话必须由他接话），只输出 JSON。`,
        },
      ];

      const raw = await aiService.callChatAPI(messages, {
        model: config.model,
        temperature: 0.4,
        maxTokens: engineConfig.maxTokens ?? DEFAULT_ENGINE_PARAMS.maxTokens,
        timeoutMs: DIRECTOR_TIMEOUT_MS,
      });
      const parsed = extractJson(raw);
      const speakerId =
        parsed && typeof parsed === 'object' ? String((parsed as Record<string, unknown>).speakerId || '') : '';
      const reason = parsed && typeof parsed === 'object' ? String((parsed as Record<string, unknown>).reason || '') : '';
      if (!speakerId || !request.participants.some((item) => item.id === speakerId)) {
        return { success: false, error: 'AI 未返回有效的角色 id' };
      }
      return { success: true, speakerId, reason };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}

export const groupChatOutlineService = new GroupChatOutlineService();
