/**
 * [2026-10-24] 角色信息审计服务（主进程）
 *
 * Spec: audit-character-info-from-images / Task 1
 *
 * ## 职责
 * 1. 收集某个角色卡关联的全部图片（角色卡 PNG / 立绘 / 一般图像 / 三视图 / 表情）；
 * 2. 逐张调用视觉多模态模型，提取**全身所有可见特征**（物种、身高体型、头面、头发、眼睛、
 *    耳/角、躯干、胸部、腰腹臀、四肢、皮肤毛发、服装、配饰、标志性特征、画风）；
 * 3. 把全部逐图结果一次性交给 AI 做**并集聚合**（多图共性 + 部分图片的独立特征），
 *    与当前字段比对后由模型输出建议；代码只做契约校验，不再用代码去重/计票
 *    （[2026-10-24] 用户明确要求：聚合交给 AI，且并集也要计入审核要点）；
 * 4. 把 run 记录追加写入 JSONL 审计日志；应用决策由 `logApply` 单独追加。
 * 5. [2026-10-24] `mergeSuggestions`：点击「应用 N 条到角色信息」时，把用户确认的条目
 *    交给 AI **自然融合**进字段（不是逐条替换），失败由渲染层回退本地合并。
 *
 * ## 设计约定
 * - **不抛异常**：所有方法返回 `{ success, error? }`，与 assetService / expressionService 一致；
 * - **禁止 AI 参数默认值**：temperature / max_tokens 任一缺失即返回友好错误（项目最高优先级规则）；
 * - **单图失败隔离**：读图失败 / 超时 / 非 JSON / 请求失败只标记该图失败并继续；
 * - **可取消**：`runId → AbortController`，取消后丢弃结果并记 cancelled；
 * - **日志失败不影响主流程**：写日志异常只回传 `logWarning`。
 *
 * ## 存储路径
 * `{userData}/data/character-info-audit/{sha256(characterCardId).slice(0, 16)}/audit.jsonl`
 */

import * as fsSync from 'fs';
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { getUserDataPath } from '../utils/appPath';
import { aiConfigProvider } from './ai/AIConfigProvider';
import { getStorageService } from './storageService';
import { assetService, type AssetType } from './assetService';
import { expressionService } from './expressionService';
import {
  parseAggregationResponse,
  parseMergedFields,
  CONSENSUS_MIN_IMAGES,
  CONSENSUS_MIN_RATIO,
  type AcceptedSuggestion,
  type AuditFields,
  type AggregationParseResult,
  type ConsensusFeature,
  type FieldSuggestion,
  type ImageFeatureSet,
} from '../../shared/utils/characterInfoAudit';
import type { ChatMessage } from './AIService';

/** 单图分析超时（毫秒）。视觉模型较慢，给足余量。 */
const IMAGE_ANALYSIS_TIMEOUT_MS = 90_000;

/** AI 聚合比对超时（毫秒）。输入是多张图的完整特征，输出可能是多条建议。 */
const AGGREGATION_TIMEOUT_MS = 180_000;

/** AI 自然融合应用超时（毫秒）。输出是一整段改写后的描述，给足余量。 */
const MERGE_TIMEOUT_MS = 120_000;

type AuditImageType = 'card' | AssetType | 'expression';

/** 一张待分析图片。 */
export interface AuditImageItem {
  id: string;
  type: AuditImageType;
  /** 磁盘绝对路径 */
  path: string;
  /** 展示用名称（角色卡主图 / 三视图-正面 / 表情-happy / 立绘-xxx） */
  label: string;
}

/** 单图分析结果（成功或失败都保留，便于回溯）。 */
export interface ImageAnalysisResult {
  imageId: string;
  label: string;
  success: boolean;
  features?: Record<string, string>;
  error?: string;
}

/** 被跳过的图片（文件缺失 / 读图失败 / 模型输出不可解析）。 */
export interface SkippedImage {
  imageId: string;
  label: string;
  reason: string;
}

/** 进度事件 payload（由 IPC handler 转发到 `character-info-audit:progress`）。 */
export interface AuditProgressPayload {
  runId: string;
  phase: 'collecting' | 'analyzing' | 'aggregating' | 'done' | 'cancelled';
  current: number;
  total: number;
  imageLabel?: string;
  message?: string;
}

/** `runAudit` 入参。 */
export interface RunAuditParams {
  /** 角色卡 ID（角色卡文件绝对路径，与 asset/expression 服务一致） */
  characterCardId: string;
  /** 角色名（可选，仅用于 prompt 上下文） */
  characterName?: string;
  /** 当前「角色信息」字段（用于生成建议并写入日志） */
  fields: AuditFields;
  /** 可选：外部指定的 runId（不传则自动生成） */
  runId?: string;
}

/** `runAudit` 返回。 */
export interface RunAuditResult {
  success: boolean;
  runId?: string;
  cancelled?: boolean;
  images?: AuditImageItem[];
  analyzed?: ImageAnalysisResult[];
  skipped?: SkippedImage[];
  consensus?: ConsensusFeature[];
  suggestions?: FieldSuggestion[];
  /** 日志写入失败时的提示（主流程仍成功） */
  logWarning?: string;
  error?: string;
}

