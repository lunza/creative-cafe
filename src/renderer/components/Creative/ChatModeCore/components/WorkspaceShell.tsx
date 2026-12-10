/**
 * 工作台外壳（WorkspaceShell）：顶栏 + 三栏（角色栏 / 时间线 / 侧面板）+ 底部控制台。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 3.1
 * 依据：`spec.md` 一、1.1 UI 层与九、9.1 布局、9.2 关键交互
 *（running 中切换模式的 `Modal.confirm` 由容器负责，本组件只上抛变更意图）。
 *
 * 职责边界：
 * - 只接收 props 与回调，不 import zustand store / electronAPI / domain / orchestrator；
 * - 模式、侧面板、上帝视角均由父级持有，本组件只上抛变更意图；
 * - 复用既有的 `CastRail` / `TimelineView` / `JudgeConsole` / `IsolationInspector`，不修改其内部；
 * - 全部样式走 inline style，不新建 CSS 文件。
 */
import React from 'react';
import { Segmented, Tag, Typography } from 'antd';
import type { ChatMode, RoundPhase, ScriptOutline } from '../../../../../shared/types/chatMode.types';
import { CastRail, type CastRoleItem } from './CastRail';
import { TimelineView, type TimelineMessageItem } from './TimelineView';
import { JudgeConsole, type DeclarationCard, type PublishPreviewMessage } from './JudgeConsole';
import {
  IsolationInspector,
  type AuditEventItem,
  type InspectableRole,
  type RoleViewSummary,
} from './IsolationInspector';
import { ControlDeck, getRoundPhaseLabel, type WorkspaceStatus } from './ControlDeck';
import { ScriptPanel } from './ScriptPanel';
import type { ReplayRoundSummary } from '../domain/replaySummary';

const { Text } = Typography;

/** 右侧可切换的面板种类。 */
export type SidePanelKind = 'judge' | 'script' | 'isolation';

export interface WorkspaceShellProps {
  title: string;
  mode: ChatMode;
  roundIndex: number;
  phase: RoundPhase;
  status: WorkspaceStatus;
  judgeName?: string;
  cast: CastRoleItem[];
  selectedRoleId?: string;
  timeline: TimelineMessageItem[];
  declarations: DeclarationCard[];
  preview: PublishPreviewMessage[] | null;
  validation: { accepted: boolean; rejected: Array<{ path: string; reason: string }> } | null;
  degradedLevel: 'none' | 'partial' | 'full';
  isolation: {
    roles: InspectableRole[];
    views: Record<string, RoleViewSummary>;
    auditEvents: AuditEventItem[];
  };
  outline?: ScriptOutline | null;
  sceneHint?: string;
  godMode: boolean;
  sidePanel: SidePanelKind;
  busy?: boolean;
  /** 逐轮回放摘要（容器按会话消息聚合，控制台以 Modal 展示） */
  replaySummaries?: ReplayRoundSummary[];
  onModeChange(mode: ChatMode): void;
  onSelectRole(roleId: string): void;
  onToggleGodMode(next: boolean): void;
  onSidePanelChange(panel: SidePanelKind): void;
  onStart(): void;
  onStep(): void;
  onPause(): void;
  onResume(): void;
  onInterrupt(): void;
  onEnd(): void;
  onInterject(content: string, visibility: 'public' | 'judge'): void;
  onUpdatePreview(
    id: string,
    patch: {
      content?: string;
      visibility?: PublishPreviewMessage['visibility'];
      visibleTo?: string[];
      disabled?: boolean;
    },
  ): void;
  onPublish(): void;
  onRegenerate(): void;
  onRefreshIsolation(): void;
}

/** 模式切换选项。 */
const MODE_OPTIONS: Array<{ label: string; value: ChatMode }> = [
  { label: '自由群聊', value: 'free' },
  { label: '剧本', value: 'script' },
  { label: '跑团', value: 'trpg' },
];

