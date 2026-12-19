/**
 * [2026-11-13] MiniMax-H3-Image ComfyUI REST 客户端（主进程）。
 *
 * Spec: integrate-minimax-h3-and-anima-image-models / Task 3
 *
 * 后端：`G:\AI\minimax-H3 image` 的无头 ComfyUI 0.45（API http://127.0.0.1:8188）。
 * **不走 Gradio 前端（7860）**——那是给人点的，与程序化出图无关。
 *
 * 链路（对齐 workflows.py 的 ComfyClient，权威参考已完整核对）：
 *   GET  /system_stats          探活（probe，~5s 超时）
 *   POST /upload/image          参考图上传（multipart：image 字节 + type=input + overwrite=true）
 *   POST /prompt                提交工作流（body { prompt, client_id }，client_id 随机 hex）
 *   GET  /history/{prompt_id}   轮询完成（间隔 1s，默认总超时 300s）
 *   GET  /view                  取输出字节（filename/subfolder/type 三参，对齐 workflows.py）
 *
 * 模型硬约束（对方技术文档 §1/§6/§9.7）：
 *  - 不支持负面提示词：收到即丢弃 + warn 日志（不报错、不阻断）；
 *  - 采样固定 euler/simple/6 步/CFG1/denoise1.0（由 workflow builder 保证）；
 *  - **相同工作流会被 ComfyUI 缓存秒回**：未显式指定 seed 时每次强制随机。
 *
 * 重试语义对齐 anima（postGenerationWithAnimaRetry）：仅网络类瞬时错误
 * （连接拒绝 / 请求超时）退避重试 ≤2 次（总尝试 ≤3，指数退避 1s、2s）；
 * HTTP 非 2xx 是后端明确拒绝，不重试。最终失败文案含「MiniMax 后端未启动（<url>）」。
 */
import { randomBytes } from 'crypto';
import {
  buildT2iWorkflow,
  buildEditWorkflow,
  ensurePicturePrefix,
  MINIMAX_MAX_REFERENCE_IMAGES,
  type ComfyWorkflow,
  type MiniMaxPrecision,
} from './minimaxH3WorkflowBuilder';

/** MiniMax ComfyUI 后端默认地址（与 SDWebuiConfig.minimaxComfyUrl 默认值一致） */
export const MINIMAX_DEFAULT_COMFY_URL = 'http://127.0.0.1:8188';

/** 探活超时（GET /system_stats） */
const PROBE_TIMEOUT_MS = 5_000;
/** 提交 /prompt 单次超时（对齐 workflows.py queue 的 120s） */
const SUBMIT_TIMEOUT_MS = 120_000;
/** 上传 /upload/image 单次超时（对齐 workflows.py 的 180s） */
const UPLOAD_TIMEOUT_MS = 180_000;
/** 轮询 /history 单次请求超时（对齐 workflows.py wait 的 60s） */
const HISTORY_POLL_TIMEOUT_MS = 60_000;
/** 取图 /view 单次超时（对齐 workflows.py fetch_image 的 180s） */
const VIEW_TIMEOUT_MS = 180_000;
/** history 轮询间隔 */
const POLL_INTERVAL_MS = 1_000;
/** 生成总超时默认值（含排队 + 采样 + 解码 + 取图） */
const DEFAULT_GENERATE_TIMEOUT_MS = 300_000;
/** 网络类瞬时错误重试：最多补 2 次（总尝试 ≤3），指数退避基数 1s */
const MAX_NETWORK_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 1_000;

export interface MiniMaxGenerateArgs {
  /** 自然语言正面提示词 */
  prompt: string;
  /** 负面提示词：MiniMax 不支持，传入即丢弃 + warn（对齐 spec「负面提示词被拒绝」场景） */
  negativePrompt?: string;
  /**
   * 参考图（base64 或 data URI 均可，内部剥前缀后走 /upload/image）。
   * 非空 → 编辑工作流（≤16 张截断）；空/未传 → 文生图工作流。
   */
  referenceImages?: string[];
  /** 期望宽度（px），builder 内部 targetSize 规整 */
  width?: number;
  /** 期望高度（px） */
  height?: number;
  /** 显式 seed；未指定则每次随机（规避 ComfyUI 缓存秒回，§9.7） */
  seed?: number;
  /** ComfyUI 地址，默认 MINIMAX_DEFAULT_COMFY_URL */
  comfyUrl?: string;
  /** 生成总超时（含轮询），默认 300s */
  timeoutMs?: number;
  /** DiT 精度（默认 int8） */
  precision?: MiniMaxPrecision;
  /** 显式 DiT 文件名（覆盖 precision 推导） */
  unetName?: string;
  /** 退避基数（默认 1000ms；单测注入小值加速，对齐 anima 的做法） */
  retryBaseDelayMs?: number;
}

