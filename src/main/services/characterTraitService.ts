/**
 * 角色特征管理服务（主进程）
 *
 * Spec:
 *  - add-asset-and-trait-management / Task 1（v1 基线）
 *  - add-trait-category-grouping / Task 2（v2 升级 + 迁移）
 *
 * 用途：
 *  - 为每个角色卡持久化「视觉特征清单」（如 `white fur, dog girl, black shirt`）
 *  - 在 SD 生成素材时，自动携带该角色的特征 tag，保证角色一致性（毛色/服饰/物种等关键特征不漂移）
 *  - v2 引入分类体系（系统分类 + 自定义分类 + 未分类）与组合方案，支持跨分类启用选择
 *
 * 存储路径设计：
 *  - 根目录：`{userData}/data/character-traits/`
 *  - 单卡目录：`{userData}/data/character-traits/{sanitizeCardId(characterCardId)}/`
 *  - 特征文件：`{userData}/data/character-traits/{sanitizeCardId(characterCardId)}/traits.json`
 *  - 文件结构：`{ characterCardId, version: 2, traits: CharacterTraitItem[], combinations, activeCombinationId }`
 *
 * 与 expressionService 的关系：
 *  - 复用 expressionService 的 `sanitizeCardId` 实现模式（SHA-256 哈希前 16 位），保证同一 characterCardId
 *    在 `character-expressions/` 与 `character-traits/` 目录下映射到同一 hash 子目录（虽然目录相互独立）
 *  - 不复用 expressionService 的实例或存储目录，特征数据独立持久化，互不干扰
 *  - 代码风格（class + 单例导出、JSDoc、try/catch 返回 `{ success, error? }`、日志前缀）与 expressionService 一致
 *
 * 错误处理约定：
 *  - 所有方法包裹 try/catch，永不抛异常
 *  - 错误通过返回值 `{ success: false, error?: string }` 传递
 *  - `loadTraitData` 文件不存在时返回空（不抛异常、不返回 error）
 *  - `clearTraits` 文件不存在视为成功（ENOENT 时返回 `{ success: true }`）
 */

import fs from 'fs/promises';
import * as fsSync from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getUserDataPath } from '../utils/appPath';
import {
  CharacterTraitItem,
  CharacterTraitManifestV2,
  TraitCombination,
  UNCATEGORIZED_CATEGORY_ID,
  genTraitId,
} from '../../shared/types/characterTrait.types';

class CharacterTraitService {
  private traitDir: string;

  constructor() {
    this.traitDir = path.join(getUserDataPath(), 'data', 'character-traits');
    console.log('[CharacterTraitService] Trait directory:', this.traitDir);
    this.ensureDirectoryExists();
  }

  /**
   * 确保特征根目录存在（构造时异步调用一次）。
   * 单卡子目录在 saveTraitData 时按需创建。
   */
  private async ensureDirectoryExists(): Promise<void> {
    try {
      if (!fsSync.existsSync(this.traitDir)) {
        await fs.mkdir(this.traitDir, { recursive: true });
        console.log('[CharacterTraitService] Created trait directory:', this.traitDir);
      }
    } catch (error) {
      // 不抛异常，仅记录；后续 saveTraitData 会再次尝试 mkdir
      console.error('[CharacterTraitService] ensureDirectoryExists failed:', error);
    }
  }

  /**
   * 将 characterCardId（角色卡文件路径字符串，可能含路径分隔符/空格/中文字符）
   * 哈希为文件系统安全的小写目录名。
   *
   * 采用 SHA-256 完整哈希后截取前 16 个十六进制字符：
   *  - 同一 characterCardId 永远映射到同一目录（确定性）
   *  - 不同 characterCardId 几乎不会冲突（SHA-256 抗碰撞性）
   *  - 仅含 [0-9a-f]，对任何文件系统都安全
   *
   * 注意：此实现与 expressionService.sanitizeCardId 完全一致，复用同一哈希逻辑，
   * 保证同一角色卡在 character-expressions / character-traits 目录下 hash 子目录名相同。
   */
  private sanitizeCardId(characterCardId: string): string {
    const hash = crypto.createHash('sha256').update(characterCardId, 'utf8').digest('hex');
    return hash.slice(0, 16);
  }

  /**
   * 获取 traits.json 的绝对路径（不确保存在）。
   */
  private getTraitPath(characterCardId: string): string {
    return path.join(this.traitDir, this.sanitizeCardId(characterCardId), 'traits.json');
  }

  /**
   * 构造空白 v2 manifest（文件不存在或解析失败时返回）。
   *
   * @param characterCardId 角色卡 ID
   */
  private emptyV2Manifest(characterCardId: string): CharacterTraitManifestV2 {
    return {
      characterCardId,
      version: 2,
      appearanceDescription: '',
      traits: [],
      combinations: [],
      activeCombinationId: null,
    };
  }

