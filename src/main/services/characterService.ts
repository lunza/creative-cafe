import fs from 'fs/promises';
import * as fsSync from 'fs';
import path from 'path';
import { CharacterCard } from '@lenml/char-card-reader';
import { optimizerService } from './optimizerService';
import extract from 'png-chunks-extract';
import PNGtext from 'png-chunk-text';
import { crc32 } from 'crc';
import { pathService } from './pathService';
import { getStorageService } from './storageService';
import { resolveStateDefs } from '../../shared/characterState/presets';
import type { CharacterStateDef } from '../../shared/characterState/types';
// [2026-12-06] 角色列表元数据落盘缓存：消除每次冷启动重复解析全部角色卡
import {
  buildCharacterListFingerprint,
  buildCharacterFileFingerprint,
  readCharacterListCache,
  writeCharacterListCache,
  deleteCharacterListCache,
} from './characterListCache';
import { getUserDataPath } from '../utils/appPath';

/**
 * Encodes PNG chunks into a PNG file format buffer.
 * @param {Array<{ name: string; data: Uint8Array }>} chunks Array of PNG chunks
 * @returns {Uint8Array} Encoded PNG data
 * @copyright Based on https://github.com/hughsk/png-chunks-encode (MIT)
 */
function encode(chunks: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const uint8 = new Uint8Array(4);
  const int32 = new Int32Array(uint8.buffer);
  const uint32 = new Uint32Array(uint8.buffer);

  let totalSize = 8;
  let idx = totalSize;

  for (let i = 0; i < chunks.length; i++) {
    totalSize += chunks[i].data.length;
    totalSize += 12;
  }

  const output = new Uint8Array(totalSize);

  output[0] = 0x89;
  output[1] = 0x50;
  output[2] = 0x4E;
  output[3] = 0x47;
  output[4] = 0x0D;
  output[5] = 0x0A;
  output[6] = 0x1A;
  output[7] = 0x0A;

  for (let i = 0; i < chunks.length; i++) {
    const { name, data } = chunks[i];
    const size = data.length;
    const nameChars = [
      name.charCodeAt(0),
      name.charCodeAt(1),
      name.charCodeAt(2),
      name.charCodeAt(3),
    ];

    uint32[0] = size;
    output[idx++] = uint8[3];
    output[idx++] = uint8[2];
    output[idx++] = uint8[1];
    output[idx++] = uint8[0];

    output[idx++] = nameChars[0];
    output[idx++] = nameChars[1];
    output[idx++] = nameChars[2];
    output[idx++] = nameChars[3];

    for (let j = 0; j < size;) {
      output[idx++] = data[j++];
    }

    const crc = crc32(data, crc32(new Uint8Array(nameChars)));

    int32[0] = crc;
    output[idx++] = uint8[3];
    output[idx++] = uint8[2];
    output[idx++] = uint8[1];
    output[idx++] = uint8[0];
  }

  return output;
}

export { encode };

class CharacterService {
  private characterDir: string;
  /**
   * 【重点标记 - 页面进入性能】角色列表元数据缓存。
   * 原 listCharacters 每次进页面都对全部角色卡（本机 31 张 PNG / 90.8MB）完整读盘
   * 并解析 CharacterCard，Dashboard/角色管理/创作中心重复付出这份开销。
   * 缓存以「文件名 + size + mtime」指纹失效，写/删/导入/切换目录时主动清空，
   * 既保留正确性又避免每次进页面重复读 90MB。
   */
  private listCache: { fingerprint: string; items: any[] } | null = null;
  private listInflight: Promise<any[]> | null = null;
  private listGeneration = 0;

  constructor() {
    // 从 pathService 获取解析后的角色卡路径
    this.characterDir = pathService.getCustomPath('character');
    console.log('Character directory (from pathService):', this.characterDir);
  }

