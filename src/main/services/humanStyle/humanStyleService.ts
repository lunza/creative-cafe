/**
 * 人类表达基线服务编排
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 6
 *
 * 职责：
 * - 采集：对话保存时把用户真实消息沉淀为样本（collectFromChat）；
 * - 回填：首次启用时从历史会话补齐样本（ensureBackfill，只做一次）；
 * - 分析：用户手动触发 AI 总结 → 解析 → 落盘为 reviewing（analyze）；
 * - 验收：通过 / 不通过 / 清除（approve / reject / clear）。
 *
 * 本期边界（spec）：基线 SHALL NOT 注入对话提示词，本模块不 import 任何
 * promptAssembly / promptCore / dialogueRules / voiceConsistency。
 *
 * 设计要点：
 * - Store 惰性获取：模块可能在 Electron app ready 之前被 import，
 *   构造时调用 getUserDataPath() 会因为 app 未就绪而崩溃，故只在方法内部取；
 * - collectFromChat 位于对话保存链路，任何异常都必须吞掉并返回 0，绝不向外抛；
 * - analyze 失败不写 profile（saveReview 只在 AI 成功且解析后调用），避免半成品落盘。
 */

import {
  HUMAN_STYLE_MAX_SAMPLE_BUDGET_CHARS,
  HUMAN_STYLE_MIN_SAMPLE_BUDGET_CHARS,
  HUMAN_STYLE_MIN_SAMPLES,
  HUMAN_STYLE_MIN_TOTAL_CHARS,
  type HumanStyleAnalyzeResult,
  type HumanStyleProfile,
  type HumanStylePrompt,
  type HumanStylePromptView,
  type HumanStyleSamplePage,
  type HumanStyleStatus,
} from '../../../shared/types/humanStyle';
import { DEFAULT_HUMAN_STYLE_CONFIG } from '../../../shared/settingDefaults';
import { buildHumanStyleAnalysisPrompt } from './analysisPrompt';
import { parseHumanStyleAnalysis } from './analysisParser';
import { filterSampleBatch, type SampleSourceMessage } from './sampleFilter';
import { getSampleStore, type SampleStore } from './sampleStore';
import { getProfileStore, type ProfileStore } from './profileStore';
import { getStorageService } from '../storageService';
import { aiConfigProvider } from '../ai/AIConfigProvider';
import { callAIAPIWithFetch } from '../ai/aiHttpClient';
import { buildOrganizeConfig } from '../memory/aiClient';
// 注意：ChatStorageService 位于 src/main/services/ 下（本文件在 humanStyle/ 子目录），
// 相对路径为 '../ChatStorageService'（spec 里写的 '../../ChatStorageService' 会指向 src/main/）
import { chatStorageService } from '../ChatStorageService';
import { createLogger } from '../logger';

const logger = createLogger('human-style');

/** 可注入依赖（测试注入临时目录的 store 实例） */
export interface HumanStyleServiceDeps {
  sampleStore?: SampleStore;
  profileStore?: ProfileStore;
}

/** 解析后的设置视图 */
interface ResolvedHumanStyleConfig {
  collectEnabled: boolean;
  sampleBudgetChars: number;
}

/** 一次分析的上下文（预览与实发共用，保证逐字一致） */
interface AnalysisContext {
  prompt: HumanStylePrompt;
  sampleCount: number;
  totalChars: number;
  targetSampleCount: number;
}

/** 分页参数清洗 */
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

export class HumanStyleService {
  private analyzing = false;
  private backfillPromise: Promise<void> | null = null;

  constructor(private readonly deps: HumanStyleServiceDeps = {}) {}

  /** 样本库（惰性获取：避免 app ready 之前解析 userData 路径） */
  private get sampleStore(): SampleStore {
    return this.deps.sampleStore ?? getSampleStore();
  }

  /** 基线库（惰性获取，同上） */
  private get profiles(): ProfileStore {
    return this.deps.profileStore ?? getProfileStore();
  }

  /** 读取设置（缺失/异常时回退默认值，预算做范围钳制） */
  private getConfig(): ResolvedHumanStyleConfig {
    let raw: { collectEnabled?: boolean; sampleBudgetChars?: number } | undefined;
    try {
      raw = getStorageService().getSettings()?.humanStyle;
    } catch (error) {
      logger.warn('[humanStyle] 读取设置失败，已使用默认配置:', String(error));
      raw = undefined;
    }

    const configured = raw?.sampleBudgetChars;
    const budget =
      typeof configured === 'number' && Number.isFinite(configured)
        ? Math.round(configured)
        : DEFAULT_HUMAN_STYLE_CONFIG.sampleBudgetChars ?? HUMAN_STYLE_MIN_SAMPLE_BUDGET_CHARS;
    const sampleBudgetChars = Math.min(
      Math.max(budget, HUMAN_STYLE_MIN_SAMPLE_BUDGET_CHARS),
      HUMAN_STYLE_MAX_SAMPLE_BUDGET_CHARS
    );

    return {
      collectEnabled: raw?.collectEnabled !== false,
      sampleBudgetChars,
    };
  }

