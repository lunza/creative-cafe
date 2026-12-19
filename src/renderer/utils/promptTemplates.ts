/**
 * 角色卡编辑智能助手：上下文构建工具
 * 系统提示词已迁入提示词模板服务（模块 ID: character-card.assistant），可在提示词管理中编辑。
 */

/**
 * 构建角色卡上下文文本块。
 * 遍历角色卡所有字段，将已填内容格式化输出，供助手分析。
 */
export function buildAssistantCharacterContext(formValues: Record<string, any>): string {
  const FIELDS: Array<{ key: string; label: string }> = [
    { key: 'name', label: '角色名称' },
    { key: 'nickname', label: '昵称' },
    { key: 'description', label: '描述' },
    { key: 'personality', label: '个性' },
    { key: 'scenario', label: '场景' },
    { key: 'first_mes', label: '初始消息' },
    { key: 'mes_example', label: '对话样例' },
    { key: 'system_prompt', label: '系统提示' },
    { key: 'post_history_instructions', label: '历史记录后指令' },
    { key: 'creator_notes', label: '创建者笔记' },
    { key: 'alternate_greetings', label: '替代问候' },
    { key: 'tags', label: '标签' },
    { key: 'source', label: '来源' },
    { key: 'creator', label: '创建者' },
    { key: 'character_version', label: '版本' },
  ];

  const parts: string[] = [];
  for (const { key, label } of FIELDS) {
    const value = formValues?.[key];
    const displayValue = Array.isArray(value) ? value.join('\n') : (value || '');
    if (!displayValue) continue;
    parts.push(`【${label}】\n${displayValue}`);
  }

  if (parts.length === 0) {
    return '（角色卡目前没有填写任何内容）';
  }
  return parts.join('\n\n');
}