  /**
   * 防御性补全单个 CharacterTraitItem：缺失字段补默认。
   *
   * 【Spec: add-ai-tag-chinese-translation / Task 8.1 + 8.2】
   * - `translation` 字段透传：AI 生成时产出，编辑/替换时清空为 undefined
   * - 旧数据缺失 translation 时兜底 undefined（前端 Tooltip 不显示）
   * - 非字符串/空字符串时兜底 undefined
   *
   * 【Spec: optimize-trait-translation-and-temp-scheme / Task 3】
   * - `originalText` 字段透传：L3 颜色拆分时设置（记录原始复合标签），手动编辑后清空
   * - 旧数据缺失 originalText 时兜底 undefined（前端不显示拆分图标）
   * - 非字符串/空字符串时兜底 undefined
   *
   * @param raw 原始对象（可能字段缺失/类型不符）
   * @returns 兜底后的 CharacterTraitItem，若 text 非字符串则返回 null
   */
  private normalizeTraitItem(raw: unknown): CharacterTraitItem | null {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    const r = raw as Partial<CharacterTraitItem>;
    if (typeof r.text !== 'string' || !r.text) {
      return null;
    }
    return {
      id: typeof r.id === 'string' && r.id ? r.id : genTraitId(),
      text: r.text,
      categoryId:
        typeof r.categoryId === 'string' && r.categoryId ? r.categoryId : UNCATEGORIZED_CATEGORY_ID,
      enabled: typeof r.enabled === 'boolean' ? r.enabled : true,
      translation:
        typeof r.translation === 'string' && r.translation ? r.translation : undefined,
      originalText:
        typeof r.originalText === 'string' && r.originalText ? r.originalText : undefined,
      weight:
        typeof r.weight === 'number' && r.weight >= 0.1 && r.weight <= 10.0
          ? Math.round(r.weight * 10) / 10
          : undefined,
    };
  }

  /**
   * 读取角色卡的 v2 特征清单（含防御性兜底）。
   *
   * 行为：
   *  - 文件不存在：返回空白 v2 manifest（traits:[], combinations:[], activeCombinationId=null, appearanceDescription:''）
   *  - 解析失败：返回空白 v2 manifest，记录 error 日志
   *  - 字段缺失/类型不符逐项兜底补全
   *
   * @param characterCardId 角色卡 ID（原始路径字符串）
   * @returns 完整 v2 manifest（永不为 null，永不抛异常）
   */
  async loadTraitData(characterCardId: string): Promise<CharacterTraitManifestV2> {
    try {
      if (!characterCardId) {
        console.warn('[CharacterTraitService] loadTraitData: empty characterCardId, returning empty v2');
        return this.emptyV2Manifest(characterCardId);
      }

      const traitPath = this.getTraitPath(characterCardId);

      if (!fsSync.existsSync(traitPath)) {
        // 文件不存在视为空特征，符合 Spec「首次加载无特征文件」场景
        return this.emptyV2Manifest(characterCardId);
      }

      const content = await fs.readFile(traitPath, 'utf8');
      // 采用 permissive 形状，运行时逐字段校验类型并兜底。
      const parsed = JSON.parse(content) as {
        version?: unknown;
        traits?: unknown;
        combinations?: unknown;
        activeCombinationId?: unknown;
        appearanceDescription?: unknown;
        characterCardId?: unknown;
      };

      const appearanceDescription =
        typeof parsed.appearanceDescription === 'string' ? parsed.appearanceDescription : '';

      // 字段缺失/类型不符逐项兜底
      const rawTraits = Array.isArray(parsed.traits) ? parsed.traits : [];
      const traits: CharacterTraitItem[] = rawTraits
        .map((item: unknown) => this.normalizeTraitItem(item))
        .filter((item): item is CharacterTraitItem => item !== null);

      const rawCombinations = Array.isArray(parsed.combinations) ? parsed.combinations : [];
      const combinations = rawCombinations.filter(
        (c: unknown): c is TraitCombination =>
          !!c && typeof c === 'object' &&
          typeof (c as { id?: unknown }).id === 'string' &&
          typeof (c as { name?: unknown }).name === 'string'
      );

      const activeCombinationId =
        typeof parsed.activeCombinationId === 'string'
          ? parsed.activeCombinationId
          : null;

      return {
        characterCardId,
        version: 2,
        ...(appearanceDescription ? { appearanceDescription } : { appearanceDescription: '' }),
        traits,
        combinations,
        activeCombinationId,
      };
    } catch (error) {
      console.error('[CharacterTraitService] loadTraitData failed:', error);
      return this.emptyV2Manifest(characterCardId);
    }
  }