/** 侧面板中文名。 */
const PANEL_LABELS: Record<SidePanelKind, string> = {
  judge: '法官控制台',
  script: '剧本大纲',
  isolation: '隔离检查器',
};

/** 需要二次确认的运行状态（存在在途请求）。 */
const CONFIRM_STATUSES: WorkspaceStatus[] = ['running', 'paused', 'interrupted'];

/** 纯函数：模式切换是否需要二次确认（running / paused / interrupted → true）。 */
export function requiresModeSwitchConfirm(status: WorkspaceStatus): boolean {
  return CONFIRM_STATUSES.includes(status);
}

/**
 * 纯函数：侧面板可用性。
 * - `free`：无 judge 面板（无法官席位）；
 * - 非 `trpg`：无 isolation 面板（隔离检查只对跑团的强隔离有意义）。
 */
export function getAvailableSidePanels(mode: ChatMode): SidePanelKind[] {
  const panels: SidePanelKind[] = ['judge', 'script', 'isolation'];
  return panels.filter((panel) => {
    if (panel === 'judge') return mode !== 'free';
    if (panel === 'isolation') return mode === 'trpg';
    return true;
  });
}

/**
 * 工作台外壳。
 *
 * 布局：顶栏（标题 / 模式切换 / 轮次阶段 / 法官）→ 中部三栏 → 底部控制台；
 * 整页 `height: 100%` + 纵向 flex，中部各栏独立滚动，避免整页出现滚动条。
 */
