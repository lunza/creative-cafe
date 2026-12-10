import type {
  GroupChatMessage,
  GroupChatRole,
  GroupOutlineNode,
} from '../../../../../shared/types/groupChat.types';

/**
 * 群聊发言者选择。
 *
 * Spec: add-group-chat-mode / Task 2.2
 *
 * 启发式优先级（从高到低）：
 *  1. 最近一条消息中点名 / @ 的角色；
 *  2. 大纲当前节点的首选发言角色；
 *  3. 最久未发言的角色（公平轮转）；
 *  4. 席位顺序兜底。
 * 约束：≥2 个可用角色时，avoidSameSpeakerTwice=true 会排除上一轮发言者。
 */

export interface SpeakerSelectionInput {
  roles: GroupChatRole[];
  messages: GroupChatMessage[];
  lastSpeakerId?: string;
  outlineNode?: GroupOutlineNode | null;
  avoidSameSpeakerTwice: boolean;
  userName?: string;
}

export interface SpeakerSelection {
  roleId: string;
  reason: 'mention' | 'outline' | 'fairness' | 'fallback';
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 判断文本是否点名了某角色（@名称 或纯名称出现） */
export function isRoleMentioned(text: string, roleName: string): boolean {
  if (!text || !roleName) return false;
  const escaped = escapeRegExp(roleName);
  return new RegExp(`@${escaped}|${escaped}`, 'i').test(text);
}

export function extractMentionedRoleIds(
  text: string,
  roles: GroupChatRole[],
  excludeRoleId?: string
): string[] {
  return roles
    .filter((role) => role.id !== excludeRoleId)
    .filter((role) => isRoleMentioned(text, role.displayName || role.characterCardName))
    .map((role) => role.id);
}

/** 每个角色最后一次发言的消息下标（未发言 = -1） */
function lastSpokenIndex(roleId: string, messages: GroupChatMessage[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].speakerId === roleId) return index;
  }
  return -1;
}

export function selectNextSpeaker(input: SpeakerSelectionInput): SpeakerSelection | null {
  const roles = input.roles.filter((role) => role.enabled).sort((a, b) => a.order - b.order);
  if (roles.length === 0) return null;

  const lastMessage = input.messages[input.messages.length - 1];
  const lastSpeakerId = input.lastSpeakerId || lastMessage?.speakerId;

  // 1) 点名：用户 @某角色，或任意角色最后一条消息点名了别人
  if (lastMessage && lastMessage.role !== 'system') {
    const mentioned = extractMentionedRoleIds(
      lastMessage.content,
      roles,
      lastMessage.role === 'assistant' ? lastMessage.speakerId : undefined
    );
    if (mentioned.length > 0) {
      const target = mentioned.find((id) => id !== lastSpeakerId) || mentioned[0];
      return { roleId: target, reason: 'mention' };
    }
  }

  let candidates = roles;
  if (input.avoidSameSpeakerTwice && roles.length > 1 && lastSpeakerId) {
    candidates = roles.filter((role) => role.id !== lastSpeakerId);
    if (candidates.length === 0) candidates = roles;
  }

  // 2) 大纲首选角色
  const preferred = input.outlineNode?.preferredSpeakerIds || [];
  const outlineCandidate = candidates.find((role) => preferred.includes(role.id));
  if (outlineCandidate) {
    return { roleId: outlineCandidate.id, reason: 'outline' };
  }

  // 3) 最久未发言
  const sorted = [...candidates].sort((a, b) => {
    const aIndex = lastSpokenIndex(a.id, input.messages);
    const bIndex = lastSpokenIndex(b.id, input.messages);
    if (aIndex === bIndex) return a.order - b.order;
    return aIndex - bIndex;
  });
  if (sorted[0]) {
    return { roleId: sorted[0].id, reason: 'fairness' };
  }

  return { roleId: roles[0].id, reason: 'fallback' };
}