/** 统一出图产物：由 sdGenerationService 映射为 SDGenerationResult（单图 imageBase64 契约） */
export interface MiniMaxGenerateOutput {
  /** 输出图片 base64（**不含** data:image/png;base64, 前缀，与 Forge 路径回传形态一致） */
  imageBase64: string;
  /** 本次实际使用的 seed（未指定时为随机值，供审计与复现） */
  seed: number;
  /** 实际发送的提示词（编辑工作流含 `Edit <Picture 1>. ` 前缀） */
  finalPrompt: string;
  /** 提交→取图完成耗时（ms） */
  elapsedMs: number;
}

/** 规整 ComfyUI 地址：trim + 去尾斜杠 + 缺省回退默认值 */
export function normalizeComfyUrl(comfyUrl?: string): string {
  const raw = (comfyUrl || '').trim();
  if (!raw) return MINIMAX_DEFAULT_COMFY_URL;
  return raw.replace(/\/+$/, '');
}

/**
 * 规整 ComfyUI KSampler 的 seed。
 *
 * [2026-11-14] 重点标记（运行时踩坑）：ComfyUI 的 KSampler seed 输入 schema 为
 * `INT {min: 0, max: 18446744073709552000}`，传负数会被 `prompt_outputs_failed_validation`
 * 直接拒绝（HTTP 400，`Value -1 smaller than min of 0`）。
 * 而本项目上游（Forge/SD 链路与渲染层）沿用 A1111 惯例用 **-1 表示随机种子**，
 * 因此 `-1` 绝不能当"有限数"原样透传（旧实现用 `Number.isFinite` 判断，-1 通过校验 → 400）。
 *
 * 规则：
 * - 未指定 / 非有限数 / 负数（含 -1 随机惯例）→ 每次随机 [0, 2^32)，同时规避 ComfyUI 缓存秒回（§9.7）
 * - 合法非负整数 → 取整并夹取到 JS 安全整数上限（ComfyUI 的 max 超出 Number.MAX_SAFE_INTEGER）
 */
export function resolveComfySeed(raw?: number | null): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
    return Math.floor(Math.random() * 2 ** 32);
  }
  return Math.min(Math.floor(raw), Number.MAX_SAFE_INTEGER);
}

