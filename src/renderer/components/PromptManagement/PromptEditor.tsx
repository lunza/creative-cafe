import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Input, Tag, Tooltip, Typography, Divider, Button, message, Card, Row, Col, Space, Switch } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../Common/AppModal';
import { LockOutlined, EditOutlined, ThunderboltOutlined, PlusOutlined } from '@ant-design/icons';
import type {
  PromptTemplate,
  PromptPart,
  PromptVariable,
  PromptPolishResult,
} from '../../../shared/types/promptTemplate.types';
import { findModuleDescription } from './PromptManagement';

const { TextArea } = Input;
const { Title, Text } = Typography;

interface PromptEditorProps {
  template: PromptTemplate;
  onPartsChange: (parts: PromptPart[]) => void; // Called when editable parts change
  onVariablesChange: (variables: PromptVariable[]) => void; // 【FP-04】变量定义变更
  isDirty: boolean; // Whether there are unsaved changes
}

// 渲染带高亮占位符的文本，{{variable_name}} 以橘色显示并附带变量说明 Tooltip
const renderHighlightedText = (text: string, variables: PromptVariable[]) => {
  const segments = text.split(/(\{\{[^}]+\}\})/g);
  return segments.map((segment, i) => {
    if (segment.match(/^\{\{[^}]+\}\}$/)) {
      const varName = segment.slice(2, -2);
      const varDef = variables.find((v) => v.name === varName);
      return (
        <Tooltip
          key={i}
          title={varDef ? `${varDef.description} (来源: ${varDef.source})` : '未知变量'}
        >
          <span style={{ color: '#fa8c16', fontWeight: 500, cursor: 'help' }}>
            {segment}
          </span>
        </Tooltip>
      );
    }
    return <span key={i}>{segment}</span>;
  });
};