  /** 门槛条数：max(MIN_SAMPLES, profile.targetSampleCount) */
  private resolveTargetSampleCount(profile: HumanStyleProfile): number {
    return Math.max(HUMAN_STYLE_MIN_SAMPLES, profile.targetSampleCount ?? 0);
  }

  /** 样本库总数 / 总字符（用于门槛判断与状态展示） */
  private totalCharsOf(samples: Array<{ charCount: number }>): number {
    return samples.reduce((sum, sample) => sum + sample.charCount, 0);
  }

  /**
   * 构建一次分析的上下文：读样本库 + 基线 + 设置预算 + 提示词。
   * buildPrompt 与 analyze 共用本方法，保证「预览」与「实际发送」逐字一致。
   */
  private async loadAnalysisContext(): Promise<AnalysisContext> {
    const { sampleBudgetChars } = this.getConfig();
    const [samples, profile] = await Promise.all([
      this.sampleStore.getSamples(),
      this.profiles.getProfile(),
    ]);
    const prompt = buildHumanStyleAnalysisPrompt({
      samples,
      budgetChars: sampleBudgetChars,
      rejectNotes: profile.rejectNotes,
    });
    return {
      prompt,
      sampleCount: samples.length,
      totalChars: this.totalCharsOf(samples),
      targetSampleCount: this.resolveTargetSampleCount(profile),
    };
  }

  /** 状态（首次调用触发历史回填；回填失败不影响状态返回） */
  async getStatus(): Promise<HumanStyleStatus> {
    try {
      await this.ensureBackfill();
    } catch (error) {
      logger.warn('[humanStyle] 历史回填失败（不影响状态返回）:', String(error));
    }

    const [stats, profile] = await Promise.all([
      this.sampleStore.getStats(),
      this.profiles.getProfile(),
    ]);

    return {
      enabled: this.getConfig().collectEnabled,
      sampleCount: stats.count,
      totalChars: stats.totalChars,
      lastCollectedAt: stats.lastCollectedAt,
      analyzing: this.analyzing,
      profile,
    };
  }

  /**
   * 从一次对话消息中采集样本（对话保存链路调用）。
   * 任何异常只记录日志并返回 0，绝不抛出（避免影响对话保存）。
   */
  async collectFromChat(messages: SampleSourceMessage[], chatKey: string, charName?: string): Promise<number> {
    try {
      if (this.getConfig().collectEnabled === false) return 0;
      if (!Array.isArray(messages) || messages.length === 0) return 0;

      const candidates = filterSampleBatch(messages, { chatKey, charName, source: 'live' });
      if (candidates.length === 0) return 0;

      const added = await this.sampleStore.appendSamples(candidates);
      if (added > 0) {
        logger.info(`[humanStyle] 采集样本: +${added} 条（chatKey=${chatKey}，候选=${candidates.length}）`);
      }
      return added;
    } catch (error) {
      logger.error(`[humanStyle] 采集样本失败（不影响对话保存）: ${error instanceof Error ? error.message : String(error)}`);
      return 0;
    }
  }

  /** 分页读取样本（按 createdAt 倒序，page 从 1 开始，pageSize 1~100） */
  async listSamples(page = 1, pageSize = DEFAULT_PAGE_SIZE): Promise<HumanStyleSamplePage> {
    const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
    const rawPageSize = Number.isFinite(pageSize) ? Math.floor(pageSize) : DEFAULT_PAGE_SIZE;
    const safePageSize = Math.min(Math.max(rawPageSize, 1), MAX_PAGE_SIZE);

    const samples = await this.sampleStore.getSamples();
    const ordered = [...samples].sort((a, b) => b.createdAt - a.createdAt);
    const start = (safePage - 1) * safePageSize;

    return {
      total: ordered.length,
      page: safePage,
      pageSize: safePageSize,
      items: ordered.slice(start, start + safePageSize).map((sample) => ({
        id: sample.id,
        content: sample.content,
        charName: sample.charName,
        createdAt: sample.createdAt,
      })),
    };
  }

  /** 提示词预览（与 analyze 实际发送的内容逐字一致） */
  async buildPrompt(): Promise<HumanStylePromptView> {
    const context = await this.loadAnalysisContext();
    return {
      prompt: context.prompt,
      sampleCount: context.sampleCount,
      totalChars: context.totalChars,
      targetSampleCount: context.targetSampleCount,
      ready:
        context.sampleCount >= context.targetSampleCount &&
        context.totalChars >= HUMAN_STYLE_MIN_TOTAL_CHARS,
    };
  }

