/**
 * 图像生成适配器（`ImagePort` 的薄实现）。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 2.2.3
 * 依据：`spec.md` 七、7.3 复用表（「图像生成」）、
 * 十二、模块对接边界（「领域 ↔ 图像：prompt / 尺寸 / 风格」）。
 *
 * 职责边界：
 * - 只把端口请求整形成既有通道参数（prompt / negativePrompt / 尺寸 / 风格）；
 * - **不**决定何时出图（触发时机由领域层 / 编排层调用 `shouldTriggerSceneImage`
 *   或既有 `imageTrigger.shouldGenerateImage` 决定）；
 * - **不**抛出异常：失败一律返回 `{ error }`，保证图像失败不影响消息落库。
 *
 * 真实接入：`sd:generateTxt2Img`（`sdGenerationHandlers.ts:126-166` →
 * `sdGenerationService.generateTxt2Img`，支持 Qwen / SDXL 分支）。
 * 端点由调用方注入（沿用既有写法：设置里的 `sdWebui.endpoint`），缺省 `http://localhost:7860`。
 */

import type { ImageGenerateRequest, ImageGenerateResult, ImagePort } from '../ports/imagePort';

/** 场景图像触发策略（与既有 `imageTrigger` 的四值策略一一对应）。 */
export type SceneImageTriggerPolicy = 'never' | 'always' | 'on_scene_change' | 'on_keyword';

/** 场景图像触发输入。 */
export interface SceneImageTriggerInput {
  /** 上一轮场景描述；首次出图时缺省 */
  previousScene?: string;
  /** 当前场景描述 */
  currentScene: string;
  triggerPolicy: SceneImageTriggerPolicy;
}

/** 既有 `sd:generateTxt2Img` 通道的调用签名（可注入替换，默认走 `window.electronAPI.sd`）。 */
export type GenerateTxt2ImgFn = (args: {
  endpoint: string;
  prompt: string;
  negativePrompt?: string;
  options?: Record<string, unknown>;
}) => Promise<{ success: boolean; imageBase64?: string; error?: string }>;

/** 适配器选项。 */
export interface ImageAdapterOptions {
  /** SD WebUI 端点（调用方从设置读取后传入），缺省 `http://localhost:7860` */
  endpoint?: string;
  /** 透传给主进程的额外 SD 选项（采样参数 / 模型 / 来源标识等） */
  options?: Record<string, unknown>;
  /** 自定义通道实现（默认 `window.electronAPI.sd.generateTxt2Img`） */
  generateTxt2Img?: GenerateTxt2ImgFn;
}

/** 文生图适配器。 */
export class ImageAdapter implements ImagePort {
  private readonly endpoint: string;
  private readonly extraOptions: Record<string, unknown>;
  private readonly generateTxt2Img: GenerateTxt2ImgFn;

  constructor(options: ImageAdapterOptions = {}) {
    this.endpoint = options.endpoint || 'http://localhost:7860';
    this.extraOptions = options.options ?? {};
    this.generateTxt2Img =
      options.generateTxt2Img ??
      ((args) => {
        const api = getElectronAPI();
        return api.sd.generateTxt2Img(args);
      });
  }

  /**
   * 生成一张图。
   *
   * 成功时返回 `dataUrl`（既有通道只回 base64，这里补 PNG data URI 前缀）；
   * 端点未配置、通道返回失败、base64 缺失或调用抛错时返回 `{ error }`。
   */
  async generate(request: ImageGenerateRequest): Promise<ImageGenerateResult> {
    const prompt = joinPrompt(request.prompt, request.stylePrompt);
    if (!prompt) return { error: '图像提示词为空' };

    const width = sanitizeDimension(request.width);
    const height = sanitizeDimension(request.height);

    try {
      const result = await this.generateTxt2Img({
        endpoint: this.endpoint,
        prompt,
        negativePrompt: request.negativePrompt,
        options: {
          ...this.extraOptions,
          width,
          height,
          // txt2img 分支实际读取 txt2imgWidth / txt2imgHeight（见 generateTxt2Img）
          txt2imgWidth: width,
          txt2imgHeight: height,
        },
      });

      if (!result?.success || !result.imageBase64) {
        return { error: result?.error || '图像生成失败' };
      }
      return { dataUrl: toPngDataUrl(result.imageBase64) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
}

/**
 * 「场景切换」触发判定（纯函数）。
 *
 * 与既有 `GroupChatMode/engine/imageTrigger.ts` 的四值策略（`off` / `manual` /
 * `every-n` / `keyword`）的关系：
 * - `never` ↔ `off`（或 `manual`，即不自动出图）；
 * - `always` ↔ `every-n` 中 N=1 的语义（每轮都出）；
 * - `on_scene_change` 是本次新增策略：仅当场景文本相对上一轮发生变化时出图，
 *   首次（无 `previousScene`）不算切换，避免开场重复出图；
 * - `on_keyword` ↔ `keyword`，但本函数拿不到会话消息与关键词表，因此退化为
 *   「场景文本含转场/场景标记词」，权威关键词判定仍以既有 `shouldGenerateImage` 为准。
 *
 * 既有 `imageTrigger.ts` 不做任何修改，本函数只服务新编排层。
 */
export function shouldTriggerSceneImage(input: SceneImageTriggerInput): boolean {
  const currentScene = input.currentScene.trim();
  if (!currentScene) return false;

  switch (input.triggerPolicy) {
    case 'never':
      return false;
    case 'always':
      return true;
    case 'on_scene_change': {
      if (input.previousScene === undefined) return false;
      return input.previousScene.trim() !== currentScene;
    }
    case 'on_keyword':
      return SCENE_MARKERS.some((marker) => currentScene.includes(marker));
    default:
      return false;
  }
}

/** 场景标记词：只用于「场景文本是否在描述一次转场」，不做内容审核。 */
const SCENE_MARKERS = ['场景', '来到', '进入', '返回', '离开', '抵达', '前往', '转场', '推开', '迈入'];

const PNG_DATA_URI_PREFIX = 'data:image/png;base64,';

/** 取得 IPC 桥；缺失时抛「未接入」（由 `generate` 捕获并转成 `{ error }`）。 */
function getElectronAPI(): typeof window.electronAPI {
  if (typeof window === 'undefined' || !window.electronAPI) {
    throw new Error('ImageAdapter 未接入：缺少 window.electronAPI.sd.generateTxt2Img');
  }
  return window.electronAPI;
}

/** 拼接正向提示词（风格串可选）；去空白后全空返回空串。 */
function joinPrompt(prompt: string, stylePrompt?: string): string {
  return [prompt, stylePrompt]
    .map((part) => (part ?? '').trim())
    .filter(Boolean)
    .join(', ');
}

/** 尺寸兜底：非有限数字按 1024，下限 64。 */
function sanitizeDimension(value: number): number {
  if (!Number.isFinite(value)) return 1024;
  return Math.max(64, Math.floor(value));
}

function toPngDataUrl(imageBase64: string): string {
  return imageBase64.startsWith('data:image/') ? imageBase64 : `${PNG_DATA_URI_PREFIX}${imageBase64}`;
}
