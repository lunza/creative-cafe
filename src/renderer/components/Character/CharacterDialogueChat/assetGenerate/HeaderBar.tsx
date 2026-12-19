import React from 'react';
import { Tag, Tooltip } from 'antd';
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  LoadingOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import type { SDWebuiConfig } from '../../../../types/setting';
import { MODE_TITLE_MAP, type AssetGenerateModalProps, type SdStatus } from './assetGenerateModel';

export interface HeaderBarProps {
  characterName: string;
  mode: AssetGenerateModalProps['mode'];
  useQwen: boolean;
  isQwenEngine: boolean;
  engineLabel: string;
  sdConfig: SDWebuiConfig;
  targetSlot?: AssetGenerateModalProps['targetSlot'];
  sdStatus: SdStatus;
  sdError: string | null;
}

/** SD 状态指示器 + 顶部信息栏：角色名 + SD 状态 */
const HeaderBar: React.FC<HeaderBarProps> = ({
  characterName,
  mode,
  useQwen,
  isQwenEngine,
  engineLabel,
  sdConfig,
  targetSlot,
  sdStatus,
  sdError,
}) => {
  let color: string = 'default';
  let text: string = '';
  let icon: React.ReactNode = null;

  switch (sdStatus) {
    case 'available':
      color = 'success';
      text = 'SD WebUI 已连接';
      icon = <CheckCircleOutlined />;
      break;
    case 'unavailable':
      color = 'error';
      text = 'SD WebUI 未连接';
      icon = <CloseCircleOutlined />;
      break;
    case 'checking':
      color = 'processing';
      text = '正在检测连接...';
      icon = <LoadingOutlined />;
      break;
    default:
      color = 'default';
      text = '未检测';
      icon = <SettingOutlined />;
  }

  const statusIndicator = (
    <Tag color={color} icon={icon} style={{ margin: 0 }}>
      {text}
      {sdStatus === 'available' && sdConfig.model && (
        <span style={{ marginLeft: 6, opacity: 0.7 }}>
          | {sdConfig.model}
        </span>
      )}
    </Tag>
  );

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        marginBottom: 16,
        padding: 12,
        background: 'var(--chat-bubble-assistant-bg, rgba(30, 30, 46, 0.5))',
        borderRadius: 8,
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            color: 'var(--text-primary, #e2e8f0)',
            fontSize: 13,
            fontWeight: 500,
          }}
        >
          {characterName}
          <span style={{ marginLeft: 8, opacity: 0.6 }}>
            · {MODE_TITLE_MAP[mode]}
          </span>
        </div>
        <div
          style={{
            color: 'var(--text-secondary, #94a3b8)',
            fontSize: 11,
            marginTop: 2,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {/* [2026-10-23] 引擎切换（NFR-4）：两种引擎的提示词来源完全不同，头部文案必须跟着切换，
              否则 Qwen 用户会看到「模板: {camera}, {traits}…」这类标签模板提示而误以为仍在用标签 */}
          {useQwen ? (
            <span>
              {engineLabel} · 自然语言控制：自动组织「画面意图 + 角色外貌 + 构图背景」的完整描述，
              可在下方「画面描述」中自由修改
              {/* [2026-10-23] LoRA 与提示词范式无关：Forge 通过 prompt 里的 <lora:名:权重>
                  标签加载，SDXL 与 Qwen21 共用同一解析器（实测：不存在的 LoRA 零像素差，
                  真实 LoRA 差异随权重单调增大）。这里显式告知，避免用户以为 Qwen 不能用 LoRA。 */}
              {/* [2026-11-13] LoRA 由 Forge 的 prompt 标签解析，属 Qwen/SDXL 通道专属；
                  MiniMax-H3 走 ComfyUI 固定工作流、不解析 <lora:> 标签，此提示对 MiniMax 隐藏 */}
              {isQwenEngine && (
              <span style={{ color: '#7dd3fc' }}>
                {' '}· LoRA 同样生效（由 prompt 标签驱动，与 SDXL 一致）
              </span>
              )}
            </span>
          ) : mode === 'batch-expression' || mode === 'single-expression'
            ? sdConfig.positivePromptTemplate
              ? '提示词模板: ' +
                sdConfig.positivePromptTemplate.slice(0, 60) +
                (sdConfig.positivePromptTemplate.length > 60 ? '...' : '')
              : '（使用默认提示词模板）'
            : mode === 'illustration'
            ? '立绘模板: {camera}, {traits}, ... （{camera} 默认 full body）'
            : mode === 'general'
            ? '一般图像模板: {traits}, {camera}, ...'
            : `三视图模板: ${targetSlot || 'front'} view, full body, solo, {traits}, white background`}
        </div>
      </div>

      <Tooltip
        title={
          sdStatus === 'unavailable' && sdError
            ? `错误：${sdError}`
            : sdStatus === 'available'
            ? `端点：${sdConfig.endpoint}`
            : ''
        }
      >
        {statusIndicator}
      </Tooltip>
    </div>
  );
};

export default HeaderBar;
