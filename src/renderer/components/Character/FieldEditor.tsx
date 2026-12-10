import React from 'react';
import { Input, Space, Button, Popconfirm, Tooltip } from 'antd';
import {
  TranslationOutlined,
  EditOutlined,
  LoadingOutlined,
  RobotOutlined,
  StopOutlined,
  CloseOutlined,
  QuestionCircleOutlined
} from '@ant-design/icons';

interface FieldEditorProps {
  label: string;
  field: string;
  value: string;
  onChange: (value: string) => void;
  inputType?: 'input' | 'textarea';
  rows?: number;
  autoSize?: { minRows: number; maxRows: number };
  showGenerate?: boolean;
  /** [2026-12-02] 标题旁的小问号：悬浮展示填写示例 / 标签格式说明（字符串保留换行） */
  hint?: React.ReactNode;
  onTranslate: (field: string) => void;
  onPolish: (field: string) => void;
  onGenerate?: (field: string) => void;
  onRestore: (field: string) => void;
  onCancelAIRequest?: () => void;
  translatingField: string | null;
  polishingField: string | null;
  generatingField: string | null;
}

export const FieldEditor: React.FC<FieldEditorProps> = ({
  label,
  field,
  value,
  onChange,
  inputType = 'input',
  rows = 1,
  autoSize,
  showGenerate = false,
  hint,
  onTranslate,
  onPolish,
  onGenerate,
  onRestore,
  onCancelAIRequest,
  translatingField,
  polishingField,
  generatingField,
}) => {
  const isTranslating = translatingField === field;
  const isPolishing = polishingField === field;
  const isGenerating = generatingField === field;
  const isProcessing = isTranslating || isPolishing || isGenerating;

  const InputComponent = inputType === 'textarea' ? Input.TextArea : Input;

  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
        <label style={{ fontWeight: 600, color: '#1890ff' }}>{label}</label>
        {hint && (
          <Tooltip
            title={typeof hint === 'string'
              ? <div style={{ whiteSpace: 'pre-line', maxWidth: 360, lineHeight: 1.6 }}>{hint}</div>
              : hint}
            placement="topLeft"
          >
            <QuestionCircleOutlined
              style={{ color: '#8c8c8c', fontSize: 12, cursor: 'help' }}
              aria-label={`${label}填写说明`}
            />
          </Tooltip>
        )}
      </div>
      <div style={{ marginBottom: 8 }}>
        <InputComponent
          value={value}
          onChange={(e: any) => onChange(e.target.value)}
          placeholder={`请输入${label}`}
          rows={inputType === 'textarea' ? rows : undefined}
          autoSize={inputType === 'textarea' ? (autoSize || { minRows: rows, maxRows: Math.max(rows * 2, 8) }) : undefined}
        />
      </div>
      <Space>
        {showGenerate && onGenerate && (
          isGenerating ? (
            <Button
              danger
              icon={<StopOutlined />}
              onClick={onCancelAIRequest}
            >
              中断
            </Button>
          ) : (
            <Button
              type="primary"
              icon={<RobotOutlined />}
              onClick={() => onGenerate(field)}
            >
              生成
            </Button>
          )
        )}
        {isTranslating ? (
          <Button
            danger
            icon={<StopOutlined />}
            onClick={onCancelAIRequest}
          >
            中断
          </Button>
        ) : (
          <Button
            type="primary"
            icon={<TranslationOutlined />}
            onClick={() => onTranslate(field)}
          >
            翻译
          </Button>
        )}
        {isPolishing ? (
          <Button
            danger
            icon={<StopOutlined />}
            onClick={onCancelAIRequest}
          >
            中断
          </Button>
        ) : (
          <Button
            type="primary"
            icon={<EditOutlined />}
            onClick={() => onPolish(field)}
          >
            润色
          </Button>
        )}
        <Button
          type="text"
          onClick={() => onRestore(field)}
        >
          还原
        </Button>
      </Space>
    </div>
  );
};