/** 错误细节清洗截断：避免超长 JSON/HTML 被持久化进聊天记录 */
function sanitizeErrorDetail(text: string, maxLen = 300): string {
  const cleaned = String(text || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

/** 单张参考图字节上限（避免异常大图一次性读入/上传） */
const MAX_REFERENCE_IMAGE_BYTES = 25 * 1024 * 1024;

/** 按图片魔数识别 MIME 与扩展名（上传文件名/Blob 类型需与实际内容一致） */
function detectImageMime(bytes: Buffer): { mime: string; ext: string } {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (
    bytes.length >= 12 &&
    bytes.slice(0, 4).toString('ascii') === 'RIFF' &&
    bytes.slice(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  if (bytes.length >= 6 && bytes.slice(0, 4).toString('ascii') === 'GIF8') {
    return { mime: 'image/gif', ext: 'gif' };
  }
  return { mime: 'image/png', ext: 'png' };
}

/** 剥除 data URI 前缀，返回纯 base64（与 qwen21ReferenceBuilder.stripDataUriPrefix 同语义） */
function stripDataUriPrefix(input: string): string {
  const text = (input || '').trim();
  if (!text) return '';
  const commaIdx = text.indexOf(',');
  if (text.startsWith('data:') && commaIdx > 0) return text.slice(commaIdx + 1);
  return text;
}

class MiniMaxH3Service {
  /**
   * client_id：随机 hex（对齐 workflows.py `uuid.uuid4().hex`）。
   * ComfyUI 用它做 websocket 路由；本项目不订阅 ws（轮询 history 即可），
   * 但 /prompt 仍必须携带，否则部分版本拒绝入队。
   */
  private readonly clientId = randomBytes(16).toString('hex');

  constructor() {
    console.log('[MiniMaxH3Service] Initialized. Default ComfyUI:', MINIMAX_DEFAULT_COMFY_URL);
  }

  /**
   * 带超时的 fetch。错误归一语义与 sdGenerationService.fetchWithTimeout 对齐：
   * AbortError → 「请求超时」；TypeError（连接拒绝/DNS）→ 「无法连接到 MiniMax 后端」。
   * 这两类前缀是 isTransientNetworkError 的判定依据（重试闸门）。
   */
  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('protocol');
      }
    } catch {
      throw new Error(`MiniMax 后端地址格式无效（需以 http:// 或 https:// 开头）：${url}`);
    }
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`请求超时（${timeoutMs / 1000}秒）`);
      }
      if (error instanceof TypeError) {
        throw new Error(`无法连接到 MiniMax 后端（${url}）。原始错误：${error.message}`);
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /** 网络类瞬时错误判定（仅这两类参与重试；HTTP 非 2xx 与业务错误不重试） */
  private isTransientNetworkError(message: string): boolean {
    return message.startsWith('请求超时') || message.startsWith('无法连接到 MiniMax 后端');
  }

  /**
   * 探活：GET /system_stats（~5s 超时）→ 是否在线。
   * 任何异常（拒绝/超时/非 2xx）都归为 false，绝不抛出（checkStatus 降级路径依赖此契约）。
   */
  async probe(comfyUrl?: string): Promise<boolean> {
    const base = normalizeComfyUrl(comfyUrl);
    try {
      const response = await this.fetchWithTimeout(`${base}/system_stats`, { method: 'GET' }, PROBE_TIMEOUT_MS);
      return response.ok;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn('[MiniMaxH3Service] probe: 不可达 -', message);
      return false;
    }
  }

  /**
   * 上传参考图：POST /upload/image（multipart：image=字节、type=input、overwrite=true、subfolder=''）。
   * 返回 ComfyUI 侧文件名（含子目录时拼 `subfolder/name`，对齐 workflows.py upload_image），
   * 供 LoadImage 节点 `image` 输入引用。
   */
  async uploadImage(dataUriOrBase64: string, comfyUrl?: string): Promise<string> {
    const base = normalizeComfyUrl(comfyUrl);
    const b64 = stripDataUriPrefix(dataUriOrBase64);
    if (!b64) {
      throw new Error('MiniMax 参考图上传失败：图片内容为空');
    }
    const bytes = Buffer.from(b64, 'base64');
    if (bytes.length === 0) {
      throw new Error('MiniMax 参考图上传失败：base64 解码后为空');
    }
    if (bytes.length > MAX_REFERENCE_IMAGE_BYTES) {
      throw new Error(
        `MiniMax 参考图过大（${(bytes.length / 1024 / 1024).toFixed(1)}MB，上限 ${MAX_REFERENCE_IMAGE_BYTES / 1024 / 1024}MB）`,
      );
    }
    const { mime, ext } = detectImageMime(bytes);
    // 文件名带时间戳+随机后缀，避免多张同内容图互相覆盖（overwrite=true 时同名即覆盖）
    const filename = `creative_cafe_${Date.now()}_${randomBytes(4).toString('hex')}.${ext}`;

    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(bytes)], { type: mime }), filename);
    form.append('type', 'input');
    form.append('overwrite', 'true');
    form.append('subfolder', '');

    const response = await this.fetchWithTimeout(`${base}/upload/image`, { method: 'POST', body: form }, UPLOAD_TIMEOUT_MS);
    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      const detail = sanitizeErrorDetail(errorText);
      throw new Error(`MiniMax 参考图上传失败（HTTP ${response.status} ${response.statusText}）${detail ? `：${detail}` : ''}`);
    }
    const info = (await response.json()) as { name?: string; subfolder?: string };
    if (!info?.name) {
      throw new Error('MiniMax 参考图上传失败：/upload/image 未返回 name');
    }
    return info.subfolder ? `${info.subfolder}/${info.name}` : info.name;
  }

  /**
   * 提交工作流（POST /prompt），带网络类瞬时错误退避重试（≤2 次补试，总尝试 ≤3）。
   * 非 200：解析 ComfyUI 的 error JSON（{ error, node_errors }）拼可读错误，不重试。
   */
  private async queuePrompt(
    base: string,
    workflow: ComfyWorkflow,
    retryBaseDelayMs: number,
  ): Promise<string> {
    const totalAttempts = MAX_NETWORK_RETRIES + 1;
    let lastMessage = '';
    for (let attempt = 1; attempt <= totalAttempts; attempt++) {
      try {
        const response = await this.fetchWithTimeout(
          `${base}/prompt`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            // body 形状对齐 workflows.py ComfyClient.queue：{ prompt, client_id }
            body: JSON.stringify({ prompt: workflow, client_id: this.clientId }),
          },
          SUBMIT_TIMEOUT_MS,
        );
        if (!response.ok) {
          const detail = await response.text().catch(() => '');
          let readable = detail;
          try {
            readable = JSON.stringify(JSON.parse(detail));
          } catch {
            /* 非 JSON 响应体：保留原文 */
          }
          throw new Error(`ComfyUI 拒绝该任务（HTTP ${response.status}）：${sanitizeErrorDetail(readable || response.statusText)}`);
        }
        const data = (await response.json()) as { prompt_id?: string };
        if (!data?.prompt_id) {
          throw new Error('ComfyUI /prompt 未返回 prompt_id，无法跟踪任务');
        }
        return data.prompt_id;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!this.isTransientNetworkError(message)) {
          throw error;
        }
        lastMessage = message;
        if (attempt < totalAttempts) {
          const delayMs = retryBaseDelayMs * Math.pow(2, attempt - 1);
          console.warn(
            `[MiniMaxH3Service] queuePrompt: 第 ${attempt}/${totalAttempts} 次尝试失败（${message}），${delayMs}ms 后重试`,
          );
          await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }
    throw new Error(
      `MiniMax 后端未启动（${base}），请确认 ComfyUI 已在该地址运行（已尝试 ${totalAttempts} 次）：${lastMessage}`,
    );
  }

  /**
   * 轮询 GET /history/{prompt_id} 直到条目出现或超时（间隔 1s）。
   * status_str === 'error' → 提取 messages 抛可读错误；
   * 总耗时超过 timeoutMs → 抛「MiniMax 生成超时」。
   */
  private async waitForHistory(base: string, promptId: string, timeoutMs: number): Promise<Record<string, any>> {
    const start = Date.now();
    // 首轮立即查询：小图热态常在 1s 内完成，先查再睡可避免白等一个间隔
    for (;;) {
      const response = await this.fetchWithTimeout(
        `${base}/history/${encodeURIComponent(promptId)}`,
        { method: 'GET' },
        HISTORY_POLL_TIMEOUT_MS,
      );
      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        const detail = sanitizeErrorDetail(errorText);
        throw new Error(`MiniMax history 查询失败（HTTP ${response.status}）${detail ? `：${detail}` : ''}`);
      }
      const history = (await response.json()) as Record<string, any>;
      const entry = history?.[promptId];
      if (entry) {
        const status = entry.status ?? {};
        if (status.status_str === 'error') {
          const detail = sanitizeErrorDetail(JSON.stringify(status.messages ?? status ?? {}, null, 0));
          throw new Error(`MiniMax 出图失败：${detail}`);
        }
        return entry;
      }
      const remaining = timeoutMs - (Date.now() - start);
      if (remaining <= 0) {
        throw new Error(`MiniMax 生成超时（${Math.round(timeoutMs / 1000)}秒）：任务 ${promptId} 未在期限内完成`);
      }
      await new Promise<void>((resolve) => setTimeout(resolve, Math.min(POLL_INTERVAL_MS, remaining)));
    }
  }

  /**
   * 从 history 条目的 outputs 中取第一张输出图（SaveImage 节点 images[]），
   * GET /view?filename=&subfolder=&type=output 取字节 → base64（不含 data: 前缀）。
   */
  private async fetchFirstOutputImage(base: string, entry: Record<string, any>): Promise<string> {
    const outputs = entry?.outputs ?? {};
    for (const nodeOutput of Object.values<any>(outputs)) {
      const images = nodeOutput?.images;
      if (Array.isArray(images) && images.length > 0) {
        const info = images[0];
        if (!info?.filename) continue;
        const params = new URLSearchParams({
          filename: String(info.filename),
          subfolder: String(info.subfolder ?? ''),
          type: String(info.type ?? 'output'),
        });
        const response = await this.fetchWithTimeout(`${base}/view?${params.toString()}`, { method: 'GET' }, VIEW_TIMEOUT_MS);
        if (!response.ok) {
          throw new Error(`MiniMax 输出图取回失败（HTTP ${response.status}，filename=${info.filename}）`);
        }
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.length === 0) {
          throw new Error(`MiniMax 输出图为空字节（filename=${info.filename}）`);
        }
        return bytes.toString('base64');
      }
    }
    throw new Error('MiniMax 未返回输出图片（history 中无 SaveImage 产物）');
  }

  /**
   * 生成入口：负面词丢弃 + seed 随机化 + t2i/edit 分流 + 提交/轮询/取图。
   * 失败以异常上抛（由 sdGenerationService 委托层捕获为结构化 error）。
   */
  async generate(args: MiniMaxGenerateArgs): Promise<MiniMaxGenerateOutput> {
    const base = normalizeComfyUrl(args.comfyUrl);
    const prompt = (args.prompt || '').trim();
    if (!prompt) {
      throw new Error('MiniMax 生成失败：prompt 不能为空');
    }

    // 【模型硬约束】不支持负面提示词：丢弃 + warn，不报错、不阻断（spec「负面提示词被拒绝」场景）
    if (args.negativePrompt && args.negativePrompt.trim()) {
      console.warn(
        '[MiniMaxH3Service] MiniMax-H3 不支持负面提示词（6 步蒸馏 / CFG 固定 1），已丢弃 negativePrompt：',
        args.negativePrompt.slice(0, 80),
      );
    }

    // 【§9.7 缓存规避】未显式指定 seed → 每次随机（相同工作流会被 ComfyUI 秒回缓存图）
    // [2026-11-14] 负数（含上游 A1111 惯例 -1=随机）必须在此归一，否则 KSampler 校验 400
    const seed = resolveComfySeed(args.seed);

    const refs = (args.referenceImages || [])
      .map((r) => stripDataUriPrefix(r))
      .filter(Boolean)
      .slice(0, MINIMAX_MAX_REFERENCE_IMAGES);

    let workflow: ComfyWorkflow;
    let finalPrompt: string;
    if (refs.length > 0) {
      const refNames: string[] = [];
      for (const b64 of refs) {
        refNames.push(await this.uploadImage(b64, base));
      }
      workflow = buildEditWorkflow({
        prompt,
        refNames,
        width: args.width ?? 1024,
        height: args.height ?? 1024,
        seed,
        precision: args.precision,
        unetName: args.unetName,
      });
      // 与 builder 同口径的实际发送提示词（幂等，不会二次加前缀）
      finalPrompt = ensurePicturePrefix(prompt, refNames.length);
      console.log(`[MiniMaxH3Service] generate: 编辑工作流，参考图 ${refNames.length} 张（${refNames.join('、')}）`);
    } else {
      workflow = buildT2iWorkflow({
        prompt,
        width: args.width ?? 1024,
        height: args.height ?? 1024,
        seed,
        precision: args.precision,
        unetName: args.unetName,
      });
      finalPrompt = prompt;
    }

    const timeoutMs = args.timeoutMs ?? DEFAULT_GENERATE_TIMEOUT_MS;
    const retryBaseDelayMs = args.retryBaseDelayMs ?? RETRY_BASE_DELAY_MS;

    const start = Date.now();
    console.log(
      '[MiniMaxH3Service] generate: POST /prompt →',
      `${base}/prompt`,
      `seed=${seed}`,
      `size=${(workflow['5']?.inputs as any)?.width}x${(workflow['5']?.inputs as any)?.height}`,
      `refs=${refs.length}`,
    );
    const promptId = await this.queuePrompt(base, workflow, retryBaseDelayMs);
    console.log('[MiniMaxH3Service] generate: queued, prompt_id=', promptId);

    const entry = await this.waitForHistory(base, promptId, Math.max(1, timeoutMs - (Date.now() - start)));
    const imageBase64 = await this.fetchFirstOutputImage(base, entry);
    const elapsedMs = Date.now() - start;
    console.log('[MiniMaxH3Service] generate: success, imageBase64 length=', imageBase64.length, 'elapsed=', elapsedMs, 'ms');

    return { imageBase64, seed, finalPrompt, elapsedMs };
  }
}

/** 单例导出（与 sdGenerationService 的 `export const xxx = new Xxx()` 风格一致） */
export const minimaxH3Service = new MiniMaxH3Service();
