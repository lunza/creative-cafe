/**
 * [2026-12-19 v2.7.0] LAN 对话保存后的自动版本存档（对齐桌面端 saveCharacterTestChat 行为）
 *
 * PC 端每次保存对话都会：chatVersionService.createVersion + versionLinkerService.createLinkedVersion(auto)。
 * LAN 路径（手机端发消息 / 续写 / 自驱 / 编辑 / 压缩 / 恢复）统一调用本函数补齐版本历史，
 * 失败只记日志，不影响主流程返回。
 */

import { chatVersionService } from '../ChatVersionService';
import { versionLinkerService } from '../VersionLinkerService';

export async function autoCreateChatVersion(
  filePath: string,
  charName: string,
  messages: any[]
): Promise<void> {
  try {
    const chatVersionFilePath = await chatVersionService.createVersion(charName, messages as any, {
      creativeId: filePath,
      characterCardId: filePath,
      characterCardName: charName,
      savedAt: Date.now(),
    });
    await versionLinkerService.createLinkedVersion(charName, {
      messages,
      triggerType: 'auto',
      source: 'system',
      description: 'Auto-saved linked version',
      existingChatVersionFilePath: chatVersionFilePath,
    });
  } catch (error) {
    console.error('[lanApiServer] 自动创建对话版本失败:', error);
  }
}
