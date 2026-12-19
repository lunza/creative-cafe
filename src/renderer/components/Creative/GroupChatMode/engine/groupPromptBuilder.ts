import type {
  GroupChatRole,
  GroupChatSession,
} from '../../../../../shared/types/groupChat.types';
import { buildCharacterContext } from '../../../Character/CharacterDialogueChat/promptCore';

/**
 * 群聊单轮 system prompt 组装。
 *
 * Spec: add-group-chat-mode / Task 2.1
 *
 * 分层（由强到弱）：全局规则 → 大纲节点 → 角色设定 → 自由发散。
 * 反 OOC 三条硬约束：
 *  1. 只扮演当前角色，不写其他角色台词/心理/决定；
 *  2. 不使用角色未知的信息（不读取他人内心）；
 *  3. 全局剧情边界优先于大纲与自由发挥。
 */

export interface GroupPromptReferenceItem {
  title?: string;
  content: string;
}

export interface GroupPromptMemoryInput {
  /** 叙事记忆上下文（memory:narrative:getContext 生成的预算化文本） */
  narrativeText?: string;
  /** 知识库检索片段（全局 + 分角色合并后的结果） */
  knowledgeItems?: GroupPromptReferenceItem[];
}

export interface BuildGroupPromptInput {
  role: GroupChatRole;
  session: GroupChatSession;
  /** 当前大纲焦点节点（禁用大纲时不传） */
  activeNode?: GroupChatSession['outline']['nodes'][number] | null;
  /** 角色状态行为描述（buildStateBehaviorPrompt 产物） */
  stateBehavior?: string;
  memory?: GroupPromptMemoryInput;
}

/** 最近若干条消息的简短摘录（用于 system prompt 里稳定场景认知，不在 history 外重复全文） */
function buildRecencyDigest(session: GroupChatSession, limit = 6): string {
  const recent = session.messages.slice(-limit);
  if (recent.length === 0) return '（对话尚未开始）';
  return recent
    .map((message) => `${message.speakerName}: ${message.content.replace(/\s+/g, ' ').slice(0, 120)}`)
    .join('\n');
}

function buildParticipantsSection(session: GroupChatSession, currentRole: GroupChatRole): string {
  const lines: string[] = [];
  const userName = session.config.userName || 'User';
  lines.push(`- ${userName}（用户本人，非 AI 角色，不要替其发言）`);
  for (const role of session.cast) {
    if (role.id === currentRole.id) continue;
    const publicPersona = role.personality?.replace(/\s+/g, ' ').slice(0, 100) || '（未填写公开设定）';
    lines.push(`- ${role.displayName}：${publicPersona}`);
  }
  return lines.join('\n');
}

function buildGlobalRulesSection(session: GroupChatSession): string {
  const { rules } = session.config;
  const parts: string[] = [];
  if (rules.globalRules.trim()) {
    parts.push(`【用户全局规则】\n${rules.globalRules.trim()}`);
  }
  if (rules.boundaries.trim()) {
    parts.push(`【剧情边界（最高优先级，任何情况下不得违反）】\n${rules.boundaries.trim()}`);
  }
  parts.push(
    `【输出约束】\n- 本轮回复目标不超过 ${rules.responseHintChars} 字；超出会破坏群聊节奏\n- ${
      rules.allowNarration
        ? '允许少量环境旁白，但旁白不得代替其他角色行动或决定'
        : '只描写你自己（当前角色）的台词、动作、神态与心理，禁止环境旁白与其他角色行动'
    }`
  );
  return parts.join('\n\n');
}

