import { ipcMain } from 'electron';
import { getStorageService } from './storageService';
import { VectorConfig, EmbeddingResult, BatchEmbeddingResult, ConnectionTestResult, ModeInfo, ModeSetResult } from '../types/vectorConfig';
import { embeddingWorkerService } from './EmbeddingWorkerService';
import { getEmbeddingCache, SqliteEmbeddingCachePersistence } from './EmbeddingCache';
import { initAgentBackendIfNeeded } from './agent/memory/sqliteBackend';

export class EmbeddingService {
  private vectorConfig: VectorConfig | null = null;
  /** Embedding 缓存（P1 性能修复：content-hash → vector LRU + SQLite 持久化） */
  private embeddingCache = getEmbeddingCache({ maxSize: 2000 });

  async initialize(): Promise<void> {
    try {
      const storageService = getStorageService();
      const result = storageService.getSettings();
      console.log('[EmbeddingService] Loaded settings:', JSON.stringify(result?.vector || {}, null, 2).slice(0, 300));
      if (result && result.vector) {
        this.vectorConfig = result.vector;
      }
    } catch (error) {
      console.error('[EmbeddingService] 初始化失败:', error);
    }

    // 【SubTask 10.2】接入 SQLite 持久化缓存（跨重启复用 embedding）
    // 初始化 agent 后端（幂等）；成功则注入持久化实现，失败则保持仅内存模式（降级）
    this.initPersistence().catch((err) => {
      // fire-and-forget：持久化不可用不影响 EmbeddingService 主流程
      console.warn('[EmbeddingService] Embedding cache persistence init failed (degrading to in-memory):', err instanceof Error ? err.message : err);
    });
  }

  /**
   * 初始化 Embedding 缓存的 SQLite 持久化层。
   *
   * 依赖 agent SQLite 后端（共享 WAL 连接 + embedding_cache 表）。
   * 后端不可用（如 better-sqlite3 未安装）时静默降级为仅内存缓存。
   *
   * 【重点标记·bug修复】启动时序竞态：agentHandlers 的 initAgentBackendIfNeeded 先置
   * initAttempted 标志，EmbeddingService 的调用落在初始化进行中的窗口内会拿到 null
   * 且之后永不重试（原实现只试一次）→ 缓存退化为仅内存，跨重启命中失效。
   * 修复：ensureConfigLoaded 中若持久化尚未接入则延迟重试（幂等、零成本）。
   */
  private persistenceAttached = false;

  private async initPersistence(): Promise<void> {
    if (this.persistenceAttached) return;
    try {
      const backend = await initAgentBackendIfNeeded();
      if (backend) {
        this.embeddingCache.attachPersistence(new SqliteEmbeddingCachePersistence(backend));
        this.persistenceAttached = true;
        console.log('[EmbeddingService] Embedding cache persistence enabled (SQLite)');
      } else if (!this.persistenceAttached) {
        console.warn('[EmbeddingService] Agent backend unavailable, embedding cache runs in memory-only mode (will retry lazily on first generate)');
      }
    } catch (err) {
      console.warn('[EmbeddingService] Persistence attach skipped:', err instanceof Error ? err.message : err);
    }
  }

  /**
   * 缓存成功的 embedding 结果（内存 + SQLite 双写）。
   *
   * 仅在 result.success 且含 vector 时写入；失败结果不缓存。
   * SQLite 写失败由 EmbeddingCache 内部捕获并降级，不抛错。
   */
  private cacheEmbeddingResult(text: string, modelName: string, result: EmbeddingResult): void {
    if (!result.success || !result.vector) {
      return;
    }
    this.embeddingCache.set(text, modelName, {
      vector: result.vector,
      dimension: result.dimension ?? result.vector.length,
      model: result.model || modelName,
      mode: result.mode as 'local' | 'remote',
    });
  }

