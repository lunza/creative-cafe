import React, { useState, useEffect, useCallback, useMemo, forwardRef, useImperativeHandle } from 'react';
import { Card, Form, Input, Select, Switch, InputNumber, Button, Space, message, Divider, Tag, Collapse, Tooltip, Alert, AutoComplete } from 'antd';
import { CheckCircleOutlined, CloseCircleOutlined, SyncOutlined, SettingOutlined, CloudServerOutlined, DesktopOutlined, DatabaseOutlined, QuestionCircleOutlined, SearchOutlined, StopOutlined } from '@ant-design/icons';
import { useVectorStore } from '../../stores/vectorStore';
import { rendererEmbeddingService } from '../../services/rendererEmbeddingService';
import type { EmbeddingMode, VectorConfigGroup } from '../../types/vectorConfig';
import type { AppSetting } from '../../types/setting';
// Spec: settings-feature-optimization-report / M-2, CR-2（面板骨架收敛到共享 hook；
// 域默认值单一来源 shared/settingDefaults，消除面板内联 DEFAULT_CONFIGS 复制）
import { useSettingsPanel } from '../Settings/hooks/useSettingsPanel';
import { DEFAULT_VECTOR_CONFIGS } from '@shared/settingDefaults';

const { Option } = Select;
const { Panel } = Collapse;

export interface VectorConfigPanelRef {
  getFormValues: () => any;
  /** Spec: settings-feature-optimization-report / M-1, UI-1（保存按钮脏检测：与初始化快照比较） */
  isDirty: () => boolean;
  /** Spec: settings-feature-optimization-report / UI-3（统一重置契约：复位为默认配置） */
  resetFields: () => void;
  /** Spec: settings-feature-optimization-report / M-9（保存失败后还原为 store 中上次保存的值） */
  refreshFromStore: () => void;
}

interface VectorConfigPanelProps {
  /** Spec: M-1 — 脏状态变化时通知父组件（驱动保存按钮三态化） */
  onDirtyChange?: (dirty: boolean) => void;
}

// 本地模型 → 向量维度映射（用于本地模型切换时自动联动 dimension 字段）
// 维度来源：Qwen3-Embedding 官方模型卡（0.6B→1024, 4B→2560, 8B→4096）
const LOCAL_MODEL_DIMENSIONS: Record<string, number> = {
  'onnx-community/Qwen3-Embedding-0.6B-ONNX': 1024,
  'onnx-community/Qwen3-Embedding-4B-ONNX': 2560,
  'onnx-community/Qwen3-Embedding-8B-ONNX': 4096,
};

// 旧模型名 → 新模型名迁移映射（用户已保存的设置中可能仍含旧名称）
const MODEL_NAME_MIGRATION: Record<string, string> = {
  'electroglyph/Qwen3-Embedding-0.6B-ONNX-uint8': 'onnx-community/Qwen3-Embedding-0.6B-ONNX',
};

// 属性分组配置
const CONFIG_GROUPS: VectorConfigGroup = {
  common: {
    title: '通用配置',
    fields: ['dimension', 'embeddingMaxInputTokens', 'cacheEnabled', 'cacheL1Size', 'cacheL1TTL', 'cacheL2TTL'],
  },
  remote: {
    title: '远程 API 配置',
    icon: <CloudServerOutlined />,
    fields: ['remoteModel', 'remoteApiUrl', 'remoteApiKey', 'remoteApiKeyTransmission'],
  },
  local: {
    title: '本地模型配置',
    icon: <DesktopOutlined />,
    fields: ['localModel'],
  },
  retrieval: {
    title: '检索配置',
    fields: ['defaultTopK', 'minSimilarityScore', 'contextWindowTokens'],
  },
  automation: {
    title: '自动化配置',
    fields: ['autoVectorizeWorldBook', 'autoVectorizeKnowledge'],
  },
};

// 模式到属性映射
const MODE_FIELD_MAP: Record<EmbeddingMode, string[]> = {
  remote: ['remoteModel', 'remoteApiUrl', 'remoteApiKey', 'remoteApiKeyTransmission'],
  local: ['localModel'],
  disabled: [],
};

