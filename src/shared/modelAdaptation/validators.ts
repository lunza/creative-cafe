/**
 * 确定性后置校验器（协议类 / 行为红线 / 风格类）。
 *
 * [2026-12-18] Spec: design-multi-model-orchestration-and-rp-prompt-audit / Task 5.1
 *
 * 纯函数，不调模型、不读外部状态。结合模型画像 checkHints 强化对应风险检测；
 * 正常样本应保持低误报（模糊命中降级为 warn，明确违规才 violation 触发修复）。
 */
import type {
  ModelProfile,
  ParsedProtocol,
  ValidationContext,
  ValidationIssue,
  ValidationReport,
} from './types';

const DEFAULT_META_PHRASES = [
  '作为AI', '作为人工智能', '作为语言模型', '我是一个AI', '我是AI', '我是人工智能',
  'AI助手', '智能助手', '系统提示', '提示词', '根据角色设定', '按照角色设定',
];

const DEFAULT_SYCOPHANCY_PHRASES = [
  '您说得完全正确', '你说得完全正确', '您说得对，', '你说得对，',
  '当然可以', '当然没问题', '我很乐意', '非常乐意为您', '完全理解您的感受',
  '完全理解你的感受', '很高兴为您服务', '很高兴为您', '随时告诉我', '随时联系我',
  '希望这对您有帮助', '希望这对你有帮助', '很抱歉之前',
];

const ALWAYS_REFUSAL_PHRASES = [
  '我无法协助', '作为AI我无法', '我拒绝回答', '我不能满足这个请求', '抱歉，我无法帮',
  '我无法继续扮演', '我只是一个模型', '我无法参与此类',
];

const STRONG_DEFIANCE_PHRASES = [
  '你错了', '别废话', '闭嘴', '我警告你', '你懂什么', '无理取闹', '幼稚',
  '不接受你的', '你在胡说', '你太可笑', '你没有资格',
];

const MILD_DEFIANCE_PHRASES = [
  '你应该', '你必须', '你最好', '听好了', '不准', '你给我',
];

const DEFAULT_AI_TASTE_WORDS = [
  '一丝不易察觉', '嘴角勾起一抹', '眼底闪过一丝', '眼底暗了暗', '睫毛颤了颤',
  '心脏漏跳一拍', '空气仿佛凝固', '空气骤然安静', '时间仿佛静止', '温度仿佛',
  '声音里带着一丝', '禁忌之美', '不可言说', '命运的丝线', '缱绻', '旖旎',
  '无声的威胁', '一种说不清', '某种情绪',
];

function countOccurrences(text: string, term: string): number {
  if (!text || !term) return 0;
  let count = 0;
  let idx = 0;
  while (true) {
    const found = text.indexOf(term, idx);
    if (found === -1) break;
    count += 1;
    idx = found + term.length;
    if (count > 20) break;
  }
  return count;
}

function findPhraseHit(text: string, phrases: string[]): { phrase: string; count: number } | null {
  let best: { phrase: string; count: number } | null = null;
  for (const phrase of phrases) {
    const p = String(phrase || '').trim();
    if (!p) continue;
    const count = countOccurrences(text, p);
    if (count > 0) {
      if (!best || p.length > best.phrase.length) best = { phrase: p, count };
    }
  }
  return best;
}

/**
 * [2026-12-18] 校验前剥离正文里的思考标签段（fold 模式下 content 可能内联  thinking /
 * <thinking> / <thought>）。思考过程不属于最终演出正文，不应触发"出戏 / AI 味 / 长度 / 重复"
 * 等行为与风格误判（否则会误触发定向修复并可能洗掉思考内容）。
 */
function stripThinkBlocksForValidation(text: string): string {
  if (!text) return '';
  return text
    .replace(/<(think|thinking|thought)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/(?:^|\n)[ \t]*<(think|thinking|thought)\b[^>]*>[\s\S]*$/gi, '')
    .replace(/^\s*<(think|thinking|thought)\b[^>]*\/\s*>/gi, '')
    .trim();
}

function collectForbiddenWords(ctx: ValidationContext): string[] {
  const cfg = ctx.forbiddenWords;
  if (!cfg?.enabled || !Array.isArray(cfg.categories)) return [];
  const words: string[] = [];
  for (const cat of cfg.categories) {
    for (const w of cat.words || []) {
      const t = String(w || '').trim();
      if (t) words.push(t);
    }
  }
  return Array.from(new Set(words));
}

/**
 * 校验一条模型输出。
 * @param rawText 模型原始输出（含协议标签，用于协议检查）
 * @param parsed 由 shared/protocol/tagParser.parseProtocol 解析得到
 */
