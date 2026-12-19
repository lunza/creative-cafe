import React from 'react';
import { Card, Form, Input, Select, Button, Space, Alert, AutoComplete, Table, Tag, Tooltip, Segmented, Switch, message } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../Common/AppModal';
import { SettingOutlined, SaveOutlined, PlusOutlined, EditOutlined, CopyOutlined, SearchOutlined, SyncOutlined, EyeOutlined, BulbOutlined, ToolOutlined } from '@ant-design/icons';
import { useSettingStore } from '../../stores/settingStore';
import { useAIEngineSettings } from './hooks/useAIEngineSettings';
import { AIEngineSetting, AIEngineCapabilities } from '../../types/setting';
// Spec: settings-feature-optimization-report / N8, L-5（交互式参数预设面板）
import EngineSamplingSection from './EngineSamplingSection';
// Spec: analyze-llamacpp-model-compatibility（修复 H1/H3：按模型系列预填官方推荐参数）
import { MODEL_SERIES_PRESETS, getModelSeriesPreset } from '../../../shared/modelParameterPresets';
// Spec: settings-feature-optimization-report / H-5（placeholder 引用默认值单一来源）
import { DEFAULT_ENGINE_PARAMS } from '../../../shared/settingDefaults';
// [2026-11-30] 测试连通性探测到的模型元数据（上下文窗口 / 最大输出 token）展示
import type { AIModelMetadata } from '../../../shared/types/aiModelMetadata';
// [2026-12-18] 单模型自适应适配设置（画像展示 / 手动覆盖 / 方言强度 / 自动修复 / 诊断摘要）
import { MODEL_PROFILES } from '../../../shared/modelAdaptation/modelProfiles';
import { matchModelProfile, normalizeAdaptationSettings } from '../../../shared/modelAdaptation/matchProfile';
import type { AdaptationLastDiagnostic, DialectLevel, ModelAdaptationSettings } from '../../../shared/modelAdaptation/types';

/** 模型系列下拉选项（tooltip 承载官方来源说明） */
const MODEL_SERIES_SELECT_OPTIONS = MODEL_SERIES_PRESETS.map(p => ({
  value: p.id,
  label: p.label,
  title: p.tooltip,
}));

/**
 * 将所选系列的官方推荐参数写入表单。
 *
 * 覆盖两类字段：
 * - 表单可见字段：temperature / top_p / top_k / min_p / frequency_penalty / presence_penalty
 * - 引擎级字段（无 UI，保存时经 getFieldsValue(true) 持久化）：
 *   rep_pen / dry_multiplier / dry_base / dry_allowed_length / no_repeat_ngram_size
 */
const applySeriesPreset = (
  formInstance: ReturnType<typeof Form.useForm>[0],
  seriesId?: string
): void => {
  const preset = getModelSeriesPreset(seriesId ?? formInstance.getFieldValue('model_series'));
  if (!preset) {
    message.warning('请先选择模型系列');
    return;
  }
  formInstance.setFieldsValue({
    temperature: preset.params.temperature,
    top_p: preset.params.top_p,
    top_k: preset.params.top_k,
    min_p: preset.params.min_p,
    frequency_penalty: preset.params.frequency_penalty,
    presence_penalty: preset.params.presence_penalty,
    rep_pen: preset.params.repetition_penalty,
    dry_multiplier: preset.params.dry_multiplier,
    dry_base: preset.params.dry_base,
    dry_allowed_length: preset.params.dry_allowed_length,
    no_repeat_ngram_size: preset.params.no_repeat_ngram_size,
    // 预设声明了思考联动时，把「思考模式」复位为「跟随系列」，
    // 否则引擎既有的显式 on/off 会压过预设推导（如 Hemmingway-1 需要关闭思考）。
    // 未声明 thinking 的预设不动用户选择。
    ...(preset.thinking ? { thinking_mode: 'auto' } : {}),
  });
  message.success(`已应用「${preset.label}」官方推荐参数`);
};

/**
 * 渲染引擎能力徽章（文本/视觉/思维链/工具调用）。
 * Spec: add-model-capability-detection-and-image-recognition / Task 5.1
 */
