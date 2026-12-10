import type {
  GroupChatMessage,
  GroupChatSession,
} from '../../../../../shared/types/groupChat.types';

/**
 * 角色可见性过滤（自由模式的私密消息隔离）。
 *
 * 来源：原先由 `GroupChatMode/trpg/trpgInfoBroker.ts` 提供，跑团引擎下线后迁移至此，
 * 语义保持逐字等价，供自由群聊引擎与装配层继续使用。
 *
 * 不变量（硬约束，无配置开关）：
 * 1. 角色可见消息只包含：`public` 消息 + `directed` 且 visibleTo 含自己 + 自己产生的消息；
 * 2. 他人 `private` / `judge` 消息永远不进入角色视图；
 * 3. 法官席位不进入角色视图（`buildRoleVisibleSession` 会剔除 `kind === 'judge'` 的席位）。
 */

function isVisibleToRole(message: GroupChatMessage, roleId: string): boolean {
  if (message.speakerId === roleId) return true;
  if (!message.visibility || message.visibility === 'public') return true;
  if (message.visibility === 'directed') {
    return Array.isArray(message.visibleTo) && message.visibleTo.includes(roleId);
  }
  return false;
}

function isSettled(message: GroupChatMessage): boolean {
  return message.status !== 'sending' && message.status !== 'error';
}

/** 该角色可见的已结算消息（按原顺序） */
export function getVisibleMessages(session: GroupChatSession, roleId: string): GroupChatMessage[] {
  return session.messages
    .filter(isSettled)
    .filter((message) => isVisibleToRole(message, roleId));
}

/** 把会话裁剪为「该角色可见」的输入，供提示词组装使用（避免直读整份 session） */
export function buildRoleVisibleSession(
  session: GroupChatSession,
  roleId: string
): GroupChatSession {
  return {
    ...session,
    messages: getVisibleMessages(session, roleId),
    cast: session.cast.filter((role) => role.kind !== 'judge'),
    runtime: {
      ...session.runtime,
      roundIndex: session.runtime?.roundIndex || 1,
    },
  };
}