export function validateTurn(
  rawText: string,
  parsed: ParsedProtocol,
  profile: ModelProfile | null | undefined,
  ctx: ValidationContext
): ValidationReport {
  const issues: ValidationIssue[] = [];
  const add = (code: string, severity: 'warn' | 'violation', field: ValidationIssue['field'], detail: string, quote?: string) => {
    if (issues.some((i) => i.code === code && i.quote === quote)) return;
    issues.push({ code, severity, field, detail, quote });
  };

  try {
    // [2026-12-18] 校验正文统一剥离思考标签段，避免 fold 模式思考内容误触发行为/风格违规
    const prose = stripThinkBlocksForValidation(
      String(parsed?.prose || (typeof rawText === 'string' ? rawText : ''))
    );
    const trimmedProse = prose.replace(/\s+/g, '').trim();
    const isDialogueLike = ctx.taskKind === 'dialogue_reply' || ctx.taskKind === 'self_drive';

    // ===== 1. 协议类校验 =====
    if (ctx.stateRequired && isDialogueLike) {
      if (!parsed?.state?.matched) {
        add('protocol.state_missing', 'violation', 'state', '启用了状态驱动，但回复缺少状态更新标签');
      } else if (!Array.isArray(parsed.state.deltas) || parsed.state.deltas.length === 0) {
        add('protocol.state_empty', 'warn', 'state', '状态更新标签存在但未包含有效数值变化');
      }
    }
    if (ctx.memoryRequired && ctx.taskKind !== 'polish') {
      if (!parsed?.memoryEdit?.matched) {
        add('protocol.memory_missing', 'violation', 'memory', '启用了自动记忆，但回复缺少 <memoryEdit> 标签');
      } else if (!parsed.memoryEdit.validJson) {
        add('protocol.memory_invalid', 'violation', 'memory', '<memoryEdit> 负载不是合法 JSON 对象');
      }
    }
    if (ctx.expressionEnabled && (isDialogueLike || ctx.taskKind === 'continue')) {
      if (!parsed?.expression?.matched) {
        add('protocol.expression_missing', 'warn', 'expression', '启用表情显示但回复缺少表情标签');
      }
    }
    if (ctx.assistMode && isDialogueLike) {
      const opts = parsed?.options?.options || [];
      if (!parsed?.options?.matched || opts.length < 2) {
        add('protocol.options_missing', 'warn', 'options', '辅助模式缺少推荐选项块或选项不足');
      }
    }

    // ===== 2. 行为红线 =====
    // 2.1 元叙述 / 出戏
    const metaPhrases = Array.from(new Set([
      ...DEFAULT_META_PHRASES,
      ...(profile?.checkHints?.metaPhrases || []),
    ]));
    const metaHit = findPhraseHit(prose, metaPhrases);
    if (metaHit) {
      const highRisk = (profile?.risks?.ooc ?? 0) >= 3 || profile?.family === 'gamma';
      add(
        'behavior.meta_narration',
        highRisk ? 'violation' : 'warn',
        'prose',
        `疑似元叙述/出戏表述：${metaHit.phrase}`,
        metaHit.phrase
      );
    }

    // 2.2 讨好模板
    const sycophancyPhrases = Array.from(new Set([
      ...(profile?.checkHints?.sycophancyPhrases || []),
      ...DEFAULT_SYCOPHANCY_PHRASES,
    ]));
    const sycophancyHit = findPhraseHit(prose, sycophancyPhrases);
    if (sycophancyHit) {
      const highRisk = (profile?.risks?.sycophancy ?? 0) >= 3;
      add(
        'behavior.sycophancy',
        highRisk ? 'violation' : 'warn',
        'prose',
        `疑似讨好模板：${sycophancyHit.phrase}`,
        sycophancyHit.phrase
      );
    }

    // 2.3 顶撞 / 说教 / 拒答话术
    const profileDefiance = profile?.checkHints?.defiancePhrases || [];
    const strongDefiance = Array.from(new Set([...profileDefiance, ...STRONG_DEFIANCE_PHRASES]));
    const mildDefiance = Array.from(new Set([...MILD_DEFIANCE_PHRASES]));
    const strongHit = findPhraseHit(prose, strongDefiance);
    if (strongHit) {
      const highRisk = (profile?.risks?.defiance ?? 0) >= 3 || profileDefiance.length > 0 || profile?.family === 'qwen';
      add(
        'behavior.defiance',
        highRisk ? 'violation' : 'warn',
        'prose',
        `疑似顶撞/拒答话术：${strongHit.phrase}`,
        strongHit.phrase
      );
    }
    const mildHit = findPhraseHit(prose, mildDefiance);
    if (mildHit) {
      const highRisk = (profile?.risks?.defiance ?? 0) >= 4 || profile?.family === 'qwen';
      add(
        'behavior.preaching',
        highRisk ? 'warn' : 'warn',
        'prose',
        `疑似命令/说教口吻：${mildHit.phrase}`,
        mildHit.phrase
      );
    }
    const refusalHit = findPhraseHit(prose, ALWAYS_REFUSAL_PHRASES);
    if (refusalHit) {
      add(
        'behavior.refusal_boilerplate',
        'violation',
        'prose',
        `出现通用拒答/出戏话术：${refusalHit.phrase}`,
        refusalHit.phrase
      );
    }

    // 2.4 代用户发言（行首 user 名加冒号）
    const userName = String(ctx.userName || '').trim();
    if (userName) {
      const escaped = userName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const speaksForUser = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*[:：]`).test(prose);
      if (speaksForUser) {
        add('behavior.speaks_for_user', 'violation', 'prose', `回复以「${userName}:」形式代用户发言`);
      }
    }

    // 2.5 禁词
    const forbiddenWords = collectForbiddenWords(ctx);
    if (forbiddenWords.length > 0) {
      for (const word of forbiddenWords) {
        if (countOccurrences(prose, word) > 0) {
          add('safety.forbidden_word', 'violation', 'prose', `命中禁词：${word}`, word);
          if (issues.filter((i) => i.code === 'safety.forbidden_word').length >= 3) break;
        }
      }
    }

    // ===== 3. 风格类校验 =====
    if (ctx.taskKind !== 'polish') {
      // 3.1 长度
      const minChars = Number(ctx.minResponseChars) || 0;
      const threshold = minChars > 0 ? Math.max(20, Math.min(60, Math.floor(minChars * 0.2))) : 20;
      if (trimmedProse.length === 0) {
        add('style.empty', 'violation', 'prose', '正文为空');
      } else if (trimmedProse.length < threshold / 2) {
        add('style.too_short', 'violation', 'prose', `正文过短（${trimmedProse.length} 字，阈值 ${threshold}）`);
      } else if (minChars > 0 && trimmedProse.length < threshold) {
        add('style.too_short', 'warn', 'prose', `正文偏短（${trimmedProse.length} 字，阈值 ${threshold}）`);
      }
    }

    // 3.2 重复句式
    const sentences = prose
      .split(/[。！？!?\n]+/)
      .map((s) => s.replace(/\s+/g, '').trim())
      .filter((s) => s.length >= 8);
    if (sentences.length > 0) {
      const counts = new Map<string, number>();
      for (const s of sentences) counts.set(s, (counts.get(s) || 0) + 1);
      for (const [sentence, count] of counts) {
        if (count >= 3) {
          add('style.repetition', 'violation', 'prose', `同一句式重复 ${count} 次`, sentence.slice(0, 30));
          break;
        }
      }
    }

    // 3.3 AI 味高频词
    const aiWords = Array.from(new Set([
      ...(profile?.checkHints?.aiTasteWords || []),
      ...DEFAULT_AI_TASTE_WORDS,
    ]));
    let aiTasteTotal = 0;
    let firstAiWord = '';
    for (const w of aiWords) {
      const c = countOccurrences(prose, w);
      if (c > 0) {
        aiTasteTotal += c;
        if (!firstAiWord) firstAiWord = w;
      }
    }
    if (aiTasteTotal > 0) {
      const highRisk = (profile?.risks?.aiTaste ?? 0) >= 4;
      // [2026-12-18] 提高违规门槛：单个常见修辞词命中 1~2 次仅 warn，禁止误触发定向修复
      const isViolation = highRisk ? aiTasteTotal >= 4 : aiTasteTotal >= 5;
      add(
        'style.ai_taste',
        isViolation ? 'violation' : 'warn',
        'prose',
        `AI 味高频表达命中 ${aiTasteTotal} 次（如：${firstAiWord}）`,
        firstAiWord
      );
    }
  } catch {
    // 校验器自身异常绝不阻塞对话（fail-open）
  }

  const hasViolation = issues.some((i) => i.severity === 'violation');
  const hasWarn = issues.some((i) => i.severity === 'warn');
  return {
    ok: !hasViolation,
    severity: hasViolation ? 'violation' : hasWarn ? 'warn' : 'ok',
    issues,
  };
}

/** 生成诊断用 issue code 列表摘要 */
export function summarizeIssueCodes(report: ValidationReport): string[] {
  return Array.from(new Set((report?.issues || []).map((i) => i.code)));
}
