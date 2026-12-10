/**
 * [2026-10-25] 「角色卡初始消息为空 → 自动生成开场白」的渲染进程调用封装。
 *
 * 与 `characterInitialValuesAI.ts` 同构（同样是首轮弹窗里的一次性 AI 调用），
 * 纯逻辑（提示词 / 清洗）在 `CharacterDialogueChat/firstMessagePrompts.ts`。
 *
 * 为什么不用 `ChatEngine`：
 *  - 本条消息是一次性文本生成，不需要对话历史、停止序列、状态标签等 ChatEngine 能力；
 *  - 复用 `sendAssistantAIStreamRequest` 可以拿到**流式累积文本**，
 *    避免主进程 `ai:stream:complete` 只回传最后一个 SSE 片段（见 characterInitialValuesAI 的踩坑注释）。
 */

import type { AIEngine } from '../../types/setting';
import type { AIEngineConfig } from '../Common/ChatEngine/ChatEngine.types';
import { sendAssistantAIStreamRequest, resolveEngineRequestTimeoutMs } from '../../utils/characterAIUtils';
import {
  buildFirstMessagePrompt,
  sanitizeGeneratedFirstMessage,
} from './CharacterDialogueChat/firstMessagePrompts';
import type {
  FirstMessageCharacterContext,
  FirstMessageMatchKind,
  FirstMessagePersonaContext,
} from './CharacterDialogueChat/firstMessagePrompts';
// [2026-10-25] 开场白同样受示例对话画像约束：生成后做确定性一致性校验，
// 命中硬违规时附反馈重写一次（与对话轮次共用同一套画像与校验实现）。
import { buildExampleVoiceProfile } from './CharacterDialogueChat/utils/exampleDialogueProfile';
import {
  checkVoiceConsistency,
  buildVoiceFeedback,
} from './CharacterDialogueChat/utils/voiceConsistency';

export interface GenerateFirstMessageOptions {
  character: FirstMessageCharacterContext;
  /** 通用人设传 null（或 isGeneric=true） */
  persona?: FirstMessagePersonaContext | null;
  personaMatchKind?: FirstMessageMatchKind;
  /**
   * 引擎配置：首轮对话传 ChatEngine 的 AIEngineConfig，二者字段重叠，
   * sendAssistantAIStreamRequest 只读取 model_name / api_url / api_key / temperature。
   */
  engine: AIEngine | AIEngineConfig;
  addLog: (msg: string, level?: 'info' | 'error' | 'warn' | 'debug') => void;
  logTag?: string;
  /**
   * 超时（ms），缺省跟随引擎「请求超时」（未配置则 300s）。
   * 本地 27B 级模型生成 400-700 字开场白实测 70~120s，原硬编码 60s 会把
   * 实际成功的请求误判为超时，表现为「开场白自动生成失败」。
   */
  timeoutMs?: number;
}

/**
 * 调用 AI 生成角色开场白。
 * 成功返回已清洗的消息正文；失败 / 超时 / 结果不可用返回 null（调用方不阻断对话）。
 */
