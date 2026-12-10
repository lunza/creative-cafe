/**
 * 工作区 React 容器：把 `WorkspaceController` 的快照映射为 `WorkspaceShell` 的 props。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 3.1、Task 6.3.2
 * 依据：`spec.md` 一、1.1 UI 层、九、UI 交互。
 *
 * 职责边界：
 * - 只做订阅与 props 映射，不持有业务状态（状态全部在控制器内）；
 * - `useSyncExternalStore` 保证外部 store 变更与 React 并发渲染一致；
 * - 模式切换：running / paused / interrupted 时先二次确认，确认后把意图上抛给宿主
 *   （宿主负责改会话 + 持久化 + 重建运行时，容器不直接改会话）。
 */
import React, { useMemo, useSyncExternalStore } from 'react';
import { message } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../../Common/AppModal';
import type { ChatMode } from '../../../../shared/types/chatMode.types';
import { buildReplaySummary } from './domain/replaySummary';
import { WorkspaceShell, requiresModeSwitchConfirm } from './components/WorkspaceShell';
import type { WorkspaceController } from './workspaceController';

export interface ChatModeWorkspaceContainerProps {
  controller: WorkspaceController;
  /** 模式切换意图（由宿主实现：改会话 + 持久化 + 重建运行时） */
  onModeChange?: (mode: ChatMode) => void;
}

/**
 * 工作区容器。
 *
 * 订阅 `controller.subscribe`，快照由 `controller.getSnapshot` 提供；
 * 所有命令直接转发给控制器（控制器内部负责 busy / rebuild / notify）。
 */
export function ChatModeWorkspaceContainer(
  props: ChatModeWorkspaceContainerProps,
): React.ReactElement {
  const { controller, onModeChange } = props;

  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );

  // 回放摘要只依赖会话本身，消息追加时随快照一起重算
  const replaySummaries = useMemo(() => buildReplaySummary(snapshot.session), [snapshot.session]);

  const handleModeChange = (next: ChatMode): void => {
    if (next === snapshot.mode) return;
    if (!onModeChange) {
      // 兼容旧装配：未提供持久化入口时只提示，不假装切换成功
      message.info('请在会话级别切换模式');
      return;
    }
    if (requiresModeSwitchConfirm(snapshot.status)) {
      Modal.confirm({
        title: '切换模式',
        content: '当前正在推进，切换模式会作废在途请求，确定继续吗？',
        okText: '确认切换',
        cancelText: '取消',
        onOk: () => onModeChange(next),
      });
      return;
    }
    onModeChange(next);
  };

  return (
    <WorkspaceShell
      title={snapshot.session.title}
      mode={snapshot.mode}
      roundIndex={snapshot.roundIndex}
      phase={snapshot.phase}
      status={snapshot.status}
      judgeName={snapshot.judgeName}
      cast={snapshot.cast}
      selectedRoleId={snapshot.selectedRoleId}
      timeline={snapshot.timeline}
      declarations={snapshot.declarations}
      preview={snapshot.preview}
      validation={snapshot.validation}
      degradedLevel={snapshot.degradedLevel}
      isolation={snapshot.isolation}
      outline={snapshot.outline}
      sceneHint={snapshot.sceneHint}
      godMode={snapshot.godMode}
      sidePanel={snapshot.sidePanel}
      busy={snapshot.busy}
      replaySummaries={replaySummaries}
      onModeChange={handleModeChange}
      onSelectRole={controller.selectRole}
      onToggleGodMode={controller.setGodMode}
      onSidePanelChange={controller.setSidePanel}
      onStart={() => {
        void controller.start();
      }}
      onStep={() => {
        void controller.step();
      }}
      onPause={controller.pause}
      onResume={() => {
        void controller.resume();
      }}
      onInterrupt={() => {
        void controller.interrupt();
      }}
      onEnd={() => {
        void controller.end();
      }}
      onInterject={(content, visibility) => {
        void controller.interject(content, visibility);
      }}
      onUpdatePreview={controller.updatePreview}
      onPublish={() => {
        void controller.publish();
      }}
      onRegenerate={() => {
        void controller.regenerate();
      }}
      onRefreshIsolation={controller.refreshIsolation}
    />
  );
}

export default ChatModeWorkspaceContainer;
