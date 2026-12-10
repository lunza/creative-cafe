/**
 * 角色自驱（时间轴推进）弹层（Spec: add-character-self-drive）
 *
 * 用户在这里选择「推进多久、分几段」，点确认后由 AI 以角色视角自主叙述这段时间内的行动。
 * 设计取舍（用户已确认）：相对时长、单段/多段自选、纯 AI 自驱（不插入用户消息）。
 */

import React, { useEffect, useState } from 'react';
import { Modal, Radio, Select, Space, Typography, Alert } from 'antd';
import { ClockCircleOutlined } from '@ant-design/icons';
import {
  SELF_DRIVE_HOUR_OPTIONS,
  SELF_DRIVE_MAX_SEGMENTS,
  normalizeSelfDriveHours,
  formatHoursLabel,
  splitSegments,
} from './selfDrivePrompts';

const { Text, Paragraph } = Typography;

interface SelfDriveModalProps {
  open: boolean;
  onCancel: () => void;
  /** 确认推进：hours 总时长，segments 分段数 */
  onConfirm: (options: { hours: number; segments: number; fromStoryTime?: string }) => void;
  /** 当前剧情时间（来自叙事记忆注入，可能为空） */
  currentStoryTime?: string;
  /** 角色名（用于文案） */
  characterName?: string;
  /** 流式中禁用 */
  disabled?: boolean;
}

const CUSTOM_VALUE = -1;

export const SelfDriveModal: React.FC<SelfDriveModalProps> = ({
  open,
  onCancel,
  onConfirm,
  currentStoryTime,
  characterName,
  disabled = false,
}) => {
  const [hours, setHours] = useState<number>(6);
  const [customHours, setCustomHours] = useState<string>('');
  const [segments, setSegments] = useState<number>(1);

  // 每次打开回到默认值，避免上次的自定义时长影响下一次
  useEffect(() => {
    if (open) {
      setHours(6);
      setCustomHours('');
      setSegments(1);
    }
  }, [open]);

  const effectiveHours = hours === CUSTOM_VALUE
    ? normalizeSelfDriveHours(customHours)
    : normalizeSelfDriveHours(hours);
  const segmentHours = splitSegments(effectiveHours, segments);
  const showSegmentPreview = segments > 1;

  const handleOk = () => {
    if (hours === CUSTOM_VALUE && !customHours.trim()) {
      return;
    }
    onConfirm({
      hours: effectiveHours,
      segments,
      ...(currentStoryTime ? { fromStoryTime: currentStoryTime } : {}),
    });
  };

  const customInvalid = hours === CUSTOM_VALUE
    && (!customHours.trim() || !Number.isFinite(Number(customHours)) || Number(customHours) <= 0);

  return (
    <Modal
      title={
        <Space>
          <ClockCircleOutlined />
          <span>角色自驱 · 推进时间</span>
        </Space>
      }
      open={open}
      onCancel={onCancel}
      onOk={handleOk}
      okText="开始推进"
      cancelText="取消"
      okButtonProps={{ disabled: disabled || customInvalid }}
      destroyOnHidden
      width={460}
    >
      <Paragraph type="secondary" style={{ marginBottom: 16 }}>
        系统会推进时间，让 {characterName || '角色'} 自己叙述这段时间里做了什么，
        不需要你先发消息。适合「早上 6 点到 12 点的行动」这类自由发挥。
      </Paragraph>

      <div style={{ marginBottom: 16 }}>
        <Text strong>推进时长</Text>
        <Select
          style={{ width: '100%', marginTop: 6 }}
          value={hours}
          onChange={setHours}
          options={[
            ...SELF_DRIVE_HOUR_OPTIONS.map(o => ({ value: o.hours, label: o.label })),
            { value: CUSTOM_VALUE, label: '自定义时长' },
          ]}
        />
        {hours === CUSTOM_VALUE && (
          <Space style={{ marginTop: 8 }}>
            <Select
              style={{ width: 120 }}
              value={customHours || undefined}
              placeholder="选择或输入"
              onChange={v => setCustomHours(String(v))}
              options={[0.5, 1, 2, 3, 4, 6, 8, 12, 24, 48].map(h => ({
                value: String(h),
                label: formatHoursLabel(h),
              }))}
            />
            <Text type="secondary">小时</Text>
          </Space>
        )}
      </div>

      <div style={{ marginBottom: 16 }}>
        <Text strong>生成方式</Text>
        <Radio.Group
          style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}
          value={segments}
          onChange={e => setSegments(Number(e.target.value))}
        >
          <Radio value={1}>单段生成（一次写完这 {formatHoursLabel(effectiveHours)}）</Radio>
          {Array.from({ length: SELF_DRIVE_MAX_SEGMENTS - 1 }, (_, i) => i + 2).map(n => {
            const each = splitSegments(effectiveHours, n);
            return (
              <Radio key={n} value={n}>
                分 {n} 段（每段约 {formatHoursLabel(each[0])}，逐段推进）
              </Radio>
            );
          })}
        </Radio.Group>
      </div>

      {currentStoryTime && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message={`当前剧情时间：${currentStoryTime}`}
          description="AI 会从这个时间点往后推进；没有记录时会自行交代时间。"
        />
      )}

      {showSegmentPreview && (
        <Alert
          type="warning"
          showIcon
          message={`将连续生成 ${segments} 段，共 ${formatHoursLabel(effectiveHours)}`}
          description={`每段约 ${segmentHours.map(h => formatHoursLabel(h)).join(' / ')}，需要多次请求，耗时更长。`}
        />
      )}
    </Modal>
  );
};

export default SelfDriveModal;
