import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { InputNumber, Space, Typography, Tooltip, Tag, Select, Switch } from 'antd';
import { DownOutlined, RightOutlined, InfoCircleOutlined, RocketOutlined, QuestionCircleOutlined } from '@ant-design/icons';
import '../../../styles/shared/ConfigPanel.css';

const { Text } = Typography;
const { Option } = Select;

interface TokenManagementConfig {
  enabled?: boolean;
  maxContextTokens?: number;
  reservedForResponse?: number;
  minMessagesToKeep?: number;
  maxMessagesToKeep?: number;
}

interface TokenManagementPanelProps {
  config: TokenManagementConfig;
  onConfigChange: (config: Partial<TokenManagementConfig>) => void;
}

const modelPresets = [
  {
    name: 'Qwen3.5-27B',
    contextWindow: '262K tokens',
    maxOutput: '66K tokens',
    maxContextTokens: 128000,
    reservedForResponse: 8192,
    minMessagesToKeep: 3,
    maxMessagesToKeep: 80,
    color: 'blue',
    tags: ['256K原生', '视觉支持', '高性价比'],
    tips: '建议启用Token计数缓存，Dense模型在长上下文时推理速度会下降。向量检索结果建议限制在20条以内。',
  },
  {
    name: 'Gemma 4 31B',
    contextWindow: '262K tokens',
    maxOutput: '33K tokens',
    maxContextTokens: 128000,
    reservedForResponse: 8192,
    minMessagesToKeep: 3,
    maxMessagesToKeep: 80,
    color: 'green',
    tags: ['256K原生', '多模态', 'Apache 2.0'],
    tips: '31B Dense模型支持原生多模态，建议System Prompt中使用结构化格式。启用function calling时可减少消息数量以提升工具调用效率。',
  },
  {
    name: 'DeepSeek V3.2',
    contextWindow: '128K tokens',
    maxOutput: '8K (chat) / 64K (reasoner)',
    maxContextTokens: 64000,
    reservedForResponse: 8192,
    minMessagesToKeep: 3,
    maxMessagesToKeep: 60,
    color: 'purple',
    tags: ['128K窗口', '上下文缓存', '低成本'],
    tips: 'Chat模型默认输出4K，Reasoner模型支持64K输出。建议启用上下文缓存（cache hit）以降低75%成本。稳定System Prompt可显著提升缓存命中率。',
  },
  {
    name: 'DeepSeek V4 Pro/Flash',
    contextWindow: '1M tokens',
    maxOutput: '384K tokens',
    maxContextTokens: 512000,
    reservedForResponse: 32768,
    minMessagesToKeep: 5,
    maxMessagesToKeep: 200,
    color: 'orange',
    tags: ['1M超大窗口', 'MoE架构', 'DSA稀疏注意力'],
    tips: 'V4 Pro (1.6T参数/49B active)和V4 Flash (284B/13B active)均支持1M上下文。采用DeepSeek Sparse Attention (DSA)，KV缓存仅为V3.2的10%。建议保留更多历史消息以充分利用长上下文优势。',
  },
  {
    name: 'Gemini 2.5 Pro / 3 Pro',
    contextWindow: '1M tokens',
    maxOutput: '64K tokens',
    maxContextTokens: 512000,
    reservedForResponse: 16384,
    minMessagesToKeep: 5,
    maxMessagesToKeep: 200,
    color: 'red',
    tags: ['1M窗口', '原生多模态', 'Thinking Mode'],
    tips: '超过200K tokens会自动触发2x价格附加费。建议在200K以内优化上下文。内置Thinking Mode适合复杂推理，但会增加token消耗。',
  },
  {
    name: 'GPT-5 / GPT-5.5',
    contextWindow: '400K (GPT-5) / 1.05M (GPT-5.5)',
    maxOutput: '128K tokens',
    maxContextTokens: 272000,
    reservedForResponse: 16384,
    minMessagesToKeep: 5,
    maxMessagesToKeep: 150,
    color: 'magenta',
    tags: ['统一架构', '5级推理强度', 'Agentic工作流'],
    tips: 'GPT-5实际最大输入为272K (400K-128K输出)。GPT-5.5支持约1.05M上下文。支持5级reasoning effort (none/xhigh)，复杂任务可提高推理强度但会增加token消耗。',
  },
];

