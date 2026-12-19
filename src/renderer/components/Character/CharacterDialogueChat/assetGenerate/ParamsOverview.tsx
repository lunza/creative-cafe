import React from 'react';
import { Space, Tag } from 'antd';
import type { SDWebuiConfig } from '../../../../types/setting';
import { CONSISTENCY_PRESET_OPTIONS } from './assetGenerateModel';

export interface ParamsOverviewProps {
  useQwen: boolean;
  engineLabel: string;
  sdConfig: SDWebuiConfig;
  selectedSize: { width: number; height: number };
  adetailerAvailable: boolean | null;
  isQwenEngine: boolean;
  consistencyEnabled: boolean;
  consistencyPresetId: string;
  consistencyWeight: number;
  enabledTraitCount: number;
  totalTraitCount: number;
  isNudeSlot: boolean;
  loraCount: number;
  onOpenLoraModal: () => void;
}

/** 参数概览 Tag 组（端点/步数/CFG/采样器/去噪/ADetailer/特征） */
const ParamsOverview: React.FC<ParamsOverviewProps> = ({
  useQwen,
  engineLabel,
  sdConfig,
  selectedSize,
  adetailerAvailable,
  isQwenEngine,
  consistencyEnabled,
  consistencyPresetId,
  consistencyWeight,
  enabledTraitCount,
  totalTraitCount,
  isNudeSlot,
  loraCount,
  onOpenLoraModal,
}) => (
  <div
    style={{
      padding: 12,
      background: 'rgba(99, 102, 241, 0.08)',
      borderRadius: 8,
      border: '1px solid rgba(99, 102, 241, 0.2)',
      fontSize: 12,
      color: 'var(--text-secondary, #94a3b8)',
      marginBottom: 16,
    }}
  >
    <Space size={[16, 4]} wrap>
      {/* [2026-10-23] 引擎标识（NFR-4）：两个出图功能的当前引擎必须一眼可辨 */}
      <Tag color={useQwen ? 'purple' : 'blue'}>引擎：{engineLabel}</Tag>
      <Tag>端点：{sdConfig.endpoint}</Tag>
      {/* [2026-11-14] MiniMax-H3 采样参数在工作流中固定（euler/simple/6 步/CFG 1），
          不能再显示 sdConfig 里的用户值（否则出现「界面写 50 步、ComfyUI 日志 6/6」的误解） */}
      <Tag>步数：{sdConfig.modelType === 'minimax-h3' ? '6（固定）' : sdConfig.steps}</Tag>
      <Tag>CFG：{sdConfig.modelType === 'minimax-h3' ? '1（固定）' : sdConfig.cfgScale}</Tag>
      <Tag>
        采样器：{sdConfig.modelType === 'minimax-h3' ? 'euler / simple（固定）' : sdConfig.sampler || 'DPM++ 2M Karras'}
      </Tag>
      {/* [2026-10-23] 去噪强度只作用于 img2img（SDXL 表情路径）；Qwen 走 txt2img，不展示该参数避免误导 */}
      {!useQwen && <Tag>去噪：{sdConfig.denoisingStrength}</Tag>}
      <Tag color="geekblue">尺寸：{selectedSize.width}×{selectedSize.height}</Tag>
      {/* [2026-10-23] ADetailer 仅 SDXL 路径启用（Qwen 的 txt2img 不经过 ADetailer） */}
      {!useQwen && (
        <Tag
          color={
            !sdConfig.adetailerEnabled
              ? 'default'
              : adetailerAvailable === false
                ? 'orange'
                : 'green'
          }
        >
          ADetailer：{sdConfig.adetailerEnabled ? '开' : '关'}
          {sdConfig.adetailerEnabled && adetailerAvailable === false && '（未检测到）'}
          {sdConfig.adetailerEnabled && adetailerAvailable === true && '（已就绪）'}
          {sdConfig.adetailerEnabled && ` · ${sdConfig.adModel}`}
          {sdConfig.adetailerEnabled && ` · 去噪${sdConfig.adDenoisingStrength}`}
        </Tag>
      )}
      {/* [2026-11-13] 挂载提示是 Qwen 专属（MiniMax 走 ComfyUI 固定节点，无此概念）→ isQwenEngine */}
      {isQwenEngine && (
        <Tag color="purple">挂载：文本编码器 + VAE（Qwen-Image 2.1 必需）</Tag>
      )}
      {/* [2026-10-30] 角色一致性概览（仅 SDXL 路径）- Spec: implement-sdxl-character-consistency-pipeline / Task 5 */}
      {!useQwen && (
        <Tag color={consistencyEnabled ? 'geekblue' : 'default'}>
          {consistencyEnabled
            ? `一致性：${CONSISTENCY_PRESET_OPTIONS.find((o) => o.value === consistencyPresetId)?.label ?? consistencyPresetId} · 权重${consistencyWeight.toFixed(2)}`
            : '一致性：关闭'}
        </Tag>
      )}
      <Tag color="purple">特征：启用 {enabledTraitCount}/{totalTraitCount}</Tag>
      {isNudeSlot && (
        <Tag color="pink">
          裸体模式：已过滤衣物特征
        </Tag>
      )}
      <Tag
        color="cyan"
        style={{ cursor: 'pointer' }}
        onClick={onOpenLoraModal}
      >
        LoRA：{loraCount} 个
      </Tag>
      {sdConfig.model && <Tag>模型：{sdConfig.model}</Tag>}
    </Space>
  </div>
);

export default ParamsOverview;
