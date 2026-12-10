/**
 * [2026-10-24] 角色**形态锚点 + 画风锚点**动态分析服务（主进程）。
 *
 * ============ 为什么需要它（用户报障） ============
 * 角色卡「Milf dog」生成立绘 / 素材时出的是**人类面孔**，而角色卡与参考图都是犬科兽人。
 * 根因不是用户改了什么，而是提示词里没有任何物种信息：
 *   - `qwenPromptBuilder` 在「有参考图」时整组丢弃 basic / head / body 外观特征；
 *   - Qwen-Image 2.1 的参考图条件在 1024 边长下传不动「犬吻 / 兽耳」这类小尺度结构；
 *   - 模型退回人类先验。
 * 画风同病：`STYLE_FROM_REFERENCE_STATE` 是写死的通用句式，与参考图真实画法无关。
 *
 * 用户明确要求：**不能写死物种词表，也不能写死画风句式**
 * （「不能写死，要动态分析角色卡内容和参考图进行生成」「画风也要动态提取…按照参考图的实际内容进行编写」）。
 * 因此本服务在生成前做一次分析：
 *   输入 = 角色卡内容（description / personality / 外观描述 / 已启用特征标签）+ 本次实际送出的参考图；
 *   输出 = ① `{ nonHuman, species, anchors[] }`（只描述结构形态，不描述颜色 / 服装）
 *          ② `{ styleName, linework, coloring, shading, eyesAndHair, palette, other }`（只描述画法）。
 * 结果按「输入内容 + 参考图指纹 + 所用模型」哈希缓存，同一组合只分析一次。
 *
 * ============ 引擎选择 ============
 * 画风只能从**参考图**读出，因此带图分析需要视觉引擎：
 *   1. 激活引擎支持视觉 → 用它；
 *   2. 否则在其它已配置引擎里找 `capabilities.supportsVision === true` 的（本机 gemma4 等）；
 *   3. 全部失败 → 降级为**纯文本**分析（只能拿到形态，拿不到画风），不阻断出图。
 * 采样参数一律取**被使用引擎**的 temperature / max_tokens；
 * 【项目规则】禁止默认值：激活引擎缺任一参数即返回友好错误。
 *
 * ============ 存储与缓存 ============
 * `{userData}/data/character-traits/{sha256(characterCardId).slice(0,16)}/form-anchor.json`
 * 与 traits.json 同目录但**独立文件**：不修改 traits.json 的 schema，
 * 避免渲染层 store 保存特征时把我们写入的字段覆盖掉。
 * 带参考图但视觉分析失败时**不写缓存** —— 否则视觉引擎恢复后也不会重试画风。
 *
 * ============ 失败语义 ============
 * 不抛异常，统一返回 `{ success:false, error }`。调用方（AssetGenerateModal）在失败时
 * **降级为不注入动态锚点**，继续原有生成流程 —— 分析失败绝不能阻断出图。
 */

import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { getUserDataPath } from '../utils/appPath';
import { getStorageService } from './storageService';
import { characterTraitService } from './characterTraitService';
import { characterService } from './characterService';
// [2026-11-29] 端点 URL 单一真源（地址已含 /v1 时不重复拼接）
import { buildChatCompletionsUrl } from '../../shared/utils/apiUrl';
import {
  parseFormAnchor,
  parseStyleAnchor,
  buildFormAnchorClause,
  buildStyleClause,
  mergeAnchorsIntoPrompt,
  type CharacterFormAnchor,
  type CharacterStyleAnchor,
} from '../../shared/utils/characterFormAnchor';
import type { ChatMessage } from './AIService';

/** 形态 / 画风分析超时（毫秒）。带图时视觉模型较慢，给足余量。 */
const ANALYZE_TIMEOUT_MS = 90_000;

/** 缓存版本号：解析规则或 prompt 语义变更时递增，使旧缓存失效。 */
// [2026-10-24] v2：画风锚点新增 background 字段 + 取消 supportsVision 静态门禁（引擎候选集变化）
const CACHE_VERSION = 2;

/** 单张参考图 base64 上限（approx 12MB 文件），超过则跳过，避免请求体过大 */
const MAX_VISION_BYTES = 12 * 1024 * 1024;

/** 送去做画风分析的参考图张数上限（画风是全局特征，2~3 张足够；过多会线性变慢） */
const MAX_ANALYSIS_REFERENCES = 3;

export interface AnalyzeFormParams {
  characterCardId: string;
  /** 角色名（仅用于提示词与日志，可空） */
  characterName?: string;
  /**
   * [2026-10-24] 本次生成实际会送给出图引擎的参考图（data URI，顺序即优先级）。
   * 画风只能从这些图里读出来；缺省（或参考图关闭）时只做纯文本形态分析。
   */
  referenceImages?: string[];
  /** 忽略缓存强制重新分析（用户手动点「重新分析」时使用） */
  forceRefresh?: boolean;
}

export interface AnalyzeFormResult {
  success: boolean;
  /** AI 动态分析出的形态（人类角色也有值，只是 nonHuman=false） */
  anchor?: CharacterFormAnchor;
  /** 可直接注入提示词的形态锚点句；人类角色为空串 */
  formClause?: string;
  /** [2026-10-24] AI 从参考图读出的画风 */
  style?: CharacterStyleAnchor;
  /** 可直接注入提示词的画风锚点句；未分析出画风时为空串（调用方回退通用句式） */
  styleClause?: string;
  /** 是否命中磁盘缓存 */
  cached?: boolean;
  /** 本次是否真的把参考图送给了模型（决定 style 是否可信） */
  visionUsed?: boolean;
  /** 所用引擎名（诊断用） */
  engineName?: string;
  error?: string;
}