  async listCharacters() {
    try {
      const files = (await fs.readdir(this.characterDir))
        .filter(f => f.endsWith('.png') || f.endsWith('.jpg') || f.endsWith('.jpeg') || f.endsWith('.webp'))
        .sort();

      // 先 stat 建指纹：命中缓存时只做轻量 stat，不再读整张卡
      const entries = await Promise.all(
        files.map(async file => {
          const filePath = path.join(this.characterDir, file);
          const stats = await fs.stat(filePath);
          return { file, filePath, stats };
        })
      );
      const fingerprint = buildCharacterListFingerprint(
        entries.map((e) => ({ file: e.file, size: e.stats.size, mtimeMs: e.stats.mtimeMs }))
      );

      if (this.listCache && this.listCache.fingerprint === fingerprint) {
        console.log(`[CharacterService] listCharacters 命中缓存（${entries.length} 张卡，跳过读盘解析）`);
        return this.listCache.items;
      }
      // 并发进入多个页面时只解析一次
      if (this.listInflight) {
        return this.listInflight;
      }

      const generation = this.listGeneration;
      const cachePath = this.getListCachePath();
      this.listInflight = (async () => {
        // [2026-12-06] 按单张卡复用磁盘缓存：重启后未变化的卡跳过读盘与解析，
        // 新增/修改的卡只解析它自己，不会因为一张卡变化重解析整份列表。
        const diskCache = await readCharacterListCache(cachePath, this.characterDir);
        let reused = 0;
        let parsedCount = 0;

        // [2026-12-06] 首次冷启动仍需真实解析：使用小并发 + 每张卡后让出事件循环。
        // 解析总耗时不变，但不会让 31 张卡的连续 CPU 解析把主进程 IPC 全部堵死
        // （此前 Promise.all 会让启动期其他请求一起「假死」数秒）。
        const results: any[] = new Array(entries.length);
        let cursor = 0;
        const parseEntry = async ({ file, filePath, stats }: (typeof entries)[number]) => {
          let characterName = '';
          let version = '';
          let creator = '';
          let tags: string[] = [];
          let cardVersion: 'v1' | 'v2' | 'v3' = 'v1';

          try {
            const characterData = await this.readCharacter(filePath);
            if (characterData && characterData.data) {
              characterName = characterData.data.name || '';
              version = characterData.data.character_version || '';
              creator = characterData.data.creator || '';
              tags = characterData.data.tags || [];
              cardVersion = this.detectCharacterVersion(characterData);
            }
          } catch (error) {
            console.error('Failed to read character info for', file, error);
          }

          return {
            name: file,
            path: filePath,
            size: stats.size,
            modified: stats.mtime,
            characterName,
            version,
            creator,
            tags,
            cardVersion
          };
        };
        const workerCount = Math.min(4, entries.length);
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (true) {
              const index = cursor++;
              if (index >= entries.length) return;
              const entry = entries[index];
              const fileFingerprint = buildCharacterFileFingerprint({
                size: entry.stats.size,
                mtimeMs: entry.stats.mtimeMs,
              });
              const cached = diskCache?.get(entry.file);
              if (cached && cached.fingerprint === fileFingerprint) {
                results[index] = cached.item;
                reused++;
                continue;
              }
              results[index] = await parseEntry(entry);
              parsedCount++;
              // 让出宏任务队列：启动期 setting:load 等 IPC 能插队响应
              await new Promise<void>((resolve) => setImmediate(resolve));
            }
          })
        );
        const characters = results;
        // 写入期间目录若发生变化（generation 递增），不缓存这份可能过期的结果
        if (generation === this.listGeneration) {
          this.listCache = { fingerprint, items: characters };
          // [2026-12-06] 落盘缓存：按单卡指纹保存，下次只需解析变化的卡
          const cacheEntries = entries.map((entry, index) => ({
            file: entry.file,
            fingerprint: buildCharacterFileFingerprint({
              size: entry.stats.size,
              mtimeMs: entry.stats.mtimeMs,
            }),
            item: characters[index],
          }));
          void writeCharacterListCache(cachePath, this.characterDir, cacheEntries).catch((err) => {
            console.warn('[CharacterService] 写入角色列表磁盘缓存失败（忽略）:', err instanceof Error ? err.message : err);
          });
          if (reused > 0) {
            console.log(`[CharacterService] listCharacters 缓存复用 ${reused} 张，新解析 ${parsedCount} 张`);
          }
        }
        return characters;
      })();

      try {
        return await this.listInflight;
      } finally {
        this.listInflight = null;
      }
    } catch (error) {
      console.error('Failed to list characters:', error);
      return [];
    }
  }

  /** 角色列表磁盘缓存路径（与内存缓存同一份数据） */
  private getListCachePath(): string {
    return path.join(getUserDataPath(), 'data', 'character-list-cache.json');
  }

  /** 角色卡目录内容变化后清空列表缓存（写/删/导入/切换目录时调用）。 */
  private invalidateListCache() {
    this.listCache = null;
    this.listGeneration++;
    // 指纹不匹配本身会失效，这里主动删除是为了同尺寸/同 mtime 的极端覆盖场景
    void deleteCharacterListCache(this.getListCachePath());
  }

  detectCharacterVersion(data: any): 'v1' | 'v2' | 'v3' {
    if (data.spec === 'chara_card_v3') return 'v3';
    if (data.spec === 'chara_card_v2') return 'v2';
    return 'v1';
  }

  async readCharacter(filePath: string) {
    try {
      const fileBuffer = await fs.readFile(filePath);
      const card = await CharacterCard.from_file(fileBuffer);
      const specV3 = card.toSpecV3();
      
      return specV3;
    } catch (error) {
      console.error('Failed to read character:', error);
      return null;
    }
  }

  async writeCharacter(filePath: string, data: any) {
    try {
      if (!filePath.endsWith('.png')) {
        return { success: false, error: 'Only PNG format is supported for character cards' };
      }

      const image = await fs.readFile(filePath);
      const chunks = extract(new Uint8Array(image));
      const tEXtChunks = chunks.filter(chunk => chunk.name === 'tEXt');

      for (const tEXtChunk of tEXtChunks) {
        const chunkData = PNGtext.decode(tEXtChunk.data);
        if (chunkData.keyword.toLowerCase() === 'chara' || chunkData.keyword.toLowerCase() === 'ccv3') {
          chunks.splice(chunks.indexOf(tEXtChunk), 1);
        }
      }

      const v2Data = JSON.stringify(data.data);
      const base64EncodedData = Buffer.from(v2Data, 'utf8').toString('base64');
      chunks.splice(-1, 0, PNGtext.encode('chara', base64EncodedData));

      try {
        const v3Data = {
          spec: 'chara_card_v3',
          spec_version: '3.0',
          data: data.data
        };

        const base64EncodedData = Buffer.from(JSON.stringify(v3Data), 'utf8').toString('base64');
        chunks.splice(-1, 0, PNGtext.encode('ccv3', base64EncodedData));
      } catch (error) {
        console.error('Error adding v3 chunk:', error);
      }

      const newBuffer = Buffer.from(encode(chunks));
      await fs.writeFile(filePath, newBuffer);
      console.log(`Character card saved as PNG: ${filePath}`);
      this.invalidateListCache();
      
      return { success: true };
    } catch (error) {
      console.error('Failed to write character:', error);
      return { success: false, error };
    }
  }

  /**
   * 从图片创建角色卡PNG（用于新建角色卡）
   * @param filePath 输出文件路径
   * @param imageDataBase64 图片的base64数据（不含data:image/png;base64,前缀）
   * @param characterData 角色卡数据
   */
  async createCharacterFromImage(
    filePath: string, 
    imageDataBase64: string, 
    characterData: any
  ): Promise<{ success: boolean; error?: string }> {
    try {
      console.log(`[CharacterService] createCharacterFromImage 开始`);
      console.log(`[CharacterService] filePath: ${filePath}`);
      console.log(`[CharacterService] imageDataBase64 长度: ${imageDataBase64.length}`);
      console.log(`[CharacterService] characterData.data 字段: ${Object.keys(characterData.data || {}).join(', ')}`);
      
      if (!filePath.endsWith('.png')) {
        console.error(`[CharacterService] 文件不是PNG格式: ${filePath}`);
        return { success: false, error: '仅支持PNG格式的角色卡' };
      }

      // 检查并创建目录
      const dir = path.dirname(filePath);
      console.log(`[CharacterService] 目标目录: ${dir}`);
      
      try {
        await fs.access(dir);
        console.log(`[CharacterService] 目录存在，可访问`);
      } catch (accessError) {
        console.log(`[CharacterService] 目录不存在，尝试创建: ${dir}`);
        await fs.mkdir(dir, { recursive: true });
        console.log(`[CharacterService] 目录创建成功`);
      }

      // 检查文件是否已存在
      try {
        await fs.access(filePath);
        console.log(`[CharacterService] 警告: 文件已存在，将被覆盖: ${filePath}`);
      } catch {
        console.log(`[CharacterService] 文件不存在，将创建新文件`);
      }

      // 解码base64图片数据
      console.log(`[CharacterService] 步骤1: 解码base64图片数据...`);
      let imageBuffer: Buffer;
      try {
        imageBuffer = Buffer.from(imageDataBase64, 'base64');
        console.log(`[CharacterService] 图片Buffer大小: ${imageBuffer.length} bytes`);
        
        // 验证PNG魔数
        if (imageBuffer.length < 8) {
          throw new Error(`图片数据太小: ${imageBuffer.length} bytes`);
        }
        const pngMagic = imageBuffer.slice(0, 8).toString('hex');
        console.log(`[CharacterService] PNG魔数: ${pngMagic}`);
        if (pngMagic !== '89504e470d0a1a0a') {
          throw new Error(`不是有效的PNG文件，魔数: ${pngMagic}`);
        }
      } catch (decodeError) {
        console.error(`[CharacterService] 图片解码失败:`, decodeError);
        return { success: false, error: `图片解码失败: ${decodeError instanceof Error ? decodeError.message : String(decodeError)}` };
      }
      
      // 提取PNG chunks
      console.log(`[CharacterService] 步骤2: 提取PNG chunks...`);
      let chunks: PngChunk[];
      try {
        chunks = extract(new Uint8Array(imageBuffer));
        console.log(`[CharacterService] 提取到 ${chunks.length} 个chunks`);
      } catch (extractError) {
        console.error(`[CharacterService] PNG chunks提取失败:`, extractError);
        return { success: false, error: `PNG解析失败: ${extractError instanceof Error ? extractError.message : String(extractError)}` };
      }
      
      // 移除已有的chara和ccv3 chunks（如果存在）
      console.log(`[CharacterService] 步骤3: 移除已有角色数据chunks...`);
      const tEXtChunks = chunks.filter(chunk => chunk.name === 'tEXt');
      console.log(`[CharacterService] 找到 ${tEXtChunks.length} 个tEXt chunks`);
      let removedCount = 0;
      for (const tEXtChunk of tEXtChunks) {
        const chunkData = PNGtext.decode(tEXtChunk.data);
        if (chunkData.keyword.toLowerCase() === 'chara' || chunkData.keyword.toLowerCase() === 'ccv3') {
          chunks.splice(chunks.indexOf(tEXtChunk), 1);
          removedCount++;
          console.log(`[CharacterService] 移除已有chunk: ${chunkData.keyword}`);
        }
      }
      console.log(`[CharacterService] 共移除 ${removedCount} 个角色数据chunks`);

      // 添加v2 chara chunk
      console.log(`[CharacterService] 步骤4: 添加v2 chara chunk...`);
      try {
        const v2Data = JSON.stringify(characterData.data);
        console.log(`[CharacterService] v2数据大小: ${v2Data.length} 字符`);
        const base64EncodedV2 = Buffer.from(v2Data, 'utf8').toString('base64');
        console.log(`[CharacterService] v2 base64长度: ${base64EncodedV2.length}`);
        chunks.splice(-1, 0, PNGtext.encode('chara', base64EncodedV2));
        console.log(`[CharacterService] v2 chara chunk添加成功`);
      } catch (v2Error) {
        console.error(`[CharacterService] 添加v2 chunk失败:`, v2Error);
        return { success: false, error: `添加v2角色数据失败: ${v2Error instanceof Error ? v2Error.message : String(v2Error)}` };
      }

      // 添加v3 ccv3 chunk
      console.log(`[CharacterService] 步骤5: 添加v3 ccv3 chunk...`);
      try {
        const v3Data = {
          spec: 'chara_card_v3',
          spec_version: '3.0',
          data: characterData.data
        };
        const base64EncodedV3 = Buffer.from(JSON.stringify(v3Data), 'utf8').toString('base64');
        chunks.splice(-1, 0, PNGtext.encode('ccv3', base64EncodedV3));
        console.log(`[CharacterService] v3 ccv3 chunk添加成功`);
      } catch (v3Error) {
        console.error(`[CharacterService] 添加v3 chunk失败:`, v3Error);
        return { success: false, error: `添加v3角色数据失败: ${v3Error instanceof Error ? v3Error.message : String(v3Error)}` };
      }

      // 编码并保存PNG
      console.log(`[CharacterService] 步骤6: 编码PNG并保存...`);
      try {
        const newBuffer = Buffer.from(encode(chunks));
        console.log(`[CharacterService] 编码后PNG大小: ${newBuffer.length} bytes`);
        await fs.writeFile(filePath, newBuffer);
        console.log(`[CharacterService] 文件写入成功: ${filePath}`);
        
        // 验证文件写入
        const writtenStats = await fs.stat(filePath);
        console.log(`[CharacterService] 写入文件大小: ${writtenStats.size} bytes`);
        console.log(`[CharacterService] Character card created from image: ${filePath}`);
        this.invalidateListCache();
        
        return { success: true };
      } catch (writeError) {
        console.error(`[CharacterService] 文件写入失败:`, writeError);
        return { success: false, error: `文件保存失败: ${writeError instanceof Error ? writeError.message : String(writeError)}` };
      }
    } catch (error) {
      console.error('[CharacterService] createCharacterFromImage 总异常:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  async importCharacter(sourcePath: string, fileName: string): Promise<{ success: boolean; targetPath?: string; error?: string }> {
    try {
      await fs.mkdir(this.characterDir, { recursive: true });
      
      const targetPath = path.join(this.characterDir, fileName);
      
      if (await fs.stat(targetPath).then(() => true).catch(() => false)) {
        console.log(`Character card already exists, overwriting: ${fileName}`);
      }
      
      await fs.copyFile(sourcePath, targetPath);
      
      console.log(`Character card imported successfully: ${fileName} -> ${targetPath}`);
      this.invalidateListCache();
      return { success: true, targetPath };
    } catch (error) {
      console.error('Failed to import character:', error);
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Import failed' 
      };
    }
  }

  async deleteCharacter(filePath: string) {
    try {
      await fs.unlink(filePath);
      this.invalidateListCache();
      return { success: true };
    } catch (error) {
      console.error('Failed to delete character:', error);
      return { success: false, error };
    }
  }

  async optimizeCharacter(filePath: string) {
    try {
      const data = await this.readCharacter(filePath);
      if (!data) return { success: false, error: 'Failed to read character' };

      const optimized = await optimizerService.optimizeCharacter(data);
      await this.writeCharacter(filePath, optimized);

      return { success: true, optimized };
    } catch (error) {
      console.error('Failed to optimize character:', error);
      return { success: false, error };
    }
  }

  setCharacterDir(dir: string) {
    this.characterDir = dir;
    this.invalidateListCache();
    console.log('Character directory set to:', dir);
  }

  /**
   * 动态获取角色卡路径（解决初始化时机问题）
   */
  getCharacterDir(): string {
    return this.characterDir;
  }

  async testReadCharacter(filePath: string) {
    try {
      console.log('Testing character file:', filePath);
      const fileBuffer = await fs.readFile(filePath);
      const card = await CharacterCard.from_file(fileBuffer);
      console.log('CharacterCard object:', card);
      const specV3 = card.toSpecV3();
      console.log('SpecV3 object:', specV3);
      console.log('SpecV3 data:', specV3.data);
      console.log('All fields in data:', Object.keys(specV3.data));
      this.logNestedFields(specV3.data, '');
      return specV3;
    } catch (error) {
      console.error('Failed to test read character:', error);
      return null;
    }
  }

  private logNestedFields(obj: any, prefix: string) {
    if (typeof obj === 'object' && obj !== null) {
      for (const [key, value] of Object.entries(obj)) {
        const fullPath = prefix ? `${prefix}.${key}` : key;
        console.log(`Field: ${fullPath}`);
        if (typeof value === 'object' && value !== null) {
          this.logNestedFields(value, fullPath);
        }
      }
    }
  }

  /**
   * raw 级读取角色卡数据（不经过 char-card-reader 的 toSpecV3 白名单过滤）。
   * 直接解 PNG tEXt chunk（优先 v3 ccv3，回退 v2 chara），
   * 保证 worldBooks 等非标准字段在 PC 端关系读写链路中保真不丢（§7.55）。
   * @returns 与 toSpecV3 同构的 { spec, spec_version, data }；失败返回 null
   */
  async readRawCardData(filePath: string): Promise<{ spec?: string; spec_version?: string; data: Record<string, unknown> } | null> {
    try {
      const buf = await fs.readFile(filePath);
      const chunks = extract(new Uint8Array(buf));
      let ccv3: any = null;
      let chara: any = null;
      for (const chunk of chunks) {
        if (chunk.name !== 'tEXt') continue;
        try {
          const decoded = PNGtext.decode(chunk.data);
          if (decoded.keyword.toLowerCase() === 'ccv3') {
            ccv3 = JSON.parse(Buffer.from(decoded.text, 'base64').toString('utf8'));
          } else if (decoded.keyword.toLowerCase() === 'chara') {
            chara = JSON.parse(Buffer.from(decoded.text, 'base64').toString('utf8'));
          }
        } catch { /* 忽略损坏 chunk */ }
      }
      if (ccv3 && typeof ccv3.data === 'object' && ccv3.data) {
        return { spec: 'chara_card_v3', spec_version: '3.0', data: ccv3.data };
      }
      if (chara && typeof chara.data === 'object' && chara.data) {
        return { data: chara.data };
      }
      return null;
    } catch (error) {
      console.error('Failed to read raw card data:', error);
      return null;
    }
  }

  async getWorldBookRelations(characterFilePath: string): Promise<Array<{ worldBookPath: string; enabled: boolean; priority: number; filterTags?: string[] }>> {
    try {
      // raw 读取，避免 toSpecV3 白名单过滤丢弃 worldBooks（§7.55）
      const data: any = await this.readRawCardData(characterFilePath);
      if (!data || !data.data) return [];
      
      const worldBooks = data.data.worldBooks || [];
      return worldBooks;
    } catch (error) {
      console.error('Failed to get world book relations:', error);
      return [];
    }
  }

  async setWorldBookRelations(characterFilePath: string, relations: Array<{ worldBookPath: string; enabled: boolean; priority: number; filterTags?: string[] }>): Promise<{ success: boolean; error?: string }> {
    try {
      // raw 读取，保留 worldBooks 等非标准字段后整组替换
      const data: any = await this.readRawCardData(characterFilePath);
      if (!data || !data.data) {
        return { success: false, error: '无法读取角色卡数据' };
      }

      data.data.worldBooks = relations;
      
      const result = await this.writeCharacter(characterFilePath, data);
      return result;
    } catch (error) {
      console.error('Failed to set world book relations:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  async addWorldBookRelation(characterFilePath: string, worldBookPath: string, enabled: boolean = true, priority: number = 5, filterTags?: string[]): Promise<{ success: boolean; error?: string }> {
    try {
      const relations = await this.getWorldBookRelations(characterFilePath);
      
      const exists = relations.some(r => r.worldBookPath === worldBookPath);
      if (exists) {
        return { success: false, error: '该世界书已关联' };
      }

      relations.push({ worldBookPath, enabled, priority, filterTags });
      
      return await this.setWorldBookRelations(characterFilePath, relations);
    } catch (error) {
      console.error('Failed to add world book relation:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  async removeWorldBookRelation(characterFilePath: string, worldBookPath: string): Promise<{ success: boolean; error?: string }> {
    try {
      const relations = await this.getWorldBookRelations(characterFilePath);
      const filtered = relations.filter(r => r.worldBookPath !== worldBookPath);
      
      return await this.setWorldBookRelations(characterFilePath, filtered);
    } catch (error) {
      console.error('Failed to remove world book relation:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  // ========== 数值驱动角色状态（character_state 字段，Task 7.1） ==========
  // 与 worldBooks 同模式：raw 读写保留非标准字段，旧卡无字段时回退内置好感度态。

  /**
   * 读取角色卡的状态定义列表。
   * 旧角色卡（无 character_state 字段）→ 回退内置好感度态 [AFFINITY_STATE_DEF]。
   * 全局状态模板（settings.characterStateTemplate）→ 角色卡缺失的状态键用模板补齐，
   * 同键以角色卡定义为准（resolveStateDefs 第二参数）。
   * 返回的数组始终非空（含内置态），可直接用于 UI / 提示词注入 / 运行时状态初始化。
   */
  async getCharacterState(characterFilePath: string): Promise<CharacterStateDef[]> {
    // 全局模板读取独立兜底：settings 损坏/缺失不影响角色卡自身状态解析
    let template: CharacterStateDef[] | null = null;
    try {
      const settings: any = await getStorageService().getSettingsAsync();
      if (settings && Array.isArray(settings.characterStateTemplate)) {
        template = settings.characterStateTemplate;
      }
    } catch {
      template = null;
    }
    try {
      // raw 读取，避免 toSpecV3 白名单过滤丢弃 character_state（同 worldBooks §7.55）
      const data: any = await this.readRawCardData(characterFilePath);
      if (!data || !data.data) return resolveStateDefs(null, template);
      const raw = data.data.character_state;
      if (!Array.isArray(raw) || raw.length === 0) return resolveStateDefs(null, template);
      // 逐项校验（key 字符串 + stages 数组），剔除损坏项后走 resolveStateDefs 兜底内置态
      const valid = raw.filter((d: any) => d && typeof d.key === 'string' && Array.isArray(d.stages));
      return resolveStateDefs(valid, template);
    } catch (error) {
      console.error('Failed to get character state:', error);
      return resolveStateDefs(null, template);
    }
  }

  /**
   * 写入角色卡的状态定义列表（整组替换 character_state 字段）。
   * @param defs 完整状态定义数组（须含内置好感度态，由调用方 resolveStateDefs 保证）
   */
  async setCharacterState(characterFilePath: string, defs: CharacterStateDef[]): Promise<{ success: boolean; error?: string }> {
    try {
      // raw 读取，保留 character_state / worldBooks 等非标准字段后整组替换
      const data: any = await this.readRawCardData(characterFilePath);
      if (!data || !data.data) {
        return { success: false, error: '无法读取角色卡数据' };
      }
      data.data.character_state = defs;
      const result = await this.writeCharacter(characterFilePath, data);
      if (!result || !result.success) {
        const err: unknown = result ? result.error : 'writeCharacter 返回空';
        return { success: false, error: err instanceof Error ? err.message : (typeof err === 'string' ? err : 'Unknown error') };
      }
      return { success: true };
    } catch (error) {
      console.error('Failed to set character state:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  async searchContextForCharacter(characterFilePath: string, query: string, topK: number = 5): Promise<Array<{ id: string; score: number; metadata: Record<string, any> }>> {
    try {
      const relations = await this.getWorldBookRelations(characterFilePath);
      const enabledWorldBooks = relations.filter(r => r.enabled);
      
      if (enabledWorldBooks.length === 0) {
        return [];
      }

      const { vectorStoreService } = await import('./VectorStoreService');
      const { embeddingService } = await import('./EmbeddingService');

      const embedResult = await embeddingService.generateEmbedding(query);
      if (!embedResult.success || !embedResult.vector) {
        return [];
      }

      const allResults: Array<{ id: string; score: number; metadata: Record<string, any> }> = [];
      
      for (const relation of enabledWorldBooks) {
        const results = await vectorStoreService.search(embedResult.vector, topK, {
          source: 'worldbook',
          worldBookPath: relation.worldBookPath
        });

        const weightedResults = results.map(r => ({
          ...r,
          score: r.score * (relation.priority / 10)
        }));

        allResults.push(...weightedResults);
      }

      allResults.sort((a, b) => b.score - a.score);
      
      return allResults.slice(0, topK);
    } catch (error) {
      console.error('Failed to search context for character:', error);
      return [];
    }
  }
}

export const characterService = new CharacterService();

(async () => {
  try {
    const testCardPath = path.join(process.cwd(), 'test-character.png');
    if (fsSync.existsSync(testCardPath)) {
      await characterService.testReadCharacter(testCardPath);
    }
    if (fsSync.existsSync(testCardPath)) {
      await characterService.testReadCharacter(testCardPath);
    }
  } catch (error) {
    console.error('Failed to test character cards:', error);
  }
})();
