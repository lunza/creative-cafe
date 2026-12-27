/**
 * ForbiddenWordsSettings — 禁词提示词注入设置面板
 *
 * Spec: add-forbidden-words-prompt / Task 4
 * Spec: enforce-forbidden-words-and-dialogue-naturalness / Task 2（执行模式 + 对话自然度分组）
 *
 * 职责：
 *  1. 全局开关（启用禁词提示词注入）→ forbiddenWords.enabled
 *  2. 禁词类别管理（添加/编辑/删除/导入/导出）→ forbiddenWords.categories
 *  3. 输出合规执行模式（prompt-only / retry / retry-and-replace）→ forbiddenWords.enforcement 等
 *  4. 对话自然度分组（去AI味开关 + 采样预设开关）→ dialogueNaturalness
 *  5. 人类表达基线子块（采集开关 + 样本预算 + 校准弹窗）→ humanStyle
 *     [2026-10-29] Spec: build-human-style-sample-calibration / Task 8
 *
 * 配置读写方式（与 TagAutocompleteSettings / WebSearchSettings 一致）：
 *  - 读取：useSettingStore 的 setting.forbiddenWords（Zustand store）
 *  - 保存：通过 forwardRef + useImperativeHandle 暴露 getFormValues() / getDialogueNaturalnessValues()，
 *          由 Settings.tsx 的 handleSave 合并到 updatedSetting 中保存
 */