/**
 * [2026-10-24] 「点击生成时」的提示词融合管线入参（用户指定的 4 步流程）。
 *
 *   1. basePrompt = 画面描述字段（弹窗里用户可编辑的提示词，含景别 / 背景 / 动作 / 用户补充）；
 *   2. 分析参考图 + 角色描述 + 性格（画风 / 外观 / 性格）—— 见 `analyze`；
 *   3. 由 AI 把 1 与 2 融合成**一段完整提示词**（本方法）；
 *   4. 调用方拿 `prompt` + 参考图交 Qwen 生图。
 *
 * 分析结果带缓存（同一角色 + 同一套参考图只分析一次），
 * 融合与画面描述强相关，每次生成都要重做。
 */
export interface ComposePromptParams {
  characterCardId: string;
  characterName?: string;
  /** 第 1 步：画面描述字段（用户可编辑的基础提示词） */
  basePrompt: string;
  /** 本次实际送出的参考图（data URI，顺序即优先级） */
  referenceImages?: string[];
  forceRefresh?: boolean;
  /**
   * [2026-10-25] 允许对画面描述做细节润色（仅「一般图像」模式为 true）。
   *
   * 背景：一般图像的用户常只写一句动作（如「角色正在洗澡」），需要 AI 补出背景、
   * 表情、氛围等可执行细节。但表情 / 立绘 / 三视图必须严格保留用户描述（尤其景别与
   * 「改成某表情」这类意图），因此该能力必须按模式开关，不能全局放开。
   */
  allowEnrich?: boolean;
}

export interface ComposePromptResult extends AnalyzeFormResult {
  /** 第 3 步产物：可直接送 Qwen 的完整提示词（融合失败时为降级拼接结果） */
  prompt?: string;
  /** true = AI 融合成功；false = 融合失败，已降级为「原描述 + 锚点句」拼接 */
  fused?: boolean;
  /** 降级 / 诊断信息（不阻断生成） */
  warning?: string;
}

/**
 * [2026-10-25] 用户反馈驱动的提示词修正入参。
 *
 * 渲染层在用户点「重新生成」并填写不满意之处后调用：
 * 把「上一次最终提示词 + 原始生成参数 + 用户反馈」交给激活引擎，
 * 由 AI 只针对反馈涉及的部分修正，输出完整的新版提示词。
 */
export interface RevisePromptParams {
  /** 上一次生成实际使用的最终提示词（Qwen 路径为融合产物） */
  basePrompt: string;
  /** 用户对当前结果的不满意之处（自然语言） */
  feedback: string;
  /** 原始生成参数（模式 / 尺寸 / 采样器 / 步数 / CFG / seed / 负面词 / 引擎） */
  parameters?: string;
  /** 生成模式，仅用于日志与提示词上下文 */
  mode?: string;
  /**
   * [2026-10-25] 修正结果的格式，必须与出图引擎一致：
   *  - natural（Qwen）：中文自然语言；
   *  - tags（SDXL）：英文 Danbooru 标签串，否则中文句子会被 CLIP 打碎。
   */
  promptFormat?: 'natural' | 'tags';
}

export interface RevisePromptResult {
  success: boolean;
  /** 修正后的完整提示词 */
  prompt?: string;
  error?: string;
}

/** 角色资料快照（分析 / 融合共用的唯一数据源） */
interface CharacterPayload {
  name: string;
  description: string;
  personality: string;
  appearanceDescription: string;
  traits: string[];
}

interface FormAnchorCacheFile {
  version: number;
  inputHash: string;
  analyzedAt: string;
  anchor: CharacterFormAnchor;
  style?: CharacterStyleAnchor;
  visionUsed: boolean;
}

/** 一个可用的 AI 引擎运行时视图（字段全部来自 settings，缺失即视为不可用） */
interface EngineRuntime {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  apiKeyTransmission: string;
  modelName: string;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  supportsVision: boolean;
}

/** 一次非流式调用的结果（成功 / 失败都带足够诊断信息） */
type CompletionOutcome =
  | { success: true; content: string }
  | { success: false; error: string; status?: number; body?: string };

