/**
 * 人类表达样本过滤（纯函数）
 *
 * [2026-10-29] Spec: build-human-style-sample-calibration / Task 2
 *
 * 职责：把对话里的原始消息判定为「可作为人类表达样本」或「不是」，
 * 并组装成持久化的 UserMessageSample。本模块无 IO、无随机数、确定性输出，可单测。
 *
 * 过滤规则（spec Requirement: 用户消息样本自动采集）：
 *   1) role 必须严格等于 'user'
 *   2) normalize 后字符数（Array.from 计数）≥ HUMAN_STYLE_MIN_MESSAGE_CHARS
 *   3) 排除纯符号 / 纯数字 / 纯空白 / 纯 emoji（移除标点符号数字空白后无可读字母即排除）
 *   4) 排除含系统标记的消息（<<<、<tableEdit、<!--、[角色语音提醒]）
 *   5) 排除纯操作指令短句（白名单整串命中，不做子串匹配，避免误杀正常长句）
 *   6) 按内容哈希（sha1）去重
 */

import crypto from 'node:crypto';
import {
  HUMAN_STYLE_MIN_MESSAGE_CHARS,
  type HumanStyleSampleSource,
  type UserMessageSample,
} from '../../../shared/types/humanStyle';

/** 可构造样本的最小消息字段（对话消息结构与之兼容，故允许 role 缺失） */
export interface SampleSourceMessage {
  role?: string;
  content?: string;
  timestamp?: number;
  id?: string;
}

/** buildSample / filterSampleBatch 的附加元信息 */
export interface SampleBuildMeta {
  /** 会话键：creativeId::characterCardId */
  chatKey: string;
  /** 角色卡名称（展示用，可缺失） */
  charName?: string;
  /** 采集来源 */
  source: HumanStyleSampleSource;
  /** 采集时间（缺省 Date.now()；测试可注入固定值保证确定性） */
  now?: number;
}

// ==================== 过滤常量 ====================

/**
 * 系统标记（命中任意一个即排除）。
 * 说明：`<<<` 覆盖 `<<<STATE_UPDATE>>>` 等内部协议块；`<tableEdit` / `<!--` 覆盖
 * 记忆表格编辑与 HTML 注释；`[角色语音提醒]` 为渲染端注入的提示文本。
 */
const SYSTEM_MARKER_PATTERNS: RegExp[] = [
  /<<</,
  /<tableEdit/i,
  /<!--/,
  /\[角色语音提醒\]/i,
];

/**
 * 纯操作指令短句白名单。
 * 判定不在这里逐条 includes，而是在 isCollectableUserMessage 中把标点/空白/符号剥离后
 * 整串比较——避免「然后呢你觉得我们应该继续吗」这类正常长句被误杀。
 */
const OPERATION_COMMANDS: readonly string[] = [
  '继续',
  '继续写',
  '继续啊',
  '接着写',
  '接着',
  '嗯',
  '好',
  '好的',
  '是',
  '是的',
  '重试',
  '换一个',
  '再来',
  '再来一次',
  '停下',
  '不要停',
  '多说点',
  '写长点',
  '然后呢',
  '什么意思',
];

/** 白名单快速查表 */
const OPERATION_COMMAND_SET = new Set(OPERATION_COMMANDS);

/** 剥离标点 / 符号（含 emoji）/ 空白，用于白名单整串匹配与可读性判定 */
const STRIP_NON_READABLE = /[\p{P}\p{S}\s]/gu;
/** 数字单独剥离（可读性判定要排除「只有数字」的情况） */
const STRIP_DIGITS = /\d/gu;
/** 剩余内容是否含可读字母（含中文，中文属于 \p{L}） */
const HAS_READABLE_LETTER = /\p{L}/u;

// ==================== 纯函数 ====================

/**
 * 规整消息原文：\r\n → \n，仅去首尾空白。
 * 不折叠内部换行（保留用户的真实分段习惯），也不做其它改写。
 */