import { forwardRef, useImperativeHandle, useState, useCallback, useRef, useEffect } from 'react';
import { Card, Form, Input, InputNumber, Radio, Button, Select, Switch, Space, Typography, Tooltip, message, Popconfirm, Collapse, Empty, Tag } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../Common/AppModal';
import {
  PlusOutlined,
  DeleteOutlined,
  EditOutlined,
  ImportOutlined,
  ExportOutlined,
  QuestionCircleOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { useSettingStore } from '../../stores/settingStore';
import type { ForbiddenWordsConfig, ForbiddenWordCategory, ForbiddenWordsEnforcement } from '@shared/types/forbiddenWords';
import { DEFAULT_FORBIDDEN_WORDS_CONFIG, DEFAULT_ENFORCEMENT, DEFAULT_REPLACEMENT_TEXT, DEFAULT_MAX_RETRIES } from '@shared/types/forbiddenWords';
import type { DialogueNaturalnessConfig } from '../../types/setting';
// Spec: settings-feature-optimization-report / M-1（脏检测：键序无关的表单值深度比较）
import { areFormValuesEqual } from './settingMapper';
// Spec: settings-feature-optimization-report / M-2, CR-2（面板骨架收敛到共享 hook）
import { useSettingsPanel } from './hooks/useSettingsPanel';
// [2026-10-29] Spec: build-human-style-sample-calibration / Task 8
// 人类表达基线：设置子块（采集开关 + 样本预算 + 状态）/ 校准弹窗
import type { HumanStyleConfig, HumanStyleStatus } from '@shared/types/humanStyle';
import {
  HUMAN_STYLE_DEFAULT_SAMPLE_BUDGET_CHARS,
  HUMAN_STYLE_MAX_SAMPLE_BUDGET_CHARS,
  HUMAN_STYLE_MIN_SAMPLE_BUDGET_CHARS,
} from '@shared/types/humanStyle';
import HumanStyleCalibrationModal from './HumanStyleCalibrationModal';
import { useUIStore } from '../../stores/uiStore';

const { Text, Paragraph } = Typography;
const { TextArea } = Input;

/**
 * BlockedWordsSettings 暴露给父组件的 ref 接口。
 * 保留旧文件名以兼容 Settings.tsx 导入。
 */
export interface BlockedWordsSettingsRef {
  getFormValues: () => ForbiddenWordsConfig | undefined;
  /** 对话自然度配置（Spec: enforce-forbidden-words-and-dialogue-naturalness / Task 2） */
  getDialogueNaturalnessValues: () => DialogueNaturalnessConfig | undefined;
  /** [2026-10-29] Spec: build-human-style-sample-calibration / Task 8（人类表达基线配置） */
  getHumanStyleValues: () => HumanStyleConfig;
  /** Spec: settings-feature-optimization-report / M-1, UI-1（保存按钮脏检测：表单 + 本地 state 与快照比较） */
  isDirty: () => boolean;
  /** Spec: settings-feature-optimization-report / UI-3（统一重置契约：复位为默认配置） */
  resetFields: () => void;
  /** Spec: settings-feature-optimization-report / M-9（保存失败后还原为 store 中上次保存的值） */
  refreshFromStore: () => void;
}

interface BlockedWordsSettingsProps {
  /** Spec: M-1 — 脏状态变化时通知父组件（驱动保存按钮三态化） */
  onDirtyChange?: (dirty: boolean) => void;
}

/** L-2/IX-5：表单值类型 = 禁词域 + 对话自然度跨域字段（dn_ 前缀标识） */
type ExtendedForbiddenWordsConfig = ForbiddenWordsConfig & {
  dn_deAiEnabled: boolean;
  dn_samplingPresetEnabled: boolean;
  dn_stateMaxDelta: number;
  dn_stateDecayEnabled: boolean;
  dn_stateDecayStep: number;
  // [2026-10-29] Spec: build-human-style-sample-calibration / Task 8（humanStyle 域跨域字段）
  dn_humanStyleCollectEnabled: boolean;
  dn_humanStyleSampleBudget: number;
};

/** JSON 文件选择对话框过滤器 */
const JSON_FILE_FILTERS = [
  { name: 'JSON 文件', extensions: ['json'] },
  { name: '所有文件', extensions: ['*'] },
];

/** 空类别模板 */
const EMPTY_CATEGORY: ForbiddenWordCategory = {
  name: '',
  description: '',
  words: [],
  note: '',
};

/**
 * 禁词提示词注入设置面板。
 * 保留旧文件名 BlockedWordsSettings 以兼容 Settings.tsx 的导入引用。
 */
const BlockedWordsSettings = forwardRef<BlockedWordsSettingsRef, BlockedWordsSettingsProps>(({ onDirtyChange }, ref) => {
  // 本地类别列表状态
  const [categories, setCategories] = useState<ForbiddenWordCategory[]>([]);
  // 类别编辑 Modal 可见性
  const [modalVisible, setModalVisible] = useState(false);
  // 当前编辑的类别索引（-1 表示添加新模式）
  const [editingIndex, setEditingIndex] = useState(-1);
  // 编辑表单数据
  const [editForm, setEditForm] = useState<ForbiddenWordCategory>({ ...EMPTY_CATEGORY });
  // 【重点标记 - IX-5 表单外受控 Switch 纳入表单（L-2）】去AI味/采样预设两开关
  // 原为表单外受控 Switch（本地 state 驱动），form.getFieldsValue() 无该字段，
  // dirty 检测/重置全靠 isExtraDirty/onResetExtras 旁路补丁。现改表单字段
  // dn_deAiEnabled / dn_samplingPresetEnabled（dn_ 前缀标识跨域）：脏检测/重置
  // 走 hook 统一的表单值比较，经 excludeSaveFields 从 forbiddenWords 域输出剔除，
  // 仍由 getDialogueNaturalnessValues 独立通道保存（不污染 settings.json 域结构）。
  const initialCategoriesRef = useRef<ForbiddenWordCategory[] | null>(null);

  const { form, refHandle } = useSettingsPanel<ExtendedForbiddenWordsConfig>({
    configKey: 'forbiddenWords',
    defaults: {
      ...DEFAULT_FORBIDDEN_WORDS_CONFIG,
      dn_deAiEnabled: true,
      dn_samplingPresetEnabled: false,
      dn_stateMaxDelta: 10,
      dn_stateDecayEnabled: false,
      dn_stateDecayStep: 2,
      // [2026-10-29] Spec: build-human-style-sample-calibration / Task 8
      dn_humanStyleCollectEnabled: true,
      dn_humanStyleSampleBudget: HUMAN_STYLE_DEFAULT_SAMPLE_BUDGET_CHARS,
    } as ExtendedForbiddenWordsConfig,
    onDirtyChange,
    // 兼容旧配置：已保存的配置中 categories 为空时，从默认配置继承
    // （解决已持久化的 categories:[] 覆盖代码默认值的问题）
    buildInitialValues: (saved) => ({
      ...DEFAULT_FORBIDDEN_WORDS_CONFIG,
      ...(saved || {}),
      categories: (saved?.categories && saved.categories.length > 0)
        ? saved.categories
        : DEFAULT_FORBIDDEN_WORDS_CONFIG.categories,
      // 对话自然度表单字段：存量配置缺字段取默认语义（deAiEnabled 默认开 / samplingPresetEnabled 默认关 / stateMaxDelta 默认 10）
      dn_deAiEnabled: useSettingStore.getState().setting?.dialogueNaturalness?.deAiEnabled !== false,
      dn_samplingPresetEnabled: useSettingStore.getState().setting?.dialogueNaturalness?.samplingPresetEnabled === true,
      dn_stateMaxDelta: useSettingStore.getState().setting?.dialogueNaturalness?.stateMaxDelta ?? 10,
      // 状态衰减：默认关闭，步长默认 2
      dn_stateDecayEnabled: useSettingStore.getState().setting?.dialogueNaturalness?.stateDecay?.enabled === true,
      dn_stateDecayStep: useSettingStore.getState().setting?.dialogueNaturalness?.stateDecay?.step ?? 2,
      // [2026-10-29] Spec: build-human-style-sample-calibration / Task 8
      // 人类表达基线：存量配置缺字段取默认语义（采集默认开 / 预算默认 6000）
      dn_humanStyleCollectEnabled: useSettingStore.getState().setting?.humanStyle?.collectEnabled !== false,
      dn_humanStyleSampleBudget:
        useSettingStore.getState().setting?.humanStyle?.sampleBudgetChars ?? HUMAN_STYLE_DEFAULT_SAMPLE_BUDGET_CHARS,
    }),
    // 重置值：表单字段（含 dn_*）一并复位默认语义
    buildResetValues: () => ({
      ...DEFAULT_FORBIDDEN_WORDS_CONFIG,
      dn_deAiEnabled: true,
      dn_samplingPresetEnabled: false,
      dn_stateMaxDelta: 10,
      dn_stateDecayEnabled: false,
      dn_stateDecayStep: 2,
      // [2026-10-29] Spec: build-human-style-sample-calibration / Task 8
      dn_humanStyleCollectEnabled: true,
      dn_humanStyleSampleBudget: HUMAN_STYLE_DEFAULT_SAMPLE_BUDGET_CHARS,
    }),
    // 保存值用本地列表状态（表单内 categories 字段仅承载展示值）
    getExtraSaveValues: () => ({ categories }),
    // dn_* 属 dialogueNaturalness / humanStyle 域，剔除出 forbiddenWords 域输出
    excludeSaveFields: [
      'dn_deAiEnabled',
      'dn_samplingPresetEnabled',
      'dn_stateMaxDelta',
      'dn_stateDecayEnabled',
      'dn_stateDecayStep',
      // [2026-10-29] Spec: build-human-style-sample-calibration / Task 8
      'dn_humanStyleCollectEnabled',
      'dn_humanStyleSampleBudget',
    ],
    // 本地 state 脏检测（表单值比较之外的补充，仅余 categories）
    isExtraDirty: () => {
      if (initialCategoriesRef.current && !areFormValuesEqual(categories, initialCategoriesRef.current)) return true;
      return false;
    },
    // UI-3：本地 state 复位（dn_* 表单字段由 hook resetFields 经 buildResetValues 复位）
    onResetExtras: () => {
      const defaultCategories = DEFAULT_FORBIDDEN_WORDS_CONFIG.categories || [];
      setCategories(defaultCategories);
      initialCategoriesRef.current = defaultCategories;
    },
    // 每次初始化（setting 变化 effect / M-9 回滚）后同步本地 state 与快照
    onInitialized: (initialValues) => {
      setCategories(initialValues.categories || []);
      initialCategoriesRef.current = initialValues.categories || [];
    },
  });
  // 暴露 ref 契约给父组件（Spec: M-1/UI-1 + UI-3 + M-9 + M-2 共享 hook）
  // dn_* 表单值 → DialogueNaturalnessConfig 映射（缺省取默认语义，与原本地 state 一致）
  useImperativeHandle(ref, () => ({
    ...refHandle,
    getDialogueNaturalnessValues: (): DialogueNaturalnessConfig => ({
      deAiEnabled: form.getFieldValue('dn_deAiEnabled') !== false,
      samplingPresetEnabled: form.getFieldValue('dn_samplingPresetEnabled') === true,
      stateMaxDelta: form.getFieldValue('dn_stateMaxDelta') ?? 10,
      stateDecay: {
        enabled: form.getFieldValue('dn_stateDecayEnabled') === true,
        step: form.getFieldValue('dn_stateDecayStep') ?? 2,
      },
    }),
    // [2026-10-29] Spec: build-human-style-sample-calibration / Task 8
    // dn_* 表单值 → HumanStyleConfig 映射（缺字段取默认语义：采集开 / 预算 6000）
    getHumanStyleValues: (): HumanStyleConfig => ({
      collectEnabled: form.getFieldValue('dn_humanStyleCollectEnabled') !== false,
      sampleBudgetChars:
        form.getFieldValue('dn_humanStyleSampleBudget') ?? HUMAN_STYLE_DEFAULT_SAMPLE_BUDGET_CHARS,
    }),
  }), [refHandle, form]);

  // ===== [2026-10-29] Spec: build-human-style-sample-calibration / Task 8 =====
  // 人类表达基线：采集状态展示 + 校准弹窗开关
  const [humanStyleStatus, setHumanStyleStatus] = useState<HumanStyleStatus | null>(null);
  const [humanStyleStatusError, setHumanStyleStatusError] = useState(false);
  const [calibrationOpen, setCalibrationOpen] = useState(false);
  const [calibrationTab, setCalibrationTab] = useState<'analysis' | 'samples'>('analysis');

  /** 刷新采集状态（读取失败只降级展示，不影响面板其他部分） */
  const refreshHumanStyleStatus = useCallback(async () => {
    try {
      const latest = await window.electronAPI.humanStyle.getStatus();
      setHumanStyleStatus(latest);
      setHumanStyleStatusError(false);
    } catch {
      setHumanStyleStatus(null);
      setHumanStyleStatusError(true);
    }
  }, []);

  useEffect(() => {
    void refreshHumanStyleStatus();
  }, [refreshHumanStyleStatus]);

  /** 打开校准弹窗（指定初始页签） */
  const openCalibration = useCallback((tab: 'analysis' | 'samples') => {
    setCalibrationTab(tab);
    setCalibrationOpen(true);
  }, []);

  /** 关闭弹窗后刷新状态（采集/验收结果可能在弹窗内变化） */
  const closeCalibration = useCallback(() => {
    setCalibrationOpen(false);
    void refreshHumanStyleStatus();
  }, [refreshHumanStyleStatus]);

  /** 清除全部样本 */
  const handleClearHumanStyleSamples = useCallback(async () => {
    try {
      await window.electronAPI.humanStyle.clear();
      message.success('已清除样本');
      await refreshHumanStyleStatus();
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : '未知错误';
      message.error(`清除样本失败：${errorMsg}`);
    }
  }, [refreshHumanStyleStatus]);

  /** 基线状态徽标（collecting 灰 / reviewing 橙 / approved 绿） */
  const renderHumanStyleBadge = () => {
    const profile = humanStyleStatus?.profile;
    if (!profile || profile.status === 'collecting') {
      return <Tag>未开始验收</Tag>;
    }
    if (profile.status === 'reviewing') {
      return <Tag color="orange">待验收</Tag>;
    }
    return (
      <Tag color="green">
        已通过
        {profile.approvedAt ? ` · ${new Date(profile.approvedAt).toLocaleString()}` : ''}
        （本期尚未接入对话）
      </Tag>
    );
  };

  // ===== 类别编辑 Modal 操作 =====

  /** 打开添加类别 Modal */
  const handleOpenAdd = useCallback(() => {
    setEditForm({ ...EMPTY_CATEGORY });
    setEditingIndex(-1);
    setModalVisible(true);
  }, []);

  /** 打开编辑类别 Modal */
  const handleOpenEdit = useCallback((index: number) => {
    setEditForm({ ...categories[index] });
    setEditingIndex(index);
    setModalVisible(true);
  }, [categories]);

  /** 保存类别（添加或编辑） */
  const handleSaveCategory = useCallback(() => {
    const { name, description, words } = editForm;
    if (!name.trim()) {
      message.warning('请输入类别名称');
      return;
    }
    if (!description.trim()) {
      message.warning('请输入类别描述');
      return;
    }

    const cleanedWords = (words || [])
      .map(w => w.trim())
      .filter(w => w.length > 0);

    if (cleanedWords.length === 0) {
      message.warning('请输入至少一个禁词');
      return;
    }

    const category: ForbiddenWordCategory = {
      name: name.trim(),
      description: description.trim(),
      words: cleanedWords,
      note: editForm.note?.trim() || undefined,
    };

    setCategories(prev => {
      const next = [...prev];
      if (editingIndex >= 0) {
        next[editingIndex] = category;
      } else {
        next.push(category);
      }
      return next;
    });

    setModalVisible(false);
    message.success(editingIndex >= 0 ? '类别已更新' : '类别已添加');
  }, [editForm, editingIndex]);

  /** 删除类别 */
  const handleDeleteCategory = useCallback((index: number) => {
    setCategories(prev => prev.filter((_, i) => i !== index));
    message.success('类别已删除');
  }, []);

  /** 清空所有类别 */
  const handleClearAll = useCallback(() => {
    setCategories([]);
    message.success('已清空所有类别');
  }, []);

  // ===== 导入导出 =====

  /** 导入类别列表（JSON 文件，合并模式） */
  const handleImport = useCallback(async () => {
    try {
      const filePath = await window.electronAPI.file.selectFile(JSON_FILE_FILTERS);
      if (!filePath) return;

      const content = await window.electronAPI.file.read(filePath);
      let imported: ForbiddenWordCategory[];
      try {
        const parsed = JSON.parse(content);
        if (parsed.categories && Array.isArray(parsed.categories)) {
          imported = parsed.categories;
        } else if (Array.isArray(parsed)) {
          imported = parsed;
        } else {
          message.error('无效的导入格式：需要 { categories: [...] } 或 [...]');
          return;
        }
      } catch {
        message.error('JSON 解析失败，请检查文件格式');
        return;
      }

      // 验证每个类别基本结构
      const valid = imported.filter(
        (c: any) => c.name && c.description && Array.isArray(c.words) && c.words.length > 0,
      );
      if (valid.length === 0) {
        message.error('导入文件中没有有效的类别数据');
        return;
      }

      // 合并（去重：同名类别不重复添加）
      const existingNames = new Set(categories.map(c => c.name));
      const newCategories = valid.filter((c: ForbiddenWordCategory) => !existingNames.has(c.name));

      if (newCategories.length === 0) {
        message.info('所有类别已存在，无需重复导入');
        return;
      }

      setCategories(prev => [...prev, ...newCategories]);
      message.success(`成功导入 ${newCategories.length} 个类别${valid.length !== newCategories.length ? `（${valid.length - newCategories.length} 个重复已跳过）` : ''}`);
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : '未知错误';
      message.error(`导入失败：${errorMsg}`);
    }
  }, [categories]);

  /** 导出类别列表（JSON 文件） */
  const handleExport = useCallback(async () => {
    if (categories.length === 0) {
      message.warning('没有可导出的类别');
      return;
    }

    try {
      const exportData = JSON.stringify({ categories }, null, 2);
      const filePath = await window.electronAPI.file.selectFile(JSON_FILE_FILTERS);
      if (!filePath) return;

      const finalPath = filePath.endsWith('.json') ? filePath : `${filePath}.json`;
      const result = await window.electronAPI.file.write(finalPath, exportData);
      if (result.success) {
        message.success(`已导出 ${categories.length} 个类别到 ${finalPath}`);
      } else {
        message.error(`导出失败：${result.error || '未知错误'}`);
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : '未知错误';
      message.error(`导出失败：${errorMsg}`);
    }
  }, [categories]);

  return (
    <Card
      title={
        <Space>
          <WarningOutlined />
          <span>内容约束（禁词提示词注入）</span>
        </Space>
      }
      style={{ marginTop: 16 }}
    >
      {/* 顶部说明 */}
      <div
        style={{
          marginBottom: 16,
          padding: '12px 16px',
          background: 'rgba(239, 68, 68, 0.08)',
          borderRadius: '8px',
          border: '1px solid rgba(239, 68, 68, 0.2)',
        }}
      >
        <Paragraph style={{ margin: 0, fontSize: '13px', color: '#9ca3af' }}>
          启用后，系统会在 AI 提示词末尾追加「Forbidden Word List」指令块，
          引导 AI 在生成回复时主动避开指定词汇，而非事后替换。
          建议按类别（如宗教术语、极端情绪标签等）组织禁词，并为每个类别提供
          清晰的行为描述和替代表达建议（Show, Don't Tell）。
          默认关闭，开启后请测试对话确认效果符合预期。
        </Paragraph>
      </div>

      <Form form={form} layout="vertical">
        {/* ==================== 全局开关 ==================== */}
        <Form.Item
          name="enabled"
          label="启用内容约束"
          valuePropName="checked"
          tooltip="开启后，系统 prompt 末尾会追加 Forbidden Word List 指令块"
        >
          <Switch />
        </Form.Item>

        {/* ==================== 输出合规执行模式 ==================== */}
        <Form.Item
          name="enforcement"
          label={
            <Space>
              <span>输出合规执行模式</span>
              <Tooltip title="提示词注入是软约束，模型仍可能输出禁词。执行模式决定命中后的处理策略；仅 retry-and-replace 能保证 100% 合规">
                <QuestionCircleOutlined />
              </Tooltip>
            </Space>
          }
          initialValue={DEFAULT_ENFORCEMENT}
        >
          <Radio.Group>
            <Space direction="vertical">
              <Radio value="prompt-only">
                仅提示词约束（软约束） — 命中后仅记录日志，不处理
              </Radio>
              <Radio value="retry">
                命中后自动重试 — 带违规反馈重新生成，超限后保留原文
              </Radio>
              <Radio value="retry-and-replace">
                重试 + 硬替换（默认，100% 合规） — 重试超限后替换命中词入库
              </Radio>
            </Space>
          </Radio.Group>
        </Form.Item>

        {/* 替换文本 / 重试次数：按执行模式条件显示 */}
        <Form.Item noStyle shouldUpdate={(prev, cur) => prev.enforcement !== cur.enforcement}>
          {({ getFieldValue }) => {
            const enforcement: ForbiddenWordsEnforcement =
              getFieldValue('enforcement') || DEFAULT_ENFORCEMENT;
            return (
              <Space direction="vertical" style={{ width: '100%' }} size={12}>
                {enforcement === 'retry-and-replace' && (
                  <Form.Item
                    name="replacementText"
                    label={
                      <Space>
                        <span>替换文本</span>
                        <Tooltip title="重试超限后，命中词将替换为此文本（默认 ***）">
                          <QuestionCircleOutlined />
                        </Tooltip>
                      </Space>
                    }
                    initialValue={DEFAULT_REPLACEMENT_TEXT}
                    style={{ marginBottom: 0 }}
                  >
                    <Input placeholder="***" style={{ maxWidth: 240 }} />
                  </Form.Item>
                )}
                {enforcement !== 'prompt-only' && (
                  <Form.Item
                    name="maxRetries"
                    label={
                      <Space>
                        <span>合规重试上限</span>
                        <Tooltip title="命中禁词后最多重新生成的次数（1-5，默认 2）">
                          <QuestionCircleOutlined />
                        </Tooltip>
                      </Space>
                    }
                    initialValue={DEFAULT_MAX_RETRIES}
                    style={{ marginBottom: 0 }}
                  >
                    <InputNumber min={1} max={5} precision={0} style={{ width: 120 }} />
                  </Form.Item>
                )}
              </Space>
            );
          }}
        </Form.Item>
      {/* ==================== 对话自然度分组 ==================== */}
      {/* L-2/IX-5：两开关原为表单外受控 Switch（本地 state），现纳入表单字段 dn_*
          （dn_ 前缀标识跨域）：脏检测/重置走 hook 统一表单值比较，保存时经
          excludeSaveFields 从 forbiddenWords 域输出剔除，由 getDialogueNaturalnessValues
          独立通道映射回 dialogueNaturalness 域（不污染 settings.json 域结构）。
          注：antd v7 Divider orientation 类型损坏（TagRagSettings 同款存量错误），改用样式标题 */}
      <div style={{ margin: '20px 0 12px', paddingBottom: 8, fontWeight: 600, fontSize: 14, borderBottom: '1px solid rgba(128, 128, 128, 0.2)' }}>
        对话自然度
      </div>
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Form.Item
          name="dn_deAiEnabled"
          valuePropName="checked"
          style={{ marginBottom: 0 }}
          label={
            <span>
              <Text strong>对话去AI味</Text>
              <Paragraph style={{ margin: '2px 0 0', fontSize: 12, color: '#9ca3af', fontWeight: 'normal' }}>
                注入真人化说话方式约束（RP 词表 + 27 种 AI 写作模式修正），降低对话的机器感
              </Paragraph>
            </span>
          }
        >
          <Switch />
        </Form.Item>
        <Form.Item
          name="dn_samplingPresetEnabled"
          valuePropName="checked"
          style={{ marginBottom: 0 }}
          label={
            <span>
              <Text strong>对话采样预设（按模型系列）</Text>
              <Paragraph style={{ margin: '2px 0 0', fontSize: 12, color: '#9ca3af', fontWeight: 'normal' }}>
                按当前引擎模型系列覆盖请求采样参数（qwen: temp 0.7 / top_p 0.8；gemma: temp 1.0 / top_p 0.95），
                仅影响请求体，不修改引擎配置。默认关闭
              </Paragraph>
            </span>
          }
        >
          <Switch />
        </Form.Item>
        {/* Spec: optimize-dialogue-state-system-and-coordination / Task 9.4
            数值状态系统单轮单键 delta 钳制上限（度量衡"极端"档硬边界） */}
        <Form.Item
          name="dn_stateMaxDelta"
          style={{ marginBottom: 0 }}
          label={
            <span>
              <Text strong>状态数值单轮波动上限</Text>
              <Paragraph style={{ margin: '2px 0 0', fontSize: 12, color: '#9ca3af', fontWeight: 'normal' }}>
                数值驱动角色状态系统每轮对单个数值的最大调整幅度（如好感度单轮至多 ±10）。
                值越小角色态度转变越平缓，值越大越容易在短时间内触顶/触底
              </Paragraph>
            </span>
          }
        >
          <Select
            style={{ width: 120 }}
            options={[
              { value: 5, label: '±5（平缓）' },
              { value: 10, label: '±10（默认）' },
              { value: 15, label: '±15（激进）' },
              { value: 20, label: '±20（剧烈）' },
            ]}
          />
        </Form.Item>
        {/* Spec: optimize-dialogue-state-system-and-coordination / Task 12.4
            [2026-12-07] 语义重做：瞬时状态默认自动回落；本开关是“全局强制回落” */}
        <Form.Item
          name="dn_stateDecayEnabled"
          valuePropName="checked"
          style={{ marginBottom: 0 }}
          label={
            <span>
              <Text strong>全局状态数值自动衰减（覆盖所有状态）</Text>
              <Paragraph style={{ margin: '2px 0 0', fontSize: 12, color: '#9ca3af', fontWeight: 'normal' }}>
                瞬时状态（情欲/愤怒/恐惧/疲惫/压力等）默认每轮自动回落 3 点，无需开启本开关；
                开启后所有状态（含好感度、信任等关系类）都按下方步长向初始值回归。
                单个状态的回落步长与「阶段瓶颈」可在角色卡「状态配置」中单独设置（回落 0=不回落、留空=按类型自动；
                瓶颈 0=关闭、留空=自动取阶段宽度一半）。默认关闭
              </Paragraph>
            </span>
          }
        >
          <Switch />
        </Form.Item>
        <Form.Item
          name="dn_stateDecayStep"
          style={{ marginBottom: 0 }}
          label={
            <span>
              <Text strong>全局衰减速率</Text>
              <Paragraph style={{ margin: '2px 0 0', fontSize: 12, color: '#9ca3af', fontWeight: 'normal' }}>
                每轮回归的点数（1-20），值越大数值回落越快；仅在上方全局开关开启时对所有状态生效
              </Paragraph>
            </span>
          }
        >
          <InputNumber min={1} max={20} precision={0} style={{ width: 120 }} />
        </Form.Item>
        {/* [2026-10-29] Spec: build-human-style-sample-calibration / Task 8
            人类表达基线子块：采集开关 + 样本预算 + 采集状态 + 校准入口。
            本期只做收集、总结、试说验收与持久化，基线不注入任何对话请求 */}
        <div style={{ margin: '20px 0 12px', paddingBottom: 8, fontWeight: 600, fontSize: 14, borderBottom: '1px solid rgba(128, 128, 128, 0.2)' }}>
          人类表达基线
        </div>
        <Paragraph style={{ margin: 0, fontSize: 12, color: '#9ca3af' }}>
          收集你在对话中真实发出的消息，手动触发 AI 总结后用试说验收；本期只收集与验收，不改变对话回复。
        </Paragraph>
        <Form.Item
          name="dn_humanStyleCollectEnabled"
          valuePropName="checked"
          style={{ marginBottom: 0 }}
          label={
            <span>
              <Text strong>自动采集人类表达样本</Text>
              <Paragraph style={{ margin: '2px 0 0', fontSize: 12, color: '#9ca3af', fontWeight: 'normal' }}>
                日常保存对话时自动沉淀你真实发出的消息（去重，单条过短视为操作指令不入库）
              </Paragraph>
            </span>
          }
        >
          <Switch />
        </Form.Item>
        <Form.Item
          name="dn_humanStyleSampleBudget"
          style={{ marginBottom: 0 }}
          label={
            <span>
              <Text strong>样本字数预算</Text>
              <Paragraph style={{ margin: '2px 0 0', fontSize: 12, color: '#9ca3af', fontWeight: 'normal' }}>
                每次总结拼入提示词的样本字数预算
              </Paragraph>
            </span>
          }
        >
          <InputNumber
            min={HUMAN_STYLE_MIN_SAMPLE_BUDGET_CHARS}
            max={HUMAN_STYLE_MAX_SAMPLE_BUDGET_CHARS}
            step={500}
            precision={0}
            style={{ width: 140 }}
          />
        </Form.Item>
        <div>
          {humanStyleStatusError ? (
            <Text type="danger" style={{ fontSize: 12 }}>状态读取失败</Text>
          ) : humanStyleStatus ? (
            <Space size={8} wrap>
              <Text type="secondary" style={{ fontSize: 12 }}>
                已采集 {humanStyleStatus.sampleCount} 条 / 共 {humanStyleStatus.totalChars} 字 / 最近采集：
                {humanStyleStatus.lastCollectedAt
                  ? new Date(humanStyleStatus.lastCollectedAt).toLocaleString()
                  : '暂无'}
              </Text>
              {renderHumanStyleBadge()}
            </Space>
          ) : (
            <Text type="secondary" style={{ fontSize: 12 }}>状态读取中…</Text>
          )}
        </div>
        <Space wrap>
          <Button type="primary" onClick={() => openCalibration('analysis')}>
            开始总结
          </Button>
          <Button onClick={() => openCalibration('samples')}>查看样本</Button>
          <Button onClick={() => useUIStore.getState().setActiveTab('style-center')}>在风格中心打开</Button>
          <Popconfirm
            title="确认清除全部人类表达样本？"
            onConfirm={handleClearHumanStyleSamples}
            okText="确认"
            cancelText="取消"
          >
            <Button danger>清除样本</Button>
          </Popconfirm>
        </Space>
      </Space>
      </Form>

      {/* ==================== 类别管理 ==================== */}
      <div style={{ marginTop: 16 }}>
        <div style={{ marginBottom: 12 }}>
          <Space>
            <Button type="primary" icon={<PlusOutlined />} onClick={handleOpenAdd}>
              添加类别
            </Button>
            <Button icon={<ImportOutlined />} onClick={handleImport} size="small">
              导入
            </Button>
            <Button icon={<ExportOutlined />} onClick={handleExport} size="small">
              导出
            </Button>
            {categories.length > 0 && (
              <Popconfirm
                title="确认清空所有禁词类别？"
                onConfirm={handleClearAll}
                okText="确认"
                cancelText="取消"
              >
                <Button danger size="small">
                  清空全部
                </Button>
              </Popconfirm>
            )}
          </Space>
        </div>

        {categories.length > 0 ? (
          <Collapse
            items={categories.map((cat, index) => ({
              key: String(index),
              label: (
                <Space>
                  <Text strong>{cat.name}</Text>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {cat.words.length} 个禁词
                  </Text>
                </Space>
              ),
              extra: (
                <Space onClick={e => e.stopPropagation()}>
                  <Button
                    type="text"
                    size="small"
                    icon={<EditOutlined />}
                    onClick={() => handleOpenEdit(index)}
                  />
                  <Popconfirm
                    title={`确认删除类别「${cat.name}」？`}
                    onConfirm={() => handleDeleteCategory(index)}
                    okText="确认"
                    cancelText="取消"
                  >
                    <Button type="text" danger size="small" icon={<DeleteOutlined />} />
                  </Popconfirm>
                </Space>
              ),
              children: (
                <div>
                  <Paragraph style={{ marginBottom: 8 }}>
                    <Text type="secondary">描述：</Text>
                    <br />
                    {cat.description}
                  </Paragraph>
                  <Paragraph style={{ marginBottom: 8 }}>
                    <Text type="secondary">禁词：</Text>
                    <br />
                    <Space wrap>
                      {cat.words.map((w, i) => (
                        <Text code key={i}>{w}</Text>
                      ))}
                    </Space>
                  </Paragraph>
                  {cat.note && (
                    <Paragraph style={{ marginBottom: 0 }}>
                      <Text type="secondary">备注：</Text>
                      <br />
                      <Text style={{ fontStyle: 'italic' }}>{cat.note}</Text>
                    </Paragraph>
                  )}
                </div>
              ),
            }))}
          />
        ) : (
          <Empty
            description="暂无禁词类别，点击上方「添加类别」按钮创建"
            style={{ margin: '32px 0' }}
          />
        )}
      </div>

      {/* ==================== 添加/编辑类别 Modal ==================== */}
      <Modal
        title={editingIndex >= 0 ? '编辑类别' : '添加类别'}
        open={modalVisible}
        onOk={handleSaveCategory}
        onCancel={() => setModalVisible(false)}
        okText="保存"
        cancelText="取消"
        width={560}
        destroyOnClose
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <div>
            <Text strong>类别名称 *</Text>
            <Input
              placeholder="如 Religious Terminology、Extreme Emotion Labels"
              value={editForm.name}
              onChange={e => setEditForm(prev => ({ ...prev, name: e.target.value }))}
              style={{ marginTop: 4 }}
            />
          </div>

          <div>
            <Text strong>类别描述 *</Text>
            <TextArea
              placeholder="描述该类禁词的范围和原因，如：Do not use words related to religion, rituals, or divinity."
              value={editForm.description}
              onChange={e => setEditForm(prev => ({ ...prev, description: e.target.value }))}
              rows={2}
              style={{ marginTop: 4 }}
            />
          </div>

          <div>
            <Text strong>
              禁词列表 *
              <Tooltip title="每行一个禁词，支持中文和英文。AI 将自动理解并避免使用这些词汇">
                <QuestionCircleOutlined style={{ marginLeft: 4 }} />
              </Tooltip>
            </Text>
            <TextArea
              placeholder={"sacrifice\noffering\nsacred\nholy"}
              value={editForm.words.join('\n')}
              onChange={e => setEditForm(prev => ({ ...prev, words: e.target.value.split('\n') }))}
              rows={5}
              style={{ marginTop: 4, fontFamily: 'monospace' }}
            />
          </div>

          <div>
            <Text strong>
              备注（可选）
              <Tooltip title="替代表达建议，如 Show, Don't Tell 引导。AI 会参考此备注调整表达方式">
                <QuestionCircleOutlined style={{ marginLeft: 4 }} />
              </Tooltip>
            </Text>
            <TextArea
              placeholder="如：Instead of labeling these emotions, describe the physical manifestations and behavioral reactions to convey the intensity (Show, Don't Tell)."
              value={editForm.note || ''}
              onChange={e => setEditForm(prev => ({ ...prev, note: e.target.value }))}
              rows={2}
              style={{ marginTop: 4 }}
            />
          </div>
        </Space>
      </Modal>

      {/* [2026-10-29] Spec: build-human-style-sample-calibration / Task 8
          人类表达基线校准弹窗（提示词预览 / AI 总结 / 试说验收 / 样本预览） */}
      <HumanStyleCalibrationModal
        open={calibrationOpen}
        initialTab={calibrationTab}
        onClose={closeCalibration}
        onChanged={refreshHumanStyleStatus}
      />
    </Card>
  );
});

BlockedWordsSettings.displayName = 'BlockedWordsSettings';

export default BlockedWordsSettings;