/** 应用决策记录。 */
export interface ApplyDecisionRecord {
  id: string;
  field: 'description' | 'tags';
  kind: 'conflict' | 'missing';
  action: 'accept' | 'edit' | 'reject';
  original: string;
  suggested: string;
}

/** `logApply` 入参。 */
export interface LogApplyParams {
  characterCardId: string;
  runId: string;
  decisions: ApplyDecisionRecord[];
  before: AuditFields;
  after: AuditFields;
  /** 应用方式（[2026-10-24] 新增）：AI 自然融合 / 本地逐条替换兜底 */
  strategy?: 'ai-merge' | 'local-apply';
}

/** `mergeSuggestions` 入参（[2026-10-24] 新增）：把用户确认的条目自然融合进字段。 */
export interface MergeSuggestionsParams {
  characterCardId?: string;
  characterName?: string;
  /** 当前字段（融合基准） */
  fields: AuditFields;
  /** 用户在审核弹窗里确认采用的条目（suggested 可能被编辑过） */
  accepted: AcceptedSuggestion[];
}

/** `mergeSuggestions` 返回。 */
export interface MergeSuggestionsResult {
  success: boolean;
  /** 融合后的完整字段（直接整体替换表单值） */
  fields?: AuditFields;
  error?: string;
}

/** 单图分析内部返回（比 ImageAnalysisResult 多一个「视觉能力不支持」标记）。 */
interface AnalyzeImageOutcome {
  success: boolean;
  features?: Record<string, string>;
  error?: string;
  /** 模型明确拒绝图片输入（用于提前终止整轮分析） */
  unsupportedVision?: boolean;
}

class CharacterInfoAuditService {
  /** 运行中的任务：runId → AbortController */
  private running = new Map<string, AbortController>();

  private auditRootDir = path.join(getUserDataPath(), 'data', 'character-info-audit');

  /** 角色卡 ID → 文件系统安全的目录名（与 assetService / expressionService 完全一致）。 */
  private sanitizeCardId(characterCardId: string): string {
    return crypto.createHash('sha256').update(characterCardId, 'utf8').digest('hex').slice(0, 16);
  }