  async generateEmbedding(text: string): Promise<EmbeddingResult> {
    try {
      await this.ensureConfigLoaded();

      const mode = this.vectorConfig?.embeddingMode || 'remote';

      if (mode === 'disabled') {
        console.log('[EmbeddingService] 向量化已禁用，跳过 generateEmbedding');
        return { success: false, error: '向量化已禁用' };
      }

      if (!text || text.trim().length === 0) {
        return { success: false, error: '文本为空' };
      }

      // 【重点标记·bug修复】超长文本截断：EmbeddingGemma 等模型输入上限 512 token，
      // 世界书等长条目整段向量化时会被服务端 500 拒收（"input too large"），导致条目丢失。
      // 在缓存查询前按 embeddingMaxInputTokens 预算截断（默认 480），全部条目均可向量化。
      // 完整内容仍存于调用方元数据供注入，截断仅影响用于检索的 embedding 文本。
      const maxInputTokens = this.vectorConfig?.embeddingMaxInputTokens ?? 480;
      const truncatedText = this.truncateToTokenBudget(text, maxInputTokens);
      if (truncatedText.length !== text.length) {
        console.log(`[EmbeddingService] 输入超长截断: ${text.length} -> ${truncatedText.length} 字符（预算 ${maxInputTokens} tokens）`);
      }

      // 委托统一管线（validateFresh=true：单条路径保留原有维度校验语义，
      // 维度不符抛错，错误文案与原版完全一致）。缓存键用截断后文本（同输入同向量，语义正确）。
      const { vectors, model } = await this.embedWithCache([truncatedText], true);
      if (vectors.length === 0) {
        return { success: false, error: '向量化失败' };
      }
      const vector = vectors[0];
      const magnitude = Math.sqrt(vector.reduce((sum: number, v: number) => sum + v * v, 0));
      console.log(`[EmbeddingService] Embedding done, magnitude: ${magnitude.toFixed(6)}, dim: ${vector.length}`);
      return {
        success: true,
        vector,
        dimension: vector.length,
        model: model || (this.vectorConfig?.remoteModel || 'text-embedding-3-small'),
        mode: mode === 'local' ? 'local' : 'remote',
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '未知错误' };
    }
  }