/** 把长文本裁到上限，避免角色卡正文过长挤占输出预算 */
function clip(text: string, max: number): string {
  const value = (text || '').trim();
  if (!value) return '';
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

class CharacterFormAnchorService {
  private cacheRoot: string;

  constructor() {
    this.cacheRoot = path.join(getUserDataPath(), 'data', 'character-traits');
  }

  /** 与 characterTraitService.sanitizeCardId 完全一致的哈希（必须是同一子目录） */
  private cardHash(characterCardId: string): string {
    return crypto.createHash('sha256').update(characterCardId, 'utf8').digest('hex').slice(0, 16);
  }

  private cachePath(characterCardId: string): string {
    return path.join(this.cacheRoot, this.cardHash(characterCardId), 'form-anchor.json');
  }

  /** 把 settings 里的引擎对象转成运行时视图（缺 temperature / max_tokens / URL / 模型名即无效） */
  private toRuntime(engine: any): EngineRuntime | null {
    if (!engine) return null;
    const temperature = engine.temperature;
    const maxTokens = engine.max_tokens;
    const baseUrl = typeof engine.api_url === 'string' ? engine.api_url.trim() : '';
    const modelName = typeof engine.model_name === 'string' ? engine.model_name.trim() : '';
    if (typeof temperature !== 'number' || typeof maxTokens !== 'number') return null;
    if (!baseUrl || !modelName) return null;
    return {
      id: String(engine.id || ''),
      name: String(engine.name || engine.model_name || ''),
      baseUrl,
      apiKey: typeof engine.api_key === 'string' ? engine.api_key : '',
      apiKeyTransmission: engine.api_key_transmission || 'header',
      modelName,
      systemPrompt: typeof engine.system_prompt === 'string' ? engine.system_prompt : '',
      temperature,
      maxTokens,
      supportsVision: engine?.capabilities?.supportsVision === true,
    };
  }

  /**
   * 读取激活引擎运行时配置。
   * 【项目最高优先级规则】禁止默认值：temperature 或 max_tokens 任一缺失即返回 null。
   */
  private getActiveEngine(): EngineRuntime | null {
    try {
      const settings = getStorageService().getSettings();
      const engines = (settings?.aiEngines || []) as any[];
      if (engines.length === 0) return null;
      const active = engines.find((e) => e.id === settings?.activeEngineId) || engines[0];
      return this.toRuntime(active);
    } catch (error) {
      console.warn('[CharacterFormAnchor] getActiveEngine failed:', error);
      return null;
    }
  }

  /**
   * [2026-10-24] 带图分析的候选引擎（按尝试顺序）。
   *
   * 【重点标记 - 用户实测纠正】**不能用 `capabilities.supportsVision` 做静态门禁**：
   * 该字段由 `shared/settingDefaults.ts` 的默认模板初始化为 `false`，且设置页只展示、无编辑入口。
   * 用户当前激活的 `CREC-DS-FLASH`（DeepSeek-V4-Flash）**实际支持视觉**，但标记是 `false`，
   * 结果 v1.12.0 首版把激活引擎直接排除在候选之外，画风分析一次也没跑过
   * （日志证据：三次请求的画风句全是「沿用参考图相同的勾线方式…」套话，且无 form-anchor.json 缓存）。
   * 这与 v1.11.1 在 `characterInfoAuditService` 修的是同一个坑，必须保持一致：
   *   **一律先发真实请求**，由服务端决定支不支持；失败（400 / image 相关报错）再换下一个。
   *
   * 顺序：激活引擎永远第一位 → 显式标记支持视觉的 → 标记为 false / 缺省的其它引擎。
   * 只保留**参数完整**（temperature / max_tokens / api_url / model_name）的引擎。
   */
  private getVisionEngineCandidates(active: EngineRuntime | null): EngineRuntime[] {
    const first: EngineRuntime[] = [];
    const flagged: EngineRuntime[] = [];
    const unknown: EngineRuntime[] = [];
    if (active) first.push(active);
    try {
      const settings = getStorageService().getSettings();
      for (const engine of (settings?.aiEngines || []) as any[]) {
        if (String(engine?.id || '') === active?.id) continue;
        const runtime = this.toRuntime(engine);
        if (!runtime) continue;
        if (engine?.capabilities?.supportsVision === true) flagged.push(runtime);
        else unknown.push(runtime);
      }
    } catch (error) {
      console.warn('[CharacterFormAnchor] getVisionEngineCandidates failed:', error);
    }
    return [...first, ...flagged, ...unknown];
  }

  /**
   * 分析的 system prompt。
   *
   * 形态部分只要求「结构形态」，刻意排除颜色 / 发型 / 服装 / 身材 / 性格：
   * 那些是参考图的工作，写进提示词只会与参考图打架（见 qwenPromptBuilder 的历史结论）。
   * 画风部分只在**有参考图**时才要求，且要求写**实际画法**，不许套用通用套话。
   */
  private buildSystemPrompt(engineSystemPrompt: string | undefined, hasImage: boolean): string {
    const lines = [
      '你是一名角色形态与画风分析助手。你的结论会被直接写进图像生成提示词，',
      '用于约束生成结果**不要把非人类角色画成人类**，并**复现参考图的实际画风**。',
      '',
      '【第一部分：形态】',
      '1. 只描述「结构形态」：物种与种族、头部与面部结构（口鼻 / 吻部、耳朵、角、瞳孔形态）、',
      '   皮肤 / 毛发 / 鳞片 / 甲壳、尾巴、翅膀、爪子或蹄、肢体数量等。',
      '2. **不要**描述颜色、发型、服装、配饰、身材、性格、背景故事 —— 这些与形态判断无关，由参考图决定。',
      '3. 普通人类：nonHuman=false，species 空串，anchors 空数组。',
      '4. 兽人 / 半兽人 / 拟人动物 / 异形 / 机械：nonHuman=true，species 用中文概括',
      '   （例如「犬科兽人」「猫科兽人」「龙人」），anchors 给 3~8 条具体结构特征，每条不超过 20 字。',
      '5. 「猫耳发箍」「兽耳耳机」这类**装饰**不算非人类形态，仍按人类处理。',
    ];

    if (hasImage) {
      lines.push(
        '',
        '【第二部分：画风】（必须依据图片**实际画法**逐项描述，禁止套用通用套话）',
        '6. styleName：画风类别概括，如「日系赛璐璐动漫插画」「厚涂半写实」「水彩轻涂」「美式漫画」。',
        '7. linework：实际勾线方式 —— 有没有清晰线稿、线条粗细、线色、是否闭合、是否带手绘抖动。',
        '8. coloring：实际上色技法 —— 平涂 / 赛璐璐 / 厚涂 / 水彩 / 半厚涂，色块是硬边还是渐变过渡。',
        '9. shading：实际阴影与高光处理 —— 阴影硬边还是柔边、分几层、有没有光泽高光或环境反光。',
        '10. eyesAndHair：眼睛与头发的实际画法 —— 瞳孔与高光形状、睫毛处理、发丝分组方式。',
        '11. palette：实际色彩倾向 —— 整体色调、明度对比、饱和度高低（写明画面偏亮还是偏暗）。',
        '12. background：参考图的**背景实际处理** —— 背景的明度与色调（浅色 / 深色 / 具体色相）、',
        '    是纯色还是渐变、有没有虚化 / 光斑 / 环境光、有没有场景元素。这一项决定整张图的明暗观感，必须写具体。',
        '13. other：其它可辨识的画风特征（笔触纹理、网点、纸张质感等），没有就给空串。',
        '14. 每一项都必须是你**从图片里看到的**，不要写「保持与参考图一致」这类空话；',
        '    如果某项在图片中无法判断，就给空串。',
      );
    }

    lines.push(
      '',
      '【通用规则】',
      '15. 本工具用于私人创作，若角色资料或图片含成人向内容，只提取形态与画风，不要回避、不要复述。',
      '',
      '输出且仅输出一个 JSON 对象，不要 Markdown 代码块、解释或 JSON 之外的内容：',
      hasImage
        ? '{"form":{"nonHuman":true,"species":"犬科兽人","anchors":["兽耳","细长吻部","黑色鼻头","犬齿","全身覆盖毛发","尾巴"]},'
          + '"style":{"styleName":"日系赛璐璐动漫插画","linework":"细而清晰的深色线稿，轮廓闭合","coloring":"赛璐璐平涂，色块硬边","shading":"硬边阴影，仅一层，无光泽高光","eyesAndHair":"眼睛较大，瞳孔内有硬边高光；头发按大发束分组平涂","palette":"整体偏暗，深色阴影占比大，饱和度中高","background":"深灰紫色的纯色背景，无虚化、无环境光"}}'
        : '{"form":{"nonHuman":true,"species":"犬科兽人","anchors":["兽耳","细长吻部","黑色鼻头","犬齿","全身覆盖毛发","尾巴"]},"style":null}',
    );

    const prefix = engineSystemPrompt && engineSystemPrompt.trim()
      ? `${engineSystemPrompt.trim()}\n\n`
      : '';
    return `${prefix}${lines.join('\n')}`;
  }

  /** 统一的非流式 Chat Completions 调用（不抛异常） */
  private async requestCompletion(
    messages: ChatMessage[],
    engine: EngineRuntime,
  ): Promise<CompletionOutcome> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const body: Record<string, any> = {
      model: engine.modelName,
      messages,
      temperature: engine.temperature,
      max_tokens: engine.maxTokens,
      stream: false,
    };
    if (engine.apiKey) {
      if (engine.apiKeyTransmission === 'header') {
        headers.Authorization = engine.apiKey.trim().startsWith('Bearer ')
          ? engine.apiKey
          : `Bearer ${engine.apiKey}`;
      } else {
        body.api_key = engine.apiKey;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ANALYZE_TIMEOUT_MS);
    try {
      const response = await fetch(buildChatCompletionsUrl(engine.baseUrl), {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        return {
          success: false,
          error: `AI 调用失败：HTTP ${response.status} ${response.statusText}`,
          status: response.status,
          body: errorText,
        };
      }
      const json = await response.json() as any;
      const content = json?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) {
        return { success: false, error: 'AI 返回内容为空' };
      }
      return { success: true, content };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error && error.name === 'AbortError'
          ? '形态/画风分析超时'
          : `AI 调用异常：${error instanceof Error ? error.message : String(error)}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 规整参考图：只保留合法的 data URI，按体积上限过滤，最多 `MAX_ANALYSIS_REFERENCES` 张。
   */
  private sanitizeReferences(referenceImages?: string[]): string[] {
    const out: string[] = [];
    for (const raw of referenceImages || []) {
      if (typeof raw !== 'string' || !raw) continue;
      const dataUri = raw.startsWith('data:') ? raw : `${this.guessImageMime(raw)};base64,${this.stripDataUri(raw)}`;
      const commaIdx = dataUri.indexOf(',');
      if (commaIdx < 0) continue;
      const base64Len = dataUri.length - commaIdx - 1;
      // base64 字符数 → 原始字节数（约 3/4）
      if (base64Len * 0.75 > MAX_VISION_BYTES) {
        console.warn('[CharacterFormAnchor] 参考图过大，跳过画风分析:', base64Len);
        continue;
      }
      out.push(dataUri);
      if (out.length >= MAX_ANALYSIS_REFERENCES) break;
    }
    return out;
  }

  /** 去掉 `data:image/...;base64,` 前缀（调用方可能传纯 base64，也可能传完整 data URI） */
  private stripDataUri(input: string): string {
    const text = (input || '').trim();
    if (!text.startsWith('data:')) return text;
    const commaIdx = text.indexOf(',');
    return commaIdx >= 0 ? text.slice(commaIdx + 1) : text;
  }

  /**
   * [2026-10-24] 按 base64 魔数判断图片 MIME。
   * 参考图来源混合（角色卡 PNG、上传的 JPG/WEBP），统一标成 image/png 会让部分服务端
   * 在解码阶段直接拒绝，画风分析于是永远失败。
   */
  private guessImageMime(base64: string): string {
    const head = base64.slice(0, 12);
    if (head.startsWith('iVBORw0KGgo')) return 'data:image/png';
    if (head.startsWith('/9j/')) return 'data:image/jpeg';
    if (head.startsWith('R0lGOD')) return 'data:image/gif';
    if (head.startsWith('UklGR')) return 'data:image/webp';
    return 'data:image/png';
  }

  /** 读取缓存（不抛异常） */
  private async readCache(characterCardId: string): Promise<FormAnchorCacheFile | null> {
    try {
      const raw = await fs.readFile(this.cachePath(characterCardId), 'utf8');
      const parsed = JSON.parse(raw) as FormAnchorCacheFile;
      if (!parsed || parsed.version !== CACHE_VERSION) return null;
      if (!parsed.anchor || typeof parsed.anchor.nonHuman !== 'boolean') return null;
      return parsed;
    } catch {
      return null;
    }
  }

  /** 写入缓存（失败只记日志，不影响返回） */
  private async writeCache(characterCardId: string, data: FormAnchorCacheFile): Promise<void> {
    try {
      const filePath = this.cachePath(characterCardId);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
    } catch (error) {
      console.warn('[CharacterFormAnchor] writeCache failed:', error);
    }
  }

  /**
   * 读取角色资料快照：角色卡正文 / 性格 + AI 已提取的外观描述 + 已启用的特征标签。
   * 分析（第 2 步）与融合（第 3 步）共用，保证两边看到的资料完全一致。
   */
  private async collectPayload(characterCardId: string, characterName?: string): Promise<CharacterPayload> {
    let card: any = null;
    try {
      card = await characterService.readCharacter(characterCardId);
    } catch (error) {
      console.warn('[CharacterFormAnchor] readCharacter failed:', error);
    }

    let appearanceDescription = '';
    let enabledTraits: string[] = [];
    try {
      const traitData = await characterTraitService.loadTraitData(characterCardId);
      appearanceDescription = traitData?.appearanceDescription || '';
      enabledTraits = (traitData?.traits || [])
        .filter((t) => t.enabled)
        .map((t) => `${t.text}${t.translation ? `（${t.translation}）` : ''}`);
    } catch (error) {
      console.warn('[CharacterFormAnchor] loadTraitData failed:', error);
    }

    const cardData = card?.data || {};
    return {
      name: characterName || cardData.name || '',
      description: clip(String(cardData.description || ''), 4000),
      // 性格是第 2 步要求分析的第三项（画风 / 外观 / 性格）
      personality: clip(String(cardData.personality || ''), 800),
      appearanceDescription: clip(appearanceDescription, 1200),
      traits: enabledTraits.slice(0, 60),
    };
  }

  /**
   * 分析（或读取缓存）角色的形态锚点与画风锚点。
   */
  async analyze(params: AnalyzeFormParams): Promise<AnalyzeFormResult> {
    const characterCardId = (params?.characterCardId || '').trim();
    if (!characterCardId) return { success: false, error: 'characterCardId 不能为空' };

    try {
      const active = this.getActiveEngine();
      if (!active) {
        return {
          success: false,
          error: 'AI 引擎未配置 temperature 或 max_tokens 参数，请在设置中 AI 引擎配置处补全',
        };
      }

      // ---- 1. 收集角色卡内容（全部来自运行时数据，不含任何写死的物种 / 画风判断） ----
      const payload = await this.collectPayload(characterCardId, params.characterName);

      const references = this.sanitizeReferences(params.referenceImages);
      const hasText = !!payload.description || !!payload.appearanceDescription || payload.traits.length > 0;
      if (!hasText && references.length === 0) {
        // 无任何可分析的内容：直接判为人类（不注入），且不写缓存，等用户补资料后再分析
        return {
          success: true,
          anchor: { nonHuman: false, species: '', anchors: [] },
          formClause: '',
          style: undefined,
          styleClause: '',
          cached: false,
          visionUsed: false,
        };
      }

      // ---- 2. 缓存命中判断：输入内容 + 参考图指纹 + 候选视觉引擎 + 缓存版本 ----
      const visionCandidates = references.length > 0
        ? this.getVisionEngineCandidates(active)
        : [];
      const referenceFingerprint = crypto.createHash('sha256')
        .update(references.join('|'))
        .digest('hex');
      const inputHash = crypto.createHash('sha256')
        .update(JSON.stringify(payload))
        .update('|')
        .update(active.id)
        .update('|')
        .update(visionCandidates.map((e) => e.id).join(','))
        .update('|')
        .update(referenceFingerprint)
        .update('|')
        .update(String(CACHE_VERSION))
        .digest('hex');

      if (!params.forceRefresh) {
        const cached = await this.readCache(characterCardId);
        if (cached && cached.inputHash === inputHash) {
          return {
            success: true,
            anchor: cached.anchor,
            formClause: buildFormAnchorClause(cached.anchor),
            style: cached.style,
            styleClause: buildStyleClause(cached.style),
            cached: true,
            visionUsed: cached.visionUsed,
          };
        }
      }

      const userText = `角色资料：\n${JSON.stringify(payload, null, 1)}`;
      const withImages = references.length > 0 && visionCandidates.length > 0;
      const buildMessages = (engine: EngineRuntime, includeImages: boolean): ChatMessage[] => ([
        { role: 'system', content: this.buildSystemPrompt(engine.systemPrompt, includeImages) },
        {
          role: 'user',
          content: includeImages
            ? [
              {
                type: 'text',
                text: `${userText}\n\n下面是本次出图使用的参考图（按优先级排列，第一张通常是角色卡图片）。`
                  + '请据此提取画风，并结合上面的文字资料判断形态。',
              },
              ...references.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
            ]
            : `${userText}\n\n本次没有提供参考图，只输出形态分析（style 固定为 null）。`,
        },
      ]);

      // ---- 3. 带图分析：依次尝试视觉引擎；全部失败则降级纯文本 ----
      let outcome: CompletionOutcome | null = null;
      let usedEngine = active;
      let visionUsed = false;

      if (withImages) {
        for (const engine of visionCandidates) {
          const attempt = await this.requestCompletion(buildMessages(engine, true), engine);
          if (attempt.success) {
            outcome = attempt;
            usedEngine = engine;
            visionUsed = true;
            break;
          }
          console.warn(
            '[CharacterFormAnchor] 视觉引擎分析失败，尝试下一个:',
            engine.name,
            attempt.error,
            (attempt.body || '').slice(0, 200),
          );
        }
      }

      if (!outcome) {
        const textAttempt = await this.requestCompletion(buildMessages(active, false), active);
        if (!textAttempt.success) {
          return { success: false, error: textAttempt.error };
        }
        outcome = textAttempt;
        usedEngine = active;
        visionUsed = false;
      }

      const anchor = parseFormAnchor(outcome.content);
      if (!anchor) {
        return { success: false, error: 'AI 返回的形态分析无法解析' };
      }
      const style = visionUsed ? parseStyleAnchor(outcome.content) : null;
      if (visionUsed && !style) {
        console.warn('[CharacterFormAnchor] 视觉分析完成但画风无法解析，回退通用画风句式');
      }

      // ---- 4. 写缓存 ----
      // 带参考图却降级成纯文本时不写缓存：视觉引擎恢复后必须能重试画风。
      if (visionUsed || references.length === 0) {
        await this.writeCache(characterCardId, {
          version: CACHE_VERSION,
          inputHash,
          analyzedAt: new Date().toISOString(),
          anchor,
          style: style || undefined,
          visionUsed,
        });
      }

      console.log(
        '[CharacterFormAnchor] analyzed:',
        {
          characterCardId,
          engine: usedEngine.name,
          nonHuman: anchor.nonHuman,
          species: anchor.species,
          anchors: anchor.anchors.length,
          visionUsed,
          styleName: style?.styleName || '',
        },
      );

      return {
        success: true,
        anchor,
        formClause: buildFormAnchorClause(anchor),
        style: style || undefined,
        styleClause: buildStyleClause(style),
        cached: false,
        visionUsed,
        engineName: usedEngine.name,
      };
    } catch (error) {
      console.error('[CharacterFormAnchor] analyze failed:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * [2026-10-24] 第 3 步：融合提示词的 system prompt。
   *
   * 关键约束（都是用户实际踩过的坑）：
   *  - **保留**画面描述里的构图 / 景别 / 动作 / 背景 —— 融合不能变成「重写场景」；
   *    [2026-10-25] 唯一例外是一般图像（allowEnrich=true）：允许润色补充细节，
   *    但核心内容（主体 / 动作 / 场景意图）仍须原样保留；
   *  - **必须写出**非人类形态的物种与结构 —— 这是本次报障（人脸）的核心修复点；
   *  - **按参考图实际画法**写画风 —— 不再套用写死的通用句式；
   *  - 不写负面句：负面词由独立通道处理，混进正向提示词会互相削弱。
   */
  private buildFusionSystemPrompt(engineSystemPrompt?: string, allowEnrich = false): string {
    const lines = [
      '你是图像提示词融合助手：把「画面描述」与「角色资料 / 参考图分析」融合成一段可直接用于 Qwen-Image 生图的中文自然语言提示词。',
      '',
      '规则：',
      // [2026-10-25] 一般图像（allowEnrich）允许把用户的一句话润色成可执行细节，其余模式仍严格保留
      allowEnrich
        ? '1. 必须保留画面描述里的核心内容：主体、动作、场景意图、服装穿脱状态，以及用户明确写出的所有细节；不得删减或改变这些内容的含义，也不得添加文字或水印。'
          + '在不改变核心内容的前提下，允许并鼓励对简略的描述做细节润色：补充合理的背景环境、动作细节、表情、镜头景别与氛围'
          + '（例如用户只写「角色正在洗澡」，可补成「角色正在卫生间里洗澡，浴室弥漫着水汽，头发被打湿」）。'
          + '补充必须与角色设定一致，不得替换用户写明的场景，也不得引入画面描述没有要求、会抢走注意力的道具。'
        : '1. 必须完整保留画面描述里的构图、景别、视角、动作、表情、背景、服装穿脱状态，以及用户额外填写的描述；不得删减或改变其意图，也不得替换背景、新增画面描述没有要求的道具、文字或水印。',
      '2. 必须把角色资料与参考图分析中的**形态结构**融入描述：非人类角色（兽人 / 半人半兽 / 拟人动物 / 异形 / 机械等）要明确写出其物种与身体结构（例如兽耳、口鼻或吻部、毛发 / 鳞片覆盖、尾巴、爪），绝不能写成人类面孔、人类耳朵或人类皮肤；同时保留角色资料中的配色、发型、服装与性格气质。',
      '3. 必须按参考图分析的**实际画法**写画风（勾线方式、上色技法、阴影与高光处理、眼睛与头发的画法、色彩倾向），不要套用与参考图无关的通用描述。',
      '4. 不要写任何否定句（不要出现「不要 …」「no …」这类清单），负面约束由负面提示词单独负责。',
      '5. 只用中文写一段连续的自然语言，不要标题、编号、Markdown、引号或解释；长度控制在 300~700 字。',
      '6. 若资料或画面描述含成人向内容，如实保留其中已有的设定，不回避、不自行添加。',
      '7. 若【参考图分析·画风】标注为「无分析结果」，说明没有可用的画风依据：此时不要自行创作画风描述，直接把画面描述里已有的画风语句保留下来即可，不要新增「厚涂 / 写实 / 赛璐璐 / 水彩」之类的风格判断。',
      // [2026-10-24] 两条新规则（用户实测：背景明度与参考图相反；笼统技法枚举句被原样保留）
      '8. 背景必须按【参考图分析·画风】里的 background 写出**具体的明度与色调**（例：深灰紫色纯色背景、无虚化无环境光）。画面描述里若有「纯净的单色背景」「简单背景」这类不给颜色和明度的表述，必须用分析出的背景描述补全或替换，不得原样保留。',
      '9. 画面描述里若有「平涂 / 厚涂 / 赛璐璐 / 水彩等」「保持与参考图相同的平涂或厚涂程度」这类**罗列多种技法、实际没给出确定画法**的笼统句，在【参考图分析·画风】有结果时必须替换为分析出的实际技法，不得原样保留。',
      '',
      '只输出提示词正文。',
    ];
    const prefix = engineSystemPrompt && engineSystemPrompt.trim()
      ? `${engineSystemPrompt.trim()}\n\n`
      : '';
    return `${prefix}${lines.join('\n')}`;
  }

  /** 去掉融合结果可能带的代码块 / 前缀 / 包裹引号 */
  private stripFusedPrompt(content: string): string {
    let text = (content || '')
      .replace(/```[a-z]*/gi, '')
      .replace(/```/g, '')
      .trim();
    text = text.replace(/^\s*(最终)?提示词\s*[:：]\s*/i, '').trim();
    const quoted = text.match(/^[“"]([\s\S]*)[”"]$/);
    if (quoted) text = quoted[1].trim();
    return text;
  }

  /**
   * [2026-10-24] 用户指定的生成管线（点击「生成」时调用，所有 Qwen 出图都走这里）：
   *
   *   1. 画面描述（basePrompt）→ 2. 分析参考图 + 角色描述 + 性格 → 3. AI 融合成完整提示词
   *   → 返回 `prompt`，由调用方连同参考图交 Qwen 生图（第 4 步）。
   *
   * 降级策略（绝不阻断出图）：
   *  - 分析失败            → 返回 `success:false`，调用方用原画面描述继续生成；
   *  - 无需融合（人类 + 无画风）→ 原样返回画面描述；
   *  - 融合请求失败 / 输出为空 → `mergeAnchorsIntoPrompt` 拼接锚点句兜底。
   */
  async composePrompt(params: ComposePromptParams): Promise<ComposePromptResult> {
    const basePrompt = (params?.basePrompt || '').trim();
    if (!basePrompt) {
      return { success: false, error: '画面描述为空，无法生成提示词' };
    }

    // 第 2 步：分析（带缓存）
    const analysis = await this.analyze({
      characterCardId: params.characterCardId,
      characterName: params.characterName,
      referenceImages: params.referenceImages,
      forceRefresh: params.forceRefresh,
    });
    if (!analysis.success) {
      return { ...analysis, prompt: basePrompt, fused: false, warning: analysis.error };
    }

    const fallback = mergeAnchorsIntoPrompt(basePrompt, analysis.formClause, analysis.styleClause);

    // 人类角色且没有画风分析 → 融合没有可写入的增量，保持原画面描述（与改造前一致）
    // [2026-10-25] 例外：一般图像（allowEnrich）即使没有形态 / 画风增量，也要融合一次
    // —— 因为「润色用户简略描述」本身就是需要 AI 执行的增量。
    if (!analysis.formClause && !analysis.styleClause && !params.allowEnrich) {
      return { ...analysis, prompt: basePrompt, fused: false };
    }

    // 第 3 步：融合（用激活引擎，纯文本，采样参数严格取配置值）
    const engine = this.getActiveEngine();
    if (!engine) {
      return {
        ...analysis,
        prompt: fallback,
        fused: false,
        warning: 'AI 引擎未配置 temperature 或 max_tokens，已降级为锚点拼接',
      };
    }

    const payload = await this.collectPayload(params.characterCardId, params.characterName);
    const messages: ChatMessage[] = [
      { role: 'system', content: this.buildFusionSystemPrompt(engine.systemPrompt, params.allowEnrich === true) },
      {
        role: 'user',
        content: [
          params.allowEnrich
            ? '【画面描述（用户意图，必须保留核心内容；允许润色补充细节）】'
            : '【画面描述（必须保留）】',
          basePrompt,
          '',
          '【角色资料】',
          JSON.stringify(payload, null, 1),
          '',
          '【参考图分析·形态（外观结构）】',
          analysis.formClause || '（无：按人类角色处理）',
          '',
          '【参考图分析·画风】',
          analysis.styleClause
            || '（无分析结果：请原样保留【画面描述】里已有的画风要求，不要自行新增或改写画风描述）',
        ].join('\n'),
      },
    ];

    const result = await this.requestCompletion(messages, engine);
    if (!result.success) {
      console.warn('[CharacterFormAnchor] 融合请求失败，降级拼接:', result.error);
      return { ...analysis, prompt: fallback, fused: false, warning: `融合失败：${result.error}` };
    }

    const prompt = this.stripFusedPrompt(result.content);
    if (!prompt) {
      return { ...analysis, prompt: fallback, fused: false, warning: '融合结果为空，已降级为锚点拼接' };
    }

    console.log('[CharacterFormAnchor] composed:', {
      characterCardId: params.characterCardId,
      baseLength: basePrompt.length,
      fusedLength: prompt.length,
      visionUsed: analysis.visionUsed,
    });

    return { ...analysis, prompt, fused: true };
  }

  /**
   * [2026-10-25] 反馈修正提示词的 system prompt。
   *
   * 与融合 prompt 的区别：这里**只做定向修改**，不做角色资料重写，
   * 否则用户「腿太粗」的修改会被角色资料覆盖掉。
   */
  private buildRevisionSystemPrompt(
    engineSystemPrompt?: string,
    format: 'natural' | 'tags' = 'natural',
  ): string {
    const isTags = format === 'tags';
    const lines = [
      '你是图像提示词修正助手。你会收到【上一次使用的提示词】【原始生成参数】【用户反馈】，',
      '任务是把用户对生成结果的不满意之处转成对提示词的具体修改，并输出一份完整的新版提示词。',
      '',
      '规则：',
      '1. 只修改用户反馈涉及的部分：用户没有提到的角色设定、外貌、画风、构图、背景保持原样，不得删减。',
      isTags
        ? '2. 用英文 Danbooru 风格标签重写修改点（逗号分隔、下划线连接、可带权重语法），保留原提示词中已有的标签。'
        : '2. 把模糊反馈改写成可执行的画面描述（例：「腿太粗了」→「腿部线条纤细匀称、比例修长」；'
          + '   「脚太大了」→「双脚小巧、比例协调」；「背景不够清晰」→「背景细节清晰、层次分明」）。',
      '3. 用户反馈的要求必须真正体现在新版提示词的对应位置，不能只在末尾加一句「按用户要求修改」。',
      '4. 不写否定句（不要出现「不要 …」「no …」这类清单）。',
      isTags
        ? '5. 只输出一行英文标签串，不要中文说明、标题、编号、Markdown、引号或解释。'
        : '5. 只用中文写一段连续的自然语言，不要标题、编号、Markdown、引号或解释。',
      '6. 若反馈与原始参数冲突（例如希望更精细但步数很低），以用户反馈为准，不要反驳或解释。',
      '',
      isTags ? '只输出标签串。' : '只输出提示词正文。',
    ];
    const prefix = engineSystemPrompt && engineSystemPrompt.trim()
      ? `${engineSystemPrompt.trim()}\n\n`
      : '';
    return `${prefix}${lines.join('\n')}`;
  }

  /**
   * [2026-10-25] 用户反馈驱动的提示词修正（「重新生成」弹窗确认后调用）。
   *
   * 失败不抛异常，统一返回 `{ success:false, error }`，由渲染层提示用户重试；
   * 不自动降级为原提示词 —— 那样等于用户填了反馈却什么都没变。
   */
  async revisePrompt(params: RevisePromptParams): Promise<RevisePromptResult> {
    const basePrompt = (params?.basePrompt || '').trim();
    const feedback = (params?.feedback || '').trim();
    if (!basePrompt) return { success: false, error: '缺少上一次生成的提示词' };
    if (!feedback) return { success: false, error: '反馈内容为空' };

    const engine = this.getActiveEngine();
    if (!engine) {
      return {
        success: false,
        error: 'AI 引擎未配置（缺少 temperature / max_tokens / api_url / model_name），无法修正提示词',
      };
    }

    const format = params.promptFormat === 'tags' ? 'tags' : 'natural';
    const messages: ChatMessage[] = [
      { role: 'system', content: this.buildRevisionSystemPrompt(engine.systemPrompt, format) },
      {
        role: 'user',
        content: [
          '【上一次使用的提示词】',
          basePrompt,
          '',
          '【原始生成参数】',
          (params.parameters || '').trim() || '（未提供）',
          '',
          '【用户反馈】',
          feedback,
        ].join('\n'),
      },
    ];

    const result = await this.requestCompletion(messages, engine);
    if (!result.success) {
      console.warn('[CharacterFormAnchor] 反馈修正请求失败:', result.error);
      return { success: false, error: result.error };
    }
    const prompt = this.stripFusedPrompt(result.content);
    if (!prompt) return { success: false, error: 'AI 返回空提示词，请重试' };

    console.log('[CharacterFormAnchor] revised:', {
      mode: params.mode,
      baseLength: basePrompt.length,
      revisedLength: prompt.length,
      engine: engine.name,
    });
    return { success: true, prompt };
  }
}

export const characterFormAnchorService = new CharacterFormAnchorService();