const renderCapabilityBadges = (capabilities?: AIEngineCapabilities) => {
  if (!capabilities) return null;
  return (
    <Space size={4}>
      <Tooltip title="文本生成">
        <Tag icon={<EditOutlined />} color="blue" style={{ margin: 0 }} />
      </Tooltip>
      {capabilities.supportsVision && (
        <Tooltip title="视觉/图片识别">
          <Tag icon={<EyeOutlined />} color="green" style={{ margin: 0 }} />
        </Tooltip>
      )}
      {capabilities.supportsThinking && (
        <Tooltip title="思维链/推理">
          <Tag icon={<BulbOutlined />} color="purple" style={{ margin: 0 }} />
        </Tooltip>
      )}
      {capabilities.supportsToolCalling && (
        <Tooltip title="工具调用">
          <Tag icon={<ToolOutlined />} color="orange" style={{ margin: 0 }} />
        </Tooltip>
      )}
    </Space>
  );
};

interface AIEngineSettingsPanelProps {
  form: ReturnType<typeof Form.useForm>[0];
}

/**
 * [2026-11-30] 渲染测试连通性探测到的模型元数据。
 * 只展示接口真实返回的值并标注来源；都没探测到时明确提示「未回填」，避免用户以为已生效。
 */
const renderModelMetadata = (metadata?: AIModelMetadata) => {
  if (!metadata) return null;
  const rows: React.ReactNode[] = [];
  if (metadata.contextWindow) {
    rows.push(
      <p key="context-window">
        <strong>上下文窗口:</strong> {metadata.contextWindow}
        {metadata.contextWindowSource ? `（来源: ${metadata.contextWindowSource}）` : ''}
      </p>
    );
  }
  if (metadata.maxOutputTokens) {
    rows.push(
      <p key="max-output">
        <strong>最大输出 Token:</strong> {metadata.maxOutputTokens}
        {metadata.maxOutputTokensSource ? `（来源: ${metadata.maxOutputTokensSource}）` : ''}
      </p>
    );
  }
  if (rows.length === 0) {
    rows.push(
      <p key="none" style={{ color: '#999' }}>
        <strong>模型元数据:</strong> 该接口未暴露上下文窗口/输出上限，未回填（保留原值）
      </p>
    );
  }
  return <>{rows}</>;
};

/**
 * [2026-12-18] 模型特性适配区块（单模型自适应）。
 *
 * 展示当前引擎自动匹配的画像，允许手动覆盖画像族、方言强度、自动修复与超时；
 * 显示最近一轮诊断摘要（由对话链路写入 localStorage，不记录用户原文）。
 */
