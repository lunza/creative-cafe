import * as fs from 'fs/promises';
import * as path from 'path';
import { getUserDataPath } from '../utils/appPath';
import { getEmbeddingService } from './EmbeddingService';
import { vectorStoreService } from './VectorStoreService';
import { vectorRegistryService, VectorSourceType } from './VectorRegistryService';
import type { VectorRegistryEntry } from './VectorRegistryService';
import { vectorConfigManager } from './VectorConfigManager';
import type { VectorItem } from '../types/vectorConfig';
// 【重点标记·bug修复】此前 VectorSourceTypeStorageConfig 同时以 import type 与普通 import
// 声明两次，导致模块加载直接抛 "Identifier has already been declared"（测试与运行时均受影响）。
// 该值在 storeDocumentVectors 中实际被使用，保留普通 import 即可。
import { VectorSourceTypeStorageConfig } from '../types/vectorConfig';

export type DocumentFileType = 'pdf' | 'docx' | 'doc' | 'xlsx' | 'xls' | 'txt' | 'md' | 'json';

export interface DocumentMetadata {
  id: string;
  fileName: string;
  fileType: DocumentFileType;
  fileSize: number;
  uploadedAt: number;
  processedAt: number;
  chunkCount: number;
  totalChars: number;
  isWorldBook?: boolean;
}

export interface DocumentChunk {
  index: number;
  text: string;
}

export interface DocumentProcessingResult {
  success: boolean;
  documentId: string;
  metadata: DocumentMetadata;
  chunkCount: number;
  embeddings?: number[][];
  chunks?: DocumentChunk[];
  error?: string;
}

export interface DocumentInfo {
  documentId: string;
  metadata: DocumentMetadata;
  chunkCount: number;
  storedAt: number;
}

export interface ProcessingProgress {
  step: string;
  progress: number;
  message: string;
}

/**
 * 分块大小硬上限（字符）。
 *
 * 【重点标记·bug修复 v1.45.4】原实现固定用 1000 字符分块，而 embedding 输入预算默认只有
 * 480 tokens（中文约 1.2 token/字 → 约 400 字）。超出部分在 EmbeddingService 内被截断，
 * **不参与相似度计算** → 长分块的后半段永远无法被语义检索命中（检索盲区）。
 *
 * 现改为按模型预算动态推导（见 resolveChunkSize），此常量仅作为无配置时的兜底上限。
 */
const MAX_CHUNK_SIZE = 1000;
/** 分块硬下限：过小的块会丢失上下文，检索质量反而下降 */
const MIN_CHUNK_SIZE = 120;
/** 相邻分块重叠字符数（按分块大小等比缩放，见 resolveChunkSize） */
const CHUNK_OVERLAP_RATIO = 0.15;
/** 无 embeddingMaxInputTokens 配置时的预算兜底（与 EmbeddingService 默认值一致） */
const DEFAULT_EMBEDDING_MAX_INPUT_TOKENS = 480;
const SUPPORTED_EXTENSIONS = ['pdf', 'docx', 'doc', 'xlsx', 'xls', 'txt', 'md', 'json'] as const;

export class DocumentProcessorService {
  private docsStorePath: string;

  constructor() {
    // [Spec: migrate-user-data-to-project-root] 原硬编码 process.env.APPDATA/creative-cafe/data/vector-docs
    // 绕过 userData helper，dev 重定向后不会跟随 appData/ 新数据根，收敛到 getUserDataPath()
    this.docsStorePath = path.join(getUserDataPath(), 'data', 'vector-docs');
  }

  private async ensureDocsDir(): Promise<void> {
    await fs.mkdir(this.docsStorePath, { recursive: true });
  }

  private getDocMetaPath(docId: string): string {
    return path.join(this.docsStorePath, `${docId}.meta.json`);
  }

  private async saveDocMeta(docId: string, metadata: DocumentMetadata): Promise<void> {
    await this.ensureDocsDir();
    await fs.writeFile(this.getDocMetaPath(docId), JSON.stringify(metadata, null, 2), 'utf-8');
  }

