/**
 * LAN / 移动端「活动对话会话」访问入口。
 *
 * [2026-12-27] 多会话：桌面端与手机端共用同一份会话索引
 * （`<userData>/data/memories/dialogue-sessions/cs_<hash>.json`）。
 * 状态 / 叙事记忆 / 向量已按会话 chatId 隔离，聊天记录也必须落在**当前活动会话**上，
 * 否则手机切换会话后消息仍读写默认会话文件（表现为「切了会话内容没变 / 串档」）。
 *
 * 所有 LAN 侧聊天记录读写统一走本模块，禁止再直接调用
 * `chatStorageService.getTestChat(filePath, filePath)` 的默认会话写法。
 */
import { chatStorageService, type TestChatData } from '../ChatStorageService';
import { getDialogueSessionService } from '../dialogueSessionService';
import { deriveSessionChatId, sanitizeDialogueSessionId } from '../../../shared/utils/chatIdentity';

/** 解析角色卡当前活动会话标识（索引不存在时自动按默认会话处理，不写盘） */
export async function resolveActiveSessionId(characterFilePath: string): Promise<string> {
  return sanitizeDialogueSessionId(
    await getDialogueSessionService().getActiveSessionId('', characterFilePath)
  );
}

/** 解析角色卡当前活动会话的 chatId（状态 / 记忆 / 版本统一键） */
export async function resolveActiveChatId(
  characterFilePath: string,
  characterCardName?: string
): Promise<string> {
  const sid = await resolveActiveSessionId(characterFilePath);
  return deriveSessionChatId(characterFilePath, characterCardName, sid);
}

/** 读取当前活动会话的聊天记录 */
export async function getActiveTestChat(characterFilePath: string): Promise<TestChatData | null> {
  const sid = await resolveActiveSessionId(characterFilePath);
  return chatStorageService.getTestChat(characterFilePath, characterFilePath, sid);
}

/**
 * 保存当前活动会话的聊天记录，并同步会话索引元信息（消息数 / 摘要 / 更新时间），
 * 供手机端会话列表直接展示，无需额外扫描聊天文件。
 */
export async function saveActiveTestChat(data: TestChatData): Promise<TestChatData> {
  const sid = await resolveActiveSessionId(data.characterCardId);
  const saved = await chatStorageService.saveTestChat({ ...data, dialogueSessionId: sid });
  try {
    const messages = Array.isArray(saved.messages) ? saved.messages : [];
    const last = [...messages].reverse().find(m => String(m?.content || '').trim());
    await getDialogueSessionService().touch('', data.characterCardId, sid, {
      messageCount: messages.length,
      preview: String(last?.content || '').slice(0, 80),
      title: data.characterCardName,
    });
  } catch (error) {
    console.warn('[LanApi] 同步会话元信息失败（忽略）:', error);
  }
  return saved;
}
