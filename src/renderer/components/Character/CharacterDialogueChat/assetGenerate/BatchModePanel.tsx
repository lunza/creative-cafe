import React from 'react';
import { Alert, Button, Progress, Spin, Tooltip } from 'antd';
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  LoadingOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { EMOTION_PRESETS } from '../PromptBuilder';
import ParamsOverview, { type ParamsOverviewProps } from './ParamsOverview';
import type { BatchItem, BatchProgress, BatchStage, BatchSummary, SdStatus } from './assetGenerateModel';

export interface BatchModePanelProps {
  overviewProps: ParamsOverviewProps;
  batchStage: BatchStage;
  batchProgress: BatchProgress | null;
  batchSummary: BatchSummary | null;
  batchItems: BatchItem[];
  stats: { success: number; failed: number; skipped: number };
  /** 自定义情绪数量（manifest?.customEmotions?.length ?? 0） */
  customEmotionsCount: number;
  /** 当前正在生成的情绪标签 */
  currentEmotionLabel: string;
  sdStatus: SdStatus;
  initializing: boolean;
  onClose: () => void;
  onBatchStart: () => void;
  onBatchCancel: () => void;
}

/** 批量模式主体 UI（batch-expression） */
const BatchModePanel: React.FC<BatchModePanelProps> = ({
  batchStage,
  batchProgress,
  batchSummary,
  batchItems,
  stats,
  customEmotionsCount,
  currentEmotionLabel,
  sdStatus,
  initializing,
  onClose,
  onBatchStart,
  onBatchCancel,
  overviewProps,
}) => {
  /**
   * [2026-10-24] 逐张预览网格：批量生成过程中已经出图的表情立即显示，
   * 让用户在等待其余情绪时就能看到结果（不再只在全部结束后才可见）。
   */
  const renderBatchGrid = (compact: boolean) => {
    if (batchItems.length === 0) return null;
    return (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(auto-fill, minmax(${compact ? 72 : 96}px, 1fr))`,
          gap: 8,
          maxHeight: compact ? 190 : 260,
          overflowY: 'auto',
          padding: 4,
        }}
      >
        {batchItems.map((item) => (
          <div
            key={item.key}
            style={{
              position: 'relative',
              aspectRatio: '1 / 1',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 8,
              overflow: 'hidden',
              background: 'var(--bg-tertiary, #1e293b)',
              border: `1px solid ${
                item.status === 'success'
                  ? 'rgba(52, 211, 153, 0.5)'
                  : item.status === 'failed'
                    ? 'rgba(248, 113, 113, 0.5)'
                    : item.status === 'generating'
                      ? 'rgba(99, 102, 241, 0.7)'
                      : 'var(--border-color, #334155)'
              }`,
            }}
          >
            {item.image ? (
              <img
                src={item.image}
                alt={item.label}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            ) : item.status === 'generating' ? (
              <Spin indicator={<LoadingOutlined spin />} />
            ) : item.status === 'failed' ? (
              <Tooltip title={item.error || '生成失败'}>
                <CloseCircleOutlined style={{ color: '#f87171', fontSize: 18 }} />
              </Tooltip>
            ) : (
              <span
                style={{
                  fontSize: 11,
                  color: 'var(--text-tertiary, #64748b)',
                  textAlign: 'center',
                  padding: '0 4px',
                }}
              >
                {item.label}
              </span>
            )}
            {item.image && (
              <div
                style={{
                  position: 'absolute',
                  bottom: 0,
                  left: 0,
                  right: 0,
                  padding: '1px 0',
                  fontSize: 10,
                  color: '#fff',
                  textAlign: 'center',
                  background: 'rgba(0, 0, 0, 0.55)',
                }}
              >
                {item.label}
              </div>
            )}
          </div>
        ))}
      </div>
    );
  };

  // 生成完成（或取消）后的汇总
  if (batchStage === 'complete' || batchStage === 'cancelled') {
    const totalEmotions = EMOTION_PRESETS.length + customEmotionsCount;
    const summary = batchSummary || {
      total: totalEmotions,
      success: stats.success,
      failed: stats.failed,
      cancelled:
        batchStage === 'cancelled'
          ? totalEmotions - stats.success - stats.failed
          : 0,
    };
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
          padding: '24px 12px',
          alignItems: 'center',
        }}
      >
        <CheckCircleOutlined
          style={{ fontSize: 48, color: 'var(--color-primary, #6366f1)' }}
        />
        <div
          style={{
            color: 'var(--text-primary, #e2e8f0)',
            fontSize: 16,
            fontWeight: 500,
          }}
        >
          {batchStage === 'cancelled' ? '生成已取消' : '生成完成'}
        </div>
        <div
          style={{
            color: 'var(--text-secondary, #94a3b8)',
            fontSize: 13,
          }}
        >
          成功 <strong style={{ color: '#34d399' }}>{summary.success}</strong>{' '}
          张 ｜ 失败 <strong style={{ color: '#f87171' }}>{summary.failed}</strong>{' '}
          张
          {summary.cancelled > 0 && (
            <>
              {' '}
              ｜ 跳过{' '}
              <strong style={{ color: '#fbbf24' }}>{summary.cancelled}</strong>{' '}
              张
            </>
          )}
          ｜ 共 {summary.total} 个
        </div>
        {renderBatchGrid(false)}
        <Button type="primary" onClick={onClose}>
          关闭
        </Button>
      </div>
    );
  }

  // 生成中
  if (batchStage === 'generating') {
    const percent = batchProgress
      ? Math.round((batchProgress.current / batchProgress.total) * 100)
      : 0;
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
          padding: '12px 0',
        }}
      >
        <Progress
          percent={percent}
          status="active"
          strokeColor={{ from: '#6366f1', to: '#8b5cf6' }}
        />

        <div
          style={{
            textAlign: 'center',
            color: 'var(--text-primary, #e2e8f0)',
            fontSize: 13,
          }}
        >
          {batchProgress
            ? `正在生成：${currentEmotionLabel}（${batchProgress.current}/${batchProgress.total}）`
            : '准备中...'}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            gap: 16,
            color: 'var(--text-secondary, #94a3b8)',
            fontSize: 12,
          }}
        >
          <span>
            成功：<strong style={{ color: '#34d399' }}>{stats.success}</strong>
          </span>
          <span>
            失败：<strong style={{ color: '#f87171' }}>{stats.failed}</strong>
          </span>
          <span>
            跳过：<strong style={{ color: '#fbbf24' }}>{stats.skipped}</strong>
          </span>
        </div>

        {/* [2026-10-24] 已生成的表情即时可见，边生成边展示 */}
        {renderBatchGrid(true)}

        <div style={{ textAlign: 'center' }}>
          <Button danger onClick={onBatchCancel} icon={<CloseCircleOutlined />}>
            取消生成
          </Button>
        </div>
      </div>
    );
  }

  // 待开始
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        padding: '12px 0',
      }}
    >
      <Alert
        type="info"
        showIcon
        message="全选生成：全部预置情绪 + 自定义情绪"
        description={
          <div style={{ fontSize: 12 }}>
            与该角色「单个表情」生成使用完全相同的管线（AI 分析参考图与角色设定 → 融合提示词 →
            {overviewProps.useQwen ? ` ${overviewProps.engineLabel} 出图` : ' img2img 出图'}），逐张生成并立即保存到角色卡表情目录。
            <br />
            生成过程中，已完成的表情会实时显示在下方缩略图里，无需等全部结束。
          </div>
        }
      />

      <ParamsOverview {...overviewProps} />

      <div style={{ textAlign: 'center' }}>
        <Button
          type="primary"
          size="large"
          icon={<ThunderboltOutlined />}
          onClick={onBatchStart}
          disabled={sdStatus !== 'available'}
          loading={initializing}
          style={{
            background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
            borderColor: 'transparent',
          }}
        >
          开始生成
        </Button>
      </div>
    </div>
  );
};

export default BatchModePanel;