const TokenManagementPanel: React.FC<TokenManagementPanelProps> = ({
  config,
  onConfigChange,
}) => {
  const [collapsed, setCollapsed] = useState(() => {
    const saved = localStorage.getItem('token-management-panel-collapsed');
    return saved === 'true';
  });
  useEffect(() => {
    localStorage.setItem('token-management-panel-collapsed', String(collapsed));
  }, [collapsed]);

  const toggleCollapse = useCallback(() => {
    setCollapsed(prev => !prev);
  }, []);

  // [2026-12-18] O-12：快捷配置 Select 改为受控 —— 按当前配置反查命中的预设名，
  // 选完后能正确回显当前选择（原非受控组件选完即失显）
  const matchedPresetName = useMemo(() => {
    const preset = modelPresets.find(
      (p) =>
        p.maxContextTokens === config.maxContextTokens &&
        p.reservedForResponse === config.reservedForResponse &&
        p.minMessagesToKeep === config.minMessagesToKeep &&
        p.maxMessagesToKeep === config.maxMessagesToKeep
    );
    return preset?.name;
  }, [config.maxContextTokens, config.reservedForResponse, config.minMessagesToKeep, config.maxMessagesToKeep]);

  return (
    <div className="token-management-panel">
      <div className="token-management-panel-header" onClick={toggleCollapse} style={{ cursor: 'pointer' }}>
        <div className="token-management-panel-title">
          <div className="token-management-collapse-icon">
            {collapsed ? <RightOutlined /> : <DownOutlined />}
          </div>
          <RocketOutlined className="token-management-icon" />
          <span>上下文窗口设置</span>
          <Tooltip title="控制发送给AI的对话上下文长度，防止上下文过长导致性能问题">
            <QuestionCircleOutlined className="token-management-tooltip-icon" />
          </Tooltip>
        </div>
      </div>

      <div className={`token-management-panel-content ${collapsed ? 'collapsed' : ''}`}>
        <div className="token-management-settings">
          <div className="narrative-memory-toggle-row">
            <div className="narrative-memory-toggle-label">
              <span>是否启用</span>
              <Tooltip title="开启后将自动进行Token计数与上下文截断，关闭时发送所有对话历史">
                <QuestionCircleOutlined style={{ marginLeft: 4, color: '#999', fontSize: 12 }} />
              </Tooltip>
            </div>
            <Switch
              checked={config.enabled ?? false}
              onChange={(checked) => onConfigChange({ enabled: checked })}
              className="narrative-memory-switch"
            />
          </div>

          <div className={`token-config-fields ${config.enabled === false ? 'disabled' : ''}`}>
            <div className="token-config-item">
              <div className="token-config-label">
                <span>最大上下文Token数</span>
                <Tooltip title="对话上下文（不含System Prompt）的最大Token数。默认256000，适合百万Token量级长上下文模型">
                  <InfoCircleOutlined style={{ marginLeft: 4, color: '#999', fontSize: 12 }} />
                </Tooltip>
              </div>
              <InputNumber
                min={1000}
                max={1000000}
                step={1000}
                disabled={config.enabled === false}
                value={config.maxContextTokens ?? 256000}
                onChange={(value) => onConfigChange({ maxContextTokens: value ?? 256000 })}
                style={{ width: '100%' }}
                addonAfter="tokens"
              />
              <Text type="secondary" style={{ fontSize: 12 }}>
                限制发送给AI的对话历史Token总数（不包含角色卡、系统提示等）
              </Text>
            </div>

            <div className="token-config-item">
              <div className="token-config-label">
                <span>响应预留Token数</span>
                <Tooltip title="为AI响应预留的Token数，确保AI有足够的空间生成回复。默认4096">
                  <InfoCircleOutlined style={{ marginLeft: 4, color: '#999', fontSize: 12 }} />
                </Tooltip>
              </div>
              <InputNumber
                min={256}
                max={65536}
                step={256}
                disabled={config.enabled === false}
                value={config.reservedForResponse ?? 4096}
                onChange={(value) => onConfigChange({ reservedForResponse: value ?? 4096 })}
                style={{ width: '100%' }}
                addonAfter="tokens"
              />
              <Text type="secondary" style={{ fontSize: 12 }}>
                从总预算中扣除，预留给AI生成回复的空间
              </Text>
            </div>

            <div className="token-config-item">
              <div className="token-config-label">
                <span>最少保留对话轮数</span>
                <Tooltip title="即使Token超限，也至少保留的对话轮数（1轮=用户+AI各1条消息）。默认3轮">
                  <InfoCircleOutlined style={{ marginLeft: 4, color: '#999', fontSize: 12 }} />
                </Tooltip>
              </div>
              <InputNumber
                min={1}
                max={20}
                step={1}
                disabled={config.enabled === false}
                value={config.minMessagesToKeep ?? 3}
                onChange={(value) => onConfigChange({ minMessagesToKeep: value ?? 3 })}
                style={{ width: '100%' }}
                addonAfter="轮"
              />
              <Text type="secondary" style={{ fontSize: 12 }}>
                截断时最少保留的对话轮数（1轮=用户消息+AI回复）
              </Text>
            </div>

            <div className="token-config-item">
              <div className="token-config-label">
                <span>最多保留消息条数</span>
                <Tooltip title="即使Token未超限，也最多发送的消息条数。默认60条，防止发送过多历史消息">
                  <InfoCircleOutlined style={{ marginLeft: 4, color: '#999', fontSize: 12 }} />
                </Tooltip>
              </div>
              <InputNumber
                min={10}
                max={500}
                step={5}
                disabled={config.enabled === false}
                value={config.maxMessagesToKeep ?? 60}
                onChange={(value) => onConfigChange({ maxMessagesToKeep: value ?? 60 })}
                style={{ width: '100%' }}
                addonAfter="条"
              />
              <Text type="secondary" style={{ fontSize: 12 }}>
                Token未超限时的消息数量上限，防止发送过多历史
              </Text>
            </div>
          </div>
        </div>

        <div className="token-management-preset-row">
          <Text type="secondary" style={{ fontSize: 12, flexShrink: 0 }}>快捷配置：</Text>
          <Select
            size="small"
            style={{ flex: 1, minWidth: 0 }}
            placeholder="选择模型快速配置"
            value={matchedPresetName}
            dropdownMatchSelectWidth={false}
            popupClassName="token-model-dropdown"
            onChange={(value) => {
              const preset = modelPresets.find(p => p.name === value);
              if (preset) {
                onConfigChange({
                  enabled: true,
                  maxContextTokens: preset.maxContextTokens,
                  reservedForResponse: preset.reservedForResponse,
                  minMessagesToKeep: preset.minMessagesToKeep,
                  maxMessagesToKeep: preset.maxMessagesToKeep,
                });
              }
            }}
          >
            {modelPresets.map((preset) => (
              <Option key={preset.name} value={preset.name}>
                <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                  <Text strong style={{ fontSize: 13 }}>{preset.name}</Text>
                  <Space size={4}>
                    {preset.tags.slice(0, 2).map((tag) => (
                      <Tag key={tag} color={preset.color} style={{ fontSize: 10, padding: '0 4px', margin: 0 }}>{tag}</Tag>
                    ))}
                  </Space>
                </Space>
              </Option>
            ))}
          </Select>
        </div>

        <div className="token-management-tips">
          <Text type="secondary" style={{ fontSize: 11 }}>
            <strong>💡 提示：</strong>当对话历史超过Token限制时，系统会自动从最旧的消息开始截断。关闭启用开关将发送完整对话历史。所有配置按角色独立保存。
          </Text>
        </div>
      </div>
    </div>
  );
};

export default TokenManagementPanel;