const VectorConfigPanel = forwardRef<VectorConfigPanelRef, VectorConfigPanelProps>(({ onDirtyChange }, ref) => {
  // Spec: settings-feature-optimization-report / M-12, PF-3（整体订阅拆为逐字段 selector：
  // vectorStore 其他字段（totalVectors/error/scope 等）变化不再触发本面板重渲染；
  // setter 引用稳定，不会引发额外重渲染）
  const mode = useVectorStore(s => s.mode);
  const isConnected = useVectorStore(s => s.isConnected);
  const dimension = useVectorStore(s => s.dimension);
  const loading = useVectorStore(s => s.loading);
  const testConnection = useVectorStore(s => s.testConnection);
  const testStorage = useVectorStore(s => s.testStorage);
  const [activeEmbeddingMode, setActiveEmbeddingMode] = useState<EmbeddingMode>('remote');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [testResultDetail, setTestResultDetail] = useState<any>(null);
  const [storageTestResult, setStorageTestResult] = useState<any>(null);
  const [testConnectionLoading, setTestConnectionLoading] = useState(false);
  const [testStorageLoading, setTestStorageLoading] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const [modelDownloadStatus, setModelDownloadStatus] = useState<{ [key: string]: boolean }>({});
  const [modelDownloading, setModelDownloading] = useState<{ [key: string]: boolean }>({});
  const [modelOptions, setModelOptions] = useState<{ label: string; value: string }[]>([]);
  const [modelLoading, setModelLoading] = useState(false);
  // 模型探查（probe）状态：modelDimensions 为服务端 /v1/models 附带的维度元数据；
  // probedDimension 为最近一次探查/列表匹配得到的真实维度（用于维度字段建议项）
  const [modelDimensions, setModelDimensions] = useState<Record<string, number>>({});
  const [probedDimension, setProbedDimension] = useState<number | null>(null);
  const [dimensionProbing, setDimensionProbing] = useState(false);

  // Spec: M-2/CR-2 — 骨架收敛到共享 hook。个性化钩子：
  // - buildInitialValues：按 embeddingMode 选默认集 + 旧模型名迁移 + disabled 分支不合并默认
  // - buildResetValues：重置固定回到 remote 默认集（不跟随当前模式）
  // - onInitialized/onResetExtras：同步 activeEmbeddingMode 状态
  const { form, refHandle } = useSettingsPanel<NonNullable<AppSetting['vector']>>({
    configKey: 'vector',
    defaults: DEFAULT_VECTOR_CONFIGS[activeEmbeddingMode === 'local' ? 'local' : 'remote'],
    onDirtyChange,
    buildInitialValues: (saved) => {
      const migrated = { ...(saved || {}) };
      if (migrated.localModel && MODEL_NAME_MIGRATION[migrated.localModel]) {
        migrated.localModel = MODEL_NAME_MIGRATION[migrated.localModel];
      }
      const mode = (migrated.embeddingMode as EmbeddingMode) || 'remote';
      if (mode === 'disabled') {
        return { embeddingMode: mode, ...migrated };
      }
      return {
        embeddingMode: mode,
        ...DEFAULT_VECTOR_CONFIGS[mode === 'local' ? 'local' : 'remote'],
        ...migrated,
      };
    },
    buildResetValues: () => ({ embeddingMode: 'remote', ...DEFAULT_VECTOR_CONFIGS.remote }),
    onInitialized: (initialValues) => {
      setActiveEmbeddingMode((initialValues.embeddingMode as EmbeddingMode) || 'remote');
    },
    onResetExtras: () => setActiveEmbeddingMode('remote'),
  });
  // 暴露 ref 契约给父组件（Spec: M-1/UI-1 + UI-3 + M-9）
  useImperativeHandle(ref, () => refHandle, [refHandle]);

  const handleModeChange = useCallback(async (newMode: EmbeddingMode) => {
    // disabled 模式：仅更新 embeddingMode 字段，不修改其他字段（保留用户已填值便于切换回来），不执行维度推断
    if (newMode === 'disabled') {
      form.setFieldsValue({ embeddingMode: 'disabled' });
      setActiveEmbeddingMode('disabled');
      return;
    }

    const currentValues = form.getFieldsValue() as Record<string, any>;
    const newDefaults = DEFAULT_VECTOR_CONFIGS[newMode] as Record<string, any>;

    const preservedValues: Record<string, any> = {
      embeddingMode: newMode,
    };

    const commonFields = [...CONFIG_GROUPS.common.fields, ...CONFIG_GROUPS.retrieval.fields, ...CONFIG_GROUPS.automation.fields];
    commonFields.forEach(field => {
      if (currentValues[field] !== undefined) {
        preservedValues[field] = currentValues[field];
      } else if (newDefaults[field] !== undefined) {
        preservedValues[field] = newDefaults[field];
      }
    });

    const modeSpecificFields = MODE_FIELD_MAP[newMode];
    modeSpecificFields.forEach(field => {
      if (currentValues[field] !== undefined) {
        preservedValues[field] = currentValues[field];
      } else if (newDefaults[field] !== undefined) {
        preservedValues[field] = newDefaults[field];
      }
    });

    // Auto-link dimension to mode / selected local model.
    // 本地模式：按所选 localModel 推导维度（0.6B→1024, 4B→2560, 8B→4096），
    // 未知模型回退到 0.6B 默认 1024；远程模式默认 4096。
    if (newMode === 'local') {
      const localModel = (preservedValues.localModel as string) || DEFAULT_VECTOR_CONFIGS.local.localModel || '';
      preservedValues.dimension = LOCAL_MODEL_DIMENSIONS[localModel] || 1024;
    } else {
      preservedValues.dimension = 4096;
    }

    form.setFieldsValue(preservedValues);
    setActiveEmbeddingMode(newMode);
  }, [form]);

  const handleDownloadModel = async (modelName: string) => {
    setModelDownloading(prev => ({ ...prev, [modelName]: true }));

    try {
      const result = await rendererEmbeddingService.downloadModel(modelName, (progress, status) => {
        console.log(`[Download] ${modelName}: ${progress}% - ${status}`);
      });

      if (result.success) {
        message.success(`${modelName.split('/').pop()} 下载完成`);
        setModelDownloadStatus(prev => ({ ...prev, [modelName]: true }));
      } else {
        message.error(`${modelName.split('/').pop()} 下载失败: ${result.error}`);
        setModelDownloadStatus(prev => ({ ...prev, [modelName]: false }));
      }
    } catch (error) {
      message.error(`${modelName.split('/').pop()} 下载失败`);
      setModelDownloadStatus(prev => ({ ...prev, [modelName]: false }));
    } finally {
      setModelDownloading(prev => ({ ...prev, [modelName]: false }));
    }
  };

  const checkModelDownloadStatus = async (modelName: string) => {
    const status = await rendererEmbeddingService.checkModelDownloaded(modelName);
    setModelDownloadStatus(prev => ({ ...prev, [modelName]: status.downloaded }));
  };

  const handleTestConnection = async () => {
    setTestResultDetail(null);
    setTestConnectionLoading(true);
    setDownloadFailed(false);
    const formValues = form.getFieldsValue();
    const currentMode = formValues.embeddingMode || mode;

    let result;
    if (currentMode === 'local') {
      result = await rendererEmbeddingService.testLocalConnection(formValues.localModel);
      if (!result.success && result.error && (
        result.error.includes('timeout') ||
        result.error.includes('404') ||
        result.error.includes('failed to download') ||
        result.error.includes('Only')
      )) {
        setDownloadFailed(true);
      }
    } else {
      result = await testConnection({
        embeddingMode: currentMode,
        remoteModel: formValues.remoteModel,
        remoteApiUrl: formValues.remoteApiUrl,
        remoteApiKey: formValues.remoteApiKey,
        remoteApiKeyTransmission: formValues.remoteApiKeyTransmission,
      });
    }

    setTestConnectionLoading(false);

    if (result.success) {
      const modelLabel = result.model ? ` (${result.model.split('/').pop()})` : '';
      // 模型探查自动匹配：测试请求已真实调用模型，返回的 dimension 即模型真实输出维度。
      // 与表单当前值不一致时自动改写 dimension 字段（需保存后生效，
      // 保存时 VectorConfigManager 会触发维度变更事件重建向量后端）。
      if (typeof result.dimension === 'number' && result.dimension > 0 && result.dimension !== formValues.dimension) {
        form.setFieldsValue({ dimension: result.dimension });
        setProbedDimension(result.dimension);
        message.success(`连接测试成功${modelLabel}：探查向量维度为 ${result.dimension} 维，已自动匹配「向量维度」设置（保存后生效）`);
      } else {
        message.success(`连接测试成功${modelLabel}：${result.details || '成功'}`);
      }
      setTestResultDetail(result);
    } else {
      const modelLabel = result.model ? ` (${result.model.split('/').pop()})` : '';
      message.error(`连接测试失败${modelLabel}: ${result.error || '未知错误'}`);
      setTestResultDetail(result);
    }
  };

  const handleTestStorage = async () => {
    setStorageTestResult(null);
    setTestStorageLoading(true);
    const result = await testStorage();
    setTestStorageLoading(false);

    if (result.success) {
      message.success(`存储测试成功：${result.details || '成功'}`);
      setStorageTestResult(result);
    } else {
      message.error('存储测试失败');
      setStorageTestResult(result);
    }
  };

  const handleFetchModels = useCallback(async () => {
    const formValues = form.getFieldsValue();
    if (!formValues.remoteApiUrl) {
      message.warning('请先填写远程 API 地址');
      return;
    }

    setModelLoading(true);
    try {
      const result = await window.electronAPI.embedding.listModels({
        remoteApiUrl: formValues.remoteApiUrl,
        remoteApiKey: formValues.remoteApiKey,
      });

      if (result.success && result.models.length > 0) {
        const options = result.models.map((m: string) => ({ label: m, value: m }));
        setModelOptions(options);
        // 服务端在 /v1/models 附带维度元数据时（Xinference / TEI 等）：
        // 直接建立 模型→维度 映射，若当前 remoteModel 已知维度则立即自动匹配
        if (result.modelDimensions && Object.keys(result.modelDimensions).length > 0) {
          setModelDimensions(result.modelDimensions);
          const currentModel = formValues.remoteModel;
          const knownDim = currentModel ? result.modelDimensions[currentModel] : undefined;
          if (knownDim && knownDim !== formValues.dimension) {
            form.setFieldsValue({ dimension: knownDim });
            setProbedDimension(knownDim);
            message.success(`成功获取 ${result.models.length} 个模型，已自动匹配 ${currentModel} 的向量维度为 ${knownDim} 维（保存后生效）`);
            return;
          }
        }
        message.success(`成功获取 ${result.models.length} 个模型`);
      } else {
        message.warning(result.error || '未获取到模型列表');
      }
    } catch (error) {
      message.error('获取模型列表失败');
    } finally {
      setModelLoading(false);
    }
  }, [form]);

  /**
   * 模型探查自动匹配（选中远程模型时触发）：
   * 1. 优先采用模型列表元数据中的维度（零请求）
   * 2. 元数据缺失时对选中模型发起一次最小 embedding 探查请求，
   *    按返回的真实向量维度自动改写「向量维度」字段
   */
  const handleRemoteModelSelect = useCallback(async (model: string) => {
    const knownDim = modelDimensions[model];
    if (knownDim) {
      form.setFieldsValue({ dimension: knownDim });
      setProbedDimension(knownDim);
      message.success(`模型 ${model} 已匹配向量维度 ${knownDim} 维（来自模型列表元数据，保存后生效）`);
      return;
    }
    const formValues = form.getFieldsValue();
    if (!formValues.remoteApiUrl) {
      message.warning('请先填写远程 API 地址，系统才能探查模型维度');
      return;
    }
    setDimensionProbing(true);
    try {
      const result = await window.electronAPI.embedding.probeModel({
        remoteApiUrl: formValues.remoteApiUrl,
        remoteApiKey: formValues.remoteApiKey,
        remoteApiKeyTransmission: formValues.remoteApiKeyTransmission,
        model,
      });
      if (result.success && result.dimension) {
        form.setFieldsValue({ dimension: result.dimension });
        setProbedDimension(result.dimension);
        message.success(`模型 ${result.model || model} 探查成功：已自动匹配向量维度为 ${result.dimension} 维（保存后生效）`);
      } else {
        message.warning(`模型探查失败：${result.error || '未知错误'}，可手动填写向量维度或点击「测试嵌入连接」重新探查`);
      }
    } catch (error) {
      message.warning('模型探查失败，可手动填写向量维度或点击「测试嵌入连接」重新探查');
    } finally {
      setDimensionProbing(false);
    }
  }, [form, modelDimensions]);

  const renderField = useCallback((fieldName: string) => {
    switch (fieldName) {
      case 'dimension':
        return (
          <Form.Item
            name="dimension"
            label={
              <Space>
                向量维度
                <Tooltip title="向量维度需与所选嵌入模型一致。远程模式：选中模型或测试连接时系统会自动探查模型并匹配真实输出维度（可手动覆盖，支持任意维数）。本地模式：qwen3-emb-0.6b→1024 维、qwen3-emb-4b→2560 维、qwen3-emb-8b→4096 维，选择本地模型时维度会自动联动。切换维度时，不同维度的向量数据独立存储，互不影响。">
                  <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                </Tooltip>
              </Space>
            }
            getValueFromEvent={(value) => {
              // 保证 dimension 始终以 number 落表（AutoComplete 输入产生 string）
              const n = Number(value);
              return Number.isFinite(n) && n > 0 ? Math.floor(n) : value;
            }}
          >
            <AutoComplete
              placeholder="向量维度（模型探查自动匹配，可手动输入任意维数）"
              options={[
                ...(probedDimension ? [{ value: probedDimension, label: `${probedDimension} 维（模型探查自动匹配）` }] : []),
                { value: 1024, label: '1024 维（qwen3-emb-0.6b 本地）' },
                { value: 2560, label: '2560 维（qwen3-emb-4b 本地）' },
                { value: 4096, label: '4096 维（qwen3-emb-8b 本地 / 远程）' },
              ]}
              filterOption={(input, option) => String(option?.value ?? '').includes(input)}
            />
          </Form.Item>
        );
      case 'embeddingMaxInputTokens':
        return (
          <Form.Item
            name="embeddingMaxInputTokens"
            label={
              <Space>
                模型输入上限（tokens）
                <Tooltip title="嵌入模型单次输入的最大 token 数。超长文本（如世界书长条目）向量化前会按此预算截断，避免被模型服务端 500 拒收导致条目丢失。按模型设置：EmbeddingGemma-440M=512（建议 480）、bge-m3=8192（建议 8000）、Qwen3-Embedding=32768（建议 32000）。完整内容仍会存入向量元数据，截断仅影响用于检索的 embedding 文本。">
                  <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                </Tooltip>
              </Space>
            }
          >
            <InputNumber min={64} max={32768} step={64} style={{ width: '100%' }} placeholder="如 512 上限模型填 480" />
          </Form.Item>
        );
      case 'remoteApiUrl':
        return (
          <Form.Item
            name="remoteApiUrl"
            label="远程 API 地址"
            tooltip="例如: http://localhost:8080/v1/embeddings"
          >
            <Input placeholder="http://localhost:8080/v1/embeddings" />
          </Form.Item>
        );
      case 'remoteModel':
        return (
          <Form.Item
            label={
              <Space>
                远程模型名称
                <Tooltip title="可手动输入，或点击右侧按钮获取 API 支持的模型列表">
                  <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                </Tooltip>
              </Space>
            }
          >
            <Space.Compact style={{ width: '100%' }}>
              <Form.Item name="remoteModel" noStyle>
                <AutoComplete
                  options={modelOptions}
                  placeholder="text-embedding-ada-002"
                  filterOption={false}
                  style={{ width: '100%' }}
                  onSelect={handleRemoteModelSelect}
                />
              </Form.Item>
              <Button
                type="primary"
                icon={<SearchOutlined />}
                onClick={handleFetchModels}
                loading={modelLoading}
              >
                获取模型列表
              </Button>
            </Space.Compact>
            {dimensionProbing && (
              <div style={{ marginTop: 4 }}>
                <Tag color="processing" icon={<SyncOutlined spin />}>
                  正在探查模型维度，完成后自动匹配「向量维度」…
                </Tag>
              </div>
            )}
          </Form.Item>
        );
      case 'remoteApiKey':
        return (
          <Form.Item
            name="remoteApiKey"
            label="远程 API 密钥"
            tooltip="API 密钥或 Token"
          >
            <Input placeholder="sk-..." />
          </Form.Item>
        );
      case 'remoteApiKeyTransmission':
        return (
          <Form.Item
            name="remoteApiKeyTransmission"
            label="API 密钥传输方式"
            tooltip="选择密钥传输方式：Header 模式使用 Authorization 请求头，Body 模式将密钥放在请求体中"
          >
            <Select placeholder="选择传输方式">
              <Option value="header">Header (Authorization)</Option>
              <Option value="body">Body (请求体)</Option>
            </Select>
          </Form.Item>
        );
      case 'localModel':
        return null;
      case 'cacheEnabled':
        return (
          <Form.Item name="cacheEnabled" label={
            <span>
              启用缓存
              <Tooltip title="当前使用 sqlite-vec 向量存储引擎（基于 SQLite 向量扩展）。缓存用于加速向量检索，L1 为内存缓存，L2 为磁盘缓存。">
                <QuestionCircleOutlined style={{ marginLeft: 6, color: '#999', cursor: 'pointer' }} />
              </Tooltip>
            </span>
          } valuePropName="checked">
            <Switch />
          </Form.Item>
        );
      case 'cacheL1Size':
        return (
          <Form.Item name="cacheL1Size" label="L1 缓存大小（条目数）" tooltip="内存缓存的最大条目数">
            <InputNumber min={100} max={10000} step={100} style={{ width: '100%' }} />
          </Form.Item>
        );
      case 'cacheL1TTL':
        return (
          <Form.Item name="cacheL1TTL" label="L1 缓存 TTL（秒）" tooltip="内存缓存过期时间">
            <InputNumber min={60} max={3600} step={60} style={{ width: '100%' }} />
          </Form.Item>
        );
      case 'cacheL2TTL':
        return (
          <Form.Item name="cacheL2TTL" label="L2 缓存 TTL（秒）" tooltip="磁盘缓存过期时间">
            <InputNumber min={300} max={86400} step={300} style={{ width: '100%' }} />
          </Form.Item>
        );
      case 'defaultTopK':
        return (
          <Form.Item name="defaultTopK" label="默认检索数量（Top K）" tooltip="语义搜索返回的结果数量">
            <InputNumber min={1} max={50} style={{ width: '100%' }} />
          </Form.Item>
        );
      case 'minSimilarityScore':
        return (
          <Form.Item name="minSimilarityScore" label="最低相似度阈值" tooltip="低于此值的结果将被过滤">
            <InputNumber min={0} max={1} step={0.05} style={{ width: '100%' }} />
          </Form.Item>
        );
      case 'contextWindowTokens':
        return (
          <Form.Item name="contextWindowTokens" label="上下文窗口大小" tooltip="注入到提示词的上下文 token 数量">
            <InputNumber min={512} max={32768} step={512} style={{ width: '100%' }} />
          </Form.Item>
        );
      case 'autoVectorizeWorldBook':
        return (
          <Form.Item name="autoVectorizeWorldBook" label="世界书自动向量化" valuePropName="checked" tooltip="创建/编辑世界书时自动向量化">
            <Switch />
          </Form.Item>
        );
      case 'autoVectorizeKnowledge':
        return (
          <Form.Item name="autoVectorizeKnowledge" label="知识库自动向量化" valuePropName="checked" tooltip="创建/编辑知识库时自动向量化">
            <Switch />
          </Form.Item>
        );
      default:
        return null;
    }
  }, [modelOptions, modelLoading, handleFetchModels, handleRemoteModelSelect, probedDimension, dimensionProbing]);

  const renderModeSection = useCallback(() => {
    const modeFields = MODE_FIELD_MAP[activeEmbeddingMode];

    return (
      <div key={`mode-${activeEmbeddingMode}`} style={{ transition: 'all 0.3s ease' }}>
        <Form.Item name="embeddingMode" label={
          <Space>
            <span>Embedding 模式</span>
            <Tooltip title="选择「禁用」将完全停止向量化服务：世界书/知识库自动向量化、聊天历史向量化检索、RAG 上下文注入等功能均会停止。已存储的向量数据保留，重新启用后可继续使用。">
              <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
            </Tooltip>
          </Space>
        }>
          <Select onChange={handleModeChange} disabled={false}>
            <Option value="remote">
              <Space>
                <CloudServerOutlined />
                <span>远程 API 模式</span>
              </Space>
            </Option>
            <Option value="local">
              <Space>
                <DesktopOutlined />
                <span>本地模型模式</span>
              </Space>
            </Option>
            <Option value="disabled">
              <Space>
                <StopOutlined style={{ color: '#999' }} />
                <span style={{ color: '#999' }}>禁用</span>
              </Space>
            </Option>
          </Select>
        </Form.Item>

        {modeFields.map(field => (
          field === 'localModel' ? (
            <div key={field}>
              <LocalModelSelector
                form={form}
                isDownloaded={modelDownloadStatus}
                isDownloading={modelDownloading}
                onCheckStatus={checkModelDownloadStatus}
                onDownload={handleDownloadModel}
                onModelChange={(model: string) => {
                  const inferredDim = LOCAL_MODEL_DIMENSIONS[model];
                  if (inferredDim) {
                    form.setFieldsValue({ dimension: inferredDim });
                  }
                }}
              />
            </div>
          ) : (
            <div key={field} style={{ marginBottom: 8 }}>
              {renderField(field)}
            </div>
          )
        ))}
      </div>
    );
  }, [activeEmbeddingMode, handleModeChange, renderField, modelDownloadStatus, modelDownloading]);

  const renderCommonSection = useMemo(() => (
    <div style={{ transition: 'all 0.3s ease' }}>
      <Divider plain>存储与缓存</Divider>
      {CONFIG_GROUPS.common.fields.map(field => (
        <div key={field} style={{ marginBottom: 8 }}>
          {renderField(field)}
        </div>
      ))}
    </div>
  ), [renderField]);

  const renderRetrievalSection = useMemo(() => (
    <div style={{ transition: 'all 0.3s ease' }}>
      <Divider plain>检索参数</Divider>
      {CONFIG_GROUPS.retrieval.fields.map(field => (
        <div key={field} style={{ marginBottom: 8 }}>
          {renderField(field)}
        </div>
      ))}
    </div>
  ), [renderField]);

  const renderAutomationSection = useMemo(() => (
    <div style={{ transition: 'all 0.3s ease' }}>
      <Divider plain>自动化设置</Divider>
      {CONFIG_GROUPS.automation.fields.map(field => (
        <div key={field} style={{ marginBottom: 8 }}>
          {renderField(field)}
        </div>
      ))}
    </div>
  ), [renderField]);

  return (
    <Card
      title={
        <Space>
          <SettingOutlined />
          <span>向量模型配置</span>
        </Space>
      }
      size="small"
    >
      <Form form={form} layout="vertical" disabled={loading || activeEmbeddingMode === 'disabled'}>
        {renderModeSection()}

        {activeEmbeddingMode === 'disabled' && (
          <Alert
            message="向量化已禁用"
            description="所有 RAG 检索/自动向量化功能将停止。已存储的向量数据保留，重新启用后可继续使用。"
            type="warning"
            showIcon
            style={{ marginBottom: 16 }}
          />
        )}

        {renderCommonSection}

        <Collapse
          ghost
          activeKey={showAdvanced ? ['advanced'] : []}
          onChange={keys => setShowAdvanced((keys as string[]).length > 0)}
          style={{ marginTop: 16 }}
        >
          <Panel header="高级配置" key="advanced">
            {renderRetrievalSection}
            {renderAutomationSection}
          </Panel>
        </Collapse>

        <Divider />

        <Form.Item>
          <Space wrap>
            <Button icon={<SyncOutlined />} onClick={handleTestConnection} loading={testConnectionLoading}>
              测试嵌入连接
            </Button>
            <Button icon={<DatabaseOutlined />} onClick={handleTestStorage} loading={testStorageLoading}>
              测试存储连接
            </Button>
            {isConnected ? (
              <Tag icon={<CheckCircleOutlined />} color="success">
                已连接 ({dimension} 维)
              </Tag>
            ) : (
              <Tag icon={<CloseCircleOutlined />} color="error">
                未连接
              </Tag>
            )}
          </Space>
        </Form.Item>
      </Form>

      {testResultDetail && (
        <div style={{ marginTop: 16 }}>
          <Divider />
          <Alert
            message={testResultDetail.success ? '嵌入连接测试成功' : '嵌入连接测试失败'}
            description={
              <div>
                <p><strong>模式:</strong> {testResultDetail.mode === 'remote' ? '远程 API' : '本地模型'}</p>
                {testResultDetail.model && <p><strong>模型:</strong> {testResultDetail.model}</p>}
                <p><strong>向量维度:</strong> {testResultDetail.dimension || 'N/A'}</p>
                <p><strong>详细信息:</strong> {testResultDetail.details || '无'}</p>
                {testResultDetail.error && <p style={{ color: 'red' }}><strong>错误:</strong> {testResultDetail.error}</p>}
                {downloadFailed && (
                  <Alert
                    style={{ marginTop: 8 }}
                    message="模型下载失败"
                    description={
                      <div>
                        <p>本地模型需要从 HuggingFace 下载，请确保网络畅通或开启 VPN。</p>
                        <p style={{ margin: '4px 0' }}>
                          <strong>建议：</strong>
                          <ul style={{ margin: '4px 0', paddingLeft: 20 }}>
                            <li>开启 VPN 或代理后重试</li>
                            <li>设置环境变量 <code>HTTPS_PROXY=http://127.0.0.1:7890</code></li>
                            <li>或切换为远程 API 模式</li>
                          </ul>
                        </p>
                      </div>
                    }
                    type="warning"
                    showIcon
                  />
                )}
              </div>
            }
            type={testResultDetail.success ? 'success' : 'error'}
            showIcon
            closable
            onClose={() => { setTestResultDetail(null); setDownloadFailed(false); }}
          />
        </div>
      )}

      {storageTestResult && (
        <div style={{ marginTop: 16 }}>
          <Alert
            message={storageTestResult.success ? '存储连接测试成功' : '存储连接测试失败'}
            description={
              <div>
                <p><strong>存储模式:</strong> {storageTestResult.mode === 'sqlite-vec' ? 'sqlite-vec' : storageTestResult.mode}</p>
                <p><strong>向量数量:</strong> {storageTestResult.vectorCount || 0}</p>
                {storageTestResult.storagePath && <p><strong>存储路径:</strong> {storageTestResult.storagePath}</p>}
                <p><strong>详细信息:</strong> {storageTestResult.details || '无'}</p>
                {storageTestResult.error && <p style={{ color: 'red' }}><strong>错误:</strong> {storageTestResult.error}</p>}
              </div>
            }
            type={storageTestResult.success ? 'success' : 'error'}
            showIcon
            closable
            onClose={() => setStorageTestResult(null)}
          />
        </div>
      )}
    </Card>
  );
});