  private async getDocMeta(docId: string): Promise<DocumentMetadata | null> {
    try {
      const data = await fs.readFile(this.getDocMetaPath(docId), 'utf-8');
      return JSON.parse(data) as DocumentMetadata;
    } catch {
      return null;
    }
  }

  async listDocuments(): Promise<DocumentInfo[]> {
    await this.ensureDocsDir();
    const files = await fs.readdir(this.docsStorePath);
    const metaFiles = files.filter(f => f.endsWith('.meta.json'));
    
    const results: DocumentInfo[] = [];
    for (const metaFile of metaFiles) {
      const docId = metaFile.replace('.meta.json', '');
      const metadata = await this.getDocMeta(docId);
      if (metadata) {
        const itemCount = await vectorStoreService.countByPrefix(`doc:${docId}:`);
        results.push({
          documentId: docId,
          metadata,
          chunkCount: itemCount,
          storedAt: metadata.processedAt,
        });
      }
    }
    return results;
  }

  async storeDocumentVectors(docId: string, fileName: string, fileType: DocumentFileType, chunks: DocumentChunk[], embeddings: number[][], isWorldBook = false): Promise<boolean> {
    try {
      const sourceType = isWorldBook ? VectorSourceType.WORLDBOOK : VectorSourceType.KNOWLEDGE;
      const storageConfig = VectorSourceTypeStorageConfig[sourceType];
      
      const itemsToStore: VectorItem[] = chunks.map((chunk, i) => ({
        id: `doc:${docId}:${i}`,
        vector: embeddings[i],
        metadata: {
          text: chunk.text,
          source: sourceType,
          sourceId: docId,
          docId,
          chunkIndex: i,
          chunkText: chunk.text.slice(0, 200),
          fileName,
          fileType,
          isWorldBook,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      }));

      await vectorStoreService.addBatchNoPersist(itemsToStore);
      await vectorStoreService.persist();
      
      // 注册到向量注册表
      try {
        await vectorRegistryService.registerVectorFile({
          vectorFileId: docId,
          sourceType,
          sourceId: docId,
          sourceName: fileName,
          vectorCount: chunks.length,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          status: 'active',
          additionalMetadata: {
            fileName,
            fileType,
            chunkCount: chunks.length,
            isWorldBook,
          }
        });
        console.log(`[DocumentProcessorService] Registered as ${sourceType} (isWorldBook: ${isWorldBook})`);
      } catch (error) {
        console.error('[DocumentProcessorService] storeDocumentVectors: failed to register to registry:', error);
      }
      
      return true;
    } catch (error) {
      console.error(`[DocumentProcessorService] storeDocumentVectors failed:`, error);
      return false;
    }
  }

  async getDocumentInfo(docId: string): Promise<DocumentInfo | null> {
    const metadata = await this.getDocMeta(docId);
    if (!metadata) return null;
    const itemCount = await vectorStoreService.countByPrefix(`doc:${docId}:`);
    return {
      documentId: docId,
      metadata,
      chunkCount: itemCount,
      storedAt: metadata.processedAt,
    };
  }

  async getDocumentChunks(docId: string): Promise<DocumentChunk[]> {
    console.log(`[DocumentProcessorService] getDocumentChunks("${docId}"): starting...`);
    const count = await vectorStoreService.countByPrefix(`doc:${docId}:`);
    console.log(`[DocumentProcessorService] Found ${count} vectors for docId: ${docId}`);
    
    const chunks: DocumentChunk[] = [];
    for (let i = 0; i < count; i++) {
      const itemId = `doc:${docId}:${i}`;
      console.log(`[DocumentProcessorService] Fetching chunk ${i}: ${itemId}`);
      
      const item = await vectorStoreService.getById(itemId);
      
      if (item && item.metadata) {
        const text = item.metadata.text || item.metadata.chunkText || '';
        console.log(`[DocumentProcessorService] Chunk ${i} found, text length: ${text.length}`);
        chunks.push({
          index: i,
          text: text,
        });
      } else {
        console.warn(`[DocumentProcessorService] Chunk ${i} (${itemId}) not found or has no metadata`);
        console.log(`[DocumentProcessorService] Item:`, JSON.stringify(item));
      }
    }
    
    console.log(`[DocumentProcessorService] getDocumentChunks("${docId}"): returning ${chunks.length} chunks`);
    return chunks;
  }

  async searchDocumentVectors(queryText: string, topK: number = 5, docId?: string): Promise<Array<{ id: string; score: number; metadata: Record<string, any> }>> {
    const embeddingService = getEmbeddingService();
    const embeddingResult = await embeddingService.generateEmbedding(queryText);
    if (!embeddingResult.success || !embeddingResult.vector) {
      throw new Error(`查询文本向量化失败: ${embeddingResult.error}`);
    }

    const filter = docId ? { docId } : undefined;
    const results = await vectorStoreService.search(embeddingResult.vector, topK, filter);
    return results.map(r => ({
      id: r.id,
      score: r.score,
      metadata: r.metadata,
    }));
  }

  async getVectorStats(): Promise<{ totalVectors: number; documentCount: number; documents: Array<{ docId: string; fileName: string; vectorCount: number }> }> {
    const allDocs = await this.listDocuments();
    const totalVectors = await vectorStoreService.count();
    const documents = allDocs.map(doc => ({
      docId: doc.documentId,
      fileName: doc.metadata.fileName,
      vectorCount: doc.chunkCount,
    }));
    return {
      totalVectors,
      documentCount: allDocs.length,
      documents,
    };
  }

  async deleteDocument(docId: string): Promise<boolean> {
    const metaPath = this.getDocMetaPath(docId);
    try {
      console.log(`[DocumentProcessorService] deleteDocument: starting deletion for docId=${docId}`);
      
      // Step 1: 从向量注册表查找条目
      // 支持两种 docId 格式：
      //   - 注册表 ID（如 reg_1777917018256_xxx）：直接通过 id 查找
      //   - 源 ID（如 狼人杀1.0_修复版）：通过 sourceId 查找
      let registryEntries: VectorRegistryEntry[] = await vectorRegistryService.getVectorFilesBySourceId(docId);
      
      // 如果按 sourceId 没找到，尝试按注册表 ID 查找
      // 注意：getVectorFileById 返回单个对象或 null，不是数组
      if (registryEntries.length === 0) {
        const singleEntry = await vectorRegistryService.getVectorFileById(docId);
        if (singleEntry) {
          registryEntries = [singleEntry];
        }
      }
      
      console.log(`[DocumentProcessorService] deleteDocument: found ${registryEntries.length} registry entries for docId=${docId}`);
      
      let totalDeleted = 0;
      
      // Step 2: 从向量存储中删除向量数据
      if (registryEntries.length > 0) {
        for (const entry of registryEntries) {
          console.log(`[DocumentProcessorService] deleteDocument: deleting from sourceType=${entry.sourceType}, sourceId=${entry.sourceId}`);

          // 【重点标记·bug修复】删除前缀必须与**实际写入时的 id 格式**一致。
          // 知识库文档分块的 id 是 `kb_doc:{documentId}:{index}`（见 KnowledgeBaseDocumentService
          // 的 `kb_doc:${docId}:${i}`），而原实现用 `doc:${sourceId}:` —— 前缀完全不匹配，
          // 一条向量都删不掉；remainingCount 恒 > 0，注册表条目也被保留，用户看到"删不掉"。
          // 现按来源类型分别构造正确前缀，并同时清理 `doc:` 旧格式（历史遗留）。
          const prefixes: string[] = [];
          if (entry.sourceType === 'worldbook') {
            prefixes.push(`wb_${entry.vectorFileId}_`);
          } else {
            // 知识库：kb_doc:{docId}: 为主；doc:{docId}: 兼容早期写入格式
            const docId = entry.sourceId;
            prefixes.push(`kb_doc:${docId}:`);
            prefixes.push(`doc:${docId}:`);
          }

          for (const prefix of prefixes) {
            const deleted = await vectorStoreService.deleteByPrefix(prefix, {
              sourceType: entry.sourceType,
              sourceId: entry.sourceId,
            });
            totalDeleted += deleted;
            console.log(`[DocumentProcessorService] deleteDocument: deleted ${deleted} vectors using prefix "${prefix}" from ${entry.sourceType}:${entry.sourceId}`);
          }
          
          // Step 2.5: 更新注册表中的向量计数并清理文件
          const remainingCount = await vectorStoreService.countByPrefix(`kb_doc:${entry.sourceId}:`)
            + await vectorStoreService.countByPrefix(`doc:${entry.sourceId}:`);
          if (remainingCount === 0) {
            console.log(`[DocumentProcessorService] deleteDocument: removing registry entry ${entry.id} and deleting vecstore files`);
            
            // 物理删除注册表条目（已改为物理删除而非软删除）
            await vectorRegistryService.deleteVectorFile(entry.id);
            
            // 物理删除 vecstore.json 和 vecstore_metadata.json 文件
            try {
              const store = vectorStoreService.getVecstoreStoreForSource(entry.sourceType, entry.sourceId);
              if (store) {
                await store.destroyAndDeleteFiles();
                console.log(`[DocumentProcessorService] deleteDocument: vecstore files deleted for ${entry.sourceType}:${entry.sourceId}`);
              }
            } catch (err) {
              console.warn(`[DocumentProcessorService] deleteDocument: failed to delete vecstore files for ${entry.sourceType}:${entry.sourceId}`, err);
            }
          } else {
            console.log(`[DocumentProcessorService] deleteDocument: updating vectorCount to ${remainingCount}`);
            await vectorRegistryService.updateVectorFile(entry.id, { vectorCount: remainingCount });
          }
        }
      } else {
        // 注册表中没有条目，回退到全局删除
        console.log(`[DocumentProcessorService] deleteDocument: no registry entries, falling back to global delete`);
        // 尝试两种前缀
        const deleted1 = await vectorStoreService.deleteByPrefix(`doc:${docId}:`);
        const deleted2 = await vectorStoreService.deleteByPrefix(`wb_${docId}_`);
        totalDeleted = deleted1 + deleted2;
        console.log(`[DocumentProcessorService] deleteDocument: deleted ${totalDeleted} vectors from all stores`);
      }
      
      // Step 3: 删除文档元数据文件
      try {
        await fs.unlink(metaPath);
        console.log(`[DocumentProcessorService] deleteDocument: deleted meta file ${metaPath}`);
      } catch (err) {
        console.warn(`[DocumentProcessorService] deleteDocument: meta file not found (may already be deleted): ${metaPath}`);
      }

      // 【重点标记·bug修复】Step 4：同步删除知识库条目（knowledgeBase 数据）。
      //
      // 原实现只处理 documentProcessor 自己的 meta 文件与向量，**完全不碰 knowledgeBaseService**。
      // 而文档上传时通过 createBatchWithVectors 把每个分块都写进了 knowledgeBase.items，
      // 导致：即使向量删掉了，知识条目仍在 → 列表里文档依旧显示 → 用户认为"删不掉"。
      // 现按 documentId 反查并删除对应条目（动态 import 避免循环依赖）。
      try {
        const { knowledgeBaseService } = await import('./KnowledgeBaseService');
        const removed = await knowledgeBaseService.deleteByDocumentId(docId);
        if (removed > 0) {
          console.log(`[DocumentProcessorService] deleteDocument: removed ${removed} knowledge items for docId=${docId}`);
        }
      } catch (err) {
        console.error('[DocumentProcessorService] deleteDocument: failed to remove knowledge items:', err);
      }

      console.log(`[DocumentProcessorService] deleteDocument: completed, totalDeleted=${totalDeleted}`);
      return true;
    } catch (error) {
      console.error(`[DocumentProcessorService] deleteDocument failed for docId=${docId}:`, error);
      return false;
    }
  }

  async processDocument(
    filePath: string,
    onProgress?: (progress: ProcessingProgress) => void,
  ): Promise<DocumentProcessingResult> {
    const startTime = Date.now();
    const fileName = path.basename(filePath);
    const ext = path.extname(fileName).slice(1).toLowerCase();
    const docId = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const progress = (step: string, pct: number, message: string) => {
      if (onProgress) onProgress({ step, progress: pct, message });
    };

    try {
      progress('validate', 5, '验证文件格式...');
      
      const fileType = this.validateFileType(fileName);
      if (!fileType) {
        throw new Error(`不支持的文件格式: ${ext}。支持: ${SUPPORTED_EXTENSIONS.join(', ')}`);
      }

      const stats = await fs.stat(filePath);
      if (stats.size > 50 * 1024 * 1024) {
        throw new Error('文件大小超过 50MB 限制');
      }

      progress('extract', 10, '提取文本内容...');
      const text = await this.extractText(filePath, fileType);
      
      if (!text || text.trim().length === 0) {
        throw new Error('文件中未找到有效文本内容');
      }

      progress('chunk', 40, '文本分块处理...');
      const chunks = this.chunkText(text, fileType);

      progress('vectorize', 50, `向量化处理 (${chunks.length} 个分块)...`);
      const embeddingService = getEmbeddingService();
      const texts = chunks.map(c => c.text);
      
      let embeddings: number[][];
      const batchSize = 10;
      const allEmbeddings: number[][] = [];
      
      for (let i = 0; i < texts.length; i += batchSize) {
        const batch = texts.slice(i, i + batchSize);
        const result = await embeddingService.generateBatchEmbeddings(batch);
        if (!result.success) {
          throw new Error(`向量化失败: ${result.error}`);
        }
        allEmbeddings.push(...(result.vectors || []));
        const vecProgress = 50 + Math.round(((i + batchSize) / texts.length) * 40);
        progress('vectorize', Math.min(vecProgress, 90), `向量化进度: ${i + batchSize}/${texts.length}`);
      }
      embeddings = allEmbeddings;

      if (embeddings.length !== chunks.length) {
        throw new Error(`向量数量与分块数量不匹配: ${embeddings.length} !== ${chunks.length}`);
      }

      progress('store', 95, '存储元数据...');
      
      const metadata: DocumentMetadata = {
        id: docId,
        fileName,
        fileType,
        fileSize: stats.size,
        uploadedAt: startTime,
        processedAt: Date.now(),
        chunkCount: chunks.length,
        totalChars: text.length,
      };

      await this.saveDocMeta(docId, metadata);

      progress('done', 100, '处理完成');

      return {
        success: true,
        documentId: docId,
        metadata,
        chunkCount: chunks.length,
        embeddings,
        chunks,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      progress('error', 0, `处理失败: ${msg}`);
      return {
        success: false,
        documentId: docId,
        metadata: {
          id: docId,
          fileName,
          fileType: ext as DocumentFileType,
          fileSize: 0,
          uploadedAt: startTime,
          processedAt: Date.now(),
          chunkCount: 0,
          totalChars: 0,
        },
        chunkCount: 0,
        error: msg,
      };
    }
  }

  private validateFileType(fileName: string): DocumentFileType | null {
    const ext = path.extname(fileName).slice(1).toLowerCase();
    if (SUPPORTED_EXTENSIONS.includes(ext as any)) {
      return ext as DocumentFileType;
    }
    return null;
  }

  private async extractText(filePath: string, fileType: DocumentFileType): Promise<string> {
    switch (fileType) {
      case 'pdf':
        return this.extractPdf(filePath);
      case 'docx':
        return this.extractDocx(filePath);
      case 'doc':
        return this.extractDoc(filePath);
      case 'xlsx':
      case 'xls':
        return this.extractExcel(filePath);
      case 'txt':
        return this.extractTxt(filePath);
      case 'md':
        return this.extractMd(filePath);
      case 'json':
        return this.extractJson(filePath);
      default:
        throw new Error(`不支持的格式: ${fileType}`);
    }
  }

  private async extractPdf(filePath: string): Promise<string> {
    try {
      const pdfParse = require('pdf-parse');
      const dataBuffer = await fs.readFile(filePath);
      const data = await pdfParse(dataBuffer);
      return data.text || '';
    } catch (error) {
      throw new Error(`PDF 提取失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async extractDocx(filePath: string): Promise<string> {
    try {
      const mammoth = require('mammoth');
      const result = await mammoth.extractRawText({ path: filePath });
      return result.value || '';
    } catch (error) {
      throw new Error(`DOCX 提取失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async extractDoc(filePath: string): Promise<string> {
    throw new Error('.doc 格式需要转换为 .docx 后处理，请使用 Word 另存为 .docx 格式');
  }

  private async extractExcel(filePath: string): Promise<string> {
    try {
      const XLSX = require('xlsx');
      const workbook = XLSX.readFile(filePath);
      const texts: string[] = [];
      for (const sheetName of workbook.SheetNames) {
        const sheet = workbook.Sheets[sheetName];
        const json = XLSX.utils.sheet_to_json(sheet, { header: 1 });
        for (const row of json) {
          if (Array.isArray(row)) {
            const rowText = row.map(c => String(c ?? '')).filter(Boolean).join(' ');
            if (rowText.trim()) texts.push(rowText);
          }
        }
      }
      return texts.join('\n');
    } catch (error) {
      throw new Error(`Excel 提取失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async extractTxt(filePath: string): Promise<string> {
    try {
      return await fs.readFile(filePath, 'utf-8');
    } catch (error) {
      throw new Error(`TXT 读取失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async extractMd(filePath: string): Promise<string> {
    try {
      return await fs.readFile(filePath, 'utf-8');
    } catch (error) {
      throw new Error(`MD 读取失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async extractJson(filePath: string): Promise<string> {
    try {
      return await fs.readFile(filePath, 'utf-8');
    } catch (error) {
      throw new Error(`JSON 读取失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * 检测文本是否为世界书JSON格式
   */
  private isWorldBookFormat(text: string): boolean {
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed.entries === 'object' && parsed.entries !== null;
    } catch {
      return false;
    }
  }

  /**
   * 世界书条目分块 - 每个条目作为一个完整的分块，不进行500字符分割
   */
  private chunkWorldBookEntries(text: string): DocumentChunk[] {
    const worldBookData = JSON.parse(text);
    const chunks: DocumentChunk[] = [];
    const entries = Object.entries(worldBookData.entries || {});

    for (const [key, entry] of entries) {
      const e = entry as any;
      const entryUid = e.uid || key;

      // 跳过被禁用的条目
      if (e.disable || e.enabled === false) continue;

      // 跳过空内容条目
      if (!e.content || e.content.trim().length === 0) continue;

      // 每个条目作为一个完整的分块（不分割）
      const entryText = `## ${e.comment || e.name || `条目 ${entryUid}`}
关键词：${(e.key || []).join(', ')}${e.keysecondary && e.keysecondary.length > 0 ? ', ' + (e.keysecondary as string[]).join(', ') : ''}
${e.content}`;

      chunks.push({
        index: chunks.length,
        text: entryText,
      });
    }

    return chunks.length > 0 ? chunks : [{ index: 0, text: text }];
  }

  /**
   * 【v1.45.4】按 embedding 模型输入预算推导分块大小，消除检索盲区。
   *
   * 背景：分块文本只有落在模型输入预算内的部分才会参与向量计算。若分块（1000 字）
   * 明显大于预算（480 tokens ≈ 400 中文字），超出的后半段无法被语义检索命中。
   *
   * 推导规则（与 EmbeddingService.truncateToTokenBudget 的保守系数保持一致）：
   *  - 中文按 1.2 token/字估算，ASCII 按 0.3；
   *  - 纯中文场景下可用字数 ≈ 预算 / 1.2；
   *  - 再乘 0.95 留出标点、空白与分词粒度的余量；
   *  - 结果裁剪到 [MIN_CHUNK_SIZE, MAX_CHUNK_SIZE]。
   *
   * @returns { chunkSize, overlap } —— overlap 为相邻块重叠字符数（约 15%）
   */
  private resolveChunkSize(): { chunkSize: number; overlap: number } {
    let budgetTokens = DEFAULT_EMBEDDING_MAX_INPUT_TOKENS;
    try {
      const config = vectorConfigManager.loadVectorConfig();
      const configured = config?.embeddingMaxInputTokens;
      if (typeof configured === 'number' && configured > 0) {
        budgetTokens = configured;
      }
    } catch (error) {
      console.warn('[DocumentProcessorService] 读取 embedding 预算失败，使用默认值:', error);
    }

    // 中文 1.2 token/字，乘 0.95 余量
    const estimatedChars = Math.floor((budgetTokens / 1.2) * 0.95);
    const chunkSize = Math.max(MIN_CHUNK_SIZE, Math.min(MAX_CHUNK_SIZE, estimatedChars));
    const overlap = Math.max(20, Math.floor(chunkSize * CHUNK_OVERLAP_RATIO));
    return { chunkSize, overlap };
  }

  /**
   * 标准文本分块 - 按动态分块大小分割，按中文标点/换行寻找切分点
   *
   * 【v1.45.4】分块大小不再固定 1000，而是按 embedding 模型预算推导，
   * 保证每个分块的完整文本都能参与向量计算，不留检索盲区。
   */
  private chunkStandardText(text: string): DocumentChunk[] {
    const { chunkSize, overlap } = this.resolveChunkSize();
    const cleaned = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const paragraphs = cleaned.split(/\n\s*\n/).filter(p => p.trim().length > 0);
    
    const chunks: DocumentChunk[] = [];
    let currentChunk = '';
    let chunkIndex = 0;

    for (const para of paragraphs) {
      const trimmedPara = para.trim();
      
      if (trimmedPara.length > chunkSize) {
        if (currentChunk) {
          chunks.push({ index: chunkIndex++, text: currentChunk.trim() });
          currentChunk = '';
        }
        
        let remaining = trimmedPara;
        while (remaining.length > 0) {
          if (remaining.length <= chunkSize) {
            chunks.push({ index: chunkIndex++, text: remaining });
            break;
          }
          
          const splitPoint = this.findBestSplitPoint(remaining, chunkSize);
          
          const chunkText2 = remaining.slice(0, splitPoint).trim();
          chunks.push({ index: chunkIndex++, text: chunkText2 });
          
          const overlapStart = Math.max(0, splitPoint - overlap);
          const newRemaining = remaining.slice(overlapStart).trimStart();
          
          if (newRemaining.length >= remaining.length) {
            remaining = remaining.slice(Math.min(splitPoint + 1, remaining.length));
          } else {
            remaining = newRemaining;
          }
        }
      } else {
        if (currentChunk.length + trimmedPara.length + 2 > chunkSize && currentChunk) {
          chunks.push({ index: chunkIndex++, text: currentChunk.trim() });
          currentChunk = trimmedPara;
        } else {
          currentChunk += (currentChunk ? '\n' : '') + trimmedPara;
        }
      }
    }

    if (currentChunk.trim()) {
      chunks.push({ index: chunkIndex++, text: currentChunk.trim() });
    }

    return chunks.length > 0 ? chunks : [{ index: 0, text: cleaned.trim() }];
  }

  /**
   * 在 maxSize 范围内寻找最佳切分点（优先中文标点 > 换行 > 空格 > 硬切分）
   * 避免在词组/句子中间切断，保证语义完整性
   */
  private findBestSplitPoint(text: string, maxSize: number): number {
    // 优先级 1：中文句末标点（。！？；！？;）+ 换行
    const sentenceEndPunctuation = ['。', '！', '？', '；', '!', '?', ';', '\n'];
    for (const p of sentenceEndPunctuation) {
      const idx = text.lastIndexOf(p, maxSize);
      if (idx > maxSize * 0.3) {
        return idx + 1;
      }
    }
    // 优先级 2：中文逗号/顿号/冒号
    const clausePunctuation = ['，', '、', '：', ',', ':'];
    for (const p of clausePunctuation) {
      const idx = text.lastIndexOf(p, maxSize);
      if (idx > maxSize * 0.3) {
        return idx + 1;
      }
    }
    // 优先级 3：空格（英文/混排场景）
    const spaceIdx = text.lastIndexOf(' ', maxSize);
    if (spaceIdx > maxSize * 0.3) {
      return spaceIdx;
    }
    // 兜底：硬切分
    return maxSize;
  }

  /**
   * 文本分块 - 根据文件类型自动选择分块策略
   * 世界书JSON文件按条目分块，其他文件按500字符分块
   */
  private chunkText(text: string, fileType?: DocumentFileType): DocumentChunk[] {
    // 检测世界书JSON格式
    if (fileType === 'json' || this.isWorldBookFormat(text)) {
      return this.chunkWorldBookEntries(text);
    }
    
    // 标准500字符分块
    return this.chunkStandardText(text);
  }
}

export const documentProcessorService = new DocumentProcessorService();