const ModelAdaptationSection: React.FC<{ setting: any; activeEngine: any }> = ({ setting, activeEngine }) => {
  const [lastDiag, setLastDiag] = React.useState<AdaptationLastDiagnostic | null>(null);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    try {
      const raw = localStorage.getItem('cc:model-adaptation:last');
      if (raw) setLastDiag(JSON.parse(raw));
    } catch {
      /* 忽略损坏的诊断摘要 */
    }
  }, []);

  const normalized = normalizeAdaptationSettings(setting?.modelAdaptation);
  const matched = matchModelProfile(activeEngine?.model_name || '', normalized);

  const save = async (patch: Partial<ModelAdaptationSettings>) => {
    const current = useSettingStore.getState().setting;
    if (!current) return;
    const next = {
      ...current,
      modelAdaptation: { ...normalizeAdaptationSettings(current.modelAdaptation), ...patch },
    };
    try {
      setSaving(true);
      await useSettingStore.getState().saveSetting(next as any);
      message.success('模型特性适配设置已保存');
    } catch (err) {
      message.error(`模型特性适配设置保存失败: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      size="small"
      title="模型特性适配（单模型自适应）"
      style={{ marginTop: 16 }}
      extra={<Tag color="blue">当前识别画像：{matched.name}</Tag>}
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="每轮仅调用当前选中的模型，不引入第二个模型"
        description="通过模型画像 + 前置提示词方言（反讨好/文笔强化/抗顶撞等）+ 后置确定性校验与同模型至多 1 次定向修复，让不同模型输出体验趋于一致；关闭总开关则回退旧单模型直出（仅保留最小协议解析）。"
      />
      <Space direction="vertical" style={{ width: '100%' }} size={12}>
        <Space>
          <Switch
            checked={normalized.enabled}
            loading={saving}
            onChange={(v) => save({ enabled: v })}
          />
          <span>启用模型特性适配（默认开启）</span>
        </Space>
        <div>
          <div style={{ marginBottom: 4 }}>手动覆盖画像族（留空 = 按模型名自动匹配，当前：{matched.name} / {matched.id}）</div>
          <Select
            allowClear
            style={{ width: 320 }}
            value={normalized.profileOverride}
            placeholder={`自动匹配（${matched.name}）`}
            disabled={saving}
            onChange={(v) => save({ profileOverride: v || undefined })}
            options={MODEL_PROFILES.map(p => ({ value: p.id, label: `${p.name}（${p.id}）` }))}
          />
        </div>
        <div>
          <div style={{ marginBottom: 4 }}>方言强度</div>
          <Segmented
            value={normalized.dialectLevel}
            disabled={saving}
            onChange={(v) => save({ dialectLevel: v as DialectLevel })}
            options={[
              { label: '关闭（off）', value: 'off' },
              { label: '标准（standard）', value: 'standard' },
              { label: '强化（strong）', value: 'strong' },
            ]}
          />
        </div>
        <Space size={24} wrap>
          <Space>
            <Switch
              checked={normalized.autoRepair}
              loading={saving}
              onChange={(v) => save({ autoRepair: v })}
            />
            <span>严重违规时允许同模型 1 次定向修复</span>
          </Space>
          <Space>
            <span>修复超时：</span>
            <Select
              style={{ width: 140 }}
              value={normalized.repairTimeoutMs}
              disabled={saving}
              onChange={(v) => save({ repairTimeoutMs: Number(v) })}
              options={[
                { value: 8000, label: '8 秒' },
                { value: 15000, label: '15 秒' },
                { value: 30000, label: '30 秒' },
              ]}
            />
          </Space>
        </Space>
        <div style={{ fontSize: 12, color: '#666' }}>
          {lastDiag ? (
            <>
              <strong>最近一轮诊断：</strong>
              画像 {lastDiag.profileId} · 方言 {lastDiag.dialectLevel} · 结果 {lastDiag.severity}
              {lastDiag.repaired ? ' · 已定向修复' : ''}
              {lastDiag.issueCodes?.length ? ` · 问题 [${lastDiag.issueCodes.join(', ')}]` : ' · 无问题'}
              {` · 编译 ${lastDiag.promptBuildMs}ms · 约 ${lastDiag.estimatedTokens} tokens`}
              {lastDiag.timestamp ? ` · ${new Date(lastDiag.timestamp).toLocaleString()}` : ''}
            </>
          ) : (
            <>最近一轮诊断：暂无记录（完成一轮角色对话后在此显示，不包含对话原文）</>
          )}
        </div>
      </Space>
    </Card>
  );
};

/**
 * AI 引擎设置面板
 *
 * 从 Settings.tsx 提取，包含三部分 UI：
 * 1. 主卡片：引擎选择 + 当前引擎参数表单 + 测试连通性
 * 2. 引擎管理模态框：引擎列表（增删改查/复制/设默认）+ 引擎编辑表单
 * 3. 复制重命名模态框
 *
 * 所有业务逻辑由 useAIEngineSettings Hook 提供。
 */
const AIEngineSettingsPanel: React.FC<AIEngineSettingsPanelProps> = ({ form }) => {
  const setting = useSettingStore(s => s.setting);
  const {
    activeEngine,
    engines,
    showEngineModal,
    editingEngine,
    testResult,
    engineTestResult,
    engineModelOptions,
    engineModelLoading,
    showRenameModal,
    copyingEngine,
    newEngineName,
    nameError,
    copiedEngineId,
    engineForm,
    handleAddEngine,
    handleEditEngine,
    handleSaveEngine,
    handleDeleteEngine,
    handleSetDefaultEngine,
    handleEngineChange,
    handleCloseEngineModal,
    handleOpenEngineManager,
    handleCopyEngine,
    handleConfirmCopy,
    handleCancelCopy,
    handleEngineNameChange,
    handleTestConnection,
    handleTestEngineConnection,
    handleFetchEngineModels,
  } = useAIEngineSettings();

  return (
    <>
      <Card title="AI引擎设置" style={{ marginTop: 16 }}>
        <Form form={form} layout="vertical">
          <Form.Item label="引擎选择">
            <Space style={{ width: '100%' }}>
              <Select
                style={{ flex: 1, minWidth: '200px' }}
                value={setting?.activeEngineId}
                onChange={handleEngineChange}
                options={engines.map(engine => ({
                  label: engine.name,
                  value: engine.id,
                  capabilities: engine.capabilities,
                }))}
                optionRender={(option) => (
                  <Space size={6}>
                    <span>{option.label}</span>
                    {renderCapabilityBadges(option.data?.capabilities)}
                  </Space>
                )}
                labelRender={(props) => {
                  const engine = engines.find(e => e.id === props.value);
                  return (
                    <Space size={4}>
                      <span>{props.label}</span>
                      {renderCapabilityBadges(engine?.capabilities)}
                    </Space>
                  );
                }}
                placeholder="请选择 AI 引擎"
              />
              <Button
                icon={<SettingOutlined />}
                onClick={handleOpenEngineManager}
              >
                管理引擎
              </Button>
            </Space>
          </Form.Item>

          <Form.Item label="API地址" name="api_url">
            <Input placeholder={`例如: ${DEFAULT_ENGINE_PARAMS.apiBaseUrl}`} />
          </Form.Item>

          <Form.Item label="API密钥" name="api_key">
            <Input placeholder="请输入API密钥（可选）" />
          </Form.Item>

          <Form.Item label="模型名称" name="model_name">
            <AutoComplete
              options={engineModelOptions}
              placeholder="例如: qwen3.5-27b-heretic-v3"
              filterOption={false}
            />
          </Form.Item>

          <Form.Item
            label="模型系列参数模板"
            tooltip="手动选择模型系列，点击「应用参数模板」预填官方推荐采样参数（含 DRY/重复惩罚等引擎级字段）。来源见 docs/llamacpp-model-compat-analysis.md"
          >
            <Space.Compact style={{ width: '100%' }}>
              <Form.Item name="model_series" noStyle>
                <Select
                  allowClear
                  placeholder="选择模型系列（可选）"
                  options={MODEL_SERIES_SELECT_OPTIONS}
                />
              </Form.Item>
              <Button
                icon={<BulbOutlined />}
                onClick={() => applySeriesPreset(form)}
              >
                应用参数模板
              </Button>
            </Space.Compact>
          </Form.Item>

          <Form.Item
            label="思考强度"
            name="reasoning_effort"
            tooltip="DeepSeek V4 / V4-Flash 本地或代理部署：仅当请求携带 reasoning_effort=high/max 时模板才注入长思考指令；不传则思考极短（约几十字）。自动 = 默认 max（仅对 DeepSeek 模型且非官方 api.deepseek.com 生效）；其它模型不发送。"
          >
            <Segmented
              options={[
                { label: '自动（默认 max）', value: 'auto' },
                { label: '高', value: 'high' },
                { label: '最大', value: 'max' },
              ]}
            />
          </Form.Item>

          <Form.Item label="API密钥传输方式" name="api_key_transmission">
            <Select
              options={[
                { label: '请求头 (Authorization: Bearer)', value: 'header' },
                { label: '请求体', value: 'body' },
              ]}
            />
          </Form.Item>

          <Form.Item label="智能体模式" name="agentModeOverride" tooltip="控制该引擎是否启用智能体模式">
            <Segmented
              options={[
                { label: '自动', value: 'auto' },
                { label: '强制开启', value: 'force-on' },
                { label: '强制关闭', value: 'force-off' },
              ]}
            />
          </Form.Item>

          <Form.Item
            label="思考模式"
            name="thinking_mode"
            tooltip="控制请求是否注入 enable_thinking 思考开关。开启：请求级显式开启思考（DeepSeek V4/GLM/Qwen3 等混合思考模型在 llama.cpp 默认不思考，必须显式开启）；关闭：请求级关闭思考；跟随系列：按「模型系列参数模板」推导，若对话参数面板「思考内容处理」设为折叠展示且模型为混合思考系列（DeepSeek/Qwen3/GLM 等）则自动开启思考。"
          >
            <Segmented
              options={[
                { label: '跟随系列', value: 'auto' },
                { label: '开启', value: 'on' },
                { label: '关闭', value: 'off' },
              ]}
            />
          </Form.Item>

          <Form.Item>
            <Button
              type="primary"
              icon={<SearchOutlined />}
              onClick={() => handleFetchEngineModels(form)}
              loading={engineModelLoading}
            >
              获取模型列表
            </Button>
          </Form.Item>

          <Form.Item label="最大令牌数 (max_tokens)" name="max_tokens">
            <Input type="number" min={1} max={1000000} placeholder={`范围: 1-1000000，例如: ${DEFAULT_ENGINE_PARAMS.maxTokens}`} />
          </Form.Item>

          {/* [2026-11-30] 上下文窗口：类型早已存在（跑团上下文预算消费），本次补 UI 入口；
              「测试连通性」探测到真实值会自动覆盖回填，接口未暴露时留空不猜 */}
          <Form.Item
            label="上下文窗口 (context_window)"
            name="context_window"
            tooltip="模型实际上下文窗口（token）。0 或留空 = 未知（跑团上下文预算不裁剪）。点「测试连通性」会自动探测并回填；接口未暴露时不会猜值。"
          >
            <Input type="number" min={0} max={10000000} step={1024} placeholder="未知；例如: 32768" />
          </Form.Item>

          {/* Spec: N8/L-5 — 采样参数交互区（滑块 + 防重复三档预设 + DRY 能力门控），
              替换原 6 个纯数字输入框；字段名与保存链路一致 */}
          <EngineSamplingSection form={form} capabilities={activeEngine?.capabilities} />

          <Form.Item label="连接超时 (connection_timeout)" name="connection_timeout" tooltip="等待 AI 服务器响应头到达的最大时间（毫秒）。兼容深度思考模型首字延迟较长的情况。0 表示不限制。默认 120000ms（120秒）">
            <Input type="number" min={0} max={3600000} step={1000} placeholder="范围: 0-3600000，默认 120000（120秒），0 表示不限制" />
          </Form.Item>

          <Form.Item label="请求超时 (request_timeout)" name="request_timeout" tooltip="完整 AI 请求的最大时长（毫秒）。0 表示不限制。默认 300000ms（300秒）">
            <Input type="number" min={0} max={3600000} step={1000} placeholder="范围: 0-3600000，默认 300000（300秒），0 表示不限制" />
          </Form.Item>

          <Form.Item label="系统提示词 (system_prompt)" name="system_prompt">
            <Input.TextArea
              rows={4}
              placeholder="输入系统提示词，用于设置 AI 的行为和角色"
            />
          </Form.Item>

          <Form.Item>
            <Space>
              <Button
                type="primary"
                icon={<SyncOutlined />}
                onClick={async () => {
                  try {
                    const values = await form.validateFields();
                    // [2026-11-30] 传入主表单实例：测试成功后把探测到的模型元数据强制覆盖回填
                    handleTestConnection(values, form);
                  } catch {
                    // 表单校验失败，忽略
                  }
                }}
              >
                测试连通性
              </Button>
              {activeEngine && activeEngine.api_url && (
                <span style={{ color: '#666', fontSize: 12 }}>
                  目标: {activeEngine.api_url}
                </span>
              )}
            </Space>
          </Form.Item>

          {testResult && (
            <div style={{ marginBottom: 16 }}>
              <Alert
                message={testResult.success ? 'AI 引擎连接测试成功' : 'AI 引擎连接测试失败'}
                description={
                  <div>
                    <p><strong>API 地址:</strong> {activeEngine?.api_url || 'N/A'}</p>
                    <p><strong>模型名称:</strong> {testResult.model || activeEngine?.model_name || 'N/A'}</p>
                    <p><strong>响应时间:</strong> {testResult.responseTime ? `${testResult.responseTime}ms` : 'N/A'}</p>
                    <p><strong>详细信息:</strong> {testResult.details || '无'}</p>
                    {testResult.capabilities && (
                      <p><strong>模型能力:</strong> {renderCapabilityBadges(testResult.capabilities)}</p>
                    )}
                    {renderModelMetadata(testResult.metadata)}
                    {testResult.error && <p style={{ color: 'red', marginTop: 8 }}><strong>错误:</strong> {testResult.error}</p>}
                  </div>
                }
                type={testResult.success ? 'success' : 'error'}
                showIcon
                closable
                onClose={() => {/* testResult 由 hook 管理，这里仅触发关闭 */}}
              />
            </div>
          )}
        </Form>
      </Card>

      {/* [2026-12-18] 模型特性适配区块（单模型自适应） */}
      <ModelAdaptationSection setting={setting} activeEngine={activeEngine} />

      {/* AI 引擎管理模态框 */}
      <Modal
        title={editingEngine && (editingEngine as AIEngineSetting).id ? '编辑引擎' : editingEngine ? '添加新引擎' : 'AI 引擎管理'}
        open={showEngineModal}
        onCancel={handleCloseEngineModal}
        footer={[
          <Button key="cancel" onClick={handleCloseEngineModal}>
            取消
          </Button>,
          // Spec: settings-feature-optimization-report / M-7, IX-3（双保存路径心智梳理）：
          // 引擎 Modal 的保存是即时落盘（handleSaveEngine 直接 saveSetting），与页面底部
          // 「保存设置」按钮（聚合主表单 + 6 面板）是两条独立路径，按钮显式标注防误解
          <Button
            key="save"
            type="primary"
            icon={<SaveOutlined />}
            onClick={handleSaveEngine}
            title="即时保存：引擎配置直接写入磁盘并立即生效，无需再点击页面底部「保存设置」"
          >
            {editingEngine && (editingEngine as AIEngineSetting).id ? '保存修改（即时保存）' : '添加引擎（即时保存）'}
          </Button>,
        ].filter(Boolean)}
        width={800}
      >
        {!editingEngine ? (
          <div>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={handleAddEngine}
              style={{ marginBottom: 16 }}
            >
              添加新引擎
            </Button>
            <Table
              dataSource={engines}
              rowKey="id"
              rowClassName={(record) => record.id === copiedEngineId ? 'engine-row-highlighted' : ''}
              columns={[
                {
                  title: '引擎名称',
                  dataIndex: 'name',
                  key: 'name',
                  render: (name: string, record: AIEngineSetting) => (
                    <div>
                      <div>{name}</div>
                      {renderCapabilityBadges(record.capabilities)}
                    </div>
                  ),
                },
                {
                  title: 'API地址',
                  dataIndex: 'api_url',
                  key: 'api_url',
                  ellipsis: true,
                },
                {
                  title: '模型名称',
                  dataIndex: 'model_name',
                  key: 'model_name',
                  ellipsis: true,
                },
                {
                  title: '状态',
                  key: 'status',
                  render: (_: any, record: AIEngineSetting) => (
                    <Space>
                      {record.id === setting?.activeEngineId && <span style={{ color: 'blue' }}>当前激活</span>}
                      {record.id === setting?.defaultEngineId && <span style={{ color: 'green' }}>默认</span>}
                    </Space>
                  ),
                },
                {
                  title: '操作',
                  key: 'action',
                  width: 280,
                  render: (_: any, record: AIEngineSetting) => (
                    <Space size="small">
                      <Button
                        size="small"
                        icon={<CopyOutlined />}
                        onClick={() => handleCopyEngine(record)}
                      >
                        复制
                      </Button>
                      <Button
                        size="small"
                        icon={<EditOutlined />}
                        onClick={() => handleEditEngine(record)}
                      >
                        编辑
                      </Button>
                      <Button
                        size="small"
                        danger
                        onClick={() => handleDeleteEngine(record.id)}
                      >
                        删除
                      </Button>
                      {record.id !== setting?.defaultEngineId && (
                        <Button
                          size="small"
                          onClick={() => handleSetDefaultEngine(record.id)}
                        >
                          设置默认
                        </Button>
                      )}
                    </Space>
                  ),
                },
              ]}
            />
          </div>
        ) : (
          <Form form={engineForm} layout="vertical">
            <Form.Item label="引擎名称" name="name" rules={[{ required: true, message: '请输入引擎名称' }]}>
              <Input placeholder="请输入引擎名称" />
            </Form.Item>
            <Form.Item label="API地址" name="api_url" rules={[{ required: true, message: '请输入API地址' }]}>
              <Input placeholder={`例如: ${DEFAULT_ENGINE_PARAMS.apiBaseUrl}`} />
            </Form.Item>
            <Form.Item label="API密钥" name="api_key">
              <Input placeholder="请输入API密钥（可选）" />
            </Form.Item>
            <Form.Item label="模型名称" name="model_name" rules={[{ required: true, message: '请输入模型名称' }]}>
              <AutoComplete
                options={engineModelOptions}
                placeholder="例如: qwen3.5-27b-heretic-v3"
                filterOption={false}
              />
            </Form.Item>
            <Form.Item
              label="模型系列参数模板"
              tooltip="手动选择模型系列预填官方推荐采样参数（新建时选择即预填；编辑已有引擎时点击「应用参数模板」确认覆盖，含 DRY/重复惩罚等引擎级字段）"
            >
              <Space.Compact style={{ width: '100%' }}>
                <Form.Item name="model_series" noStyle>
                  <Select
                    allowClear
                    placeholder="选择模型系列（可选）"
                    options={MODEL_SERIES_SELECT_OPTIONS}
                    onChange={(value) => {
                      // 新建引擎：选择系列即预填；编辑引擎：仅记录选择，点击按钮确认应用
                      const isEditingEngine = !!(editingEngine as AIEngineSetting | undefined)?.id;
                      if (!isEditingEngine && value) {
                        applySeriesPreset(engineForm, value);
                      }
                    }}
                  />
                </Form.Item>
                <Button
                  icon={<BulbOutlined />}
                  onClick={() => applySeriesPreset(engineForm)}
                >
                  应用参数模板
                </Button>
              </Space.Compact>
            </Form.Item>
            <Form.Item label="API密钥传输方式" name="api_key_transmission">
              <Select
                options={[
                  { label: '请求头 (Authorization: Bearer)', value: 'header' },
                  { label: '请求体', value: 'body' },
                ]}
              />
            </Form.Item>
            <Form.Item label="智能体模式" name="agentModeOverride" tooltip="控制该引擎是否启用智能体模式">
              <Segmented
                options={[
                  { label: '自动', value: 'auto' },
                  { label: '强制开启', value: 'force-on' },
                  { label: '强制关闭', value: 'force-off' },
                ]}
              />
            </Form.Item>
            <Form.Item
              label="思考模式"
              name="thinking_mode"
              tooltip="控制请求是否注入 enable_thinking 思考开关。开启：请求级显式开启思考（DeepSeek V4/GLM/Qwen3 等混合思考模型在 llama.cpp 默认不思考，必须显式开启）；关闭：请求级关闭思考；跟随系列：按「模型系列参数模板」推导，若对话参数面板「思考内容处理」设为折叠展示且模型为混合思考系列（DeepSeek/Qwen3/GLM 等）则自动开启思考。"
            >
              <Segmented
                options={[
                  { label: '跟随系列', value: 'auto' },
                  { label: '开启', value: 'on' },
                  { label: '关闭', value: 'off' },
                ]}
              />
            </Form.Item>
            <Form.Item
              label="思考强度"
              name="reasoning_effort"
              tooltip="DeepSeek V4 / V4-Flash 本地或代理部署：仅当请求携带 reasoning_effort=high/max 时模板才注入长思考指令；不传则思考极短（约几十字）。自动 = 默认 max（仅对 DeepSeek 模型且非官方 api.deepseek.com 生效）；其它模型不发送。"
            >
              <Segmented
                options={[
                  { label: '自动（默认 max）', value: 'auto' },
                  { label: '高', value: 'high' },
                  { label: '最大', value: 'max' },
                ]}
              />
            </Form.Item>
            <Form.Item>
              <Button
                type="primary"
                icon={<SearchOutlined />}
                onClick={() => handleFetchEngineModels(engineForm)}
                loading={engineModelLoading}
              >
                获取模型列表
              </Button>
            </Form.Item>
            <Form.Item label="最大令牌数 (max_tokens)" name="max_tokens">
              <Input type="number" min={1} max={1000000} placeholder={`范围: 1-1000000，例如: ${DEFAULT_ENGINE_PARAMS.maxTokens}`} />
            </Form.Item>
            {/* [2026-11-30] 上下文窗口（弹窗内同样可编辑）；测试连通性探测到真实值自动覆盖回填 */}
            <Form.Item
              label="上下文窗口 (context_window)"
              name="context_window"
              tooltip="模型实际上下文窗口（token）。0 或留空 = 未知（跑团上下文预算不裁剪）。点「测试连通性」会自动探测并回填；接口未暴露时不会猜值。"
            >
              <Input type="number" min={0} max={10000000} step={1024} placeholder="未知；例如: 32768" />
            </Form.Item>
            {/* Spec: N8/L-5 — 与主表单同一采样参数交互区；能力取「引擎既有能力
                ∪ Modal 内测试连通性探测到的能力」，测试后 DRY/重复惩罚滑块即时显现 */}
            <EngineSamplingSection
              form={engineForm}
              capabilities={{
                ...(editingEngine as AIEngineSetting | undefined)?.capabilities,
                ...engineTestResult?.capabilities,
              }}
            />
            <Form.Item label="连接超时 (connection_timeout)" name="connection_timeout" tooltip="等待 AI 服务器响应头到达的最大时间（毫秒）。兼容深度思考模型首字延迟较长的情况。0 表示不限制。默认 120000ms（120秒）">
              <Input type="number" min={0} max={3600000} step={1000} placeholder="范围: 0-3600000，默认 120000（120秒），0 表示不限制" />
            </Form.Item>
            <Form.Item label="请求超时 (request_timeout)" name="request_timeout" tooltip="完整 AI 请求的最大时长（毫秒）。0 表示不限制。默认 300000ms（300秒）">
              <Input type="number" min={0} max={3600000} step={1000} placeholder="范围: 0-3600000，默认 300000（300秒），0 表示不限制" />
            </Form.Item>
            <Form.Item label="系统提示词 (system_prompt)" name="system_prompt">
              <Input.TextArea
                rows={4}
                placeholder="输入系统提示词，用于设置 AI 的行为和角色"
              />
            </Form.Item>

            <Form.Item>
              <Space>
                <Button type="primary" onClick={() => handleTestEngineConnection(engineForm)} icon={<SyncOutlined />}>
                  测试连通性
                </Button>
                {engineForm.getFieldValue('api_url') && (
                  <span style={{ color: '#666', fontSize: 12 }}>
                    目标: {engineForm.getFieldValue('api_url')}
                  </span>
                )}
              </Space>
            </Form.Item>

            {engineTestResult && (
              <div style={{ marginBottom: 16 }}>
                <Alert
                  message={engineTestResult.success ? '引擎连接测试成功' : '引擎连接测试失败'}
                  description={
                    <div>
                      <p><strong>API 地址:</strong> {engineForm.getFieldValue('api_url') || 'N/A'}</p>
                      <p><strong>模型名称:</strong> {engineTestResult.model || engineForm.getFieldValue('model_name') || 'N/A'}</p>
                      <p><strong>响应时间:</strong> {engineTestResult.responseTime ? `${engineTestResult.responseTime}ms` : 'N/A'}</p>
                      <p><strong>详细信息:</strong> {engineTestResult.details || '无'}</p>
                      {engineTestResult.capabilities && (
                        <p><strong>模型能力:</strong> {renderCapabilityBadges(engineTestResult.capabilities)}</p>
                      )}
                      {renderModelMetadata(engineTestResult.metadata)}
                      {engineTestResult.error && <p style={{ color: 'red', marginTop: 8 }}><strong>错误:</strong> {engineTestResult.error}</p>}
                    </div>
                  }
                  type={engineTestResult.success ? 'success' : 'error'}
                  showIcon
                />
              </div>
            )}
          </Form>
        )}
      </Modal>

      {/* 引擎重命名对话框 */}
      <Modal
        title="复制引擎 - 重命名"
        open={showRenameModal}
        onCancel={handleCancelCopy}
        onOk={handleConfirmCopy}
        okText="确认复制"
        cancelText="取消"
        width={500}
        style={{ zIndex: 1001 }}
      >
        <div style={{ marginBottom: 16 }}>
          <p>正在复制引擎: <strong>{copyingEngine?.name}</strong></p>
          <p>请为新引擎输入名称：</p>
        </div>
        <Input
          value={newEngineName}
          onChange={handleEngineNameChange}
          placeholder="请输入新引擎名称"
          status={nameError ? 'error' : undefined}
          onPressEnter={handleConfirmCopy}
          autoFocus
        />
        {nameError && (
          <div style={{ color: '#ff4d4f', marginTop: 8, fontSize: 14 }}>
            {nameError}
          </div>
        )}
      </Modal>
    </>
  );
};

export default AIEngineSettingsPanel;
