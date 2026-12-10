import React from 'react';
import { Button, Tooltip } from 'antd';
import {
  CaretRightOutlined,
  PauseOutlined,
  StepForwardOutlined,
  StopOutlined,
} from '@ant-design/icons';
import type { GroupChatSession } from '../../../../../shared/types/groupChat.types';

/**
 * 调度控制栏：开始 / 暂停 / 继续 / 单步 / 停止。
 * Spec: add-group-chat-mode / Task 4.3
 */

export interface GroupChatControlBarProps {
  status: GroupChatSession['runtime']['status'];
  activeSpeakerId?: string;
  castNames: Record<string, string>;
  busy: boolean;
  /** 跑团模式下「单步」= 推进一个阶段 */
  trpgEnabled?: boolean;
  onStart: () => void;
  onPause: () => void;
  onStep: () => void;
  onStop: () => void;
}

export const GroupChatControlBar: React.FC<GroupChatControlBarProps> = ({
  status,
  activeSpeakerId,
  castNames,
  busy,
  trpgEnabled,
  onStart,
  onPause,
  onStep,
  onStop,
}) => {
  const running = status === 'running';
  return (
    <div className="gc-control-bar">
      <div className="gc-control-status">
        {activeSpeakerId ? (
          <span>
            正在生成：<b>{castNames[activeSpeakerId] || activeSpeakerId}</b>
          </span>
        ) : (
          <span>当前没有在途生成</span>
        )}
        {busy && (
          <Tooltip title="同一会话同时只允许一个请求，避免多角色串话">
            <span className="gc-control-busy">单轮串行</span>
          </Tooltip>
        )}
      </div>

      <div className="gc-control-actions">
        {running ? (
          <Button icon={<PauseOutlined />} onClick={onPause}>
            暂停
          </Button>
        ) : (
          <Button type="primary" icon={<CaretRightOutlined />} onClick={onStart} disabled={busy}>
            {status === 'paused' ? '继续' : status === 'error' ? '重试' : '开始'}
          </Button>
        )}
        <Button
          icon={<StepForwardOutlined />}
          onClick={onStep}
          disabled={busy}
          title={trpgEnabled ? '推进一个阶段（申报 / 裁决 / 发布）' : undefined}
        >
          {trpgEnabled ? '单步（推进一个阶段）' : '单步'}
        </Button>
        <Button danger icon={<StopOutlined />} onClick={onStop} disabled={!running && !busy}>
          停止
        </Button>
      </div>
    </div>
  );
};
