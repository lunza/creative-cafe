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

// ==================== 多会话（v2.10.0） ====================

/** 默认（历史唯一）会话标识：沿用旧 chatId / 旧聊天文件名，保证存量数据零迁移可读 */
export const DEFAULT_DIALOGUE_SESSION = 'default';

/** 规范化会话标识：仅保留字母数字下划线短横，限制长度，防止路径穿越与非法文件名 */
export function sanitizeDialogueSessionId(raw?: string | null): string {
  const id = String(raw ?? '').trim();
  if (!id || id === DEFAULT_DIALOGUE_SESSION) return DEFAULT_DIALOGUE_SESSION;
  const safe = id.replace(/[^\w-]/g, '').slice(0, 24);
  return safe || DEFAULT_DIALOGUE_SESSION;
}

/**
 * 派生指定会话的 chatId（叙事记忆 / 角色状态 / 状态版本 / 对话历史向量统一使用）。
 * 默认会话继续返回 `cc_<16hex>`（兼容存量数据）；其余会话追加 `_<sessionId>`。
 * 会话删除/切换只影响取值，不改变默认会话的任何既有数据。
 */
export function deriveSessionChatId(
  characterCardId?: string | null,
  characterCardName?: string | null,
  sessionId?: string | null
): string {
  const base = deriveChatId(characterCardId, characterCardName);
  if (!base) return base;
  const sid = sanitizeDialogueSessionId(sessionId);
  return sid === DEFAULT_DIALOGUE_SESSION ? base : `${base}_${sid}`;
}

/** 派生指定会话的聊天文件名键（默认会话沿用 `cf_<16hex>`） */
export function deriveSessionChatFileKey(
  creativeId?: string | null,
  characterCardId?: string | null,
  sessionId?: string | null
): string {
  const base = deriveChatFileKey(creativeId, characterCardId);
  const sid = sanitizeDialogueSessionId(sessionId);
  return sid === DEFAULT_DIALOGUE_SESSION ? base : `${base}_${sid}`;
}

/**
 * [2026-12-27 重点修复] 判断聊天文件名是否已是「当前格式」。
 *
 * ⚠️ 必须包含多会话后缀：`ChatStorageService.migrateLegacyChatFiles` 用它跳过迁移，
 * 若只认 `cf_<16hex>.json`，带会话后缀的 `cf_<16hex>_<sid>.json` 会被误判为旧文件，
 * 在**每次应用启动时被删除或改名覆盖默认会话** —— 表现为「重开/切会话后历史空了，
 * 又被要求选择开局人设」。旧文件的判定与这里严格对应，不能再收紧。
 */
export function isCurrentChatFileName(fileName: string): boolean {
  return /^cf_[0-9a-f]{16}(_[A-Za-z0-9_-]{1,24})?\.json$/.test(String(fileName ?? ''));
}

/**
 * 渲染层「当前活动会话」注册表（按角色卡 id 维度）。
 *
 * 对话链路上有十余处 `resolveDialogueChatId(characterInfo)` 调用（状态 / 记忆 / RAG /
 * 版本等），全部改成显式传参成本高且易漏。此注册表由会话 store 在加载/切换时写入，
 * 对话 helper 同步读取，保证同一次渲染内所有派生 chatId 一致。
 */
const activeSessionByCard = new Map<string, string>();

export function setActiveDialogueSessionId(characterCardId?: string | null, sessionId?: string | null): void {
  const key = normalizeCharacterCardId(characterCardId);
  if (!key) return;
  activeSessionByCard.set(key, sanitizeDialogueSessionId(sessionId));
}

export function getActiveDialogueSessionId(characterCardId?: string | null): string {
  const key = normalizeCharacterCardId(characterCardId);
  if (!key) return DEFAULT_DIALOGUE_SESSION;
  return activeSessionByCard.get(key) ?? DEFAULT_DIALOGUE_SESSION;
}