export function normalizeSampleContent(raw: string): string {
  return raw.replace(/\r\n/g, '\n').trim();
}

/**
 * 内容哈希：sha1( normalize 后的内容 )，返回 hex。
 * 内部先 normalize，因此「仅首尾空白不同」的同一句话得到同一个 id（去重键）。
 */
export function contentHash(content: string): string {
  return crypto.createHash('sha1').update(normalizeSampleContent(content), 'utf8').digest('hex');
}

/** 按 Array.from 计字符数（中文/emoji 均按「字数」而非 UTF-16 单元） */
function charLength(content: string): number {
  return Array.from(content).length;
}

/**
 * 是否含可读字符：剥离标点/符号（emoji 属 \p{S}）/数字/空白后，
 * 仍存在字母（含中文）即视为可读。纯符号、纯数字、纯空白、纯 emoji 都会被拒。
 */
function hasReadableChars(content: string): boolean {
  const stripped = content.replace(STRIP_NON_READABLE, '').replace(STRIP_DIGITS, '');
  return HAS_READABLE_LETTER.test(stripped);
}

/** 剥离标点/空白/符号后的紧凑串（用于操作指令白名单整串匹配） */
function compactForCommandMatch(content: string): string {
  return content.replace(STRIP_NON_READABLE, '');
}

/** 是否命中系统标记 */
function hasSystemMarker(content: string): boolean {
  return SYSTEM_MARKER_PATTERNS.some((pattern) => pattern.test(content));
}

/**
 * 判定一条消息是否可作为人类表达样本。
 * 所有规则均为确定性判断，不依赖时间或随机数。
 */
export function isCollectableUserMessage(msg: SampleSourceMessage): boolean {
  // 1) 只采集用户本人发出的内容（assistant / system 一律不收）
  if (msg.role !== 'user') return false;

  const content = normalizeSampleContent(msg.content ?? '');

  // 2) 长度门槛（过短的多是「继续」「好的」这类操作指令）
  if (charLength(content) < HUMAN_STYLE_MIN_MESSAGE_CHARS) return false;

  // 4) 系统标记（内部协议块、表格编辑、HTML 注释、渲染端提示）
  if (hasSystemMarker(content)) return false;

  // 5) 纯操作指令短句：整串命中白名单（不是子串匹配）
  if (OPERATION_COMMAND_SET.has(compactForCommandMatch(content))) return false;

  // 3) 纯符号 / 纯数字 / 纯空白 / 纯 emoji
  return hasReadableChars(content);
}

/**
 * 组装单条样本；过滤不通过返回 null。
 * id = 内容哈希；createdAt 取原消息时间（缺失则用采集时间 now）；
 * collectedAt = now；charCount 按 Array.from 计数。
 */
export function buildSample(msg: SampleSourceMessage, meta: SampleBuildMeta): UserMessageSample | null {
  if (!isCollectableUserMessage(msg)) return null;

  const content = normalizeSampleContent(msg.content ?? '');
  const now = meta.now ?? Date.now();
  const sample: UserMessageSample = {
    id: contentHash(content),
    content,
    chatKey: meta.chatKey,
    createdAt: msg.timestamp ?? now,
    collectedAt: now,
    charCount: charLength(content),
    source: meta.source,
  };
  if (meta.charName !== undefined) {
    sample.charName = meta.charName;
  }
  return sample;
}

/**
 * 批量组装并去重（同一批内相同内容只保留第一次出现的样本）。
 * 去重以 id（内容哈希）为键，忽略顺序与首尾空白差异。
 */
export function filterSampleBatch(messages: SampleSourceMessage[], meta: SampleBuildMeta): UserMessageSample[] {
  const seen = new Set<string>();
  const result: UserMessageSample[] = [];
  for (const msg of messages) {
    const sample = buildSample(msg, meta);
    if (!sample) continue;
    if (seen.has(sample.id)) continue;
    seen.add(sample.id);
    result.push(sample);
  }
  return result;
}