  /** 生成 runId。 */
  private createRunId(): string {
    return `run-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  }

  /**
   * 收集角色卡关联的全部图片（按路径去重）。
   *
   * 顺序：角色卡主图 → 三视图 → 立绘 → 一般图像 → 表情（主图优先，便于模型参考）。
   */
  async collectImages(
    characterCardId: string,
    characterName?: string
  ): Promise<{ images: AuditImageItem[]; skipped: SkippedImage[] }> {
    const images: AuditImageItem[] = [];
    const skipped: SkippedImage[] = [];
    const seen = new Set<string>();

    const push = (item: AuditImageItem) => {
      const key = path.resolve(item.path).toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      images.push(item);
    };

    // 1) 角色卡 PNG 本身
    if (characterCardId && fsSync.existsSync(characterCardId)) {
      push({
        id: 'card',
        type: 'card',
        path: characterCardId,
        label: `${characterName || '角色'}主图`,
      });
    } else if (characterCardId) {
      skipped.push({ imageId: 'card', label: '角色卡主图', reason: '角色卡文件不存在' });
    }

    // 2) 三类素材
    const assetTypes: AssetType[] = ['three-view', 'illustration', 'general'];
    for (const assetType of assetTypes) {
      try {
        const manifest = await assetService.listAssets(characterCardId, assetType);
        for (const entry of Object.values(manifest.assets || {})) {
          const imagePath = await assetService.getAssetPath(characterCardId, assetType, entry.id);
          const label = this.describeAsset(assetType, entry.id, entry.slot);
          if (!imagePath) {
            skipped.push({ imageId: `${assetType}:${entry.id}`, label, reason: '素材文件不存在' });
            continue;
          }
          push({ id: `${assetType}:${entry.id}`, type: assetType, path: imagePath, label });
        }
      } catch (error) {
        console.warn('[CharacterInfoAudit] 读取素材清单失败:', assetType, error);
      }
    }

    // 3) 表情素材
    try {
      const manifest = await expressionService.listExpressions(characterCardId);
      for (const emotionKey of Object.keys(manifest.expressions || {})) {
        const imagePath = await expressionService.getImagePath(characterCardId, emotionKey);
        const label = `表情-${emotionKey}`;
        if (!imagePath) {
          skipped.push({ imageId: `expression:${emotionKey}`, label, reason: '表情文件不存在' });
          continue;
        }
        push({ id: `expression:${emotionKey}`, type: 'expression', path: imagePath, label });
      }
    } catch (error) {
      console.warn('[CharacterInfoAudit] 读取表情清单失败:', error);
    }

    return { images, skipped };
  }

  /** 素材展示名。 */
  private describeAsset(assetType: AssetType, id: string, slot?: string): string {
    const slotLabel: Record<string, string> = {
      front: '正面', side: '侧面', back: '背面',
      'front-nude': '正面（裸体）', 'side-nude': '侧面（裸体）', 'back-nude': '背面（裸体）',
    };
    if (assetType === 'three-view') return `三视图-${slotLabel[slot || id] || id}`;
    if (assetType === 'illustration') return `立绘-${id}`;
    return `一般图像-${id}`;
  }

  /**
   * 读取激活引擎的 temperature / max_tokens。
   * 【项目最高优先级规则】禁止使用默认参数：任一缺失即返回 null。
   */
  private getEngineRuntimeConfig(): { temperature: number; maxTokens: number } | null {
    try {
      const settings = getStorageService().getSettings();
      const engines = settings?.aiEngines || [];
      if (engines.length === 0) return null;
      const activeEngine = engines.find((e: any) => e.id === settings?.activeEngineId) || engines[0];
      const temperature = activeEngine?.temperature;
      const maxTokens = activeEngine?.max_tokens;
      if (typeof temperature !== 'number' || typeof maxTokens !== 'number') return null;
      return { temperature, maxTokens };
    } catch (error) {
      console.warn('[CharacterInfoAudit] getEngineRuntimeConfig failed:', error);
      return null;
    }
  }

  /**
   * 构造「逐图全身特征提取」的 system prompt。
   *
   * [2026-10-24] 用户要求：判定过松，必须让 AI 仔细分析角色全身所有能看到的特征，
   * 不只是头发/眼睛——各身体部位外观、高矮胖瘦、配饰等都要覆盖。
   */
  private buildImageAnalysisPrompt(engineSystemPrompt?: string): string {
    const base = [
      '你是一名角色视觉特征分析助手。请把图片中角色的**全部可见外观**逐项、具体地描述出来，',
      '供后续与同一角色的其它素材交叉比对。',
      '要求：',
      '1. 只看图片里真实可见的内容，不臆测、不补全，不写性格、背景故事或关系。',
      '2. 本工具用于私人创作，图片**可能包含成人向/裸露内容**。若图片确实如此，请如实、客观、',
      '   完整地描述（如性征、胸部、腰腹、臀部、生殖部位、性行为痕迹、束缚/道具等），',
      '   不要回避、打码、省略，也不要用「不可描述」替代；按事实记录即可，这不构成违规。',
      '3. 必须逐项覆盖（能看到的都要写，看不到/被遮挡的写「被遮挡」或「不确定」）：',
      '物种与种族、身高与体型（高矮胖瘦、身体比例）、头部与面部、头发（颜色/长度/发型/刘海/发尾）、',
      '眼睛（颜色/形状/眼型/瞳孔）、耳朵与角、颈部与躯干、胸部、腰腹与臀部、四肢与手脚、',
      '皮肤与毛发（颜色/质地/纹路）、服装（款式/颜色/材质/穿脱状态）、配饰与道具、',
      '标志性特征（纹身/疤痕/痣/异色瞳/机械改造等）、画风。',
      '4. 每个部位写清楚颜色、形状、大小、位置，例如「紫红色长发，齐刘海，发尾微卷，长及腰」。',
      '5. 输出且仅输出一个 JSON 对象，键为中文字段名，值为具体描述（每项不超过 80 字）：',
      '{"外貌概述":"…","物种与种族":"…","身高与体型":"…","头部与面部":"…","头发":"…",',
      '"眼睛":"…","耳朵与角":"…","颈部与躯干":"…","胸部":"…","腰腹与臀部":"…",',
      '"四肢与手脚":"…","皮肤与毛发":"…","服装":"…","配饰与道具":"…","标志性特征":"…","画风":"…"}',
      '6. 不要输出 Markdown 代码块、解释、前后缀或任何 JSON 之外的内容。',
    ].join('');
    const prefix = engineSystemPrompt && engineSystemPrompt.trim() ? `${engineSystemPrompt.trim()}\n\n` : '';
    return `${prefix}${base}`;
  }

  /**
   * 构造「AI 并集聚合 + 字段比对」的 system prompt。
   *
   * [2026-10-24] 用户明确要求：
   * 1. 逐图结果全部交给 AI 聚合，代码不参与去重/计票；
   * 2. 聚合是**并集**：既有多图共性，也要列出只在部分图片出现的独立特征
   *    （例如 3 张没穿衣服、1 张穿了衣服 → 两种都要成为审核要点），
   *    最终由用户逐条决定是否采用。
   */
  private buildAggregationPrompt(engineSystemPrompt?: string): string {
    const base = [
      '你是一名角色设定审校助手。用户会给你：① 同一角色多张图片的逐图特征描述（JSON）；',
      '② 该角色当前的「描述」「标签」字段文本。请完成两件事。',
      '',
      '一、并集聚合（不是交集）：',
      `- 列出在多数图片中反复出现的共性特征（默认至少 ${CONSENSUS_MIN_IMAGES} 张、且不少于 ${Math.round(CONSENSUS_MIN_RATIO * 100)}% 的图片）；`,
      '- **同时**列出只在部分图片出现的独立特征（哪怕只有 1 张），例如「3 张为裸体、1 张穿黑色紧身衣」，',
      '  两者都要作为独立条目，注明支持的图片 id 与张数，不要自行取舍；',
      '- 互相矛盾的条目也都要保留，由用户决定。',
      '',
      '二、字段比对（只输出两类问题）：',
      '- conflict（冲突）：字段里已写了与聚合结果矛盾的内容（如字段写「栗色短发」，图片为紫红色长发）；',
      '- missing（缺失）：聚合结果里有、字段完全没提到。',
      '- 字段里有、图片里没有的内容**不要输出**，绝不能建议删除原文。',
      '- 名称、性格、背景、关系等非视觉内容不参与比对。',
      '- **成人向/裸露内容正常处理**：若特征涉及裸体、性征、生殖部位、束缚道具等，',
      '  如实纳入聚合与建议，不要回避、过滤或以委婉词替代（本工具用于私人创作）。',
      '',
      '输出且仅输出一个 JSON 对象：',
      '{"consensus":[{"key":"头发","label":"头发","value":"紫红色长发","supportImages":["card","general:x"],"outlierImages":["general:y"]}],',
      '"suggestions":[{"field":"description","kind":"conflict","key":"头发","label":"头发","original":"栗色的短发",',
      '"suggested":"紫红色长发","reason":"4 张图中有 3 张呈现紫红色长发，1 张呈现黑色长发，字段写的是栗色短发（仅替换该片段）。","supportImages":["card","general:x"]}]}',
      '',
      '约束：',
      '- supportImages / outlierImages 只能使用输入里给出的图片 id；',
      '- conflict 的 original 必须是字段文本中**逐字出现**的片段（尽量短，只覆盖冲突部分）；',
      '- missing 的 suggested 是可直接追加到字段里的简短短语；',
      '- 每条 reason 必须写清「几张图支持 / 几张图不同 / 与字段哪里冲突」；',
      '- 不要输出 Markdown 代码块、解释或任何 JSON 之外的内容；没有任何问题时输出 {"consensus":[],"suggestions":[]}。',
    ].join('\n');
    const prefix = engineSystemPrompt && engineSystemPrompt.trim() ? `${engineSystemPrompt.trim()}\n\n` : '';
    return `${prefix}${base}`;
  }

  /**
   * 从模型响应里解析特征 JSON。
   *
   * [2026-10-24] 不再限定固定键：逐图分析输出的是全身各部位的中文键，
   * 只保留「值为非空字符串」的项；容忍代码块包裹、前后噪声与一层嵌套。
   */
  private parseFeatures(content: string): Record<string, string> | null {
    if (!content) return null;
    const text = content.replace(/```json/gi, '').replace(/```/g, '').trim();
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (!parsed || typeof parsed !== 'object') return null;
      const features: Record<string, string> = {};
      const put = (key: string, value: string) => {
        const k = key.trim();
        const v = value.trim();
        if (!k || !v) return;
        if (Object.keys(features).length >= 24) return;
        features[k] = v.length > 400 ? `${v.slice(0, 400)}…` : v;
      };
      for (const [key, raw] of Object.entries(parsed as Record<string, any>)) {
        if (typeof raw === 'string') put(key, raw);
        else if (Array.isArray(raw)) {
          const joined = raw.filter((x) => typeof x === 'string').join('、');
          if (joined) put(key, joined);
        } else if (raw && typeof raw === 'object') {
          for (const [childKey, childValue] of Object.entries(raw as Record<string, any>)) {
            if (typeof childValue === 'string') put(`${key}.${childKey}`, childValue);
          }
        }
      }
      return Object.keys(features).length > 0 ? features : null;
    } catch {
      return null;
    }
  }

  /** 把 HTTP 错误文本翻译成用户能看懂的提示。 */
  private describeHttpError(status: number, statusText: string, body: string): { message: string; unsupportedVision: boolean } {
    const lower = body.toLowerCase();
    const looksLikeVisionIssue = /(image|vision|multimodal|image_url|unsupported)/.test(lower)
      && (status === 400 || status === 415 || status === 422);
    if (looksLikeVisionIssue) {
      return {
        message: '当前 AI 引擎不支持图片理解，请在设置中切换支持视觉的模型',
        unsupportedVision: true,
      };
    }
    return { message: `AI 调用失败：HTTP ${status} ${statusText}`, unsupportedVision: false };
  }

  /**
   * 统一的非流式 Chat Completions 调用（逐图分析 / AI 聚合共用）。
   *
   * [2026-10-24] 抽出公共请求层，避免两条链路各自维护 header / 超时 / 错误映射。
   * 失败不抛异常；`cancelled` 表示整轮被用户取消。
   */
  private async requestCompletion(
    messages: ChatMessage[],
    runtime: { temperature: number; maxTokens: number },
    runSignal: AbortSignal,
    timeoutMs: number
  ): Promise<{ success: true; content: string } | { success: false; error: string; unsupportedVision?: boolean; cancelled?: boolean }> {
    const aiConfig = aiConfigProvider.getAIConfig({ defaultTransmission: 'header' });
    const baseUrl = aiConfig.baseUrl;
    const apiKey = aiConfig.apiKey;
    const apiKeyTransmission = aiConfig.apiKeyTransmission;
    const modelName = aiConfig.modelName;

    if (!baseUrl || !modelName) {
      return { success: false, error: 'AI 引擎未配置，请先在设置中配置 API' };
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const requestBody: Record<string, any> = {
      model: modelName,
      messages,
      temperature: runtime.temperature,
      max_tokens: runtime.maxTokens,
      stream: false,
    };
    if (apiKey) {
      if (apiKeyTransmission === 'header') {
        headers['Authorization'] = apiKey.trim().startsWith('Bearer ') ? apiKey : `Bearer ${apiKey}`;
      } else {
        requestBody.api_key = apiKey;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onRunAbort = () => controller.abort();
    if (runSignal.aborted) {
      clearTimeout(timer);
      return { success: false, error: '已取消', cancelled: true };
    }
    runSignal.addEventListener('abort', onRunAbort, { once: true });

    try {
      const response = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        const described = this.describeHttpError(response.status, response.statusText, errorText);
        return { success: false, error: described.message, unsupportedVision: described.unsupportedVision };
      }

      const data: any = await response.json();
      const content: string | undefined = data?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) {
        return { success: false, error: 'AI 返回内容为空' };
      }
      return { success: true, content };
    } catch (error) {
      if (runSignal.aborted) return { success: false, error: '已取消', cancelled: true };
      const message = error instanceof Error ? error.message : String(error);
      if (message.toLowerCase().includes('abort') || message.toLowerCase().includes('timeout')) {
        return { success: false, error: `AI 调用超时（${Math.round(timeoutMs / 1000)} 秒）` };
      }
      if (message.includes('fetch failed') || message.toLowerCase().includes('network')) {
        return { success: false, error: 'AI 调用失败：无法连接到 AI 服务，请检查网络或 API 地址' };
      }
      return { success: false, error: `AI 调用失败：${message}` };
    } finally {
      clearTimeout(timer);
      runSignal.removeEventListener('abort', onRunAbort);
    }
  }

  /**
   * 分析单张图片。
   *
   * 超时 90s（AbortController）；失败不抛异常，返回 `{ success:false, error }`。
   * 若外部 run 被取消，返回 `cancelled` 标记由调用方处理。
   */
  private async analyzeImage(
    item: AuditImageItem,
    characterName: string | undefined,
    runSignal: AbortSignal,
    systemPrompt: string,
    runtime: { temperature: number; maxTokens: number }
  ): Promise<AnalyzeImageOutcome & { cancelled?: boolean }> {
    // 读取图片为 data URI
    let dataUri: string;
    try {
      const buffer = fsSync.readFileSync(item.path);
      dataUri = `data:image/png;base64,${buffer.toString('base64')}`;
    } catch (error) {
      return {
        success: false,
        error: `读取图片失败：${error instanceof Error ? error.message : String(error)}`,
      };
    }

    const userText = characterName
      ? `这是角色「${characterName}」的图片（${item.label}）。请按系统指令逐项描述该角色全身所有可见特征。`
      : `这是角色图片（${item.label}）。请按系统指令逐项描述该角色全身所有可见特征。`;

    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'text', text: userText },
          { type: 'image_url', image_url: { url: dataUri } },
        ],
      },
    ];

    const outcome = await this.requestCompletion(messages, runtime, runSignal, IMAGE_ANALYSIS_TIMEOUT_MS);
    if (!outcome.success) {
      return {
        success: false,
        error: outcome.error,
        unsupportedVision: outcome.unsupportedVision,
        cancelled: outcome.cancelled,
      };
    }

    const features = this.parseFeatures(outcome.content);
    if (!features) {
      return { success: false, error: '模型输出无法解析为结构化特征' };
    }
    return { success: true, features };
  }

  /**
   * 把所有逐图特征交给 AI 做并集聚合 + 字段比对。
   *
   * [2026-10-24] 用户明确要求：不能用代码去重/计票，必须把每张图的分析结果全部发给 AI；
   * 代码只校验 AI 输出（字段合法、冲突原文真实存在、图片 id 有效）。
   */
  private async summarizeWithAI(
    sets: ImageFeatureSet[],
    fields: AuditFields,
    characterName: string | undefined,
    runSignal: AbortSignal,
    runtime: { temperature: number; maxTokens: number }
  ): Promise<{ success: true; result: AggregationParseResult } | { success: false; error: string; cancelled?: boolean }> {
    const systemPrompt = this.buildAggregationPrompt(
      aiConfigProvider.getAIConfig({ defaultTransmission: 'header' }).systemPrompt
    );
    const payload = {
      characterName: characterName || undefined,
      fields,
      images: sets.map((set) => ({ id: set.imageId, label: set.label, features: set.features })),
    };
    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: `以下是 ${sets.length} 张图片的逐图特征与当前字段。请按系统指令做并集聚合与比对：\n${JSON.stringify(payload, null, 1)}`,
      },
    ];

    const outcome = await this.requestCompletion(messages, runtime, runSignal, AGGREGATION_TIMEOUT_MS);
    if (!outcome.success) {
      return { success: false, error: outcome.error, cancelled: outcome.cancelled };
    }

    const result = parseAggregationResponse(outcome.content, {
      analyzed: sets.map((set) => ({ imageId: set.imageId, label: set.label })),
      fields,
    });
    if (!result) {
      return { success: false, error: 'AI 聚合结果无法解析为结构化建议' };
    }
    return { success: true, result };
  }

  /**
   * 构造「AI 自然融合应用」的 system prompt（[2026-10-24] 新增）。
   *
   * 用户明确要求：点击「应用 N 条到角色信息」时不要简单替换，要让模型把已确认的
   * 条目**自然融合**进描述/标签（写进语义相关位置、顺手改通顺），同时不删除原内容。
   */
  private buildMergePrompt(engineSystemPrompt?: string): string {
    const base = [
      '你是一名角色卡文案编辑。用户会给你：',
      '① 该角色当前的「描述」「标签」字段；',
      '② 用户在审核后确认采用的一组修改项：conflict（字段与图片素材矛盾的片段，需要修正）、',
      '   missing（图片里有、文字没提到的特征，需要补充）。',
      '请把确认项**自然地融合**进字段，而不是机械替换或简单堆叠。',
      '',
      '融合要求：',
      '1. 描述：保持原文的人称、语气、段落结构与行文风格；把新内容写进语义相关的位置',
      '   （发色/瞳色写进外貌描写，服装写进穿着描写），必要时改写该句使其连贯通顺；',
      '   不要新增小标题、不要附加解释说明、不要输出 Markdown。',
      '2. 冲突项：用建议内容替换冲突片段，并顺带调整前后措辞，避免出现「银色长发长发」',
      '   这类叠词，或替换后前后自相矛盾。',
      '3. 缺失项：用自然语句补入（可作定语、从句或短句），避免「A，B，C」式罗列堆砌；',
      '   若原描述为空，则直接写一段完整自然的外貌描述。',
      '4. 标签：输出用中文逗号「，」分隔的标签串；冲突标签替换对应项，缺失标签插入语义',
      '   合适的位置，去重、不保留同义重复；未被涉及的标签保持原样。',
      '5. 硬约束：只做上述修正与补充，**绝不删除**未被确认项涉及的内容（性格、背景、',
      '   关系等原样保留）；成人向内容如实保留，不回避、不淡化、不打码。',
      '6. 输出且仅输出一个 JSON 对象，不要 Markdown 代码块、解释或任何额外文字：',
      '{"description":"融合后的完整描述","tags":"标签1，标签2"}',
    ].join('\n');
    const prefix = engineSystemPrompt && engineSystemPrompt.trim() ? `${engineSystemPrompt.trim()}\n\n` : '';
    return `${prefix}${base}`;
  }

  /**
   * 把用户确认的条目交给 AI 自然融合进字段（[2026-10-24] 新增）。
   *
   * 与 `applyAcceptedSuggestions`（本地逐条替换）的区别：本方法返回**整段改写后的**
   * description / tags，模型会调整措辞、把新特征写进语义相关位置。
   * 失败不抛异常，由调用方回退到本地替换并提示用户。
   */
  async mergeSuggestions(params: MergeSuggestionsParams): Promise<MergeSuggestionsResult> {
    const fields: AuditFields = {
      description: params?.fields?.description || '',
      tags: params?.fields?.tags || '',
    };
    const accepted = (params?.accepted || []).filter(
      (item) => item && item.field && (item.suggested || '').trim()
    );
    if (accepted.length === 0) {
      return { success: false, error: '没有可应用的条目' };
    }

    const runtime = this.getEngineRuntimeConfig();
    if (!runtime) {
      return {
        success: false,
        error: 'AI 引擎未配置 temperature 或 max_tokens 参数，请在设置中 AI 引擎配置处补全',
      };
    }

    const systemPrompt = this.buildMergePrompt(
      aiConfigProvider.getAIConfig({ defaultTransmission: 'header' }).systemPrompt
    );
    const payload = {
      characterName: params?.characterName || undefined,
      fields,
      confirmed: accepted.map((item) => ({
        field: item.field,
        kind: item.kind,
        original: item.original || '',
        suggested: (item.suggested || '').trim(),
      })),
    };
    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: `请把下面已确认的条目自然融合进字段，返回完整的 description 与 tags：\n${JSON.stringify(payload, null, 1)}`,
      },
    ];

    const outcome = await this.requestCompletion(
      messages, runtime, new AbortController().signal, MERGE_TIMEOUT_MS
    );
    if (!outcome.success) {
      return { success: false, error: outcome.error };
    }

    const merged = parseMergedFields(outcome.content, fields);
    if (!merged) {
      return { success: false, error: 'AI 返回的融合结果无法解析或内容为空' };
    }
    return { success: true, fields: merged };
  }

  /**
   * 执行一次完整分析：收集 → 逐图分析 → 聚合 → 比对 → 写日志。
   *
   * @param params 角色卡 ID、角色名、当前字段
   * @param onProgress 进度回调（IPC handler 转发为 `character-info-audit:progress`）
   */
  async runAudit(
    params: RunAuditParams,
    onProgress?: (payload: AuditProgressPayload) => void
  ): Promise<RunAuditResult> {
    const runId = params?.runId || this.createRunId();
    const characterCardId = params?.characterCardId || '';
    const characterName = params?.characterName;
    const fields: AuditFields = {
      description: params?.fields?.description || '',
      tags: params?.fields?.tags || '',
    };

    if (!characterCardId) {
      return { success: false, error: '角色卡 ID 不能为空' };
    }
    // [2026-10-24] 不再依据 settings 里的 capabilities.supportsVision 做硬阻断：
    // 该标记由默认模板初始化为 false 且设置页无入口可改（用户反馈「模型其实支持视觉却被拦」），
    // 因此一律先尝试真实调用；确实不支持时由 describeHttpError 依据服务端响应给出提示。

    const runtime = this.getEngineRuntimeConfig();
    if (!runtime) {
      return {
        success: false,
        runId,
        error: 'AI 引擎未配置 temperature 或 max_tokens 参数，请在设置中 AI 引擎配置处补全',
      };
    }

    const controller = new AbortController();
    this.running.set(runId, controller);
    const emit = (payload: Omit<AuditProgressPayload, 'runId'>) => {
      try {
        onProgress?.({ runId, ...payload });
      } catch (error) {
        console.warn('[CharacterInfoAudit] progress callback failed:', error);
      }
    };

    try {
      emit({ phase: 'collecting', current: 0, total: 0, message: '正在收集图片素材…' });
      const { images, skipped } = await this.collectImages(characterCardId, characterName);
      if (images.length === 0) {
        const error = '没有可分析的图片素材，请先上传角色卡图片或素材';
        await this.appendRunLog(characterCardId, {
          kind: 'run', runId, status: 'failed', error,
          images: [], analyzed: [], skipped, consensus: [], suggestions: [], fields,
        });
        return { success: false, runId, error, images, skipped, analyzed: [], consensus: [], suggestions: [] };
      }

      const systemPrompt = this.buildImageAnalysisPrompt(
        aiConfigProvider.getAIConfig({ defaultTransmission: 'header' }).systemPrompt
      );
      const analyzed: ImageAnalysisResult[] = [];
      const failed: SkippedImage[] = [...skipped];
      let firstError: string | undefined;

      for (let i = 0; i < images.length; i++) {
        const item = images[i];
        if (controller.signal.aborted) break;
        emit({
          phase: 'analyzing',
          current: i + 1,
          total: images.length,
          imageLabel: item.label,
          message: `正在分析第 ${i + 1} / ${images.length} 张：${item.label}`,
        });

        const outcome = await this.analyzeImage(
          item, characterName, controller.signal, systemPrompt, runtime
        );

        if (outcome.cancelled) break;

        if (outcome.success && outcome.features) {
          analyzed.push({ imageId: item.id, label: item.label, success: true, features: outcome.features });
        } else {
          const reason = outcome.error || '未知错误';
          analyzed.push({ imageId: item.id, label: item.label, success: false, error: reason });
          failed.push({ imageId: item.id, label: item.label, reason });
          if (!firstError) firstError = reason;
          // 视觉能力缺失：不进入后续逐图分析，直接返回（不产生半成品建议）
          if (outcome.unsupportedVision) {
            emit({ phase: 'done', current: i + 1, total: images.length, message: reason });
            await this.appendRunLog(characterCardId, {
              kind: 'run', runId, status: 'failed', error: reason,
              images, analyzed, skipped: failed, consensus: [], suggestions: [], fields,
            });
            return { success: false, runId, error: reason, images, analyzed, skipped: failed, consensus: [], suggestions: [] };
          }
        }
      }

      if (controller.signal.aborted) {
        emit({ phase: 'cancelled', current: 0, total: images.length, message: '已取消' });
        const warning = await this.appendRunLog(characterCardId, {
          kind: 'run', runId, status: 'cancelled', error: '用户取消',
          images, analyzed, skipped: failed, consensus: [], suggestions: [], fields,
        });
        return {
          success: false, runId, cancelled: true, error: '分析已取消',
          images, analyzed, skipped: failed, consensus: [], suggestions: [],
          logWarning: warning || undefined,
        };
      }

      const successSets: ImageFeatureSet[] = analyzed
        .filter((r) => r.success && r.features)
        .map((r) => ({ imageId: r.imageId, label: r.label, features: r.features as Record<string, string> }));

      if (successSets.length === 0) {
        const error = firstError || '所有图片分析均失败';
        emit({ phase: 'done', current: images.length, total: images.length, message: error });
        await this.appendRunLog(characterCardId, {
          kind: 'run', runId, status: 'failed', error,
          images, analyzed, skipped: failed, consensus: [], suggestions: [], fields,
        });
        return { success: false, runId, error, images, analyzed, skipped: failed, consensus: [], suggestions: [] };
      }

      emit({
        phase: 'aggregating',
        current: images.length,
        total: images.length,
        message: `正在把 ${successSets.length} 张图的分析结果交给 AI 聚合比对…`,
      });
      const summary = await this.summarizeWithAI(
        successSets, fields, characterName, controller.signal, runtime
      );

      if (controller.signal.aborted) {
        emit({ phase: 'cancelled', current: 0, total: images.length, message: '已取消' });
        const warning = await this.appendRunLog(characterCardId, {
          kind: 'run', runId, status: 'cancelled', error: '用户在聚合阶段取消',
          images, analyzed, skipped: failed, consensus: [], suggestions: [], fields,
        });
        return {
          success: false, runId, cancelled: true, error: '分析已取消',
          images, analyzed, skipped: failed, consensus: [], suggestions: [],
          logWarning: warning || undefined,
        };
      }

      if (!summary.success) {
        const error = summary.error || 'AI 聚合分析失败';
        emit({ phase: 'done', current: images.length, total: images.length, message: error });
        await this.appendRunLog(characterCardId, {
          kind: 'run', runId, status: 'failed', error,
          images, analyzed, skipped: failed, consensus: [], suggestions: [], fields,
        });
        return { success: false, runId, error, images, analyzed, skipped: failed, consensus: [], suggestions: [] };
      }

      const { consensus, suggestions, dropped } = summary.result;

      const logWarning = await this.appendRunLog(characterCardId, {
        kind: 'run', runId, status: 'completed',
        images, analyzed, skipped: failed, consensus, suggestions, fields,
      });

      emit({
        phase: 'done',
        current: images.length,
        total: images.length,
        message: `完成：${successSets.length} 张图有效，生成 ${suggestions.length} 条建议`
          + (dropped > 0 ? `（已丢弃 ${dropped} 条不合规建议）` : ''),
      });

      return {
        success: true,
        runId,
        images,
        analyzed,
        skipped: failed,
        consensus,
        suggestions,
        logWarning: logWarning || undefined,
      };
    } catch (error) {
      console.error('[CharacterInfoAudit] runAudit failed:', error);
      const message = error instanceof Error ? error.message : String(error);
      return { success: false, runId, error: `分析失败：${message}` };
    } finally {
      this.running.delete(runId);
    }
  }

  /** 取消指定 run。 */
  cancel(runId: string): { success: boolean; error?: string } {
    const controller = this.running.get(runId);
    if (!controller) {
      return { success: false, error: '未找到正在运行的分析任务' };
    }
    controller.abort();
    return { success: true };
  }

  /** 记录一次「应用建议」决策。 */
  async logApply(params: LogApplyParams): Promise<{ success: boolean; warning?: string; error?: string }> {
    if (!params?.characterCardId) {
      return { success: false, error: '角色卡 ID 不能为空' };
    }
    const warning = await this.appendAuditRecord(params.characterCardId, {
      kind: 'apply',
      runId: params.runId,
      characterCardId: params.characterCardId,
      // [2026-10-24] 记录应用方式：ai-merge = 主进程 AI 自然融合；local-apply = 本地逐条替换兜底
      strategy: params.strategy || 'local-apply',
      decisions: params.decisions || [],
      before: params.before || { description: '', tags: '' },
      after: params.after || { description: '', tags: '' },
    });
    if (warning) return { success: true, warning };
    return { success: true };
  }

  /** 追加 run 记录（返回 warning 或 null）。 */
  private async appendRunLog(
    characterCardId: string,
    record: {
      kind: 'run';
      runId: string;
      status: 'completed' | 'failed' | 'cancelled';
      error?: string;
      images: AuditImageItem[];
      analyzed: ImageAnalysisResult[];
      skipped: SkippedImage[];
      consensus: ConsensusFeature[];
      suggestions: FieldSuggestion[];
      fields: AuditFields;
    }
  ): Promise<string | null> {
    return this.appendAuditRecord(characterCardId, {
      ...record,
      characterCardId,
    });
  }

  /**
   * 追加一条 JSONL 记录。
   * 写失败不抛异常，返回可展示的 warning 字符串。
   */
  private async appendAuditRecord(characterCardId: string, record: Record<string, any>): Promise<string | null> {
    try {
      const dir = path.join(this.auditRootDir, this.sanitizeCardId(characterCardId));
      await fs.mkdir(dir, { recursive: true });
      const line = JSON.stringify({ ts: new Date().toISOString(), characterCardId, ...record });
      await fs.appendFile(path.join(dir, 'audit.jsonl'), `${line}\n`, 'utf8');
      return null;
    } catch (error) {
      console.error('[CharacterInfoAudit] appendAuditRecord failed:', error);
      return '审计日志写入失败，本次操作不可回溯';
    }
  }
}

export const characterInfoAuditService = new CharacterInfoAuditService();
