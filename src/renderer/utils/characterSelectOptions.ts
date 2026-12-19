/**
 * 角色卡选择器选项构建（[2026-12-18] 支持同名角色卡）。
 *
 * 背景：角色卡允许重名（正常业务逻辑），但各模块（记忆中心 / 质检中心 / 风格中心 /
 * 对话头部快速切换 / 角色选择面板）此前只显示 `characterName || name`，重名角色在列表中
 * 完全无法区分，且按名称搜索会同时命中多个卡，容易选错导致查看 / 清理错角色的记忆或状态。
 *
 * 规则：
 *  - 名称唯一：保持原样显示「角色名」（不打扰绝大多数场景）；
 *  - 出现重名：显示「角色名（文件名）」，同名文件再冲突时显示「角色名（父目录/文件名）」，
 *    仍冲突或缺失文件名时追加路径短哈希，保证最终标签全局唯一；
 *  - value 始终使用角色卡路径（唯一身份），搜索同时匹配显示标签与路径。
 */
import { stableHash16 } from '@shared/utils/chatIdentity';

export interface CharacterLike {
  path?: string;
  fileName?: string;
  characterName?: string;
  name?: string;
}

export interface CharacterSelectOption {
  value: string;
  label: string;
  /** 悬停提示：完整路径，便于同名角色进一步确认 */
  title: string;
}

/** 原始显示名（不做去重；用于头像占位等仅需角色名的场景） */
export function getCharacterRawName(character?: CharacterLike | null): string {
  const name = String(character?.characterName || character?.name || '').trim();
  return name || '未命名角色';
}

function normalizePath(character?: CharacterLike | null): string {
  return String(character?.path || '').replace(/\\/g, '/').trim();
}

/** 取角色卡文件名（如 `爱丽丝.png`）；优先显式 fileName，否则从路径末尾取 */
export function getCharacterFileName(character?: CharacterLike | null): string {
  const explicit = String(character?.fileName || '').trim();
  if (explicit) return explicit;
  const normalized = normalizePath(character);
  if (!normalized) return '';
  const segments = normalized.split('/').filter(Boolean);
  return segments[segments.length - 1] || '';
}

function getParentFolder(character?: CharacterLike | null): string {
  const normalized = normalizePath(character);
  const segments = normalized.split('/').filter(Boolean);
  return segments.length >= 2 ? segments[segments.length - 2] : '';
}

function characterKey(character: CharacterLike): string {
  return String(character?.path || getCharacterFileName(character) || getCharacterRawName(character));
}

/**
 * 生成 角色卡路径 → 去除歧义后的显示名 映射。
 * 仅在存在重名时为重名项追加区分信息，唯一名称保持简洁。
 */
export function buildCharacterLabelMap(characters: CharacterLike[] | null | undefined): Map<string, string> {
  const list = Array.isArray(characters) ? characters : [];
  const groups = new Map<string, CharacterLike[]>();
  for (const character of list) {
    const rawName = getCharacterRawName(character);
    const group = groups.get(rawName);
    if (group) group.push(character);
    else groups.set(rawName, [character]);
  }

  const labels = new Map<string, string>();
  for (const [rawName, group] of groups) {
    if (group.length === 1) {
      labels.set(characterKey(group[0]), rawName);
      continue;
    }
    // 重名组：按文件名 → 父目录/文件名 → 路径短哈希 逐级区分
    const fileNameCounts = new Map<string, number>();
    for (const character of group) {
      const fileName = getCharacterFileName(character) || '未知文件';
      fileNameCounts.set(fileName, (fileNameCounts.get(fileName) || 0) + 1);
    }
    const used = new Set<string>();
    for (const character of group) {
      const fileName = getCharacterFileName(character);
      const fallbackFile = fileName || '未知文件';
      let label: string;
      if ((fileNameCounts.get(fallbackFile) || 0) <= 1) {
        label = `${rawName}（${fallbackFile}）`;
      } else {
        const parent = getParentFolder(character);
        label = parent
          ? `${rawName}（${parent}/${fallbackFile}）`
          : `${rawName}（${fallbackFile}）`;
      }
      if (!fileName || used.has(label)) {
        const key = characterKey(character);
        label = `${rawName}（${fallbackFile}·${stableHash16(key).slice(0, 6)}）`;
      }
      used.add(label);
      labels.set(characterKey(character), label);
    }
  }

  // 全局唯一兜底：若某条生成标签恰好与其它角色的原始名相同，则统一追加路径短哈希
  const labelCounts = new Map<string, number>();
  for (const label of labels.values()) {
    labelCounts.set(label, (labelCounts.get(label) || 0) + 1);
  }
  for (const character of list) {
    const key = characterKey(character);
    const label = labels.get(key);
    if (!label) continue;
    if ((labelCounts.get(label) || 0) > 1) {
      labels.set(key, `${label} · ${stableHash16(key).slice(0, 6)}`);
    }
  }
  return labels;
}

/** 获取单个角色卡的去除歧义显示名（未命中时回退原始名） */
export function getCharacterDisplayLabel(
  characters: CharacterLike[] | null | undefined,
  targetPath: string
): string {
  const map = buildCharacterLabelMap(characters);
  return map.get(String(targetPath || '')) || getCharacterRawName(
    (Array.isArray(characters) ? characters : []).find((c) => String(c?.path || '') === String(targetPath || ''))
  );
}

/** 构建 antd Select 选项：value=角色卡路径，label=去除歧义显示名 */
export function buildCharacterSelectOptions(characters: CharacterLike[] | null | undefined): CharacterSelectOption[] {
  const list = Array.isArray(characters) ? characters : [];
  const labels = buildCharacterLabelMap(list);
  return list
    .filter((c) => Boolean(c?.path))
    .map((c) => {
      const value = String(c.path);
      return {
        value,
        label: labels.get(characterKey(c)) || getCharacterRawName(c),
        title: normalizePath(c) || value,
      };
    });
}

/** Select 搜索过滤：同时匹配显示标签与角色卡路径（支持空格分词、忽略大小写） */
export function matchCharacterOption(input: string, option?: { label?: unknown; value?: unknown } | null): boolean {
  const keyword = String(input || '').trim().toLowerCase();
  if (!keyword) return true;
  const haystack = `${String(option?.label ?? '')} ${String(option?.value ?? '')}`.toLowerCase();
  return keyword.split(/\s+/).every((term) => haystack.includes(term));
}
