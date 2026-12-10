/**
 * 「AI 定义角色初始值」渲染进程调用封装。
 *
 * [2026-10-24 新增] 状态配置面板（CharacterStateConfigPanel.handleDefineInitialValues）
 * 与首轮对话自动补全（CharacterDialogueChat.hooks.handleFirstRoundPersonaSelected）共用同一实现。
 * 纯逻辑（提示词 / 解析 / 未配置判定）在 @shared/characterState/aiInitialValues。
 */
import type { AIEngine } from '../../types/setting';
import type { AIEngineConfig } from '../Common/ChatEngine/ChatEngine.types';
import { sendAssistantAIStreamRequest, resolveEngineRequestTimeoutMs } from '../../utils/characterAIUtils';
import {
  buildDefineInitialValuesPrompt,
  parseInitialValueResults,
} from '@shared/characterState/aiInitialValues';
import type { InitialValuesParseResult } from '@shared/characterState/aiInitialValues';
import type { CharacterStateDef } from '@shared/characterState/types';

export interface DefineInitialValuesOptions {
  defs: CharacterStateDef[];
  /** 角色卡全部内容（名称/描述/个性/场景/开场白等拼接） */
  characterCardContext: string;
  /**
   * 引擎配置：状态配置面板传 AIEngine（settings 类型），首轮对话传 ChatEngine 的
   * AIEngineConfig。二者字段重叠（model_name/api_url/api_key/temperature），
   * sendAssistantAIStreamRequest 只读取这些字段，故此处置为联合类型并内部收敛。
   */
  engine: AIEngine | AIEngineConfig;
  addLog: (msg: string, level?: 'info' | 'error' | 'warn' | 'debug') => void;
  /** 日志前缀，缺省 [StateConfig] */
  logTag?: string;
  /** 超时时间（ms），缺省跟随引擎「请求超时」（未配置则 300s） */
  timeoutMs?: number;
}

/**
 * 调用 AI 为角色各数值状态设定符合角色设定的初始值。
 * 成功返回 { values: {defKey: value}（已钳制进各状态范围）, reasons: {defKey: 理由} }；
 * 失败/超时/不可解析返回 null。
 */
export async function aiDefineInitialValues(opts: DefineInitialValuesOptions): Promise<InitialValuesParseResult | null> {
  const { defs, characterCardContext, engine, addLog, logTag = '[StateConfig]', timeoutMs } = opts;
  if (!defs || defs.length === 0) return null;
  // 超时跟随引擎「请求超时」（慢速本地模型 60s 硬编码会误杀，同开场白修复）
  const effectiveTimeoutMs = timeoutMs ?? resolveEngineRequestTimeoutMs(engine);
  const { system, user } = buildDefineInitialValuesPrompt(characterCardContext, defs);
  let err: string | null = null;
  let acc = '';
  let finalText = '';
  try {
    const request = sendAssistantAIStreamRequest(
      engine as AIEngine,
      [{ role: 'system', content: system }, { role: 'user', content: user }],
      {
        onStream: (chunk) => { if (chunk) acc += chunk; },
        onError: (msg) => { err = msg; },
        onComplete: (full) => { if (full) finalText = full; },
      }
    );
    const timeout = new Promise<void>((resolve) => { setTimeout(resolve, effectiveTimeoutMs); });
    await Promise.race([request.catch((e: unknown) => { err = e instanceof Error ? e.message : String(e); }), timeout]);
    // [2026-10-24 修复] 必须优先用流式累积 acc，不能用 onComplete 的 full：
    // 主进程 ai:stream:complete 回传的是「最后一个 SSE data: 行」解析结果（delta 片段），
    // 对增量流式后端（llama.cpp/crec）message.content 只是尾部几个字符（如 "0 }"），
    // 原实现 finalText || acc 会取到这个残缺片段 → JSON 解析恒失败。
    const text = acc || finalText;
    const parsed = parseInitialValueResults(text, defs);
    if (!parsed) {
      addLog(`${logTag} AI 初始值解析失败（长度 ${text.length}）：${JSON.stringify(text).slice(0, 500)}`, 'warn');
      return null;
    }
    return parsed;
  } catch (e) {
    const msg = err || (e instanceof Error ? e.message : String(e));
    addLog(`${logTag} AI 定义初始值异常：${msg}`, 'error');
    return null;
  }
}
