/**
 * 会话内席位 → 角色卡（一键存卡）。
 *
 * 背景：AI 描述生成的法官 / 角色先作为会话内席位（`characterCardId === ''`）参与，
 * 用户可在工作区把满意的席位沉淀到角色卡库，图片（头像）之后再补。
 *
 * 复用既有能力：
 * - `character.createFromImage`（仅 PNG，主进程校验魔数）
 * - `character.setCharacterState`（写入 `character_state` 状态定义）
 * - `character.getDirectory` / `file.exists`（目录与重名处理）
 */
import type { GroupChatRole } from '../../../../../shared/types/groupChat.types';

/** 1×1 透明 PNG：Canvas 不可用时的兜底，保证主进程 PNG 魔数校验通过。 */
const FALLBACK_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

/** 存卡结果。 */
export interface SaveRoleToCardResult {
  success: boolean;
  path?: string;
  error?: string;
  /** 与新角色卡一致的头像 data URL（用于回填会话席位） */
  avatarDataUrl?: string;
}

/**
 * 纯函数：角色名 → 合法文件名。
 * 保留中文 / 字母 / 数字，其余字符转 `_`，与 `CharacterEditModal` 的命名规则一致。
 */
export function sanitizeCardFileName(name: string): string {
  const trimmed = (name || '').trim();
  const base = trimmed
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '_')
    .replace(/^_+|_+$/g, '');
  return base || '角色';
}

/** 纯函数：剥离 PNG data URL 前缀；非 PNG data URL 返回 null。 */
export function stripPngDataUrl(value?: string): string | null {
  if (!value || !value.startsWith(PNG_DATA_URL_PREFIX)) return null;
  const base64 = value.slice(PNG_DATA_URL_PREFIX.length).trim();
  return base64 || null;
}

/** 纯函数：会话内席位 → 角色卡 `data` 结构。 */
export function buildCharacterCardPayload(role: GroupChatRole): { data: Record<string, unknown> } {
  const name = role.displayName?.trim() || role.characterCardName?.trim() || '未命名角色';
  return {
    data: {
      name,
      description: role.characterCardContent || '',
      personality: role.personality || '',
      scenario: role.scenario || '',
      first_mes: role.first_mes || '',
      mes_example: role.mes_example || '',
      creator_notes: role.creator_notes || '由 AI 生成的群聊/跑团设定一键存档',
      system_prompt: role.system_prompt || '',
      post_history_instructions: '',
      alternate_greetings: [],
      tags: Array.isArray(role.tags) ? role.tags : [],
      creator: '',
      character_version: '1.0',
      extensions: {},
    },
  };
}

/** 用 Canvas 画 256×256 占位头像（角色色背景 + 名字首字）；不可用时返回 null。 */
function drawPlaceholderAvatar(role: GroupChatRole): string | null {
  if (typeof document === 'undefined') return null;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const context = canvas.getContext('2d');
    if (!context) return null;

    context.fillStyle = role.color || '#6366f1';
    context.fillRect(0, 0, 256, 256);

    const initial =
      (role.displayName || role.characterCardName || '?').trim().slice(0, 1) || '?';
    context.fillStyle = '#ffffff';
    context.font = 'bold 120px "Microsoft YaHei", "PingFang SC", sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(initial.toUpperCase(), 128, 132);

    return stripPngDataUrl(canvas.toDataURL('image/png'));
  } catch (error) {
    console.warn('[GroupChat][saveRoleToCard] 占位头像绘制失败，改用兜底图:', error);
    return null;
  }
}

/**
 * 纯函数（坏境无关）：决定用于创建角色卡的 PNG base64。
 * 已有 PNG 头像直接复用；否则尝试 Canvas 占位图；都不可用时回退 1×1 PNG。
 */
export function resolveAvatarBase64(role: GroupChatRole): string {
  return stripPngDataUrl(role.avatarDataUrl) ?? drawPlaceholderAvatar(role) ?? FALLBACK_PNG_BASE64;
}

/** 兼容异步调用方（Canvas 绘制本身是同步的）。 */
export async function buildRoleAvatarBase64(role: GroupChatRole): Promise<string> {
  return resolveAvatarBase64(role);
}

/** 在角色卡目录中找一个不冲突的文件名（`名字.png`、`名字-2.png`…）。 */
async function resolveUniquePath(directory: string, baseName: string): Promise<string> {
  const prefix = directory.replace(/[/\\]+$/, '');
  for (let index = 1; index <= 50; index += 1) {
    const fileName = index === 1 ? `${baseName}.png` : `${baseName}-${index}.png`;
    const fullPath = `${prefix}/${fileName}`;
    const exists = await window.electronAPI.file.exists(fullPath);
    if (!exists) return fullPath;
  }
  return `${prefix}/${baseName}-${Date.now()}.png`;
}

/**
 * 把会话内席位保存为角色卡。
 * 失败返回 `{ success:false, error }`，不抛异常（由 UI 展示提示）。
 */
export async function saveRoleToCard(role: GroupChatRole): Promise<SaveRoleToCardResult> {
  try {
    const directory = await window.electronAPI.character.getDirectory();
    if (!directory) return { success: false, error: '角色卡目录为空，请先在设置中配置' };

    const baseName = sanitizeCardFileName(role.displayName || role.characterCardName);
    const avatarBase64 = await buildRoleAvatarBase64(role);
    const fullPath = await resolveUniquePath(directory, baseName);

    const created = await window.electronAPI.character.createFromImage(
      fullPath,
      avatarBase64,
      buildCharacterCardPayload(role)
    );
    if (!created.success) {
      return { success: false, error: created.error || '创建角色卡失败' };
    }

    if (Array.isArray(role.stateDefs) && role.stateDefs.length > 0) {
      try {
        await window.electronAPI.character.setCharacterState(fullPath, role.stateDefs);
      } catch (error) {
        console.warn('[GroupChat][saveRoleToCard] 状态定义写入失败（角色卡已创建）:', error);
      }
    }

    // 角色卡库列表缓存按目录指纹失效，这里主动刷新，避免「保存后列表看不到」
    try {
      const { useDataStore } = await import('../../../../stores/dataStore');
      await useDataStore.getState().fetchCharacters();
    } catch (error) {
      console.warn('[GroupChat][saveRoleToCard] 刷新角色列表失败:', error);
    }

    return {
      success: true,
      path: fullPath,
      avatarDataUrl: `${PNG_DATA_URL_PREFIX}${avatarBase64}`,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
