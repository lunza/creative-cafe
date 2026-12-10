import React, { useEffect, useState, useMemo } from 'react';
import { Input, Button, Alert, Typography, Space, List, Spin, Tag, Empty } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../Common/AppModal';
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  ExclamationCircleOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import type {
  PromptTemplate,
  ValidationResult,
  ValidationIssue,
} from '../../../shared/types/promptTemplate.types';

const { Text, Title } = Typography;

interface PromptSaveDialogProps {
  visible: boolean;
  template: PromptTemplate;
  onCancel: () => void;
  onConfirm: (changeSummary: string) => void;
}

// 【P3 修复 UX-06/O-13】影响说明全覆盖 23 个模块，避免 20 个模块统一显示泛化文案
const IMPACT_DESCRIPTIONS: Record<string, string> = {
  // 角色卡管理
  'character-card.generate': '此修改将影响角色卡所有字段的 AI 生成功能',
  'character-card.translate': '此修改将影响角色卡所有字段的翻译功能',
  'character-card.polish': '此修改将影响角色卡所有字段的 AI 润色功能',
  // 世界书管理
  'world-book.translate': '此修改将影响世界书条目文本翻译功能',
  'world-book.polish-keyword': '此修改将影响世界书关键词润色功能',
  'world-book.polish-comment': '此修改将影响世界书条目注释润色功能',
  'world-book.polish-content': '此修改将影响世界书条目内容润色功能',
  'world-book.audit-content': '此修改将影响世界书条目 AI 审核功能',
  'world-book.generate-keywords': '此修改将影响世界书主/次关键词生成功能',
  'world-book.generate-tags': '此修改将影响世界书条目标签生成功能',
  'world-book.generate-entry-tags': '此修改将影响单个世界书条目的标签生成功能',
  'world-book.sort-entries': '此修改将影响世界书条目 AI 智能排序功能',
  'world-book.generate-entries': '此修改将影响根据主题描述生成完整世界书功能',
  'world-book.generate-from-template': '此修改将影响基于模板参数生成世界书条目功能',
  'world-book.expand-keywords': '此修改将影响关键词同义词/相关词扩写功能',
  'world-book.generate-description': '此修改将影响根据关键词和主题生成条目内容功能',
  'world-book.generate-world-description': '此修改将影响生成整本世界书主题描述功能',
  'world-book.generate-new-entries': '此修改将影响生成新世界书条目功能',
  'world-book.generate-from-characters': '此修改将影响基于角色卡生成配套世界书功能',
  // 创作中心-聊天模式
  'creative-chat.dialogue': '此修改将影响角色扮演对话的核心系统提示词',
  'creative-chat.continuation': '此修改将影响内容续写的核心系统提示词',
  'creative-chat.async-table-instructions': '此修改将影响记忆表格异步整理指令',
  'creative-chat.context-regions': '此修改将影响向量背景/记忆表格/异步指令的区域包装',
};