  /**
   * 统一向量化管线（spec: unify-embedding-cache-pipeline）。
   *
   * 唯一的真实推理编排方法：generateEmbedding（单条）与 generateBatchEmbeddings（批量）
   * 均委托此方法，保证缓存语义全局一致——此前批量路径完全绕过 EmbeddingCache，
   * 导致 CSV 变更/强制重跑/中断续跑时全量重复推理（tagRag 31.7 万标签、文档分块两处受影响）。
   *
   * 流程：
   *  1. 逐条查缓存（内存 LRU → SQLite 回填）；命中的向量先过 validateDimension——
   *     维度不符视为陈旧缓存，删除并计入未命中（自愈，避免陈旧向量永久遮蔽新值）
   *  2. 未命中文本走真实推理：remote = 一次批量 API（保留原有动态超时语义）；
   *     local = 逐条 ONNX 推理（复用已加载 pipeline）
   *  3. 成功结果写回缓存（内存 + SQLite 双写）
   *  4. 按输入顺序 1:1 组装，紧凑化空结果返回（保留原批量"过滤空结果"语义）
   *
   * @param texts 输入文本数组（单条 = 长度 1 的数组）
   * @param validateFresh 新鲜推理结果是否做维度校验：
   *   - 单条入口传 true（保留原单条行为：维度不符抛「维度不匹配」错且不缓存）
   *   - 批量入口传 false（保留原批量行为：不校验，错误维度向量交由调用方
   *     tagRagService 的 fail-fast 检测真实维度并给出修复指引）
   *
   * 致命错误（禁用/缺配置/API 失败/响应格式错误）以 Error 抛出，
   * 由入口方法 catch 转为失败返回值（错误文案与原版一致）。
   */
  private async embedWithCache(
    texts: string[],
    validateFresh: boolean
  ): Promise<{ vectors: number[][]; cacheHits: number; model?: string }> {
    const mode = this.vectorConfig?.embeddingMode || 'remote';

    // 【重点标记·bug修复沿用】模型名即缓存键：local 用 localModel（VectorConfig 无
    // localModelName 字段，误用会恒为 undefined），remote 用 remoteModel，按模型隔离缓存。
    const modelName = mode === 'local'
      ? (this.vectorConfig?.localModel || 'local-default')
      : (this.vectorConfig?.remoteModel || 'text-embedding-3-small');

    // 1. 逐条查缓存
    const aligned: (number[] | null)[] = new Array(texts.length).fill(null);
    const missIndexes: number[] = [];
    let cacheHits = 0;
    texts.forEach((text, i) => {
      const cached = this.embeddingCache.get(text, modelName);
      if (cached) {
        // 维度校验对缓存命中同样生效：不符则删除该条目并降级为未命中（自愈）
        const check = this.validateDimension({
          success: true,
          vector: cached.vector,
          dimension: cached.dimension,
          model: cached.model,
          mode: cached.mode,
        });
        if (check.success && check.vector) {
          aligned[i] = check.vector;
          cacheHits++;
        } else {
          this.embeddingCache.delete(text, modelName);
          missIndexes.push(i);
        }
      } else {
        missIndexes.push(i);
      }
    });

    // 2. 未命中文本走真实推理
    let model: string | undefined;
    if (missIndexes.length > 0) {
      const missTexts = missIndexes.map(i => texts[i]);

      if (mode === 'local') {
        const initResult = await embeddingWorkerService.initializeLocalModel();
        if (!initResult.success) {
          throw new Error(`本地模型加载失败: ${initResult.error || '未知错误'}`);
        }
        for (let k = 0; k < missTexts.length; k++) {
          const text = missTexts[k];
          const localResult = await embeddingWorkerService.generateLocalEmbedding(text);
          if (localResult.success && localResult.vector && localResult.vector.length > 0) {
            const vector = localResult.vector;
            if (validateFresh) {
              const check = this.validateDimension({
                success: true, vector, dimension: localResult.dimension ?? vector.length,
                model: localResult.model, mode: 'local',
              });
              if (!check.success) throw new Error(check.error || '维度不匹配');
            }
            aligned[missIndexes[k]] = vector;
            model = localResult.model || model;
            // 3. 写回缓存（失败结果不缓存）
            this.cacheEmbeddingResult(text, modelName, {
              success: true,
              vector,
              dimension: localResult.dimension ?? vector.length,
              model: localResult.model,
              mode: 'local',
            });
          } else {
            console.warn(`[EmbeddingService] Batch local embedding failed for text: "${text.substring(0, 50)}..."`);
            // null 占位（后续紧凑化），失败不缓存
          }
        }
      } else {
        // 远程模式：仅未命中文本组成一次批量 API 请求（保留原有请求构造与动态超时语义）
        if (!this.vectorConfig?.remoteApiUrl) {
          throw new Error('未配置远程 Embedding API 地址');
        }
        // 按位置映射（非值查找），重复文本不会错位
        const validMissEntries: { text: string; missIndex: number }[] = [];
        missTexts.forEach((t, k) => {
          if (t && t.trim().length > 0) validMissEntries.push({ text: t, missIndex: k });
        });
        if (validMissEntries.length === 0) {
          throw new Error('所有文本为空');
        }

        const apiUrl = this.buildEmbeddingUrl(this.vectorConfig.remoteApiUrl);
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        const keyTransmission = this.vectorConfig.remoteApiKeyTransmission || 'header';
        if (this.vectorConfig.remoteApiKey) {
          if (keyTransmission === 'header') {
            headers['Authorization'] = `Bearer ${this.vectorConfig.remoteApiKey.trim()}`;
          }
        }
        const requestBody: Record<string, any> = {
          model: this.vectorConfig.remoteModel || 'text-embedding-3-small',
          input: validMissEntries.map(e => e.text.trim()),
        };
        if (keyTransmission === 'body' && this.vectorConfig.remoteApiKey) {
          requestBody.api_key = this.vectorConfig.remoteApiKey.trim();
        }

        const fetchStart = Date.now();
        const response = await fetch(apiUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(requestBody),
          // 批量请求超时：按未命中数量动态调整（每 100 条 30s，最少 30s，最多 300s）。
          // 单条 30s 与原单条路径一致；500 条全未命中约 150s，与原批量路径一致。
          signal: AbortSignal.timeout(Math.min(300, Math.max(30, validMissEntries.length * 0.3)) * 1000)
        });
        console.log(`[EmbeddingService] Remote embedding fetch done in ${Date.now() - fetchStart}ms, status=${response.status}, misses=${validMissEntries.length}`);

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`API 请求失败 (${response.status}): ${errorText}`);
        }