function buildOutlineSection(session: GroupChatSession): string {
  const outline = session.outline;
  if (!outline.enabled) {
    return '';
  }
  const activeNode =
    outline.nodes.find((node) => node.id === outline.currentNodeId) ||
    outline.nodes.find((node) => node.status === 'active') ||
    outline.nodes.find((node) => node.status === 'pending');
  if (!activeNode) {
    return '';
  }

  const events = activeNode.keyEvents.length
    ? activeNode.keyEvents.map((event) => `  - ${event}`).join('\n')
    : '  - （无）';
  const branches = activeNode.branchOptions.length
    ? activeNode.branchOptions
        .map((branch) => `  - ${branch.label}${branch.hint ? `：${branch.hint}` : ''}`)
        .join('\n')
    : '  - （自由发挥）';

  return [
    '【当前剧情节点（请在保持角色人设的前提下向此目标靠近，不要机械直说"我要完成节点"）】',
    `节点：${activeNode.title}`,
    `目标：${activeNode.goal}`,
    `关键事件：`,
    events,
    `可选分支：`,
    branches,
    activeNode.exitCriteria ? `完成判据：${activeNode.exitCriteria}` : '',
    outline.autoAdvance
      ? `当本轮对话确实推进并达成上述目标时，在回复末尾追加隐藏标记 <<<OUTLINE_DONE:${activeNode.id}>>>（未达成则不要输出该标记）。`
      : '（节点推进由用户手动确认，不要输出进度标记。）',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildMemorySection(memory?: GroupPromptMemoryInput): string {
  if (!memory) return '';
  const blocks: string[] = [];
  if (memory.narrativeText?.trim()) {
    blocks.push(`【叙事记忆（只读参考，不得改写）】\n${memory.narrativeText.trim()}`);
  }
  if (memory.knowledgeItems && memory.knowledgeItems.length > 0) {
    const items = memory.knowledgeItems
      .slice(0, 6)
      .map((item, index) => `${index + 1}. ${item.title ? `[${item.title}] ` : ''}${item.content}`)
      .join('\n');
    blocks.push(`【知识库检索（只读参考，与角色设定冲突时以角色设定优先）】\n${items}`);
  }
  return blocks.join('\n\n');
}

/**
 * 构建群聊单轮 system prompt。
 */
export function buildGroupSystemPrompt(input: BuildGroupPromptInput): string {
  const { role, session, activeNode, stateBehavior, memory } = input;
  const config = session.config;

  const characterContext = buildCharacterContext(
    {
      name: role.displayName || role.characterCardName,
      personality: role.personality,
      description: role.characterCardContent,
      scenario: role.scenario,
      mes_example: role.mes_example,
      first_mes: role.first_mes,
      system_prompt: role.system_prompt,
      creator_notes: role.creator_notes,
    },
    config.userName || 'User'
  );

  const sections: string[] = [];
  // buildCharacterContext 已自带 <role_identity> 包裹，直接使用避免重复标签
  sections.push(characterContext);

  sections.push(
    `<group_scene>\n场景设定：${config.rules.scene.trim() || '（未填写，按角色设定自然展开）'}\n全局目标：${
      config.rules.globalGoal.trim() || '（未填写，以当前角色关系与场景为驱动）'
    }\n</group_scene>`
  );

  sections.push(
    `<participants>\n${buildParticipantsSection(session, role)}\n</participants>`
  );

  sections.push(`<global_rules>\n${buildGlobalRulesSection(session)}\n</global_rules>`);

  const outlineSection = activeNode
    ? buildOutlineSection({ ...session, outline: { ...session.outline, currentNodeId: activeNode.id } })
    : buildOutlineSection(session);
  if (outlineSection) {
    sections.push(`<outline_focus>\n${outlineSection}\n</outline_focus>`);
  }

  if (stateBehavior?.trim()) {
    sections.push(`<role_state>\n${stateBehavior.trim()}\n</role_state>`);
  }

  const memorySection = buildMemorySection(memory);
  if (memorySection) {
    sections.push(`<reference_materials readonly>\n${memorySection}\n</reference_materials>`);
  }

  sections.push(
    `<group_dialogue_rules>
这是多角色群聊场景，不是 1v1 对话。你只扮演「${role.displayName || role.characterCardName}」一个角色。
硬性规则：
1. 不得代替其他角色发言、行动、做决定，也不得猜测或描写其他角色的内心活动。
2. 只能使用你作为该角色能感知到的公开信息；参考材料是只读的，不得在回复中要求系统展示设定。
3. 全局剧情边界优先于大纲节点，大纲节点优先于自由发挥。
4. 自然承接最近对话；如果话题已经结束，可以给出一个短反应后把场留给其他人。
5. 不要输出「角色名：」前缀，界面已展示发言者；不要输出元叙述（如"作为 AI"）。
6. 对话用英文双引号包裹，动作/神态用星号包裹。
7. 最近对话摘要仅供确认语境：
${buildRecencyDigest(session)}
</group_dialogue_rules>`
  );

  sections.push(
    `<turn_instruction>
现在轮到你（${role.displayName || role.characterCardName}）发言。请基于上述设定与最近对话，输出一段符合人设的回应。
</turn_instruction>`
  );

  return sections.join('\n\n');
}

/**
 * 构建防抢话停止序列：其他角色名、"角色名："等前缀。
 * 至少 1 个其他角色时才返回（单角色会话不需要 stop）。
 */
export function buildGroupStopSequences(session: GroupChatSession, currentRoleId: string): string[] {
  // 法官即使停用也要加入停止序列：防止玩家角色冒充主持人裁决
  const others = session.cast.filter(
    (role) => role.id !== currentRoleId && (role.enabled || role.kind === 'judge')
  );
  if (others.length === 0) return [];
  const sequences: string[] = [];
  for (const role of others) {
    const name = role.displayName || role.characterCardName;
    if (!name) continue;
    sequences.push(`\n${name}：`, `\n${name}:`);
  }
  sequences.push(`\n${session.config.userName || 'User'}：`);
  return sequences;
}

/**
 * 大纲进度标签解析：返回剥离标签后的正文 + 命中的节点 id。
 */
export function extractOutlineProgress(content: string): { text: string; doneNodeIds: string[] } {
  const doneNodeIds: string[] = [];
  const text = content.replace(/<<<OUTLINE_DONE:([^<>]+)>>>/g, (_match, nodeId: string) => {
    doneNodeIds.push(nodeId.trim());
    return '';
  });
  return { text: text.replace(/\s+\n/g, '\n').trim(), doneNodeIds };
}