VectorConfigPanel.displayName = 'VectorConfigPanel';

export { VectorConfigPanel };

const LocalModelSelector: React.FC<{
  form: any;
  isDownloaded: { [key: string]: boolean };
  isDownloading: { [key: string]: boolean };
  onCheckStatus: (modelName: string) => void;
  onDownload: (modelName: string) => void;
  onModelChange?: (model: string) => void;
}> = ({ form, isDownloaded, isDownloading, onCheckStatus, onDownload, onModelChange }) => {
  const [selectedModel, setSelectedModel] = useState<string>('');

  useEffect(() => {
    const modelName = form.getFieldValue('localModel');
    if (modelName) {
      setSelectedModel(modelName);
      if (isDownloaded[modelName] === undefined) {
        onCheckStatus(modelName);
      }
    }
  }, [form, isDownloaded, onCheckStatus]);

  const currentDownloaded = selectedModel && isDownloaded[selectedModel] === true;
  const currentDownloading = selectedModel && isDownloading[selectedModel] === true;

  return (
    <div>
      <Form.Item
        name="localModel"
        label="本地模型名称"
        tooltip="Qwen3-Embedding 系列 ONNX 本地模型（0.6B/4B/8B），首次使用需从 ModelScope 下载，请根据显存大小选择"
        style={{ marginBottom: 8 }}
      >
        <Select
          placeholder="选择模型"
          listHeight={260}
          onChange={(value) => {
            setSelectedModel(value);
            if (value && isDownloaded[value] === undefined) {
              onCheckStatus(value);
            }
            onModelChange?.(value);
          }}
        >
          <Option value="onnx-community/Qwen3-Embedding-0.6B-ONNX">
            <div>
              <div>qwen3-emb-0.6b (1024 维, ~250MB)</div>
              <div style={{ fontSize: 11, color: '#999' }}>轻量首选 · 建议 4GB+ 显存 · 兼容远程 8B 降级方案</div>
              <div style={{ fontSize: 11, color: '#bbb' }}>https://modelscope.cn/models/onnx-community/Qwen3-Embedding-0.6B-ONNX</div>
            </div>
          </Option>
          <Option value="onnx-community/Qwen3-Embedding-4B-ONNX">
            <div>
              <div>qwen3-emb-4b (2560 维, ~2GB)</div>
              <div style={{ fontSize: 11, color: '#999' }}>平衡方案 · 建议 8GB+ 显存 · 精度与速度兼顾</div>
              <div style={{ fontSize: 11, color: '#bbb' }}>https://modelscope.cn/models/onnx-community/Qwen3-Embedding-4B-ONNX</div>
            </div>
          </Option>
          <Option value="onnx-community/Qwen3-Embedding-8B-ONNX">
            <div>
              <div>qwen3-emb-8b (4096 维, ~4GB)</div>
              <div style={{ fontSize: 11, color: '#999' }}>最高精度 · 建议 16GB+ 显存 · 与远程 8B 同维度</div>
              <div style={{ fontSize: 11, color: '#bbb' }}>https://modelscope.cn/models/onnx-community/Qwen3-Embedding-8B-ONNX</div>
            </div>
          </Option>
        </Select>
      </Form.Item>

      {selectedModel && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <Tag color={currentDownloaded ? 'green' : currentDownloading ? 'blue' : 'orange'}>
            {currentDownloaded ? '已下载' : currentDownloading ? '下载中...' : '未下载'}
          </Tag>
          {!currentDownloaded && (
            <Button
              size="small"
              type="primary"
              loading={currentDownloading}
              icon={<CloudServerOutlined />}
              onClick={() => onDownload(selectedModel)}
            >
              {currentDownloading ? '下载中' : '下载'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
};