        const data = await response.json();
        if (!data.data || !Array.isArray(data.data)) {
          throw new Error('API 响应格式不正确');
        }

        // API 按输入顺序 1:1 返回；逐条归一化 + 写回缓存
        data.data.forEach((item: any, k: number) => {
          const entry = validMissEntries[k];
          if (!entry) return;
          const rawVector = item.embedding;
          if (rawVector && Array.isArray(rawVector) && rawVector.length > 0) {
            const vector = this.normalizeVector(rawVector);
            if (validateFresh) {
              const check = this.validateDimension({
                success: true, vector, dimension: vector.length,
                model: data.model || this.vectorConfig?.remoteModel, mode: 'remote',
              });
              if (!check.success) throw new Error(check.error || '维度不匹配');
            }
            aligned[missIndexes[entry.missIndex]] = vector;
            model = data.model || model;
            // 3. 写回缓存（归一化后的向量，与单条路径缓存内容一致）
            this.cacheEmbeddingResult(entry.text, modelName, {
              success: true,
              vector,
              dimension: vector.length,
              model: data.model || modelName,
              mode: 'remote',
            });
          }
        });
      }
    }

    // 4. 按输入顺序组装 + 紧凑化（保留原批量"过滤空结果"语义）
    const vectors = aligned.filter((v): v is number[] => Array.isArray(v) && v.length > 0);

    // 缓存命中汇总日志：单次调用一条，不逐批/逐条刷屏（31.7 万标签重跑时可见命中效果）
    if (texts.length > 0) {
      console.log(`[EmbeddingService] embedWithCache: 共 ${texts.length} 条, 缓存命中 ${cacheHits} 条, 新推理 ${missIndexes.length} 条`);
    }

    return { vectors, cacheHits, model };
  }

  /**
   * 估算 token 数并按预算截断文本（无 tokenizer 的启发式）。
   *
   * 估算规则：ASCII（code < 0x7F）≈ 0.25 token/字符，其余（CJK/标点/符号）≈ 1 token/字符。
   * CJK 按 1:1 估算是保守下界（多数分词器对 CJK 接近 1 token/字），保证不低估。
   * 超过 maxTokens 时在预算边界处截断。maxTokens <= 0 时不截断（视为未配置预算）。
   *
   * 用于 generateEmbedding 入口：EmbeddingGemma 等模型输入上限 512 token，
   * 世界书等长条目整段向量化会被服务端 500 拒收，截断后全部条目可正常向量化。
   */
  private truncateToTokenBudget(text: string, maxTokens: number): string {
    if (maxTokens <= 0) return text;
    let tokens = 0;
    for (let i = 0; i < text.length; i++) {
      const code = text.codePointAt(i)!;
      tokens += code < 0x7f ? 0.25 : 1;
      if (tokens > maxTokens) {
        return text.slice(0, i);
      }
    }
    return text;
  }

  /**
   * L2 归一化：将向量缩放为单位长度（magnitude = 1）
   * 统一 remote/local 两种模式的向量幅度，保证余弦相似度计算一致性
   */
  private normalizeVector(vector: number[]): number[] {
    const magnitude = Math.sqrt(vector.reduce((sum: number, v: number) => sum + v * v, 0));
    if (magnitude === 0) {
      // 零向量无法归一化，原样返回以避免 NaN
      return vector;
    }
    return vector.map(v => v / magnitude);
  }

  /**
   * 维度校验：若配置中存在 expected dimension（vectorConfig.dimension > 0），
   * 与返回的 embedding 数组长度对比，不匹配则降级为失败。
   * 仅使用已加载的 this.vectorConfig.dimension 字段，不引入新依赖。
   * 若 dimension 未配置（undefined/0），跳过校验以保持向后兼容。
   */
  private validateDimension(result: EmbeddingResult): EmbeddingResult {
    if (!result.success || !result.vector) {
      return result;
    }
    const expectedDim = this.vectorConfig?.dimension;
    if (expectedDim && expectedDim > 0 && result.vector.length !== expectedDim) {
      console.warn(
        `[EmbeddingService] 维度不匹配: 配置期望 ${expectedDim} 维, 实际返回 ${result.vector.length} 维 (model=${result.model || '?'})`
      );
      return {
        success: false,
        error: `维度不匹配: 配置期望 ${expectedDim} 维, 实际返回 ${result.vector.length} 维`
      };
    }
    return result;
  }

  async generateBatchEmbeddings(texts: string[]): Promise<BatchEmbeddingResult> {
    try {
      await this.ensureConfigLoaded();

      const mode = this.vectorConfig?.embeddingMode || 'remote';

      if (mode === 'disabled') {
        console.log('[EmbeddingService] 向量化已禁用，跳过 generateBatchEmbeddings');
        return { success: false, error: '向量化已禁用' };
      }

      const validTexts = texts.filter(t => t && t.trim().length > 0);
      if (validTexts.length === 0) {
        return { success: false, error: '所有文本为空' };
      }

      // 委托统一管线（validateFresh=false：保留原批量行为——不做逐条维度校验，
      // 错误维度向量交由调用方 tagRagService 的 fail-fast 检测真实维度并给出修复指引）
      const { vectors, cacheHits } = await this.embedWithCache(validTexts, false);

      if (vectors.length === 0) {
        // 保留原语义：本地模式全失败报「所有文本本地向量化失败」，远程模式空结果报成功空数组
        // （调用方 tagRagService 对空数组按「整批失败」处理并走 fail-fast）
        if (mode === 'local') {
          return { success: false, error: '所有文本本地向量化失败' };
        }
        return { success: true, vectors: [], cacheHits };
      }

      const magnitude = Math.sqrt(vectors[0].reduce((sum: number, v: number) => sum + v * v, 0));
      console.log(`[EmbeddingService] Batch vectors normalized: ${vectors.length} vectors, first magnitude: ${magnitude.toFixed(6)}`);
      return { success: true, vectors, cacheHits };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '未知错误' };
    }
  }

  async testConnection(config?: Partial<VectorConfig>): Promise<ConnectionTestResult> {
    try {
      console.log('='.repeat(60));
      console.log('[EmbeddingService] ===== 远程连接测试诊断日志 =====');
      console.log('[EmbeddingService] 1. 输入参数 config:', JSON.stringify(config || {}, null, 2));
      
      if (config) {
        console.log('[EmbeddingService] 2. 使用传入的 config 覆盖当前配置');
        this.vectorConfig = config as VectorConfig;
      } else {
        console.log('[EmbeddingService] 2. 从存储加载配置');
        await this.ensureConfigLoaded();
      }

      console.log('[EmbeddingService] 3. 当前完整配置对象:', JSON.stringify(this.vectorConfig || {}, null, 2));
      console.log('[EmbeddingService] 4. 配置字段检查:');
      console.log(`   - embeddingMode: "${this.vectorConfig?.embeddingMode}" (type: ${typeof this.vectorConfig?.embeddingMode})`);
      console.log(`   - remoteApiUrl: "${this.vectorConfig?.remoteApiUrl}" (type: ${typeof this.vectorConfig?.remoteApiUrl}, length: ${this.vectorConfig?.remoteApiUrl ? this.vectorConfig.remoteApiUrl.length : 'N/A'})`);
      console.log(`   - remoteModel: "${this.vectorConfig?.remoteModel}"`);
      console.log(`   - remoteApiKey: "${this.vectorConfig?.remoteApiKey ? this.vectorConfig.remoteApiKey.slice(0, 4) + '...' : 'undefined'}"`);
      console.log(`   - remoteApiKeyTransmission: "${this.vectorConfig?.remoteApiKeyTransmission}"`);
      
      const mode = this.vectorConfig?.embeddingMode || 'remote';
      console.log(`[EmbeddingService] 5. 解析后的模式: ${mode}`);

      if (mode === 'disabled') {
        console.log('[EmbeddingService] 向量化已禁用，跳过 testConnection');
        return { success: false, mode: 'disabled', dimension: 0, error: '向量化已禁用，请先在系统设置中启用向量化' };
      }

      if (mode === 'local') {
        console.log('[EmbeddingService] 6. 模式为 local, 返回');
        return {
          success: false,
          mode: 'local',
          dimension: 0,
          error: '本地模型测试应在渲染进程中进行'
        };
      } else {
        console.log('[EmbeddingService] 6. 进入远程连接测试');
        const result = await this.testRemoteConnection();
        console.log('[EmbeddingService] 7. 测试结果:', JSON.stringify(result, null, 2).slice(0, 200));
        console.log('[EmbeddingService] ===== 测试完成 =====');
        return result;
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : '未知错误';
      console.error('[EmbeddingService] Connection test failed:', errorMsg);
      console.error('[EmbeddingService] Error stack:', error instanceof Error ? error.stack : 'No stack');
      console.log('[EmbeddingService] ===== 测试异常 =====');
      return { success: false, mode: this.vectorConfig?.embeddingMode || 'remote', dimension: 0, error: errorMsg };
    }
  }

  private async testRemoteConnection(): Promise<ConnectionTestResult> {
    const testName = '测试远程 API 连接';
    const startTime = Date.now();

    try {
      console.log('[EmbeddingService] testRemoteConnection: 检查 remoteApiUrl');
      console.log('[EmbeddingService] testRemoteConnection: this.vectorConfig =', JSON.stringify(this.vectorConfig || {}, null, 2).slice(0, 300));
      
      if (!this.vectorConfig?.remoteApiUrl) {
        console.error('[EmbeddingService] testRemoteConnection: remoteApiUrl 为空或未定义');
        console.error('[EmbeddingService] testRemoteConnection: vectorConfig keys:', Object.keys(this.vectorConfig || {}));
        return { 
          success: false, 
          mode: 'remote', 
          dimension: 0, 
          error: '未配置远程 Embedding API 地址' 
        };
      }

      console.log('[EmbeddingService] testRemoteConnection: remoteApiUrl 有效:', this.vectorConfig.remoteApiUrl);

      // API key is optional - some services don't require it
      if (this.vectorConfig?.remoteApiKey) {
        console.log('[EmbeddingService] testRemoteConnection: 使用 API 密钥');
      } else {
        console.log('[EmbeddingService] testRemoteConnection: 未提供 API 密钥 (可选)');
      }

      console.log(`[EmbeddingService] Testing remote API: ${this.vectorConfig.remoteApiUrl}`);
      const result = await this.generateEmbedding(testName);
      const duration = Date.now() - startTime;

      if (result.success) {
        console.log(`[EmbeddingService] Remote connection test passed (${duration}ms, ${result.dimension} dimensions)`);
        return {
          success: true,
          mode: 'remote',
          dimension: result.dimension || 0,
          error: undefined,
          details: `耗时 ${duration}ms, ${result.dimension} 维向量, 模型: ${result.model}`
        };
      } else {
        return {
          success: false,
          mode: 'remote',
          dimension: 0,
          error: result.error || '生成测试嵌入失败'
        };
      }
    } catch (error) {
      const duration = Date.now() - startTime;
      const errorMsg = error instanceof Error ? error.message : '未知错误';
      console.error(`[EmbeddingService] Remote connection test failed (${duration}ms):`, errorMsg);
      return {
        success: false,
        mode: 'remote',
        dimension: 0,
        error: `远程 API 测试失败 (耗时 ${duration}ms): ${errorMsg}`
      };
    }
  }

  async getModeInfo(): Promise<ModeInfo> {
    await this.ensureConfigLoaded();
    return {
      success: true,
      mode: this.vectorConfig?.embeddingMode || 'remote',
      dimension: 0
    };
  }

  async setMode(mode: string): Promise<ModeSetResult> {
    try {
      const storageService = getStorageService();
      const result = storageService.getSettings();
      const config = (result?.vector || {}) as Partial<VectorConfig>;
      config.embeddingMode = mode as 'remote' | 'local';
      const newSettings = { ...result, vector: config };
      storageService.setSettings(newSettings);
      this.vectorConfig = config as VectorConfig;
      return { success: true, mode: config.embeddingMode };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '未知错误' };
    }
  }

  async listModels(config?: Partial<VectorConfig>): Promise<{ success: boolean; models: string[]; modelDimensions?: Record<string, number>; error?: string }> {
    try {
      const apiUrl = config?.remoteApiUrl || this.vectorConfig?.remoteApiUrl;
      if (!apiUrl) {
        return { success: false, models: [], error: '未配置远程 Embedding API 地址' };
      }

      const baseUrl = apiUrl.replace(/\/embeddings$/, '').replace(/\/$/, '');
      const modelsUrl = baseUrl.endsWith('/v1') ? `${baseUrl}/models` : `${baseUrl}/v1/models`;

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const apiKey = config?.remoteApiKey || this.vectorConfig?.remoteApiKey;
      if (apiKey) {
        headers['Authorization'] = `Bearer ${apiKey.trim()}`;
      }

      console.log(`[EmbeddingService] Fetching models from: ${modelsUrl}`);
      const response = await fetch(modelsUrl, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(15000)
      });

      if (!response.ok) {
        const errorText = await response.text();
        return { success: false, models: [], error: `获取模型列表失败 (${response.status}): ${errorText}` };
      }

      const data = await response.json();
      if (data.data && Array.isArray(data.data)) {
        const modelIds: string[] = [];
        // 部分服务端（Xinference / TEI 等）在 /v1/models 中附带 dimension 元数据，
        // 存在则直接采用，省去逐模型探查
        const modelDimensions: Record<string, number> = {};
        for (const item of data.data) {
          const id = item?.id || item?.model || item?.name;
          if (!id) continue;
          modelIds.push(id);
          const dim = item?.dimension ?? item?.dim;
          const parsedDim = typeof dim === 'number' ? dim : Number(dim);
          if (Number.isFinite(parsedDim) && parsedDim > 0) {
            modelDimensions[id] = parsedDim;
          }
        }
        console.log(`[EmbeddingService] Found ${modelIds.length} models (${Object.keys(modelDimensions).length} with dimension metadata)`);
        return { success: true, models: modelIds, modelDimensions };
      }

      return { success: false, models: [], error: 'API 响应格式不正确' };
    } catch (error) {
      return { success: false, models: [], error: error instanceof Error ? error.message : '未知错误' };
    }
  }

  /**
   * 模型探查（probe）：向远程 API 发起一次最小 embedding 请求，
   * 返回该模型真实的向量维度与模型名。
   *
   * 与 testConnection 的区别：
   * - 不依赖已保存配置（参数全部由调用方显式传入），可探查任意 URL + 任意模型
   * - 不做已存 dimension 校验（validateDimension），纯探查返回真实值
   *
   * 用途：设置面板「获取模型列表」后选中模型时自动探查，
   * 自动匹配向量化配置的最佳主要参数（dimension）。
   */
  async probeModel(params: {
    remoteApiUrl: string;
    remoteApiKey?: string;
    remoteApiKeyTransmission?: 'header' | 'body';
    model?: string;
  }): Promise<{ success: boolean; model?: string; dimension?: number; details?: string; error?: string }> {
    try {
      if (!params.remoteApiUrl) {
        return { success: false, error: '未提供远程 Embedding API 地址' };
      }

      const apiUrl = this.buildEmbeddingUrl(params.remoteApiUrl);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const keyTransmission = params.remoteApiKeyTransmission || 'header';

      if (params.remoteApiKey) {
        if (keyTransmission === 'header') {
          headers['Authorization'] = `Bearer ${params.remoteApiKey.trim()}`;
        }
      }

      const requestBody: Record<string, any> = {
        model: params.model || this.vectorConfig?.remoteModel || 'text-embedding-3-small',
        input: 'model-probe',
      };
      if (keyTransmission === 'body' && params.remoteApiKey) {
        requestBody.api_key = params.remoteApiKey.trim();
      }

      const startTime = Date.now();
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(30000),
      });

      if (!response.ok) {
        const errorText = await response.text();
        return { success: false, error: `探查失败 (${response.status}): ${errorText}` };
      }

      const data = await response.json();
      const vector = data?.data?.[0]?.embedding;
      if (!vector || !Array.isArray(vector) || vector.length === 0) {
        return { success: false, error: '探查响应格式不正确（未返回向量）' };
      }

      const duration = Date.now() - startTime;
      console.log(`[EmbeddingService] Model probed: model=${data.model}, dimension=${vector.length}, ${duration}ms`);
      return {
        success: true,
        model: data.model || params.model,
        dimension: vector.length,
        details: `耗时 ${duration}ms, ${vector.length} 维向量`,
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : '模型探查失败' };
    }
  }

  private async ensureConfigLoaded(): Promise<void> {
    // Always reload config from storage to get latest settings
    // This ensures that UI changes (like API URL updates) are reflected immediately
    await this.initialize();
    // 【重点标记】持久化延迟重试：启动时序竞态导致首次 attach 失败时（agent 后端初始化
    // 进行中），在首次真实 generate 调用时再试一次——此时 agentHandlers 已完成初始化，
    // initAgentBackendIfNeeded 直接返回现成 backend（幂等零成本）。
    if (!this.persistenceAttached) {
      await this.initPersistence();
    }
  }

  private buildEmbeddingUrl(apiUrl: string): string {
    if (apiUrl.includes('/embeddings')) return apiUrl;
    const baseUrl = apiUrl.endsWith('/') ? apiUrl : apiUrl + '/';
    return baseUrl + 'v1/embeddings';
  }

  registerIpcHandlers(): void {
    ipcMain.handle('embedding:generate', async (_event, { text }: { text: string }) => {
      return this.generateEmbedding(text);
    });

    ipcMain.handle('embedding:generateBatch', async (_event, { texts }: { texts: string[] }) => {
      return this.generateBatchEmbeddings(texts);
    });

    ipcMain.handle('embedding:testConnection', async (_event, config?: Partial<VectorConfig>) => {
      console.log('[EmbeddingService] IPC: testConnection called with config:', JSON.stringify(config || {}, null, 2).slice(0, 500));
      return this.testConnection(config);
    });

    ipcMain.handle('embedding:setMode', async (_event, { mode }: { mode: string }) => {
      return this.setMode(mode);
    });

    ipcMain.handle('embedding:getMode', async () => {
      return this.getModeInfo();
    });

    ipcMain.handle('embedding:listModels', async (_event, config?: Partial<VectorConfig>) => {
      return this.listModels(config);
    });

    ipcMain.handle('embedding:probeModel', async (_event, params: {
      remoteApiUrl: string;
      remoteApiKey?: string;
      remoteApiKeyTransmission?: 'header' | 'body';
      model?: string;
    }) => {
      return this.probeModel(params);
    });
  }
}

export const embeddingServiceInstance = new EmbeddingService();

// Alias for backward compatibility
export const embeddingService = embeddingServiceInstance;

export const getEmbeddingService = (): EmbeddingService => {
  const g = globalThis as unknown as { _embeddingService?: EmbeddingService };
  if (!g._embeddingService) {
    g._embeddingService = embeddingServiceInstance;
  }
  return g._embeddingService;
};