const PromptEditor: React.FC<PromptEditorProps> = ({
  template,
  onPartsChange,
  onVariablesChange,
  isDirty,
}) => {
  const [parts, setParts] = useState<PromptPart[]>(template.parts);
  // 【FP-04】本地变量定义状态（与 parts 同款：编辑期本地为真相源，变更时通知父级）
  const [variables, setVariables] = useState<PromptVariable[]>(template.variables);
  const [optimizingPartId, setOptimizingPartId] = useState<string | null>(null);
  const [compareModal, setCompareModal] = useState<{
    visible: boolean;
    partId: string;
    originalContent: string;
    polishResult: PromptPolishResult | null;
  }>({ visible: false, partId: '', originalContent: '', polishResult: null });
  // 通过 template.id + updatedAt 判断模板是否真正变更（切换模块或保存后刷新）
  const syncKeyRef = useRef<string>(
    `${template.id}-${template.metadata.updatedAt}`
  );

  useEffect(() => {
    const newKey = `${template.id}-${template.metadata.updatedAt}`;
    if (newKey !== syncKeyRef.current) {
      syncKeyRef.current = newKey;
      setParts(template.parts);
      setVariables(template.variables);
    }
  }, [template]);

  const sortedParts = useMemo(
    () => [...parts].sort((a, b) => a.order - b.order),
    [parts]
  );

  // 【FP-04】双向校验：分区中使用但未定义变量的占位符（保存校验会报 error）
  const undefinedPlaceholders = useMemo(() => {
    const defined = new Set(variables.map((v) => v.name));
    const found = new Set<string>();
    for (const p of parts) {
      const re = /\{\{(\w+)\}\}/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(p.content)) !== null) {
        if (!defined.has(m[1])) found.add(m[1]);
      }
    }
    return Array.from(found);
  }, [parts, variables]);

  // 本地暂存：编辑可编辑部分时更新本地状态并通知父组件
  const handlePartChange = (partId: string, content: string) => {
    const updatedParts = parts.map((p) =>
      p.id === partId ? { ...p, content } : p
    );
    setParts(updatedParts);
    onPartsChange(updatedParts);
  };

  // 【FP-04】修改单个变量字段；改名时同步更新所有分区内的占位符与引用
  const handleVariableFieldChange = (
    name: string,
    field: keyof PromptVariable,
    value: string | boolean
  ) => {
    if (field === 'name') {
      const newName = (value as string).trim();
      if (!newName || newName === name) return;
      if (variables.some((v) => v.name === newName)) {
        message.error(`变量名 ${newName} 已存在`);
        return;
      }
      const updatedVars = variables.map((v) =>
        v.name === name ? { ...v, name: newName } : v
      );
      setVariables(updatedVars);
      onVariablesChange(updatedVars);
      // 同步更新所有分区的占位符 {{old}}→{{new}} 与 variables 引用
      const updatedParts = parts.map((p) => ({
        ...p,
        content: p.content.split(`{{${name}}}`).join(`{{${newName}}}`),
        variables: p.variables.map((vn) => (vn === name ? newName : vn)),
      }));
      setParts(updatedParts);
      onPartsChange(updatedParts);
      return;
    }
    const updatedVars = variables.map((v) =>
      v.name === name ? { ...v, [field]: value } : v
    );
    setVariables(updatedVars);
    onVariablesChange(updatedVars);
  };

  // 【FP-04】新增变量（解锁 UX-05 死循环：分区里写了 {{var}} 却注册不了）
  const handleAddVariable = () => {
    let n = 1;
    let newName = `new_variable_${n}`;
    while (variables.some((v) => v.name === newName)) {
      n++;
      newName = `new_variable_${n}`;
    }
    const newVar: PromptVariable = {
      name: newName,
      description: '',
      source: '手动定义',
      required: false,
      defaultValue: '',
    };
    const updatedVars = [...variables, newVar];
    setVariables(updatedVars);
    onVariablesChange(updatedVars);
  };

  // 【FP-04】删除变量；被分区引用时二次确认
  const handleRemoveVariable = (name: string) => {
    const doRemove = () => {
      const updatedVars = variables.filter((v) => v.name !== name);
      setVariables(updatedVars);
      onVariablesChange(updatedVars);
    };
    const usedCount = parts.filter((p) => p.variables.includes(name)).length;
    if (usedCount > 0) {
      Modal.confirm({
        title: '删除变量',
        content: `变量 ${name} 正被 ${usedCount} 个分区引用，删除后这些分区中的占位符将变为"未定义变量"（保存校验会报错）。是否删除？`,
        okText: '删除',
        okButtonProps: { danger: true },
        cancelText: '取消',
        onOk: doRemove,
      });
    } else {
      doRemove();
    }
  };

  const handleOptimize = async (partId: string, content: string) => {
    if (!content.trim()) {
      message.warning('内容为空，无需优化');
      return;
    }
    setOptimizingPartId(partId);
    try {
      const result = await window.electronAPI.prompt.optimize({
        content,
        framework: template.framework,
        moduleId: template.moduleId,
        taskDescription: findModuleDescription(template.moduleId),
      });
      if (result.success && result.data) {
        setCompareModal({
          visible: true,
          partId,
          originalContent: content,
          polishResult: result.data as PromptPolishResult,
        });
      } else {
        message.error(result.error || 'AI 优化失败');
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'AI 优化请求失败');
    } finally {
      setOptimizingPartId(null);
    }
  };

  const handleAcceptOptimize = () => {
    if (compareModal.polishResult) {
      const accept = () => {
        handlePartChange(compareModal.partId, compareModal.polishResult!.polishedContent);
        setCompareModal({ visible: false, partId: '', originalContent: '', polishResult: null });
      };
      // 【P3 修复 R-12/O-15】长度护栏：润色后超原文 2 倍时警示（token 成本可能大幅上升），需二次确认
      const originalLen = (compareModal.originalContent || '').length;
      const polishedLen = (compareModal.polishResult.polishedContent || '').length;
      if (originalLen > 0 && polishedLen > originalLen * 2) {
        Modal.confirm({
          title: '润色后内容明显变长',
          content: `润色后约 ${polishedLen} 字，是原文（${originalLen} 字）的 ${(polishedLen / originalLen).toFixed(1)} 倍，token 成本可能大幅上升。是否仍要接受？`,
          okText: '仍要接受',
          okButtonProps: { danger: true },
          cancelText: '返回',
          onOk: accept,
        });
      } else {
        accept();
      }
      return;
    }
    setCompareModal({ visible: false, partId: '', originalContent: '', polishResult: null });
  };

  const handleRejectOptimize = () => {
    setCompareModal({ visible: false, partId: '', originalContent: '', polishResult: null });
  };

  return (
    <div className="prompt-editor" style={{ padding: '4px 0' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 8,
        }}
      >
        <Title level={5} style={{ margin: 0 }}>
          分区编辑器
        </Title>
        {isDirty && <Tag color="orange">未保存</Tag>}
      </div>
      <Text
        type="secondary"
        style={{ display: 'block', marginBottom: 12, fontSize: 13 }}
      >
        固定部分为系统结构（只读），可编辑部分可自由修改。橘色文字为变量占位符，悬停可查看详情。
      </Text>
      <Divider style={{ margin: '0 0 16px 0' }} />

      {sortedParts.map((part) => (
        <div key={part.id} style={{ marginBottom: 20 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginBottom: 8,
              flexWrap: 'wrap',
            }}
          >
            {part.type === 'fixed' ? (
              <LockOutlined style={{ color: 'var(--text-secondary)' }} />
            ) : (
              <EditOutlined style={{ color: 'var(--color-primary)' }} />
            )}
            <Text strong>{part.label}</Text>
            <Tag color={part.type === 'fixed' ? 'default' : 'blue'}>
              {part.type === 'fixed' ? '固定部分' : '可编辑部分'}
            </Tag>
            <Tag color={part.role === 'system' ? 'purple' : 'cyan'}>
              {part.role}
            </Tag>
            {part.type !== 'fixed' && (
              <Button
                size="small"
                icon={<ThunderboltOutlined />}
                loading={optimizingPartId === part.id}
                onClick={() => handleOptimize(part.id, part.content)}
                style={{ marginLeft: 'auto' }}
              >
                AI 润色
              </Button>
            )}
          </div>

          {part.type === 'fixed' ? (
            <div
              style={{
                padding: 12,
                backgroundColor: 'var(--bg-disabled, #f5f5f5)',
                borderRadius: 6,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                color: 'var(--text-secondary)',
                fontSize: 13,
                lineHeight: 1.6,
                border: '1px solid var(--border-divider, #e8e8e8)',
              }}
            >
              {renderHighlightedText(part.content, template.variables)}
            </div>
          ) : (
            <div>
              <TextArea
                value={part.content}
                onChange={(e) => handlePartChange(part.id, e.target.value)}
                autoSize={{ minRows: 3, maxRows: 20 }}
                style={{ marginBottom: 8 }}
              />
              <div
                style={{
                  padding: 12,
                  backgroundColor: 'var(--bg-hover, #fafafa)',
                  borderRadius: 6,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  fontSize: 13,
                  lineHeight: 1.6,
                  border: '1px dashed var(--border-divider, #d9d9d9)',
                }}
              >
                <Text
                  type="secondary"
                  style={{ fontSize: 12, display: 'block', marginBottom: 4 }}
                >
                  占位符预览：
                </Text>
                {renderHighlightedText(part.content, template.variables)}
              </div>
            </div>
          )}
        </div>
      ))}

      {/* 【FP-04】变量定义编辑面板：增删改变量 + 占位符双向校验联动 */}
      <Divider style={{ margin: '24px 0 12px' }}>
        变量定义（{variables.length}）
      </Divider>
      <Text type="secondary" style={{ display: 'block', marginBottom: 12, fontSize: 13 }}>
        在分区中写入 <code>{'{{变量名}}'}</code> 后可在此注册变量（说明 / 默认值 / 必填 / 来源）。
        重命名变量会同步更新所有分区内的占位符。
      </Text>
      {undefinedPlaceholders.length > 0 && (
        <div
          style={{
            marginBottom: 12,
            padding: '8px 12px',
            background: 'var(--color-warning-light, #fff7e6)',
            border: '1px solid var(--color-warning, #ffd591)',
            borderRadius: 6,
          }}
        >
          <Text style={{ color: 'var(--color-warning, #fa8c16)' }}>
            以下占位符在分区中使用但未定义变量（保存校验会报错）：
          </Text>
          <div style={{ marginTop: 4 }}>
            {undefinedPlaceholders.map((p) => (
              <Tag key={p} color="warning" style={{ marginBottom: 4 }}>
                {`{{${p}}}`}
              </Tag>
            ))}
          </div>
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {variables.map((v) => {
          const usedBy = parts
            .filter((p) => p.variables.includes(v.name))
            .map((p) => p.label);
          return (
            <Card key={v.name} size="small" style={{ borderRadius: 6 }}>
              <Row gutter={[12, 8]} align="middle">
                <Col span={5}>
                  <Input
                    size="small"
                    addonBefore="{{"
                    addonAfter="}}"
                    value={v.name}
                    onChange={(e) =>
                      handleVariableFieldChange(v.name, 'name', e.target.value)
                    }
                    style={{ fontFamily: 'monospace' }}
                  />
                </Col>
                <Col span={7}>
                  <Input
                    size="small"
                    placeholder="变量说明"
                    value={v.description}
                    onChange={(e) =>
                      handleVariableFieldChange(v.name, 'description', e.target.value)
                    }
                  />
                </Col>
                <Col span={5}>
                  <Input
                    size="small"
                    placeholder="默认值（可空）"
                    value={v.defaultValue ?? ''}
                    onChange={(e) =>
                      handleVariableFieldChange(v.name, 'defaultValue', e.target.value)
                    }
                  />
                </Col>
                <Col span={4}>
                  <Input
                    size="small"
                    placeholder="来源"
                    value={v.source}
                    onChange={(e) =>
                      handleVariableFieldChange(v.name, 'source', e.target.value)
                    }
                  />
                </Col>
                <Col span={3} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>必填</span>
                  <Switch
                    size="small"
                    checked={v.required}
                    onChange={(checked) =>
                      handleVariableFieldChange(v.name, 'required', checked)
                    }
                  />
                </Col>
              </Row>
              <div
                style={{
                  marginTop: 8,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                {usedBy.length > 0 ? (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    用于：{usedBy.join('、')}
                  </Text>
                ) : (
                  <Tag color="default" style={{ fontSize: 11 }}>
                    未在分区中引用
                  </Tag>
                )}
                <Button
                  size="small"
                  danger
                  type="text"
                  onClick={() => handleRemoveVariable(v.name)}
                >
                  删除
                </Button>
              </div>
            </Card>
          );
        })}
      </div>
      <Button icon={<PlusOutlined />} block style={{ marginTop: 12 }} onClick={handleAddVariable}>
        添加变量
      </Button>

      <Modal
        title="AI 润色结果"
        open={compareModal.visible}
        onCancel={handleRejectOptimize}
        width={900}
        footer={[
          <Button key="reject" onClick={handleRejectOptimize}>
            放弃
          </Button>,
          <Button key="accept" type="primary" onClick={handleAcceptOptimize}>
            接受
          </Button>,
        ]}
      >
        {/* 推荐框架 + 理由 + 优化点区块 */}
        {compareModal.polishResult && (
          <Card
            size="small"
            style={{
              marginBottom: 16,
              background: 'var(--color-success-light)',
              borderColor: 'var(--color-success)',
            }}
          >
            <Space direction="vertical" style={{ width: '100%' }} size="small">
              <div>
                <Tag color="green" icon={<ThunderboltOutlined />}>推荐框架</Tag>
                <Text strong>
                  {compareModal.polishResult.recommendedFramework || '未推荐'}
                </Text>
              </div>
              {compareModal.polishResult.frameworkReasoning && (
                <div>
                  <Text type="secondary">推荐理由：</Text>
                  <div style={{ marginTop: 4, lineHeight: 1.6 }}>
                    {compareModal.polishResult.frameworkReasoning}
                  </div>
                </div>
              )}
              {compareModal.polishResult.optimizationPoints.length > 0 && (
                <div>
                  <Text type="secondary">优化点：</Text>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 20, lineHeight: 1.6 }}>
                    {compareModal.polishResult.optimizationPoints.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                </div>
              )}
            </Space>
          </Card>
        )}

        {/* 原始内容 vs 润色后内容对比 */}
        <Row gutter={16}>
          <Col span={12}>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              原始内容
            </Text>
            <Input.TextArea
              value={compareModal.originalContent}
              readOnly
              autoSize={{ minRows: 10, maxRows: 25 }}
            />
          </Col>
          <Col span={12}>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              润色后内容
            </Text>
            <Input.TextArea
              value={compareModal.polishResult?.polishedContent || ''}
              readOnly
              autoSize={{ minRows: 10, maxRows: 25 }}
            />
          </Col>
        </Row>
      </Modal>
    </div>
  );
};

export default PromptEditor;