  /** 触发一次 AI 总结（门槛不足不发起请求；失败不写 profile） */
  async analyze(): Promise<HumanStyleAnalyzeResult> {
    if (this.analyzing) {
      return { status: 'error', error: '已有分析正在进行，请等待完成后再试' };
    }
    this.analyzing = true;

    let prompt: HumanStylePrompt | undefined;
    try {
      const context = await this.loadAnalysisContext();
      prompt = context.prompt;

      // 门槛：条数（含 reject 后抬升的目标）与总字符数都必须达标
      if (
        context.sampleCount < context.targetSampleCount ||
        context.totalChars < HUMAN_STYLE_MIN_TOTAL_CHARS
      ) {
        return {
          status: 'insufficient',
          current: context.sampleCount,
          target: context.targetSampleCount,
        };
      }

      const cfg = aiConfigProvider.getAIConfig({ defaultTransmission: 'header' });
      if (!cfg.modelName) {
        return {
          status: 'error',
          error: '未配置 AI 模型名称，请在设置 → AI 引擎设置中配置',
          prompt,
        };
      }

      const { aiConfig, apiEndpoint } = buildOrganizeConfig({
        apiKey: cfg.apiKey ?? '',
        apiUrl: cfg.baseUrl ?? '',
        modelName: cfg.modelName,
        apiMode: 'chat_completion',
      });

      logger.info(
        `[humanStyle] 分析开始: samples=${context.sampleCount} totalChars=${context.totalChars} model=${cfg.modelName}`
      );

      const raw = await callAIAPIWithFetch(
        prompt.user,
        {
          apiKey: aiConfig.apiKey,
          apiUrl: apiEndpoint,
          modelName: aiConfig.modelName,
          apiKeyTransmission: cfg.apiKeyTransmission,
          apiMode: 'chat_completion',
        },
        // 分析任务要求稳定输出，温度压低
        { temperature: 0.3, max_tokens: 1200, systemPrompt: prompt.system }
      );

      const analysis = parseHumanStyleAnalysis(raw);
      await this.profiles.saveReview({
        analysis,
        prompt,
        sampleCount: prompt.sampleCount,
        model: cfg.modelName,
      });

      logger.info(`[humanStyle] 分析成功: sampleCount=${prompt.sampleCount} model=${cfg.modelName}`);
      return { status: 'success', analysis, prompt };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[humanStyle] AI 调用失败: ${message}`);
      return { status: 'error', error: message, prompt };
    } finally {
      this.analyzing = false;
    }
  }

  /** 用户验收通过（summary / trial 允许编辑后再提交） */
  async approve(summary: string, trial: string): Promise<HumanStyleProfile> {
    if (!summary || summary.trim().length === 0) {
      throw new Error('风格总结不能为空');
    }
    const profile = await this.profiles.approve(summary, trial);
    logger.info('[humanStyle] 用户验收通过，基线状态 → approved');
    return profile;
  }

  /** 用户验收不通过（回 collecting，目标样本数按当前实际条数抬升） */
  async reject(note?: string): Promise<HumanStyleProfile> {
    const { count } = await this.sampleStore.getStats();
    const profile = await this.profiles.reject(note, count);
    logger.info(`[humanStyle] 用户验收不通过，当前 ${count} 条，目标 ${profile.targetSampleCount ?? 0} 条`);
    return profile;
  }

  /** 清除样本与基线 */
  async clear(): Promise<HumanStyleStatus> {
    await this.sampleStore.clear();
    await this.profiles.reset();
    logger.info('[humanStyle] 样本与基线已清除');
    return this.getStatus();
  }

  /**
   * 历史回填（只执行一次，并发去重）。
   * collectEnabled=false 时直接返回且不写 backfilled 标记（用户重新开启后仍可回填）。
   */
  async ensureBackfill(): Promise<void> {
    if (this.backfillPromise) {
      await this.backfillPromise;
      return;
    }

    const task = this.runBackfill();
    this.backfillPromise = task;
    try {
      await task;
    } finally {
      // 复位：下次调用按 isBackfilled() 判断，失败后允许重试
      this.backfillPromise = null;
    }
  }

  /** 实际回填流程（异常只 warn，标记只在成功走完后写） */
  private async runBackfill(): Promise<void> {
    if (this.getConfig().collectEnabled === false) return;

    try {
      if (await this.sampleStore.isBackfilled()) return;

      const chats = await chatStorageService.getAllTestChats();
      let total = 0;
      for (const chat of chats) {
        const messages = Array.isArray(chat.messages) ? chat.messages : [];
        const samples = filterSampleBatch(messages, {
          chatKey: `${chat.creativeId}::${chat.characterCardId}`,
          charName: chat.characterCardName,
          source: 'backfill',
        });
        if (samples.length === 0) continue;
        total += await this.sampleStore.appendSamples(samples);
      }

      await this.sampleStore.markBackfilled();
      logger.info(`[humanStyle] 历史回填完成: ${total} 条样本`);
    } catch (error) {
      logger.warn(`[humanStyle] 历史回填失败（下次启动会重试）: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

export const humanStyleService = new HumanStyleService();