export async function aiGenerateFirstMessage(
  opts: GenerateFirstMessageOptions,
): Promise<string | null> {
  const {
    character,
    persona,
    personaMatchKind,
    engine,
    addLog,
    logTag = '[FirstMessage]',
    timeoutMs,
  } = opts;

  // 超时跟随引擎「请求超时」，避免慢速本地模型被 60s 硬编码误杀
  const effectiveTimeoutMs = timeoutMs ?? resolveEngineRequestTimeoutMs(engine);

  const charName = (character.name || '').trim() || '角色';
  const personaName = persona && !persona.isGeneric ? (persona.name || '').trim() : '';

  // [2026-10-25] 开场白同样受「示例对话画像」约束：先生成，再做确定性一致性校验，
  // 命中硬违规时附上反馈重写一次（与对话轮次同一条优先级链：示例特征 > 描述性设定）。
  const voiceProfile = buildExampleVoiceProfile({
    mesExample: character.mesExample,
    charName,
    userName: personaName || 'User',
  });

  const sanitize = (text: string): string =>
    sanitizeGeneratedFirstMessage(text, { characterName: charName, userName: personaName });

  /** 单次生成；返回 null 表示超时 / 报错 / 空结果 */
  const attempt = async (extraFeedback: string): Promise<string | null> => {
    let acc = '';
    let finalText = '';
    let err: string | null = null;
    let timedOut = false;

    try {
      // [2026-10-25 修复] 提示词构建放入 try：此前它在 try 之外，卡片字段异常（如
      // mes_example 是数组导致的 TypeError）会直接冲出调用方 handleFirstRoundPersonaSelected，
      // 表现为「选完人设后弹窗关闭、既无开场白也无任何报错」。
      const { system, user } = buildFirstMessagePrompt({ character, persona, personaMatchKind });

      const request = sendAssistantAIStreamRequest(
        engine as AIEngine,
        [
          { role: 'system', content: system },
          { role: 'user', content: extraFeedback ? `${user}\n\n${extraFeedback}` : user },
        ],
        {
          onStream: (chunk) => { if (chunk) acc += chunk; },
          onError: (msg) => { err = msg; },
          onComplete: (full) => { if (full) finalText = full; },
        },
      );
      const timeout = new Promise<void>((resolve) => {
        setTimeout(() => { timedOut = true; resolve(); }, effectiveTimeoutMs);
      });
      await Promise.race([
        request.catch((e: unknown) => { err = e instanceof Error ? e.message : String(e); }),
        timeout,
      ]);
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
    }

    // 超时不能把半截文本当成开场白写入消息（会永久留下截断的开场白）
    if (timedOut) {
      addLog(`${logTag} 自动生成开场白超时（${effectiveTimeoutMs}ms），已放弃本次结果`, 'warn');
      return null;
    }
    if (err) {
      addLog(`${logTag} 自动生成开场白失败：${err}`, 'error');
      return null;
    }
    // 优先流式累积文本（与 characterInitialValuesAI 相同的踩坑修复）
    return acc || finalText;
  };

  const raw = await attempt('');
  if (raw === null) return null;

  const sanitized = sanitize(raw);
  if (!sanitized) {
    addLog(`${logTag} 自动开场白结果为空或不可用（长度 ${raw.length}）：${JSON.stringify(raw).slice(0, 300)}`, 'warn');
    return null;
  }

  // 无画像（卡片既没有示例对话）时无需校验，行为与改造前一致
  if (!voiceProfile) return sanitized;

  const firstCheck = checkVoiceConsistency(sanitized, voiceProfile, { language: 'zh' });
  if (firstCheck.clean) {
    addLog(`${logTag} [VoiceConsistency] round=1 violations=none retries=0 result=clean`, 'info');
    return sanitized;
  }

  addLog(
    `${logTag} [VoiceConsistency] round=1 violations=${firstCheck.violations.map(v => v.code).join(',')} retries=0 result=retrying`,
    'warn',
  );

  const rewritten = await attempt(buildVoiceFeedback(firstCheck.violations, voiceProfile, charName));
  const retryText = rewritten === null ? '' : sanitize(rewritten);
  if (!retryText) {
    addLog(`${logTag} [VoiceConsistency] round=2 retries=1 result=kept-original`, 'warn');
    return sanitized;
  }

  const secondCheck = checkVoiceConsistency(retryText, voiceProfile, { language: 'zh' });
  const retryBetter = secondCheck.violations.length < firstCheck.violations.length;
  const result = secondCheck.clean ? 'clean-by-retry' : (retryBetter ? 'kept-better-retry' : 'kept-original');
  addLog(
    `${logTag} [VoiceConsistency] round=2 violations=${secondCheck.violations.map(v => v.code).join(',') || 'none'} retries=1 result=${result}`,
    secondCheck.clean ? 'info' : 'warn',
  );

  if (secondCheck.clean || retryBetter) return retryText;
  return sanitized;
}
