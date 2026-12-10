/**
 * 人类表达基线状态机存储
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 5
 *
 * 文件：`{baseDir}/profile.json`（默认 `{userData}/data/humanStyle/profile.json`）
 *
 * 状态机：collecting --saveReview--> reviewing --approve--> approved
 *                                  reviewing --reject--> collecting（记录原因、抬升目标样本数）
 *
 * 设计要点：
 * - 所有读写经同一 promise 队列串行，状态转移（先读后写）不会互相覆盖；
 * - 原子写：先写 `.tmp` 再 rename；
 * - 文件缺失 / JSON 损坏返回默认 collecting（损坏时 warn，不抛错）；
 * - approve / reject 必须先满足当前状态为 reviewing，否则抛中文错误，避免非法状态跳转。
 */

import fs from 'fs/promises';
import path from 'path';
import {
  HUMAN_STYLE_REJECT_NOTES_LIMIT,
  HUMAN_STYLE_REJECT_TARGET_STEP,
  type HumanStyleAnalysis,
  type HumanStyleProfile,
  type HumanStylePrompt,
} from '../../../shared/types/humanStyle';
import { getUserDataPath } from '../../utils/appPath';

const PROFILE_FILE = 'profile.json';

/** 默认基线目录（构造器可注入 baseDir 便于测试） */
function defaultBaseDir(): string {
  return path.join(getUserDataPath(), 'data', 'humanStyle');
}

/** 默认基线：未开始收集/未通过 */
function defaultProfile(now: number): HumanStyleProfile {
  return { version: 1, status: 'collecting', rejectNotes: [], updatedAt: now };
}

/** saveReview 入参 */
export interface SaveReviewInput {
  analysis: HumanStyleAnalysis;
  prompt: HumanStylePrompt;
  sampleCount: number;
  model?: string;
}

/** 状态非法时的中文错误信息 */
function invalidStatusError(action: string, status: HumanStyleProfile['status']): Error {
  return new Error(`当前状态为「${status}」，只有待验收（reviewing）状态才能${action}`);
}

export class ProfileStore {
  private readonly baseDir: string;
  private readonly filePath: string;
  /** 读写串行队列（写锁） */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(baseDir?: string) {
    this.baseDir = baseDir ?? defaultBaseDir();
    this.filePath = path.join(this.baseDir, PROFILE_FILE);
  }

