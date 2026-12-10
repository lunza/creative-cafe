/**
 * 控制台（ControlDeck）：开始 / 暂停 / 继续 / 单步 / 介入 / 结束 + 介入输入框。
 *
 * Spec: redesign-trpg-optimal-architecture / Task 3.6
 * 依据：`spec.md` 九、9.1 布局（底栏）、9.2 关键交互（单步文案随阶段变化、用户介入入队并打断当前流）。
 *
 * 职责边界：
 * - 只接收 props，不 import zustand store / electronAPI / 编排器；
 * - 所有命令通过回调上抛，组件本身不判断能否执行（由 `can*` 与 `busy` 决定禁用态）；
 * - 全部样式走 inline style，不新建 CSS 文件。
 */
import React, { useState } from 'react';
import { Button, Input, Select, Typography } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../../../Common/AppModal';
import type { RoundPhase } from '../../../../../shared/types/chatMode.types';
import type { ReplayRoundSummary } from '../domain/replaySummary';

/** 工作台运行状态（UI 展示用，与持久化的 `ChatSessionRuntimeV3.status` 解耦）。 */
export type WorkspaceStatus = 'idle' | 'running' | 'paused' | 'interrupted' | 'ended' | 'failed';

export interface ControlDeckProps {
  status: WorkspaceStatus;
  phase: RoundPhase;
  roundIndex: number;
  canStart: boolean;
  canStep: boolean;
  canPause: boolean;
  canResume: boolean;
  canInterrupt: boolean;
  canEnd: boolean;
  busy?: boolean;
  /** 逐轮回放摘要（为空时不显示入口） */
  replaySummaries?: ReplayRoundSummary[];
  onStart(): void;
  onStep(): void;
  onPause(): void;
  onResume(): void;
  onInterrupt(): void;
  onEnd(): void;
  onInterject(content: string, visibility: 'public' | 'judge'): void;
}

/** 阶段 → 中文名（10 个阶段全覆盖）。 */
const ROUND_PHASE_LABELS: Record<RoundPhase, string> = {
  IDLE: '空闲',
  SETUP: '准备',
  ROUND_OPEN: '回合开始',
  DECLARING: '申报',
  ADJUDICATING: '裁决',
  PUBLISHING: '发布',
  ROUND_CLOSE: '回合结束',
  ENDED: '已结束',
  INTERRUPTED: '已中断',
  FAILED: '失败',
};

/** 单步按钮文案：随当前阶段变化，说明「这一步会推进到什么」。 */
const STEP_LABELS: Record<RoundPhase, string> = {
  IDLE: '单步：准备',
  SETUP: '单步：开轮',
  ROUND_OPEN: '单步：申报',
  DECLARING: '单步：裁决',
  ADJUDICATING: '单步：发布',
  PUBLISHING: '单步：收尾',
  ROUND_CLOSE: '单步：下一轮',
  ENDED: '单步',
  INTERRUPTED: '单步',
  FAILED: '单步',
};

/** 介入可见性选项。 */
const VISIBILITY_OPTIONS: Array<{ label: string; value: 'public' | 'judge' }> = [
  { label: '公开', value: 'public' },
  { label: '仅法官', value: 'judge' },
];

/** 纯函数：阶段 → 中文名。 */
export function getRoundPhaseLabel(phase: RoundPhase): string {
  return ROUND_PHASE_LABELS[phase] ?? '未知阶段';
}

/** 纯函数：阶段 → 单步按钮文案（10 个阶段均有映射，保证文案随阶段变化）。 */
export function getStepLabel(phase: RoundPhase): string {
  return STEP_LABELS[phase] ?? '单步';
}

/** 已结束 / 失败 / 中断时不再接受介入输入（需先恢复或重新开始）。 */
function isInterjectDisabled(status: WorkspaceStatus): boolean {
  return status === 'interrupted' || status === 'ended' || status === 'failed';
}

/**
 * 控制台：左侧命令按钮组 + 中间阶段指示 + 右侧介入输入框。
 *
 * `running` 时输入框保持可用（对应 spec 9.2「用户介入」：入队并打断当前流），
 * 仅 `interrupted / ended / failed` 时禁用。
 */
