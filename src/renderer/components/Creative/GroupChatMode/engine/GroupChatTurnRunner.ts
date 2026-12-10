import { ChatEngine } from '../../../Common/ChatEngine/ChatEngine';
import type { AIEngineConfig } from '../../../Common/ChatEngine/ChatEngine.types';
import type { ChatMessage } from '../../../Character/CharacterDialogueChat/CharacterDialogueChat.types';

/**
 * 群聊单轮执行器：把 ChatEngine 适配成「一次 Promise 化的请求」。
 *
 * Spec: add-group-chat-mode / Task 3.1
 *
 * 关键约束（吸取 v1.20.1 假响应超时 / 陈旧定时器掐断新请求的教训）：
 * - 每轮创建独立 ChatEngine 实例，终态后不再接收任何回调；
 * - cancel() 立即标记 cancelled 并调用 cancelRequest，迟到的 onStream/onComplete 一律丢弃；
 * - 不使用全局单例，避免跨轮回调串扰。
 */

export interface GroupTurnRequest {
  messages: ChatMessage[];
  systemPrompt: string;
  engineConfig: AIEngineConfig;
}

export interface GroupTurnHandlers {
  onToken?: (chunk: string) => void;
  onReasoning?: (chunk: string) => void;
}

export interface GroupTurnResult {
  content: string;
  reasoning?: string;
  finishReason?: string;
}

export interface GroupTurnRunner {
  run(request: GroupTurnRequest, handlers?: GroupTurnHandlers): Promise<GroupTurnResult>;
  cancel(): void;
}

export class ChatEngineTurnRunner implements GroupTurnRunner {
  private engine: ChatEngine | null = null;
  private cancelled = false;

  async run(request: GroupTurnRequest, handlers?: GroupTurnHandlers): Promise<GroupTurnResult> {
    this.cancelled = false;
    const engine = new ChatEngine();
    this.engine = engine;

    let streamedContent = '';
    let streamedReasoning = '';

    return new Promise<GroupTurnResult>((resolve, reject) => {
      engine.onStream((chunk, isDone) => {
        if (this.cancelled || isDone || !chunk) return;
        streamedContent += chunk;
        handlers?.onToken?.(chunk);
      });

      engine.onReasoning?.((chunk, isDone) => {
        if (this.cancelled || isDone || !chunk) return;
        streamedReasoning += chunk;
        handlers?.onReasoning?.(chunk);
      });

      engine.onComplete((response) => {
        if (this.cancelled) return;
        this.engine = null;
        resolve({
          content: response.content || streamedContent,
          reasoning: response.reasoningContent || streamedReasoning || undefined,
          finishReason: response.finishReason,
        });
      });

      engine.onError((error) => {
        if (this.cancelled) return;
        this.engine = null;
        reject(new Error(error.message || '群聊请求失败'));
      });

      engine
        .sendMessage(request.messages, request.systemPrompt, request.engineConfig)
        .catch((error) => {
          if (this.cancelled) return;
          this.engine = null;
          reject(error instanceof Error ? error : new Error(String(error)));
        });
    });
  }

  cancel(): void {
    this.cancelled = true;
    try {
      this.engine?.cancelRequest();
    } catch (error) {
      console.warn('[group-chat] 取消请求失败:', error);
    }
    this.engine = null;
  }
}