export function WorkspaceShell(props: WorkspaceShellProps): React.ReactElement {
  const {
    title,
    mode,
    roundIndex,
    phase,
    status,
    judgeName,
    cast,
    selectedRoleId,
    timeline,
    declarations,
    preview,
    validation,
    degradedLevel,
    isolation,
    outline,
    sceneHint,
    godMode,
    sidePanel,
    busy,
    replaySummaries,
    onModeChange,
    onSelectRole,
    onToggleGodMode,
    onSidePanelChange,
    onStart,
    onStep,
    onPause,
    onResume,
    onInterrupt,
    onEnd,
    onInterject,
    onUpdatePreview,
    onPublish,
    onRegenerate,
    onRefreshIsolation,
  } = props;

  const availablePanels = getAvailableSidePanels(mode);
  // free 模式右侧整体隐藏；其余模式在「传入面板不可用」时回落到该模式的默认面板
  const showSidePanel = mode !== 'free' && availablePanels.length > 0;
  const defaultPanel: SidePanelKind =
    mode === 'trpg' && preview !== null ? 'judge' : mode === 'script' ? 'script' : availablePanels[0] ?? 'script';
  const activePanel: SidePanelKind = availablePanels.includes(sidePanel) ? sidePanel : defaultPanel;

  const handleModeChange = (next: ChatMode): void => {
    if (next === mode) return;
    // 二次确认（running / paused / interrupted）由容器统一处理，这里只上抛意图
    onModeChange(next);
  };

  const panelOptions = availablePanels.map((panel) => ({
    label: PANEL_LABELS[panel],
    value: panel,
  }));

  return (
    <div
      style={{
        height: '100%',
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        background: 'var(--bg-base, #f5f5f5)',
      }}
    >
      {/* 顶栏：标题 / 模式切换 / 第 N 轮 · 阶段 / 法官标识 */}
      <header
        style={{
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          padding: '8px 14px',
          background: 'var(--bg-container, #ffffff)',
          borderBottom: '1px solid var(--border-divider, rgba(0, 0, 0, 0.08))',
        }}
      >
        <Text strong ellipsis style={{ fontSize: 15, maxWidth: 280 }}>
          {title}
        </Text>

        <Segmented
          size="small"
          value={mode}
          options={MODE_OPTIONS}
          onChange={(value) => handleModeChange(value as ChatMode)}
        />

        <span style={{ fontSize: 13, color: 'var(--text-secondary, #595959)', whiteSpace: 'nowrap' }}>
          {`第 ${roundIndex} 轮 · ${getRoundPhaseLabel(phase)}`}
        </span>

        {judgeName && (
          <Tag color="gold" style={{ marginInlineEnd: 0 }}>
            {`法官 · ${judgeName}`}
          </Tag>
        )}
      </header>

      {/* 中部三栏：角色栏（220px）/ 时间线（flex:1）/ 侧面板（360px） */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
        <aside
          style={{
            width: 220,
            flexShrink: 0,
            overflowY: 'auto',
            padding: 10,
            background: 'var(--bg-container, #ffffff)',
            borderRight: '1px solid var(--border-divider, rgba(0, 0, 0, 0.08))',
          }}
        >
          <CastRail
            roles={cast}
            selectedRoleId={selectedRoleId}
            onSelectRole={onSelectRole}
            godMode={godMode}
          />
        </aside>

        <main style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 14px' }}>
            <TimelineView
              messages={timeline}
              godMode={godMode}
              onToggleGodMode={onToggleGodMode}
            />
          </div>
        </main>

        {showSidePanel && (
          <aside
            style={{
              width: 360,
              flexShrink: 0,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              background: 'var(--bg-container, #ffffff)',
              borderLeft: '1px solid var(--border-divider, rgba(0, 0, 0, 0.08))',
            }}
          >
            <div
              style={{
                flexShrink: 0,
                padding: '8px 10px',
                borderBottom: '1px solid var(--border-divider, rgba(0, 0, 0, 0.06))',
              }}
            >
              <Segmented
                size="small"
                block
                value={activePanel}
                options={panelOptions}
                onChange={(value) => onSidePanelChange(value as SidePanelKind)}
              />
            </div>

            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 10 }}>
              {activePanel === 'judge' && (
                <JudgeConsole
                  roundIndex={roundIndex}
                  phase={phase}
                  declarations={declarations}
                  preview={preview}
                  validation={validation}
                  degradedLevel={degradedLevel}
                  onUpdateMessage={onUpdatePreview}
                  onPublish={onPublish}
                  onRegenerate={onRegenerate}
                  busy={busy}
                />
              )}
              {activePanel === 'script' && (
                <ScriptPanel
                  outline={outline}
                  currentScene={sceneHint}
                  roundIndex={roundIndex}
                />
              )}
              {activePanel === 'isolation' && (
                <IsolationInspector
                  roles={isolation.roles}
                  views={isolation.views}
                  auditEvents={isolation.auditEvents}
                  onRefresh={onRefreshIsolation}
                />
              )}
            </div>
          </aside>
        )}
      </div>

      {/* 底部控制台 */}
      <footer
        style={{
          flexShrink: 0,
          padding: '8px 14px',
          background: 'var(--bg-container, #ffffff)',
          borderTop: '1px solid var(--border-divider, rgba(0, 0, 0, 0.08))',
        }}
      >
        <ControlDeck
          status={status}
          phase={phase}
          roundIndex={roundIndex}
          canStart={status === 'idle'}
          canStep={status !== 'ended' && status !== 'failed'}
          canPause={status === 'running'}
          canResume={status === 'paused' || status === 'interrupted'}
          // [2026-11-09] 中断也允许在 idle→running 的过渡态使用，保证「一开始跑就能停」
          canInterrupt={status === 'running' || status === 'paused' || status === 'interrupted'}
          // 已中断 / 已结束时仍允许「结束」以释放资源，避免卡在不可操作状态
          canEnd={true}
          busy={busy}
          replaySummaries={replaySummaries}
          onStart={onStart}
          onStep={onStep}
          onPause={onPause}
          onResume={onResume}
          onInterrupt={onInterrupt}
          onEnd={onEnd}
          onInterject={onInterject}
        />
      </footer>
    </div>
  );
}

export default WorkspaceShell;
