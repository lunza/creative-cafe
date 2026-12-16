import { ipcMain } from 'electron';
import { getStorageService } from './storageService';
import { VectorConfig, EmbeddingResult, BatchEmbeddingResult, ConnectionTestResult, ModeInfo, ModeSetResult } from '../types/vectorConfig';
import { embeddingWorkerService } from './EmbeddingWorkerService';
import { getEmbeddingCache, SqliteEmbeddingCachePersistence } from './EmbeddingCache';
import { initAgentBackendIfNeeded } from './agent/memory/sqliteBackend';
import { vectorConfigManager } from './VectorConfigManager';

/**
 * 【v1.45.1】embedding 维度出厂默认值。
 *
 * 与 `settingDefaults.ts` 的 `DEFAULT_VECTOR_CONFIGS.{remote,local}.dimension` 保持一致（4096）。
 * 用途：区分「用户从未设置过维度」与「用户显式指定了维度」——
 * 只有前者才允许按模型真实输出自动自愈，后者必须严格校验。
 */
const DEFAULT_EMBEDDING_DIMENSION = 4096;

/**
 * 【v1.44.2】token 估算系数（无 tokenizer 的启发式）。
 *
 * 原实现按 CJK 1.0 token/字估算，实测服务端把 480 个中文字符算成 544 tokens
 * （≈1.13 token/字），导致截断后仍超 512 物理批上限被 500 拒收。
 * 现上调为 1.2（覆盖 1.13 并留约 6% 余量），宁可少截几个字也不再撞墙。
 */
const TOKEN_ESTIMATE_ASCII = 0.3;
const TOKEN_ESTIMATE_CJK = 1.2;

/** 服务端「输入超限」自动降级的最大重试次数（防止解析异常导致无限循环） */
const EMBEDDING_OVERSIZE_MAX_RETRIES = 3;

export class EmbeddingService {
  private vectorConfig: VectorConfig | null = null;
  /** Embedding 缓存（P1 性能修复：content-hash → vector LRU + SQLite 持久化） */
  private embeddingCache = getEmbeddingCache({ maxSize: 2000 });

  /**
   * 【v1.44.2】服务端超限自适应：key = `${mode}:${modelName}`，value = 学习到的预算缩放系数。
   *
   * 启发式 token 估算无法精确匹配各家分词器（实测 480 中文字符被算成 544 tokens，
   * 约 1.13 token/字，而估算按 1.0 计）。撞到 500 时按服务端上报的真实 token 数
   * 反推系数并记忆，后续请求直接按收缩后的预算截断，避免每批都撞一次墙。
   * 仅在内存中维护：重启后重新学习一次，成本极低（最多 1 次失败重试）。
   */
  private shrinkFactors = new Map<string, number>();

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

      // 超长文本截断已统一收敛到 embedWithCache 入口（单条/批量共用同一预算语义），此处直接传原文。
      // 委托统一管线（validateFresh=true：单条路径保留原有维度校验语义，
      // 维度不符抛错，错误文案与原版完全一致）。缓存键用截断后文本（同输入同向量，语义正确）。
      const { vectors, model } = await this.embedWithCache([text], true);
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

    // 【重点标记·bug修复】超长文本截断统一收敛到管线入口：EmbeddingGemma / llama.cpp
    // 等服务的物理批上限（如 512）会把超长输入整批 500 拒收（"input is too large to process"）。
    // 此前只有单条 generateEmbedding 入口截断，批量入口（知识库文档分块 1000 字符/块、
    // tagRag 标签）完全绕过预算控制 → 小说类长文本整本文档向量化必然失败。
    // 现于缓存查询前对每条输入统一按 budget 截断：
    //  - 单条与批量共享同一预算语义，行为一致；
    //  - 缓存键使用截断后文本（同输入同向量，语义正确，且避免历史缓存错位）；
    //  - 完整内容仍存于调用方元数据供注入，截断仅影响用于检索的 embedding 文本。
    //
    // 【v1.44.2 二次修正】学习系数：启发式估算必然低估真实分词（实测 480 中文字符被
    // 服务端算成 544 tokens，约 1.13 token/字）。一旦撞到 500，按上报的真实 token 数
    // 收缩预算并记忆，后续调用直接按新预算截断，不再反复撞墙。
    const configuredBudget = this.vectorConfig?.embeddingMaxInputTokens ?? 480;
    const effectiveBudget = this.resolveEffectiveInputBudget(configuredBudget, modelName, mode);
    const budgetedTexts = texts.map((t) => {
      const truncated = this.truncateToTokenBudget(t, effectiveBudget);
      if (truncated.length !== t.length) {
        console.log(`[EmbeddingService] 输入超长截断: ${t.length} -> ${truncated.length} 字符（预算 ${effectiveBudget} tokens）`);
      }
      return truncated;
    });