  /** 把操作排入串行队列；前一个失败不影响后续任务 */
  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  /** 读取基线；缺失或损坏时返回默认 collecting（损坏时 warn） */
  private async readProfile(): Promise<HumanStyleProfile> {
    const now = Date.now();
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) {
        console.warn('[humanStyle] 基线文件结构非法（非对象），已按默认 collecting 处理');
        return defaultProfile(now);
      }
      const record = parsed as Record<string, unknown>;
      const status =
        record.status === 'reviewing' || record.status === 'approved' || record.status === 'collecting'
          ? record.status
          : 'collecting';
      const profile: HumanStyleProfile = {
        version: 1,
        status,
        updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : now,
      };
      if (typeof record.summary === 'string') profile.summary = record.summary;
      if (typeof record.trial === 'string') profile.trial = record.trial;
      if (typeof record.analyzedAt === 'number') profile.analyzedAt = record.analyzedAt;
      if (typeof record.approvedAt === 'number') profile.approvedAt = record.approvedAt;
      if (typeof record.sampleCountAtAnalysis === 'number') {
        profile.sampleCountAtAnalysis = record.sampleCountAtAnalysis;
      }
      if (typeof record.targetSampleCount === 'number') profile.targetSampleCount = record.targetSampleCount;
      if (typeof record.model === 'string') profile.model = record.model;
      if (typeof record.fallback === 'boolean') profile.fallback = record.fallback;
      if (Array.isArray(record.rejectNotes)) {
        profile.rejectNotes = record.rejectNotes.filter((n): n is string => typeof n === 'string');
      } else {
        profile.rejectNotes = [];
      }
      const snapshot = record.promptSnapshot;
      if (
        typeof snapshot === 'object' &&
        snapshot !== null &&
        typeof (snapshot as Record<string, unknown>).system === 'string' &&
        typeof (snapshot as Record<string, unknown>).user === 'string'
      ) {
        const s = snapshot as Record<string, unknown>;
        profile.promptSnapshot = {
          system: s.system as string,
          user: s.user as string,
          sampleCount: typeof s.sampleCount === 'number' ? s.sampleCount : 0,
          totalChars: typeof s.totalChars === 'number' ? s.totalChars : 0,
          truncated: s.truncated === true,
          createdAt: typeof s.createdAt === 'number' ? s.createdAt : now,
        };
      }
      return profile;
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code !== 'ENOENT') {
        console.warn('[humanStyle] 基线读取失败（JSON 可能已损坏），已按默认 collecting 处理:', error);
      }
      return defaultProfile(now);
    }
  }

  /** 原子写：先写 .tmp 再 rename */
  private async writeProfile(profile: HumanStyleProfile): Promise<void> {
    await fs.mkdir(this.baseDir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(profile, null, 2), 'utf8');
    await fs.rename(tmpPath, this.filePath);
  }

  /** 读取当前基线（不存在时返回默认 collecting） */
  async getProfile(): Promise<HumanStyleProfile> {
    return this.runExclusive(async () => this.readProfile());
  }

  /**
   * 写入一次分析结果 → reviewing。
   * 保留既有 rejectNotes / targetSampleCount（历史信息不因重新分析丢失），
   * 清除 approvedAt（已通过的基线段必须在重新验收前失效）。
   */
  async saveReview(input: SaveReviewInput): Promise<HumanStyleProfile> {
    return this.runExclusive(async () => {
      const current = await this.readProfile();
      const now = Date.now();
      const next: HumanStyleProfile = {
        version: 1,
        status: 'reviewing',
        summary: input.analysis.summary,
        trial: input.analysis.trial,
        promptSnapshot: { ...input.prompt, createdAt: now },
        sampleCountAtAnalysis: input.sampleCount,
        analyzedAt: now,
        fallback: input.analysis.fallback,
        rejectNotes: current.rejectNotes ?? [],
        updatedAt: now,
      };
      if (current.targetSampleCount !== undefined) next.targetSampleCount = current.targetSampleCount;
      if (input.model !== undefined) next.model = input.model;
      await this.writeProfile(next);
      return next;
    });
  }

  /**
   * 用户验收通过 → approved。
   * summary / trial 允许用户编辑后再提交，因此由入参覆盖。
   */
  async approve(summary: string, trial: string): Promise<HumanStyleProfile> {
    return this.runExclusive(async () => {
      const current = await this.readProfile();
      if (current.status !== 'reviewing') {
        throw invalidStatusError('通过验收', current.status);
      }
      const now = Date.now();
      const next: HumanStyleProfile = {
        ...current,
        version: 1,
        status: 'approved',
        summary,
        trial,
        approvedAt: now,
        updatedAt: now,
      };
      await this.writeProfile(next);
      return next;
    });
  }

  /**
   * 用户验收不通过 → 回到 collecting，并抬升目标样本数。
   * targetSampleCount = max(当前条数 + 30, ceil(当前条数 × 1.5))；
   * rejectNotes 追加原因（空原因不加），只保留最近 HUMAN_STYLE_REJECT_NOTES_LIMIT 条；
   * 保留 summary / trial 作历史留档，但清除 approvedAt。
   */
  async reject(note: string | undefined, currentSampleCount: number): Promise<HumanStyleProfile> {
    return this.runExclusive(async () => {
      const current = await this.readProfile();
      if (current.status !== 'reviewing') {
        throw invalidStatusError('判定不通过', current.status);
      }
      const now = Date.now();
      const notes = [...(current.rejectNotes ?? [])];
      const trimmed = note?.trim();
      if (trimmed) notes.push(trimmed);
      const next: HumanStyleProfile = {
        ...current,
        version: 1,
        status: 'collecting',
        rejectNotes: notes.slice(-HUMAN_STYLE_REJECT_NOTES_LIMIT),
        targetSampleCount: Math.max(
          currentSampleCount + HUMAN_STYLE_REJECT_TARGET_STEP,
          Math.ceil(currentSampleCount * 1.5)
        ),
        updatedAt: now,
      };
      delete next.approvedAt;
      await this.writeProfile(next);
      return next;
    });
  }

  /** 重置基线：删除文件并返回默认 collecting */
  async reset(): Promise<HumanStyleProfile> {
    return this.runExclusive(async () => {
      try {
        await fs.unlink(this.filePath);
      } catch (error) {
        const code = (error as { code?: string } | null)?.code;
        if (code !== 'ENOENT') throw error;
      }
      return defaultProfile(Date.now());
    });
  }
}

let singleton: ProfileStore | null = null;

/** 默认单例（baseDir = {userData}/data/humanStyle） */
export function getProfileStore(): ProfileStore {
  if (!singleton) singleton = new ProfileStore();
  return singleton;
}
