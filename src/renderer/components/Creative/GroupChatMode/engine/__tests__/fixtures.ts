import {
  createDefaultGroupChatConfig,
  createDefaultGroupChatOutline,
  createDefaultGroupChatRuntime,
  GROUP_CHAT_SCHEMA_VERSION,
  type GroupChatRole,
  type GroupChatSession,
} from '../../../../../../shared/types/groupChat.types';

export function makeRole(id: string, name: string, order = 0): GroupChatRole {
  return {
    id,
    characterCardId: `/cards/${id}.png`,
    characterCardName: name,
    displayName: name,
    personality: `${name} 的公开人设`,
    characterCardContent: `${name} 的详细设定`,
    scenario: '测试场景',
    color: '#6366f1',
    enabled: true,
    order,
    params: { temperature: 0.7, max_tokens: 800 },
    stateDefs: [],
    memory: { enabled: false, autoOrganize: false, organizeMode: 'sync' },
    knowledgeBaseIds: [],
  };
}

export function makeSession(overrides?: Partial<GroupChatSession>): GroupChatSession {
  const cast = [makeRole('role-a', '甲', 0), makeRole('role-b', '乙', 1), makeRole('role-c', '丙', 2)];
  const config = createDefaultGroupChatConfig();
  config.rules.scene = '雨夜的咖啡馆';
  config.rules.globalGoal = '找出失踪的店长';
  config.rules.globalRules = '不得使用枪械';
  config.rules.boundaries = '禁止出现血腥描写';
  config.memory.enabled = true;

  return {
    schemaVersion: GROUP_CHAT_SCHEMA_VERSION,
    id: 'session-1',
    title: '测试会话',
    createdAt: 1,
    updatedAt: 2,
    cast,
    config,
    messages: [],
    outline: createDefaultGroupChatOutline(),
    runtime: createDefaultGroupChatRuntime(),
    ...overrides,
  };
}