const PromptSaveDialog: React.FC<PromptSaveDialogProps> = ({
  visible,
  template,
  onCancel,
  onConfirm,
}) => {
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [changeSummary, setChangeSummary] = useState('');

  useEffect(() => {
    if (visible && template) {
      setChangeSummary('');
      setValidation(null);
      runValidation();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, template]);

  const runValidation = async () => {
    setLoading(true);
    setValidation(null);
    try {
      const result = await window.electronAPI.prompt.validate(template);
      if (result.success && result.data) {
        setValidation(result.data as ValidationResult);
      } else {
        setValidation({
          valid: false,
          issues: [
            {
              level: 'error',
              message: result.error || '校验请求失败',
            },
          ],
        });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : '校验时发生错误';
      setValidation({
        valid: false,
        issues: [{ level: 'error', message: msg }],
      });
    } finally {
      setLoading(false);
    }
  };

  const errorIssues = useMemo<ValidationIssue[]>(
    () => validation?.issues.filter((i) => i.level === 'error') ?? [],
    [validation]
  );

  const warningIssues = useMemo<ValidationIssue[]>(
    () => validation?.issues.filter((i) => i.level === 'warning') ?? [],
    [validation]
  );

  const hasErrors = errorIssues.length > 0;
  // 【P1 修复 R-06】error 级问题阻止普通保存，避免破损模板进入生产；
  // warning 不阻止。error 时提供"强制保存"按钮（二次确认）作为逃生口。
  const canConfirm = changeSummary.trim().length >= 1 && !loading && !hasErrors;
  const canForce = changeSummary.trim().length >= 1 && !loading && hasErrors;

  const handleConfirm = () => {
    if (!canConfirm) return;
    onConfirm(changeSummary.trim());
  };

  const handleForceConfirm = () => {
    if (!canForce) return;
    Modal.confirm({
      title: '存在校验错误',
      content: `当前模板有 ${errorIssues.length} 个错误，强制保存可能导致相关功能构建出残缺提示词（缺失变量将被替换为空串）。是否仍要保存？`,
      okText: '强制保存',
      okButtonProps: { danger: true },
      cancelText: '返回修改',
      onOk: () => onConfirm(changeSummary.trim()),
    });
  };

  const impactDescription =
    IMPACT_DESCRIPTIONS[template.moduleId] ||
    '此修改将影响相关功能的所有后续 AI 请求';

  const renderIssue = (issue: ValidationIssue) => (
    <List.Item>
      <Space direction="vertical" size={2} style={{ width: '100%' }}>
        <Space>
          {issue.level === 'error' ? (
            <CloseCircleOutlined style={{ color: '#ff4d4f' }} />
          ) : (
            <ExclamationCircleOutlined style={{ color: '#faad14' }} />
          )}
          <Text>{issue.message}</Text>
          {issue.partId && <Tag>part: {issue.partId}</Tag>}
        </Space>
        {issue.suggestion && (
          <Text type="secondary" style={{ paddingLeft: 22, fontSize: 12 }}>
            建议：{issue.suggestion}
          </Text>
        )}
      </Space>
    </List.Item>
  );

  return (
    <Modal
      title="保存确认"
      open={visible}
      onCancel={onCancel}
      width={600}
      destroyOnClose
      footer={[
        <Button key="cancel" onClick={onCancel}>
          取消
        </Button>,
        <Button
          key="confirm"
          type="primary"
          onClick={handleConfirm}
          disabled={!canConfirm}
        >
          确认保存
        </Button>,
        hasErrors && (
          <Button
            key="force"
            danger
            onClick={handleForceConfirm}
            disabled={!canForce}
          >
            强制保存
          </Button>
        ),
      ]}
    >
      <Spin spinning={loading}>
        {/* Template info */}
        <div style={{ marginBottom: 16 }}>
          <Space direction="vertical" size={4} style={{ width: '100%' }}>
            <div>
              <Text type="secondary">模板名称：</Text>
              <Text strong>{template.name}</Text>
            </div>
            <div>
              <Text type="secondary">模块 ID：</Text>
              <Text>{template.moduleId}</Text>
            </div>
            <div>
              <Text type="secondary">描述：</Text>
              <Text>{template.description}</Text>
            </div>
          </Space>
        </div>

        {/* Impact description */}
        <Alert
          message="影响说明"
          description={impactDescription}
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
        />

        {/* Validation results */}
        <div style={{ marginBottom: 16 }}>
          <Title level={5} style={{ marginBottom: 8 }}>
            校验结果
          </Title>
          {validation ? (
            <>
              {validation.issues.length === 0 ? (
                <Alert
                  message="校验通过"
                  type="success"
                  showIcon
                  icon={<CheckCircleOutlined />}
                  style={{ marginBottom: 8 }}
                />
              ) : (
                <>
                  <div style={{ marginBottom: 8 }}>
                    <Space>
                      {hasErrors && (
                        <Space>
                          <CloseCircleOutlined style={{ color: '#ff4d4f' }} />
                          <Text type="danger">{errorIssues.length} 个错误</Text>
                        </Space>
                      )}
                      {warningIssues.length > 0 && (
                        <Space>
                          <WarningOutlined style={{ color: '#faad14' }} />
                          <Text style={{ color: '#faad14' }}>
                            {warningIssues.length} 个警告
                          </Text>
                        </Space>
                      )}
                    </Space>
                  </div>
                  {hasErrors && (
                    <List
                      size="small"
                      bordered
                      dataSource={errorIssues}
                      renderItem={renderIssue}
                      style={{ marginBottom: 8 }}
                    />
                  )}
                  {warningIssues.length > 0 && (
                    <List
                      size="small"
                      bordered
                      dataSource={warningIssues}
                      renderItem={renderIssue}
                      style={{ marginBottom: 8 }}
                    />
                  )}
                </>
              )}
              <Text type="secondary" style={{ fontSize: 12 }}>
                共 {errorIssues.length} 个错误, {warningIssues.length} 个警告
              </Text>
            </>
          ) : (
            <Empty description="等待校验..." />
          )}
        </div>

        {/* Change summary input */}
        <div>
          <Text style={{ display: 'block', marginBottom: 8 }}>
            变更摘要 <Text type="danger">*</Text>
          </Text>
          <Input.TextArea
            value={changeSummary}
            onChange={(e) => setChangeSummary(e.target.value)}
            placeholder="请输入本次变更的摘要说明（必填）"
            rows={3}
            maxLength={200}
            showCount
          />
        </div>
      </Spin>
    </Modal>
  );
};

export default PromptSaveDialog;
