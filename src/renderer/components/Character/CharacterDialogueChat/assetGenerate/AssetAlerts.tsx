import React from 'react';
import { Alert, Switch } from 'antd';
import type { AssetGenerateModalProps, SdStatus } from './assetGenerateModel';

export interface SdUnavailableAlertProps {
  sdStatus: SdStatus;
  endpoint: string;
  sdError: string | null;
}

/** SD 不可用警告 */
export const SdUnavailableAlert: React.FC<SdUnavailableAlertProps> = ({ sdStatus, endpoint, sdError }) => {
  if (sdStatus !== 'unavailable') return null;
  return (
    <Alert
      type="error"
      showIcon
      style={{ marginBottom: 16 }}
      message="无法连接 SD WebUI"
      description={
        <div style={{ fontSize: 12 }}>
          <p style={{ margin: '4px 0' }}>
            请先启动 Stable Diffusion WebUI（推荐 Forge Neo），并以{' '}
            <code
              style={{
                background: 'rgba(255,255,255,0.1)',
                padding: '2px 6px',
                borderRadius: 4,
              }}
            >
              --api
            </code>{' '}
            参数开启 API。
          </p>
          <p style={{ margin: '4px 0' }}>
            默认端点：
            <code
              style={{
                background: 'rgba(255,255,255,0.1)',
                padding: '2px 6px',
                borderRadius: 4,
              }}
            >
              {endpoint}
            </code>
          </p>
          {sdError && (
            <p
              style={{
                margin: '4px 0',
                color: '#fca5a5',
                whiteSpace: 'pre-line',
              }}
            >
              详细错误：{sdError}
            </p>
          )}
          <p style={{ margin: '4px 0' }}>
            可在「设置 → Stable Diffusion」中修改端点 URL 与生成参数。
          </p>
        </div>
      }
    />
  );
};

export interface AdetailerWarningProps {
  useQwen: boolean;
  sdStatus: SdStatus;
  adetailerEnabled: boolean;
  adetailerAvailable: boolean | null;
}

/** ADetailer 未安装警告 */
export const AdetailerWarning: React.FC<AdetailerWarningProps> = ({
  useQwen,
  sdStatus,
  adetailerEnabled,
  adetailerAvailable,
}) => {
  // [2026-10-23] Qwen-Image 2.1 走 txt2img，不经过 ADetailer，警告与该引擎无关（AC-10「无标签式残留」）
  if (useQwen) return null;
  if (sdStatus !== 'available') return null;
  if (!adetailerEnabled) return null;
  if (adetailerAvailable !== false) return null;
  return (
    <Alert
      type="warning"
      showIcon
      style={{ marginBottom: 16 }}
      message="ADetailer 扩展未检测到"
      description={
        <div style={{ fontSize: 12 }}>
          <p style={{ margin: '4px 0' }}>
            已开启 ADetailer 面部修复，但 SD WebUI 中未检测到 ADetailer 扩展。
            生成将正常进行，但不会进行面部二次修复，角色一致性可能降低。
          </p>
          <p style={{ margin: '4px 0' }}>
            安装方法：在 SD WebUI 的 Extensions → Install from URL 中输入
            <code
              style={{
                background: 'rgba(255,255,255,0.1)',
                padding: '2px 6px',
                borderRadius: 4,
                margin: '0 4px',
              }}
            >
              https://github.com/Bing-su/adetailer
            </code>
            然后重启 SD WebUI。或在设置中关闭 ADetailer 开关以隐藏此警告。
          </p>
        </div>
      }
    />
  );
};

export interface IllustrationNudePanelProps {
  useQwen: boolean;
  mode: AssetGenerateModalProps['mode'];
  illustrationNude: boolean;
  onChange: (checked: boolean) => void;
}

/**
 * [2026-10-23] 立绘裸体开关面板（仅 illustration 模式渲染）。
 *
 * 背景：用户实测立绘「下体没有生成」，而期望是裸露的角色设定图。
 * 三视图有 `-nude` 槽位表达裸露，立绘没有对应概念，故新增此显式开关。
 * 与三视图 nude 变体复用同一套提示词措辞（qwenPromptBuilder 的 NUDE_BODY_STATE）。
 *
 * 仅 Qwen 引擎渲染：SDXL 的裸露由 Danbooru 标签表达（见 assetPromptTemplates 的
 * NUDE_FIXED_TAGS），本开关不参与 SDXL 路径，避免污染标签逻辑。
 */
export const IllustrationNudePanel: React.FC<IllustrationNudePanelProps> = ({
  useQwen,
  mode,
  illustrationNude,
  onChange,
}) => {
  if (!useQwen) return null;
  if (mode !== 'illustration') return null;

  return (
    <div
      style={{
        border: '1px solid rgba(255, 105, 180, 0.35)',
        borderRadius: 8,
        padding: '10px 12px',
        background: 'rgba(255, 105, 180, 0.06)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 13 }}>裸体立绘</div>
          <div style={{ fontSize: 11, opacity: 0.65, marginTop: 2 }}>
            开启后提示词会声明角色未穿衣物、身体结构完整呈现，并自动过滤上装/下装/内衣特征
          </div>
        </div>
        <Switch
          size="small"
          checked={illustrationNude}
          onChange={(v) => onChange(v)}
        />
      </div>
      {illustrationNude && (
        <div style={{ fontSize: 11, color: '#ff85c0', marginTop: 6 }}>
          已开启：本次生成不会携带衣物特征（配饰保留）
        </div>
      )}
    </div>
  );
};
