/**
 * 订阅 AI 标签提示词生成阶段进度事件（Spec: enhance-conversation-image-bubble / Task 9.7）。
 *
 * 从 `useImageGeneration.ts` 拆出（P1-3 巨型文件拆分），行为与拆分前完全一致：
 * 主进程在 generateTraitPrompts 期间推送 phase 变更（tag-generating → tag-auditing），
 * 渲染进程据此更新对应消息 imageAttachment.phase，驱动占位区域阶段进度条切换。
 *
 * 【Phase 1 / H4】标准订阅模式：preload 的 onTraitPromptProgress 返回 unsubscribe 函数
 * （精确 removeListener），cleanup 中直接调用。
 * 【Phase 2 / M8】phase 更新 200ms 节流（trailing）：窗口内仅保留最新 phase。
 */
import { useEffect, type RefObject } from 'react';
import { ai as aiService, type TraitPromptPhase } from '../../../services/characterChatService';
import { trackPhaseEnter } from './imagePhaseTracker';

export function useTraitPromptProgressSubscription(
  generatingMessageIdRef: RefObject<string | null>,
  updateImageAttachment: (messageId: string, updater: (prev: any) => any) => Promise<void>,
): void {
  useEffect(() => {
    let throttleTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingPhase: TraitPromptPhase | null = null;
    const unsubscribe = aiService.subscribeTraitPromptProgress((data) => {
      const msgId = generatingMessageIdRef.current;
      if (!msgId || !data.phase) return;
      pendingPhase = data.phase;
      if (throttleTimer) return;
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        const phase = pendingPhase; // 闭包内用 const 捕获，保证收窄类型
        pendingPhase = null;
        if (phase) {
          updateImageAttachment(msgId, (prev) => prev ? { ...prev, phase } : prev);
          trackPhaseEnter(phase); // 【Phase 2 / M2】阶段切换计时
        }
      }, 200);
    });
    return () => {
      unsubscribe();
      if (throttleTimer) {
        clearTimeout(throttleTimer);
        throttleTimer = null;
      }
    };
  }, [updateImageAttachment]);
}