    // 1. 逐条查缓存（一律使用截断后文本，保证键与推理输入一致）
    const aligned: (number[] | null)[] = new Array(texts.length).fill(null);
    const missIndexes: number[] = [];
    let cacheHits = 0;
    budgetedTexts.forEach((text, i) => {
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
      // 推理输入一律取预算截断后的文本（与缓存键一致）
      const missTexts = missIndexes.map(i => budgetedTexts[i]);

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

        // 【v1.44.2】服务端 500 "input is too large" 时自适应收缩预算重试。
        // 启发式估算无法精确模拟各家分词器（实测中文 1.13 token/字而非 1:1），
        // 因此以服务端上报的真实 token 数为准，循环降低预算直到成功。
        let attemptEntries = validMissEntries;
        let attemptBudget = effectiveBudget;
        let data: any = null;
        for (let attempt = 0; ; attempt++) {
          const requestBody: Record<string, any> = {
            model: this.vectorConfig.remoteModel || 'text-embedding-3-small',
            input: attemptEntries.map(e => e.text.trim()),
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
            signal: AbortSignal.timeout(Math.min(300, Math.max(30, attemptEntries.length * 0.3)) * 1000)
          });
          console.log(`[EmbeddingService] Remote embedding fetch done in ${Date.now() - fetchStart}ms, status=${response.status}, misses=${attemptEntries.length}, budget=${attemptBudget}`);

          if (response.ok) {
            data = await response.json();
            break;
          }

          const errorText = await response.text();
          const tooLarge = this.parseTooLargeTokens(errorText);
          if (tooLarge !== null && attempt < EMBEDDING_OVERSIZE_MAX_RETRIES) {
            // 按服务端上报的真实 token 数换算收缩比例，预留 5% 余量；上限收敛到 90% 避免退化过慢
            const ratio = Math.min(0.9, Math.max(0.3, attemptBudget / tooLarge));
            const nextBudget = Math.floor(attemptBudget * ratio);
            this.rememberShrinkFactor(modelName, mode, attemptBudget, tooLarge);
            console.warn(
              `[EmbeddingService] 输入仍超服务端上限（上报 ${tooLarge} tokens > 预算 ${attemptBudget}），` +
              `自动收缩预算至 ${nextBudget} 后重试（第 ${attempt + 1}/${EMBEDDING_OVERSIZE_MAX_RETRIES} 次）`
            );
            attemptBudget = nextBudget;
            attemptEntries = validMissEntries.map(e => ({
              text: this.truncateToTokenBudget(e.text, attemptBudget),
              missIndex: e.missIndex,
            }));
            continue;
          }
          throw new Error(`API 请求失败 (${response.status}): ${errorText}`);
        }

        if (!data.data || !Array.isArray(data.data)) {
          throw new Error('API 响应格式不正确');
        }

        // API 按输入顺序 1:1 返回；逐条归一化 + 写回缓存
        // 注意：缓存键必须用**实际发送**的文本（attemptEntries），而非原始 missTexts——
        // 服务端超限降级后文本已被进一步截断，用原文作键会导致缓存与向量不对应且永不命中。
        data.data.forEach((item: any, k: number) => {
          const entry = attemptEntries[k];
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
   * 估算规则：ASCII（code < 0x7F）≈ 0.3 token/字符，其余（CJK/标点/符号）≈ 1.2 token/字符。
   * 系数为**保守上界**：实测 EmbeddingGemma/llama.cpp 对中文约 1.13 token/字，
   * 按 1.2 估算可确保截断结果不超 512 物理批上限（宁可少截几字也不撞 500）。
   * 超过 maxTokens 时在预算边界处截断。maxTokens <= 0 时不截断（视为未配置预算）。
   *
   * 调用方：embedWithCache（单条/批量统一入口）。
   */
  private truncateToTokenBudget(text: string, maxTokens: number): string {
    if (maxTokens <= 0) return text;
    let tokens = 0;
    for (let i = 0; i < text.length; i++) {
      const code = text.codePointAt(i)!;
      tokens += code < 0x7f ? TOKEN_ESTIMATE_ASCII : TOKEN_ESTIMATE_CJK;
      if (tokens > maxTokens) {
        return text.slice(0, i);
      }
    }
    return text;
  }

  /**
   * 【v1.44.2】计算本次请求实际使用的输入预算。
   *
   * 基础预算取配置值（默认 480），再叠加该模型历史上学习到的收缩系数：
   * 一旦服务端报过「input (N tokens) is too large」，就知道启发式估算偏乐观，
   * 后续调用按 `配置预算 × 学习系数` 提前截断，避免每批都先撞一次 500。
   */
  private resolveEffectiveInputBudget(configuredBudget: number, modelName: string, mode: string): number {
    if (configuredBudget <= 0) return configuredBudget; // 0/负数 = 不截断（用户显式关闭预算）
    const factor = this.shrinkFactors.get(this.shrinkKey(modelName, mode));
    if (!factor) return configuredBudget;
    return Math.max(32, Math.floor(configuredBudget * factor));
  }

  private shrinkKey(modelName: string, mode: string): string {
    return `${mode}:${modelName}`;
  }

  /**
   * 【v1.44.2】记录（并保守化）某模型的预算缩放系数。
   *
   * @param usedBudget 本次提交给服务端的预算（token）
   * @param reportedTokens 服务端报错中给出的实际 token 数
   */
  private rememberShrinkFactor(modelName: string, mode: string, usedBudget: number, reportedTokens: number): void {
    if (usedBudget <= 0 || reportedTokens <= 0) return;
    // 真实估算偏差比 = 上报 token / 预算；乘 0.95 留 5% 余量
    const ratio = Math.min(0.95, (usedBudget / reportedTokens) * 0.95);
    if (ratio >= 0.99) return;
    const key = this.shrinkKey(modelName, mode);
    const prev = this.shrinkFactors.get(key);
    const next = prev === undefined ? ratio : Math.min(prev, ratio);
    this.shrinkFactors.set(key, next);
    console.warn(`[EmbeddingService] 学习到预算系数 ${next.toFixed(3)}（模型 ${key}），后续按此提前截断`);
  }

  /**
   * 【v1.44.2】从服务端 500 报错文本中解析真实 token 数。
   *
   * 兼容 llama.cpp 格式：`input (544 tokens) is too large to process`
   * 解析失败返回 null（调用方按普通错误抛出，不做自动降级）。
   */
  private parseTooLargeTokens(errorText: string): number | null {
    const match = /input \((\d+)\s*tokens?\)\s*is too large/i.exec(errorText || '');
    if (!match) return null;
    const tokens = Number(match[1]);
    return Number.isFinite(tokens) && tokens > 0 ? tokens : null;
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
      const actualDim = result.vector.length;

      // 【重点标记·bug修复】出厂默认值自动自愈。
      //
      // 问题：dimension 的出厂默认是 4096（settingDefaults.ts），但绝大多数 embedding
      // 模型实际输出 768 / 1024 / 1536 / 2560 等。用户从未设置过维度，却被当成
      // 「用户明确配置 4096」硬性拦截，整个向量化功能直接不可用，且报错不告诉怎么修。
      //
      // 修复：仅当配置维度**恰好等于出厂默认值**且与真实输出不符时，视为"用户没设置过"，
      // 自动采用模型真实维度并持久化（saveVectorConfig 会触发维度变更事件重建后端）。
      // 若用户显式设置过（≠ 4096），仍严格校验并报错——避免误改真实配置。
      if (expectedDim === DEFAULT_EMBEDDING_DIMENSION) {
        const healed = this.healDimensionToActual(actualDim, result.model);
        if (healed) {
          console.warn(
            `[EmbeddingService] 维度自愈：配置为出厂默认 ${expectedDim} 维，模型实际输出 ${actualDim} 维，已自动采用真实维度`
          );
          return result; // 自愈成功，按真实维度放行
        }
      }

      console.warn(
        `[EmbeddingService] 维度不匹配: 配置期望 ${expectedDim} 维, 实际返回 ${actualDim} 维 (model=${result.model || '?'})`
      );
      return {
        success: false,
        error: `维度不匹配: 配置期望 ${expectedDim} 维, 实际返回 ${actualDim} 维。` +
          `请前往「设置 → 向量与 RAG」点击「测试嵌入连接」，系统会自动匹配模型真实维度，保存后即可正常向量化`
      };
    }
    return result;
  }

  /**
   * 【重点标记·bug修复】把配置维度自动修正为模型真实维度并持久化。
   *
   * 仅在「配置维度 == 出厂默认值」时调用（见 validateDimension），
   * 避免覆盖用户显式设置的维度。
   *
   * @returns 是否自愈成功（写盘失败时返回 false，让调用方按原维度不匹配处理）
   */
  private healDimensionToActual(actualDim: number, model?: string): boolean {
    if (!Number.isFinite(actualDim) || actualDim <= 0) return false;
    try {
      const latest = vectorConfigManager.loadVectorConfig(true); // 强制刷新，避免 5s 缓存读到旧值
      const cleaned: Partial<VectorConfig> = { ...latest, dimension: actualDim };
      const saveResult = vectorConfigManager.saveVectorConfig(cleaned);
      if (!saveResult.success) {
        console.warn(`[EmbeddingService] 维度自愈写盘失败: ${saveResult.error || '未知错误'}`);
        return false;
      }
      // 同步内存中的配置，本次调用后续逻辑立即生效
      this.vectorConfig = { ...(this.vectorConfig || {}), dimension: actualDim } as VectorConfig;
      console.log(
        `[EmbeddingService] 已将向量维度更新为 ${actualDim} 维（模型 ${model || this.vectorConfig?.remoteModel || '?'}）`
      );
      return true;
    } catch (error) {
      console.warn('[EmbeddingService] 维度自愈异常:', error instanceof Error ? error.message : error);
      return false;
    }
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
