/**
 * 对话多会话（v2.10.0）——渲染层与 preload / 主进程共用的只读视图类型。
 *
 * 会话只在 chatId 与聊天文件名上追加后缀，角色状态 / 叙事记忆 / 状态版本按 chatId
 * 天然隔离；因此这里只需要「会话列表 + 当前活动会话」，不携带任何业务数据。
 */

export interface DialogueSessionMetaView {
  /** 会话标识（'default' 为存量默认会话） */
  id: string;
  /** 展示标题 */
  title: string;
  createdAt: number;
  updatedAt: number;
  /** 消息条数（保存时同步） */
  messageCount: number;
  /** 最近一条消息摘要 */
  preview: string;
  /** 该会话对应的 chatId（状态 / 记忆 / 版本 / 向量统一使用） */
  chatId: string;
}

export interface DialogueSessionList {
  activeSessionId: string;
  sessions: DialogueSessionMetaView[];
}
