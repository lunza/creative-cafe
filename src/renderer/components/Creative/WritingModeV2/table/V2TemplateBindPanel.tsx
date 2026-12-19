import React, { useState } from 'react';
import { Button, Select, Space, Tag, theme } from 'antd';
import { AppstoreOutlined, LinkOutlined } from '@ant-design/icons';
import type { V2TableTemplate } from '../../../../../shared/types/writing-v2.types';
import { WRITING_DEFAULT_TABLE_TEMPLATE_ID } from '../../../../../shared/constants/writingTableTemplates';
import V2TemplateManager from './V2TemplateManager';

export interface V2TemplateBindPanelProps {
  templates: V2TableTemplate[];
  selectedTemplateId: string | null;
  onSelectTemplate: (id: string | null) => void;
  binding: boolean;
  onBind: () => void;
  onTemplatesChanged: () => void;
}

/** 未绑定表格模板时的引导视图：选择模板并初始化表格 */
const V2TemplateBindPanel: React.FC<V2TemplateBindPanelProps> = ({
  templates,
  selectedTemplateId,
  onSelectTemplate,
  binding,
  onBind,
  onTemplatesChanged,
}) => {
  const { token } = theme.useToken();
  const [managerOpen, setManagerOpen] = useState(false);

  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10, overflow: 'auto', height: '100%' }}>
      <div style={{ fontSize: 12, color: token.colorTextSecondary }}>
        表格整理用于把章节内容中的设定（角色/物品/事件等）自动沉淀为结构化表格，并在后续生成与剧情检查中作为上下文注入。
      </div>
      <div style={{ fontSize: 13, fontWeight: 600 }}>绑定表格模板</div>
      <Select
        placeholder="选择模板"
        value={selectedTemplateId}
        onChange={onSelectTemplate}
        style={{ width: '100%' }}
        options={templates.map((t) => ({
          label: (
            <span>
              {t.id === WRITING_DEFAULT_TABLE_TEMPLATE_ID && '⭐ '}
              {t.name}
              <span style={{ color: token.colorTextTertiary, fontSize: 11 }}>（{t.sheets.length} 个表）</span>
              {t.id === WRITING_DEFAULT_TABLE_TEMPLATE_ID && (
                <span style={{ color: token.colorTextTertiary, fontSize: 11 }}> 默认</span>
              )}
              {t.custom && (
                <Tag color="blue" style={{ marginLeft: 6, fontSize: 10 }}>
                  自定义
                </Tag>
              )}
            </span>
          ),
          value: t.id,
        }))}
      />
      {selectedTemplateId &&
        (() => {
          const tpl = templates.find((t) => t.id === selectedTemplateId);
          return tpl ? (
            <div style={{ fontSize: 12, color: token.colorTextSecondary }}>
              {tpl.sheets.map((s) => s.name).join(' / ')}
            </div>
          ) : null;
        })()}
      <Space>
        <Button
          type="primary"
          icon={<LinkOutlined />}
          loading={binding}
          disabled={templates.length === 0}
          onClick={onBind}
        >
          绑定并初始化表格
        </Button>
        <Button icon={<AppstoreOutlined />} onClick={() => setManagerOpen(true)}>
          模板管理
        </Button>
      </Space>
      <V2TemplateManager
        open={managerOpen}
        templates={templates}
        onClose={() => setManagerOpen(false)}
        onChanged={onTemplatesChanged}
      />
    </div>
  );
};

export default V2TemplateBindPanel;
