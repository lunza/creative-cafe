/**
 * 对话会话标识（chatId）统一派生。
 *
 * [2026-12-18] B-01 修复：
 * 旧规则 chatId = characterCardName || characterCardId，聊天文件按
 * sanitizeFileName(characterCardName).substring(0, 50) 命名。导致：
 *   1) 两个同名角色卡共享聊天文件、叙事记忆、角色状态与向量索引（串档）；
 *   2) 名称前 50 字相同的长名角色也会互相覆盖。
 *
 * 新规则：以 characterCardId（角色卡唯一路径 / id）做稳定哈希，得到固定长度、
 * 文件系统安全、跨端（桌面 / 主进程 / LAN 移动端）一致的会话键 `cc_<16hex>`；
 * 聊天文件名使用 (creativeId + characterCardId) 哈希 `cf_<16hex>`，同一角色卡
 * 在不同创意下各自独立保存消息。
 *
 * 旧数据迁移见主进程 `services/chatIdentityMigration.ts`。
 */

/** 双路 FNV-1a 风格 32 位混合哈希，输出 16 位十六进制（纯 JS，渲染层/主进程通用） */
export function stableHash16(input: string): string {
  const text = String(input ?? '');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (code + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    h2 ^= h2 >>> 13;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

/**
 * 规范化角色卡 id：统一路径分隔符（`\` → `/`）、去尾部斜杠；
 * Windows 盘符路径（桌面端 / LAN 均可能传入）统一小写，避免同一张卡因大小写或斜杠差异
 * 派生不同会话键导致桌面端与移动端命中不到同一份记忆 / 状态。
 */
function normalizeCharacterCardId(raw?: string | null): string {
  let id = String(raw ?? '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (/^[A-Za-z]:\//.test(id)) id = id.toLowerCase();
  return id;
}

/** 旧规则 chatId：角色名优先，缺失回退角色卡 id（仅用于迁移与兼容判断） */
export function getLegacyChatId(
  characterCardName?: string | null,
  characterCardId?: string | null
): string {
  return String(characterCardName || characterCardId || '');
}

/**
 * 派生对话会话键（叙事记忆 / 角色状态 / 状态版本 / 对话历史向量统一使用）。
 * - 正常路径：角色卡 id 存在 → `cc_<16hex>`，只与角色卡身份有关，与显示名无关；
 * - 兜底路径：极少数缺少 cardId 的调用 → `cn_<安全名称片段>`，保留可读性且不与哈希格式冲突。
 */
export function deriveChatId(characterCardId?: string | null, characterCardName?: string | null): string {
  const id = normalizeCharacterCardId(characterCardId);
  if (id) return `cc_${stableHash16(id)}`;
  const name = String(characterCardName ?? '').trim();
  if (!name) return '';
  const safeName = name.replace(/[<>:"/\\|?*\x00-\x1F\s]/g, '_').slice(0, 40);
  return `cn_${safeName}`;
}

/** 派生聊天文件键（聊天记录按 创意 + 角色卡 独立存储，文件名为 `cf_<16hex>.json`） */
export function deriveChatFileKey(creativeId?: string | null, characterCardId?: string | null): string {
  const cardId = normalizeCharacterCardId(characterCardId);
  const creative = String(creativeId ?? '').trim();
  return `cf_${stableHash16(`${creative}\u0000${cardId || 'default'}`)}`;
}