  /**
   * 保存角色卡的 v2 特征清单（原子写入：先 mkdir 再 writeFile）。
   *
   * @param characterCardId 角色卡 ID（原始路径字符串）
   * @param data v2 manifest（version 字段忽略，强制写 2）
   * @returns `{ success: true }` 或 `{ success: false, error?: string }`
   */
  async saveTraitData(
    characterCardId: string,
    data: CharacterTraitManifestV2
  ): Promise<{ success: boolean; error?: string }> {
    try {
      if (!characterCardId) {
        return { success: false, error: 'characterCardId 不能为空' };
      }

      // 防御性规整：traits / combinations / activeCombinationId 兜底
      const safeTraits: CharacterTraitItem[] = Array.isArray(data?.traits)
        ? data.traits
            .map(item => this.normalizeTraitItem(item))
            .filter((item): item is CharacterTraitItem => item !== null)
        : [];

      const safeCombinations = Array.isArray(data?.combinations)
        ? data.combinations.filter(
            (c): c is TraitCombination =>
              !!c && typeof c === 'object' &&
              typeof (c as { id?: unknown }).id === 'string' &&
              typeof (c as { name?: unknown }).name === 'string'
          )
        : [];

      const safeActiveCombinationId =
        typeof data?.activeCombinationId === 'string' ? data.activeCombinationId : null;

      // 外观描述规整：非字符串视为空串（保留字段，便于 UI 直接显示）
      const safeDescription =
        typeof data?.appearanceDescription === 'string' ? data.appearanceDescription : '';

      const manifest: CharacterTraitManifestV2 = {
        characterCardId,
        version: 2,
        ...(safeDescription ? { appearanceDescription: safeDescription } : { appearanceDescription: '' }),
        traits: safeTraits,
        combinations: safeCombinations,
        activeCombinationId: safeActiveCombinationId,
      };

      const traitPath = this.getTraitPath(characterCardId);
      const traitDir = path.dirname(traitPath);

      // 自动创建目录（{recursive: true} 幂等，已存在不报错）
      await fs.mkdir(traitDir, { recursive: true });

      // 写入 traits.json（fs.writeFile 对小文件足够原子；ExpressionManifest 同样模式）
      await fs.writeFile(traitPath, JSON.stringify(manifest, null, 2), 'utf8');
      console.log(
        '[CharacterTraitService] saveTraitData: v2 manifest written to',
        traitPath,
        'traits=',
        safeTraits.length,
        'combinations=',
        safeCombinations.length,
        'activeCombinationId=',
        safeActiveCombinationId,
        'hasDescription=',
        !!safeDescription
      );

      return { success: true };
    } catch (error) {
      console.error('[CharacterTraitService] saveTraitData failed:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * 读取角色卡的外观描述（中文自然语言）。
   *
   * - 文件不存在：返回空串 `''`
   * - 文件损坏/解析失败：返回空串 `''`，记录 error 日志
   * - 字段缺失（旧版 traits.json 无 appearanceDescription）：返回空串 `''`
   *
   * @param characterCardId 角色卡 ID（原始路径字符串）
   * @returns 角色外观描述字符串，不存在时返回空串
   */
  async loadAppearanceDescription(characterCardId: string): Promise<string> {
    try {
      if (!characterCardId) {
        console.warn('[CharacterTraitService] loadAppearanceDescription: empty characterCardId, returning \'\'');
        return '';
      }

      const data = await this.loadTraitData(characterCardId);
      return data.appearanceDescription ?? '';
    } catch (error) {
      console.error('[CharacterTraitService] loadAppearanceDescription failed:', error);
      return '';
    }
  }

  /**
   * 清除角色卡的特征清单（删除 traits.json 文件）。
   *
   * - 文件不存在：视为成功（ENOENT 返回 `{ success: true }`），符合幂等语义
   * - 其他删除失败：返回 `{ success: false, error?: string }`
   *
   * 注意：仅删除 traits.json 文件，不删除单卡子目录（保留目录便于后续写入；
   *      与 expressionService 删除图像时的目录处理策略一致）。
   *
   * @param characterCardId 角色卡 ID（原始路径字符串）
   * @returns `{ success: true }` 或 `{ success: false, error?: string }`
   */
  async clearTraits(characterCardId: string): Promise<{ success: boolean; error?: string }> {
    try {
      if (!characterCardId) {
        return { success: false, error: 'characterCardId 不能为空' };
      }

      const traitPath = this.getTraitPath(characterCardId);

      try {
        await fs.unlink(traitPath);
        console.log('[CharacterTraitService] clearTraits: traits.json removed', traitPath);
      } catch (error) {
        const err = error as NodeJS.ErrnoException;
        // ENOENT：文件本就不存在，视为幂等成功
        if (err.code === 'ENOENT') {
          console.log(
            '[CharacterTraitService] clearTraits: traits.json not found, treat as success',
            traitPath
          );
          return { success: true };
        }
        // 其他错误（权限/EACCES 等）向上抛，由外层 catch 统一捕获
        throw error;
      }

      return { success: true };
    } catch (error) {
      console.error('[CharacterTraitService] clearTraits failed:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }
}

export const characterTraitService = new CharacterTraitService();