export function ControlDeck(props: ControlDeckProps): React.ReactElement {
  const {
    status,
    phase,
    roundIndex,
    canStart,
    canStep,
    canPause,
    canResume,
    canInterrupt,
    canEnd,
    busy,
    replaySummaries,
    onStart,
    onStep,
    onPause,
    onResume,
    onInterrupt,
    onEnd,
    onInterject,
  } = props;

  const [draft, setDraft] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'judge'>('public');
  const [replayOpen, setReplayOpen] = useState(false);

  const replayRounds = replaySummaries ?? [];

  const interjectDisabled = isInterjectDisabled(status);
  const isBusy = busy === true;
  const canSend = !interjectDisabled && draft.trim().length > 0;

  /**
   * [2026-11-09] `busy` 只代表「正在执行一条短命令」，不再代表「正在跑团」。
   *
   * 修复前：开始跑团后 `busy` 会一直为真直到整轮结束，导致暂停 / 介入 / 结束全部灰掉，
   * 用户在整个跑团期间没有任何机会停止（用户实测反馈）。
   * 修复后：跑团进行中（`status === 'running'`）时**暂停 / 介入 / 结束始终可点**，
   * 只有「开始 / 继续 / 单步」在 busy 或已在运行时禁用。
   */
  const stopAllowed = status === 'running' || status === 'paused';

  const handleSend = (): void => {
    const content = draft.trim();
    if (content.length === 0 || interjectDisabled) return;
    onInterject(content, visibility);
    setDraft('');
  };

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        flexWrap: 'wrap',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Button type="primary" size="small" disabled={isBusy || !canStart} onClick={onStart}>
          开始
        </Button>
        {/* [2026-11-09] 停止类按钮不再受 busy 影响：跑团进行中必须随时可停 */}
        <Button size="small" disabled={!canPause} onClick={onPause}>
          暂停
        </Button>
        <Button size="small" disabled={isBusy || !canResume} onClick={onResume}>
          继续
        </Button>
        <Button size="small" disabled={isBusy || !canStep} onClick={onStep}>
          {getStepLabel(phase)}
        </Button>
        <Button size="small" disabled={!canInterrupt} onClick={onInterrupt}>
          介入
        </Button>
        <Button size="small" danger disabled={!canEnd && !stopAllowed} onClick={onEnd}>
          结束
        </Button>
        <Button size="small" disabled={replayRounds.length === 0} onClick={() => setReplayOpen(true)}>
          回放摘要
        </Button>
      </div>

      <div
        style={{
          fontSize: 13,
          color: 'var(--text-secondary, #595959)',
          whiteSpace: 'nowrap',
          paddingLeft: 4,
        }}
      >
        {`第 ${roundIndex} 轮 · ${getRoundPhaseLabel(phase)}`}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginLeft: 'auto',
          flex: '1 1 320px',
          minWidth: 260,
          maxWidth: 560,
        }}
      >
        <Input
          size="small"
          value={draft}
          disabled={interjectDisabled}
          placeholder={interjectDisabled ? '当前状态不可介入' : '输入介入内容，回车发送'}
          onChange={(event) => setDraft(event.target.value)}
          onPressEnter={handleSend}
        />
        <Select
          size="small"
          value={visibility}
          style={{ width: 96, flexShrink: 0 }}
          options={VISIBILITY_OPTIONS}
          disabled={interjectDisabled}
          onChange={(value) => setVisibility(value as 'public' | 'judge')}
        />
        <Button
          type="primary"
          size="small"
          disabled={isBusy || !canSend}
          onClick={handleSend}
          style={{ flexShrink: 0 }}
        >
          发送
        </Button>
      </div>

      <Modal
        title="逐轮回放摘要"
        open={replayOpen}
        onCancel={() => setReplayOpen(false)}
        footer={null}
        width={560}
      >
        {replayRounds.length === 0 ? (
          <Typography.Text type="secondary">暂无轮次数据</Typography.Text>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: 480, overflowY: 'auto' }}>
            {replayRounds.map((round) => (
              <div
                key={round.roundIndex}
                style={{
                  border: '1px solid var(--border-base, rgba(0, 0, 0, 0.06))',
                  borderRadius: 8,
                  padding: '8px 10px',
                }}
              >
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{`第 ${round.roundIndex} 轮`}</div>
                <div style={{ fontSize: 13, color: 'var(--text-primary, #262626)' }}>
                  {round.brief || '（本轮无摘要）'}
                </div>
                {round.rulingSummary ? (
                  <div style={{ fontSize: 12, color: 'var(--text-secondary, #8c8c8c)', marginTop: 4 }}>
                    {`裁决：${round.rulingSummary}`}
                  </div>
                ) : null}
                <div style={{ fontSize: 12, color: 'var(--text-secondary, #8c8c8c)', marginTop: 4 }}>
                  {`关键裁决 ${round.effectCount} 条`}
                  {round.absentRoles.length > 0 ? ` · 缺席：${round.absentRoles.join('、')}` : ''}
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}

export default ControlDeck;
