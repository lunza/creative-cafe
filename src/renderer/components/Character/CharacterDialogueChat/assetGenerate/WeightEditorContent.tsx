import React, { useState, useEffect, useCallback } from 'react';
import { Button, InputNumber, Slider } from 'antd';

/**
 * 权重编辑器 Popover 内容（Spec: add-sdxl-prompt-weight-support / Task 7.2）。
 *
 * 受控组件：接收当前 weight + onChange/onReset 回调，内部维护 InputNumber/Slider 同步状态。
 * - InputNumber 与 Slider 双向同步（改变一个更新另一个，范围 0.1-10.0，步长 0.1）
 * - 「重置为 1.0」按钮调用 onReset（清空 weight 字段，等价于 1.0）
 * - 快捷预设按钮（0.5 / 0.8 / 1.0 / 1.3 / 1.5）快速选择
 *
 * 与 AssetManagerModal 中的权重编辑器结构一致（Task 8 复用模式，复制实现避免跨文件重构）。
 *
 * 【关键差异】AssetGenerateModal 的工作副本模式：onChange/onReset 由外层传入
 * handleUpdateTraitWeight，后者更新 editedTraits 本地 state（不直接调 store action），
 * 编辑在用户点击「应用/生成」前不会落盘。
 *
 * UI 风格：暗色主题 + inline styles（与外层 Modal 一致）。
 * Popover 内容由 antd 注入 document.body，背景使用 antd 默认浮层（已适配暗色主题）。
 */
const WeightEditorContent: React.FC<{
  weight: number | undefined;
  onChange: (weight: number) => void;
  onReset: () => void;
}> = ({ weight, onChange, onReset }) => {
  // 初始值：weight 为 undefined 时回退到 1.0（UI 显示用，不写回 editedTraits）
  const initialValue = weight ?? 1.0;
  const [localValue, setLocalValue] = useState<number>(initialValue);

  // 同步外部 weight 变化（如用户重置后 editedTraits 更新触发 props 变化）
  useEffect(() => {
    setLocalValue(weight ?? 1.0);
  }, [weight]);

  // InputNumber / Slider / 预设按钮共用：更新本地 + 通知外层 handleUpdateTraitWeight
  const handleChange = useCallback(
    (val: number | null) => {
      if (val === null || Number.isNaN(val)) return;
      setLocalValue(val);
      onChange(val);
    },
    [onChange],
  );

  return (
    <div style={{ width: 220, padding: 4 }}>
      {/* InputNumber + Slider 同一行 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <InputNumber
          size="small"
          min={0.1}
          max={10}
          step={0.1}
          precision={1}
          value={localValue}
          onChange={handleChange}
          style={{ width: 80 }}
        />
        <Slider
          min={0.1}
          max={10}
          step={0.1}
          value={localValue}
          onChange={handleChange}
          style={{ flex: 1, margin: 0 }}
        />
      </div>
      {/* 快捷预设按钮 */}
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
        {[0.5, 0.8, 1.0, 1.3, 1.5].map((preset) => (
          <Button
            key={preset}
            size="small"
            onClick={() => handleChange(preset)}
            style={{ fontSize: 11, padding: '0 6px' }}
          >
            ×{preset.toFixed(1)}
          </Button>
        ))}
      </div>
      {/* 重置按钮：清空 weight 字段（等价于 1.0） */}
      <Button size="small" block onClick={onReset} style={{ fontSize: 11 }}>
        重置为 1.0
      </Button>
    </div>
  );
};

export default WeightEditorContent;
