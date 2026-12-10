import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { Tabs, Button, Spin, Card, Tag, Tooltip, Empty, Typography, message, Space, Input, Radio, Alert, Tour } from 'antd';
// [2026-11-21] Modal 改由 AppModal 提供：默认禁用遮罩/Esc 关闭，仅按钮可关
import { AppModal as Modal } from '../Common/AppModal';
import {
  LockOutlined,
  EditOutlined,
  HistoryOutlined,
  SaveOutlined,
  RedoOutlined,
  EyeOutlined,
  ApartmentOutlined,
  BlockOutlined,
  DownloadOutlined,
  UploadOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { usePromptStore } from '../../stores/promptStore';
import { useUIStore } from '../../stores/uiStore';
import type { PromptTemplate, PromptPart, PromptVariable } from '../../../shared/types/promptTemplate.types';
import PromptAssemblyView from './PromptAssemblyView';
import PromptFlowChart from './PromptFlowChart';
import PromptEditor from './PromptEditor';
import PromptPreview from './PromptPreview';
import PromptHistory from './PromptHistory';
import PromptSaveDialog from './PromptSaveDialog';
import './PromptManagement.css';

const { Title, Text } = Typography;

export interface ModuleInfo {
  moduleId: string;
  name: string;
  description: string;
}

export interface ModuleGroup {
  groupName: string;
  modules: ModuleInfo[];
}

export const MODULE_GROUPS: ModuleGroup[] = [
  {
    groupName: '角色卡管理',
    modules: [
      { moduleId: 'character-card.generate', name: '生成', description: '角色卡字段内容生成' },
      { moduleId: 'character-card.translate', name: '翻译', description: '角色卡内容翻译为中文' },
      { moduleId: 'character-card.polish', name: '润色', description: '角色卡内容文本润色' },
    ],
  },
  {
    groupName: '世界书管理',
    modules: [
      { moduleId: 'world-book.translate', name: '翻译', description: '世界书条目文本翻译' },
      { moduleId: 'world-book.polish-keyword', name: '关键词润色', description: '世界书关键词润色优化' },
      { moduleId: 'world-book.polish-comment', name: '注释润色', description: '世界书条目注释润色优化' },
      { moduleId: 'world-book.polish-content', name: '内容润色', description: '世界书条目内容润色优化' },
      { moduleId: 'world-book.audit-content', name: '条目审核', description: 'AI 审核世界书条目内容的合规性与质量' },
      { moduleId: 'world-book.generate-keywords', name: '关键词生成', description: '为世界书条目生成主/次关键词' },
      { moduleId: 'world-book.generate-tags', name: '标签生成', description: '为世界书条目生成分类标签' },
      { moduleId: 'world-book.generate-entry-tags', name: '条目标签生成', description: '为单个世界书条目生成标签' },
      { moduleId: 'world-book.sort-entries', name: 'AI排序', description: 'AI智能排序世界书条目' },
      { moduleId: 'world-book.generate-entries', name: '条目生成', description: '根据主题描述生成完整世界书' },
      { moduleId: 'world-book.generate-from-template', name: '模板生成', description: '基于模板参数生成世界书条目' },
      { moduleId: 'world-book.expand-keywords', name: '关键词扩写', description: 'AI扩写关键词的同义词和相关词' },
      { moduleId: 'world-book.generate-description', name: '描述生成', description: '根据关键词和主题生成条目内容' },
      { moduleId: 'world-book.generate-world-description', name: '世界书主题描述', description: '生成整本世界书的主题描述' },
      { moduleId: 'world-book.generate-new-entries', name: '新条目生成', description: '生成指定数量的新世界书条目' },
      { moduleId: 'world-book.generate-from-characters', name: '角色卡生成', description: '基于角色卡信息生成配套世界书' },
    ],
  },
  {
    groupName: '创作中心-聊天模式',
    modules: [
      { moduleId: 'creative-chat.dialogue', name: '对话模式指令', description: '角色扮演对话的核心系统提示词' },
      { moduleId: 'creative-chat.continuation', name: '续写模式指令', description: '内容续写的核心系统提示词' },
      { moduleId: 'creative-chat.async-table-instructions', name: '异步表格整理指令', description: '记忆表格异步整理的详细指令' },
      { moduleId: 'creative-chat.context-regions', name: '上下文区域分隔', description: '向量背景/记忆表格/异步指令的区域包装模板' },
    ],
  },
];

/** 根据 moduleId 查找任务描述（用于 AI 润色时提供任务上下文） */
export function findModuleDescription(moduleId: string): string | undefined {
  for (const group of MODULE_GROUPS) {
    const mod = group.modules.find((m) => m.moduleId === moduleId);
    if (mod) {
      return `${group.groupName} - ${mod.name}（${mod.description}）`;
    }
  }
  return undefined;
}

type TabKey = 'assembly' | 'flowchart' | 'editor' | 'preview';

const formatTime = (timestamp: number): string => {
  if (!timestamp) return '—';
  return new Date(timestamp).toLocaleString('zh-CN');
};

// [perf] 列表数据量典型 < 50 项（MODULE_GROUPS 静态定义 ~20 项），未启用虚拟滚动
//        （阈值 50）；已应用 React.memo + useCallback。若数据量增长可改用 useVirtualizer。

interface ModuleListItemProps {
  module: ModuleInfo;
  template: PromptTemplate | undefined;
  isActive: boolean;
  onSelect: (moduleId: string) => void;
  // 【FP-06 用量统计】该模板使用频次与最后使用时间
  usage?: { count: number; lastUsed: number };
}

/**
 * 侧边栏单个模块项（React.memo）。
 *
 * 拆分目的：避免父级 PromptManagement 因 activeTab / editedParts / isDirty 等
 * 与列表无关的状态变化时整列重渲染。props 仅在 module / template / isActive /
 * onSelect 引用变化时才重渲染。
 */
const ModuleListItem = React.memo<ModuleListItemProps>(({ module, template, isActive, onSelect, usage }) => (
  <div
    className={`prompt-management-module-item ${isActive ? 'active' : ''}`}
    onClick={() => onSelect(module.moduleId)}
  >
    <div className="prompt-management-module-name">
      <span className="prompt-management-module-title">{module.name}</span>
      {template && (
        <Tag color="blue" className="prompt-management-version-tag">
          v{template.metadata.version}
        </Tag>
      )}
    </div>
    <div className="prompt-management-module-desc">{module.description}</div>
    {template && (
      <div className="prompt-management-module-time">
        更新于 {formatTime(template.metadata.updatedAt)}
      </div>
    )}
    {/* 【FP-06】使用频次（帮助判断改动影响面，悬停看最后使用时间） */}
    {usage && usage.count > 0 && (
      <div
        className="prompt-management-module-time"
        title={usage.lastUsed ? `最后使用：${formatTime(usage.lastUsed)}` : undefined}
      >
        已使用 {usage.count} 次
      </div>
    )}
  </div>
));

const PromptManagement: React.FC = () => {
  const theme = useUIStore(s => s.theme);
  // TODO(perf): 整体订阅，待拆分为 selector（9 字段，>5 暂缓）
  const {
    templates,
    selectedModuleId,
    loading,
    error,
    loadTemplates,
    selectModule,
    saveTemplate,
    resetTemplate,
  } = usePromptStore();
  const [activeTab, setActiveTab] = useState<TabKey>('assembly');
  const [editedParts, setEditedParts] = useState<PromptPart[] | null>(null);
  // 【FP-04】变量定义编辑态（与 editedParts 并列，合并进 effectiveTemplate）
  const [editedVariables, setEditedVariables] = useState<PromptVariable[] | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [saveDialogVisible, setSaveDialogVisible] = useState(false);
  const [historyVisible, setHistoryVisible] = useState(false);
  // 【P2 修复 UX-04/O-6】侧边栏模块搜索：前端过滤 name/description/moduleId
  const [moduleSearch, setModuleSearch] = useState('');
  // 【FP-06 用量统计】各模板被 buildPrompt 调用的次数与最后使用时间
  const [usageStats, setUsageStats] = useState<Record<string, { count: number; lastUsed: number }>>({});

  const loadUsageStats = useCallback(async () => {
    const result = await window.electronAPI.prompt.usageStats();
    if (result.success && result.data) setUsageStats(result.data);
  }, []);
  // 【UX-07/O-14】首次使用引导 Tour：等模板加载完成后再打开，保证 target 元素已渲染
  const [tourOpen, setTourOpen] = useState(false);
  const bannerRef = useRef<HTMLDivElement>(null);
  const saveBtnRef = useRef<HTMLButtonElement>(null);
  const resetBtnRef = useRef<HTMLButtonElement>(null);
  const sidebarFooterRef = useRef<HTMLDivElement>(null);
  // 【FP-02】导入冲突策略选择弹窗
  const [importModalVisible, setImportModalVisible] = useState(false);
  const [importStrategy, setImportStrategy] = useState<'overwrite' | 'skip' | 'rename'>('overwrite');

  // Load templates + usage stats on mount，并默认选中第一个模块（便于展示与引导）
  useEffect(() => {
    loadTemplates();
    loadUsageStats();
    if (!selectedModuleId) {
      selectModule(MODULE_GROUPS[0].modules[0].moduleId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 【UX-07】模板加载完成后，若为首次使用则打开引导 Tour（此时横幅/保存/重置等 target 已渲染）
  useEffect(() => {
    if (loading) return;
    try {
      if (!localStorage.getItem('prompt-management-tour-done')) {
        setTourOpen(true);
      }
    } catch {
      /* localStorage 不可用时忽略 */
    }
  }, [loading]);

  const handleTourFinish = useCallback(() => {
    setTourOpen(false);
    try {
      localStorage.setItem('prompt-management-tour-done', '1');
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (error) {
      message.error(error);
    }
  }, [error]);

  // Reset editor state when switching modules
  useEffect(() => {
    setEditedParts(null);
    setEditedVariables(null);
    setIsDirty(false);
  }, [selectedModuleId]);

  // 有未保存更改时，提示用户 beforeunload
  useEffect(() => {
    if (!isDirty) return;

    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  const selectedTemplate = useMemo<PromptTemplate | undefined>(
    () => templates.find((t) => t.moduleId === selectedModuleId),
    [templates, selectedModuleId]
  );

  // Template with edited parts + variables merged in (for saving and validation)
  const effectiveTemplate = useMemo<PromptTemplate | undefined>(() => {
    if (!selectedTemplate) return undefined;
    if (!editedParts && !editedVariables) return selectedTemplate;
    return {
      ...selectedTemplate,
      parts: editedParts || selectedTemplate.parts,
      // 【FP-04】合并变量定义编辑
      variables: editedVariables || selectedTemplate.variables,
    };
  }, [selectedTemplate, editedParts, editedVariables]);

  const selectedModuleInfo = useMemo<ModuleInfo | undefined>(() => {
    for (const group of MODULE_GROUPS) {
      const found = group.modules.find((m) => m.moduleId === selectedModuleId);
      if (found) return found;
    }
    return undefined;
  }, [selectedModuleId]);

  const handlePartsChange = useCallback((parts: PromptPart[]) => {
    setEditedParts(parts);
    setIsDirty(true);
  }, []);

  // 【FP-04】变量定义变更
  const handleVariablesChange = useCallback((variables: PromptVariable[]) => {
    setEditedVariables(variables);
    setIsDirty(true);
  }, []);

  const handleSaveClick = useCallback(() => {
    if (!effectiveTemplate) return;
    setSaveDialogVisible(true);
  }, [effectiveTemplate]);

  const handleSaveConfirm = useCallback(async (changeSummary: string) => {
    if (!effectiveTemplate) return;
    setSaveDialogVisible(false);
    const success = await saveTemplate(effectiveTemplate, changeSummary);
    if (success) {
      message.success('保存成功');
      setIsDirty(false);
      setEditedParts(null);
      setEditedVariables(null);
    }
  }, [effectiveTemplate, saveTemplate]);

  const handleReset = useCallback(async () => {
    if (!selectedModuleId) return;
    // 【P2 修复 UX-02/O-7 + 高级功能标注】重置前二次确认，强调高级功能属性（可通过历史记录恢复）
    Modal.confirm({
      title: '重置为默认模板（高级功能）',
      icon: <WarningOutlined />,
      content: '提示词管理为高级功能，不建议自行调整。重置将丢弃当前模板的全部自定义改动，恢复为系统默认，此操作可通过"历史记录"回溯恢复。是否继续？',
      okText: '确认重置',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        const success = await resetTemplate(selectedModuleId);
        if (success) {
          message.success('已重置为默认模板');
          setIsDirty(false);
          setEditedParts(null);
        }
      },
    });
  }, [selectedModuleId, resetTemplate]);

  const handleHistory = useCallback(() => {
    if (!selectedModuleId) return;
    setHistoryVisible(true);
  }, [selectedModuleId]);

  const handleHistoryRollback = useCallback(async () => {
    await loadTemplates();
    setIsDirty(false);
    setEditedParts(null);
    setEditedVariables(null);
  }, [loadTemplates]);

  // 【FP-02】全量导出备份（模板+历史单文件）
  const handleExport = useCallback(async () => {
    try {
      const result = await window.electronAPI.prompt.exportAll();
      if (result.success && result.data) {
        message.success(`已导出备份到 ${result.data.path}`);
      } else if (result.error && result.error !== '已取消导出') {
        message.error(result.error || '导出失败');
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败');
    }
  }, []);

  // 【FP-02】按冲突策略全量导入
  const handleImportConfirm = useCallback(async () => {
    try {
      const result = await window.electronAPI.prompt.import(importStrategy);
      setImportModalVisible(false);
      if (result.success && result.data) {
        const r = result.data.result;
        message.success(
          `导入完成：新增/覆盖 ${r.imported.length}，跳过 ${r.skipped.length}，重命名 ${Object.keys(r.renamed).length}，历史 ${r.historyImported} 条`
        );
        await loadTemplates();
      } else if (result.error && result.error !== '已取消导入') {
        message.error(result.error || '导入失败');
      }
    } catch (error) {
      setImportModalVisible(false);
      message.error(error instanceof Error ? error.message : '导入失败');
    }
  }, [importStrategy, loadTemplates]);

  // 【高级功能·安全兜底】还原全部模板为系统默认值（工厂重置，强确认 + 建议先备份）
  const handleResetAll = useCallback(() => {
    Modal.confirm({
      title: '还原全部模板为默认值',
      icon: <WarningOutlined />,
      content:
        '提示词管理为高级功能。还原将把所有模板恢复为系统默认，丢弃全部自定义改动且无法通过历史记录恢复。强烈建议先"导出备份"再操作。是否继续？',
      okText: '确认还原',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        try {
          const result = await window.electronAPI.prompt.resetAll();
          if (result.success) {
            message.success(`已还原 ${result.data?.count ?? ''} 个模板为系统默认值`);
            await loadTemplates();
            setIsDirty(false);
            setEditedParts(null);
            setEditedVariables(null);
          } else if (result.error) {
            message.error(result.error || '还原失败');
          }
        } catch (error) {
          message.error(error instanceof Error ? error.message : '还原失败');
        }
      },
    });
  }, [loadTemplates]);

  const handleSelectModule = useCallback((moduleId: string) => {
    if (isDirty) {
      Modal.confirm({
        title: '未保存的更改',
        content: '当前模板有未保存的更改，切换模块将丢失这些更改。是否继续？',
        okText: '继续',
        cancelText: '取消',
        onOk: () => {
          selectModule(moduleId);
        },
      });
    } else {
      selectModule(moduleId);
    }
  }, [isDirty, selectModule]);

  const renderSidebar = () => (
    <div className="prompt-management-sidebar">
      <div className="prompt-management-sidebar-header">
        <Title level={5} style={{ margin: 0 }}>
          模块列表
        </Title>
      </div>
      {/* 【P2 修复 UX-04/O-6】搜索框：前端过滤，无需 IPC */}
      <div style={{ padding: '0 12px 8px' }}>
        <Input.Search
          placeholder="搜索模块名 / 描述 / ID"
          allowClear
          size="small"
          value={moduleSearch}
          onChange={(e) => setModuleSearch(e.target.value)}
        />
      </div>
      <div className="prompt-management-sidebar-body">
        {MODULE_GROUPS.map((group) => {
          const q = moduleSearch.trim().toLowerCase();
          const matched = group.modules.filter((m) => {
            if (q === '') return true;
            if (
              m.name.toLowerCase().includes(q) ||
              m.description.toLowerCase().includes(q) ||
              m.moduleId.toLowerCase().includes(q)
            ) {
              return true;
            }
            // 【FP-01 二期】按模板分区内容/变量全文检索。23 个模板已全部加载在 store，
            // 客户端全文检索即时且无需 IPC，等价于服务端检索通道的能力。
            const tpl = templates.find((t) => t.moduleId === m.moduleId);
            if (tpl) {
              if (tpl.parts.some((p) => p.content.toLowerCase().includes(q))) return true;
              if (
                tpl.variables.some(
                  (v) =>
                    v.name.toLowerCase().includes(q) ||
                    v.description.toLowerCase().includes(q)
                )
              ) {
                return true;
              }
            }
            return false;
          });
          if (matched.length === 0) return null;
          return (
            <div key={group.groupName} className="prompt-management-module-group">
              <div className="prompt-management-group-header">
                <LockOutlined style={{ marginRight: 6 }} />
                {group.groupName}
              </div>
              {matched.map((module) => {
                const tpl = templates.find((t) => t.moduleId === module.moduleId);
                const isActive = selectedModuleId === module.moduleId;
                return (
                  <ModuleListItem
                    key={module.moduleId}
                    module={module}
                    template={tpl}
                    isActive={isActive}
                    onSelect={handleSelectModule}
                    usage={usageStats[module.moduleId]}
                  />
                );
              })}
            </div>
          );
        })}
      </div>
      <div className="prompt-management-sidebar-footer" ref={sidebarFooterRef}>
        {/* 【P3 修复 UX-08/O-15】未选模块时禁用历史按钮，避免点击无反应的困惑 */}
        <Button
          icon={<HistoryOutlined />}
          block
          type="text"
          onClick={handleHistory}
          disabled={!selectedModuleId}
        >
          历史记录
        </Button>
        {/* 【FP-02】全量导出备份 / 导入（作用于所有模板，无需选中模块） */}
        <Button icon={<DownloadOutlined />} block type="text" onClick={handleExport}>
          导出备份
        </Button>
        <Button
          icon={<UploadOutlined />}
          block
          type="text"
          onClick={() => setImportModalVisible(true)}
        >
          导入备份
        </Button>
        {/* 【高级功能·安全兜底】还原全部模板为系统默认值 */}
        <Button icon={<RedoOutlined />} block type="text" danger onClick={handleResetAll}>
          还原全部默认
        </Button>
      </div>
    </div>
  );

  const renderContent = () => {
    if (loading && templates.length === 0) {
      return (
        <div className="prompt-management-loading">
          <Spin tip="加载中..." />
        </div>
      );
    }

    if (!selectedModuleId || !selectedModuleInfo || !effectiveTemplate) {
      return (
        <div className="prompt-management-empty">
          <Empty description="请选择一个模块" />
        </div>
      );
    }

    return (
      <div className="prompt-management-content">
        {/* 【高级功能标注】警示横幅：不建议自行调整，提供备份/还原安全兜底 */}
        <div ref={bannerRef}>
          <Alert
            type="warning"
            showIcon
            icon={<WarningOutlined />}
            message="高级功能：不建议自行调整"
            description="提示词管理为高级功能，修改可能影响 AI 输出质量。操作前建议先「导出备份」，可随时「还原全部默认」或通过「历史记录」回溯。"
            style={{ marginBottom: 12 }}
          />
        </div>
        <div className="prompt-management-content-header">
          <div className="prompt-management-content-title">
            <Title level={4} style={{ marginBottom: 0 }}>
              {selectedModuleInfo.name}
              {isDirty && (
                <Tag color="orange" style={{ marginLeft: 8, fontSize: 12 }}>
                  未保存
                </Tag>
              )}
            </Title>
            <Text type="secondary">{selectedModuleInfo.description}</Text>
          </div>
          <Space>
            <Tooltip title="保存当前模板">
              <Button
                ref={saveBtnRef}
                type="primary"
                icon={<SaveOutlined />}
                onClick={handleSaveClick}
                disabled={!isDirty}
              >
                保存
              </Button>
            </Tooltip>
            <Tooltip title="重置为默认模板">
              <Button
                ref={resetBtnRef}
                icon={<RedoOutlined />}
                onClick={handleReset}
                loading={loading}
              >
                重置为默认
              </Button>
            </Tooltip>
            <Tooltip title="查看历史记录">
              <Button icon={<HistoryOutlined />} onClick={handleHistory}>
                历史记录
              </Button>
            </Tooltip>
          </Space>
        </div>

        <Card className="prompt-management-tabs-card">
          <Tabs
            activeKey={activeTab}
            onChange={(key) => setActiveTab(key as TabKey)}
            className="prompt-management-tabs"
            items={[
              {
                key: 'assembly',
                label: (
                  <span>
                    <BlockOutlined /> 拼接视图
                  </span>
                ),
                children: <PromptAssemblyView template={effectiveTemplate} />,
              },
              {
                key: 'flowchart',
                label: (
                  <span>
                    <ApartmentOutlined /> 流程图
                  </span>
                ),
                children: <PromptFlowChart template={effectiveTemplate} />,
              },
              {
                key: 'editor',
                label: (
                  <span>
                    <EditOutlined /> 编辑器
                  </span>
                ),
                children: (
                  <PromptEditor
                    template={effectiveTemplate}
                    onPartsChange={handlePartsChange}
                    onVariablesChange={handleVariablesChange}
                    isDirty={isDirty}
                  />
                ),
              },
              {
                key: 'preview',
                label: (
                  <span>
                    <EyeOutlined /> 预览
                  </span>
                ),
                children: <PromptPreview template={effectiveTemplate} />,
              },
            ]}
          />
        </Card>
      </div>
    );
  };

  return (
    <div className={`prompt-management-container ${theme === 'dark' ? 'dark' : ''}`}>
      {renderSidebar()}
      {renderContent()}
      {selectedModuleId && (
        <PromptHistory
          moduleId={selectedModuleId}
          visible={historyVisible}
          onClose={() => setHistoryVisible(false)}
          onRollback={handleHistoryRollback}
          currentVersion={selectedTemplate?.metadata.version ?? 0}
          currentTemplate={selectedTemplate}
        />
      )}
      {effectiveTemplate && (
        <PromptSaveDialog
          visible={saveDialogVisible}
          template={effectiveTemplate}
          onCancel={() => setSaveDialogVisible(false)}
          onConfirm={handleSaveConfirm}
        />
      )}
      {/* 【FP-02】导入冲突策略选择 */}
      <Modal
        title="导入提示词模板备份"
        open={importModalVisible}
        onOk={handleImportConfirm}
        onCancel={() => setImportModalVisible(false)}
        okText="选择文件并导入"
        cancelText="取消"
      >
        <p style={{ marginBottom: 12 }}>当导入的模板与现有模板 moduleId 冲突时，如何处理？</p>
        <Radio.Group
          value={importStrategy}
          onChange={(e) => setImportStrategy(e.target.value)}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <Radio value="overwrite">覆盖：用导入的模板替换现有同名模板（备份恢复场景）</Radio>
          <Radio value="skip">跳过：保留现有同名模板，跳过冲突项</Radio>
          <Radio value="rename">重命名：冲突项导入为 -imported-N 副本，避免覆盖</Radio>
        </Radio.Group>
      </Modal>
      {/* 【UX-07/O-14】首次使用引导 Tour */}
      <Tour
        open={tourOpen}
        onFinish={handleTourFinish}
        steps={[
          {
            title: '高级功能',
            description:
              '提示词管理为高级功能，不建议自行调整。改动会影响 AI 输出质量，操作前建议先导出备份。',
            target: () => bannerRef.current as HTMLElement,
          },
          {
            title: '保存改动',
            description: '编辑后点「保存」落盘；未保存时标题会显示橙色标记。',
            target: () => saveBtnRef.current as HTMLElement,
          },
          {
            title: '重置为默认',
            description: '误改后可「重置为默认」恢复单个模块（可经历史记录回溯）。',
            target: () => resetBtnRef.current as HTMLElement,
          },
          {
            title: '安全工具',
            description:
              '侧边栏底部提供：历史记录、导出备份、导入备份、还原全部默认——改坏了也能一键恢复。',
            target: () => sidebarFooterRef.current as HTMLElement,
          },
        ]}
      />
    </div>
  );
};

export default PromptManagement;
