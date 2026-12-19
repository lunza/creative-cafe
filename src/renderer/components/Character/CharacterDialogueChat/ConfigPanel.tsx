import React, { useState, useEffect } from 'react';
import { Button, Input, Tabs } from 'antd';
import { SaveOutlined, SearchOutlined } from '@ant-design/icons';
import PersonaPanel from './PersonaPanel';
import ParameterPanel from './ParameterPanel';
import TokenManagementPanel from './TokenManagementPanel';
import StatePanel from './StatePanel';
// [2026-10-20] 阅读外观设置（字号/行距/字距/行宽/字体/段落样式/语义高亮/阅读主题/降噪/沉浸）
import ReadingSettingsPanel from './ReadingSettingsPanel';
import ImageGenConfigTab from './ImageGenConfigTab';
import MemoryConfigTab from './MemoryConfigTab';
import { ConfigPanelProps, TokenManagementConfig } from './ConfigPanel.types';
import { searchConfigParams, type ConfigSearchEntry } from './ConfigPanel.searchIndex';
import '../../../styles/shared/ConfigPanel.css';

export type { ConfigPanelProps, TokenManagementConfig };

const ConfigPanel: React.FC<ConfigPanelProps> = ({
  characterCardId,
  characterCardName,
  selectedPersonaId,
  effectiveParams,
  customParameters,
  personas,
  personasLoading,
  boundKnowledgeBaseIds,
  memoryAutoRecord,
  memoryMode,
  memoryWriteLevel,
  memoryCompactEveryTurns,
  onMemoryModeChange,
  onMemoryWriteLevelChange,
  onMemoryCompactEveryTurnsChange,
  tokenManagementConfig,
  customStopSequencesEnabled,
  customStopSequences,
  expressionDisplay,
  onExpressionDisplayToggle,
  thinkTagMode,
  onThinkTagModeChange,
  assistMode,
  onAssistModeToggle,
  language,
  onLanguageChange,
  imageGenEnabled,
  imageGenWidth,
  imageGenHeight,
  onImageGenToggle,
  onImageGenSizeChange,
  interactionWeight,
  onInteractionWeightChange,
  aiOptimizeTraits,
  onAiOptimizeTraitsToggle,
  engineCapabilities,
  onPersonaChange,
  onParameterChange,
  onResetParameters,
  onCustomStopSequencesToggle,
  onCustomStopSequencesChange,
  onBindKnowledgeBase,
  onUnbindKnowledgeBase,
  onMemoryAutoRecordToggle,
  onTokenManagementConfigChange,
  onSaveConfig,
}) => {
  // 【Phase 2 / M3】Tab 式分组 + 参数搜索（U3）：
  // 原五个子面板平铺（操作路径 3 步）重构为 4 个 Tab（操作路径 1-2 步），
  // 搜索框命中参数索引后自动跳转 Tab 并提示目标参数名。
  const [activeTab, setActiveTab] = useState<string>(() => {
    return localStorage.getItem('config-panel-active-tab') || 'ai';
  });
  const [searchText, setSearchText] = useState('');
  const [searchHint, setSearchHint] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem('config-panel-active-tab', activeTab);
  }, [activeTab]);

  useEffect(() => {
    if (!searchHint) return;
    const timer = setTimeout(() => setSearchHint(null), 3000);
    return () => clearTimeout(timer);
  }, [searchHint]);

  const searchMatches = searchConfigParams(searchText);

  // [2026-12-18] O-07：命中搜索项后切换到对应 Tab，滚动到字段并短暂高亮（不再只提示名称）
  const scrollToSearchField = (fieldId?: string) => {
    if (!fieldId) return;
    window.setTimeout(() => {
      const el = document.querySelector(`[data-param-id="${fieldId}"]`) as HTMLElement | null;
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('config-param-highlight');
      window.setTimeout(() => el.classList.remove('config-param-highlight'), 1800);
    }, 80);
  };

  const handleSearchSelect = (entry: ConfigSearchEntry) => {
    setActiveTab(entry.tab);
    setSearchText('');
    setSearchHint(entry.label);
    scrollToSearchField(entry.fieldId);
  };

  // 【Phase 2 / M3】Tab 内容提取为 JSX 变量（原平铺结构按 Tab 分组重组）
  const aiTabContent = (
    <>
      <PersonaPanel
        personas={personas}
        selectedPersonaId={selectedPersonaId}
        loading={personasLoading}
        onPersonaChange={onPersonaChange}
      />
      <div className="config-panel-divider" />
      <ParameterPanel
        key={characterCardId}
        effectiveParams={effectiveParams}
        customParameters={customParameters}
        onParameterChange={onParameterChange}
        onResetParameters={onResetParameters}
        customStopSequencesEnabled={customStopSequencesEnabled}
        customStopSequences={customStopSequences}
        onCustomStopSequencesToggle={onCustomStopSequencesToggle}
        onCustomStopSequencesChange={onCustomStopSequencesChange}
        expressionDisplay={expressionDisplay}
        onExpressionDisplayToggle={onExpressionDisplayToggle}
        thinkTagMode={thinkTagMode}
        onThinkTagModeChange={onThinkTagModeChange}
        assistMode={assistMode}
        onAssistModeToggle={onAssistModeToggle}
        language={language}
        onLanguageChange={onLanguageChange}
        engineCapabilities={engineCapabilities}
      />
    </>
  );

  const memoryTabContent = (
    <MemoryConfigTab
      characterCardId={characterCardId}
      characterCardName={characterCardName}
      boundKnowledgeBaseIds={boundKnowledgeBaseIds}
      onBindKnowledgeBase={onBindKnowledgeBase}
      onUnbindKnowledgeBase={onUnbindKnowledgeBase}
      memoryAutoRecord={memoryAutoRecord}
      memoryMode={memoryMode}
      memoryWriteLevel={memoryWriteLevel}
      memoryCompactEveryTurns={memoryCompactEveryTurns}
      onMemoryModeChange={onMemoryModeChange}
      onMemoryWriteLevelChange={onMemoryWriteLevelChange}
      onMemoryCompactEveryTurnsChange={onMemoryCompactEveryTurnsChange}
      onMemoryAutoRecordToggle={onMemoryAutoRecordToggle}
    />
  );

  const tokenTabContent = (
    <TokenManagementPanel
      config={tokenManagementConfig}
      onConfigChange={onTokenManagementConfigChange}
    />
  );

  // 角色状态（Task 8）：数值驱动的角色状态系统右侧面板
  const stateTabContent = (
    <StatePanel
      characterCardId={characterCardId}
      characterCardName={characterCardName}
    />
  );

  const imageTabContent = (
    <ImageGenConfigTab
      characterCardId={characterCardId}
      imageGenEnabled={imageGenEnabled}
      imageGenWidth={imageGenWidth}
      imageGenHeight={imageGenHeight}
      onImageGenToggle={onImageGenToggle}
      onImageGenSizeChange={onImageGenSizeChange}
      interactionWeight={interactionWeight}
      onInteractionWeightChange={onInteractionWeightChange}
      aiOptimizeTraits={aiOptimizeTraits}
      onAiOptimizeTraitsToggle={onAiOptimizeTraitsToggle}
    />
  );

  return (
    <div className="config-panel" data-config-panel="true">
      {/* 【Phase 2 / M3 - conversation-mode-optimization-report】参数搜索 + Tab 式分组（U3：操作路径 3 步 → 1-2 步） */}
      <div className="config-panel-search">
        <div className="config-panel-search-box">
          <Input
            size="small"
            allowClear
            prefix={<SearchOutlined />}
            placeholder="搜索参数（如：temp / 叙事记忆 / 图片）"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
          {searchText.trim() !== '' && (
            <div className="config-panel-search-results">
              {searchMatches.length === 0 ? (
                <div className="config-panel-search-empty">无匹配参数</div>
              ) : (
                searchMatches.map((m) => (
                  <div
                    key={m.label}
                    className="config-panel-search-item"
                    onClick={() => handleSearchSelect(m)}
                  >
                    {m.label}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
        {searchHint && (
          <div className="config-panel-search-hint">已定位：{searchHint}</div>
        )}
      </div>
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        size="small"
        className="config-panel-tabs"
        items={[
          { key: 'ai', label: 'AI 参数', children: aiTabContent },
          { key: 'state', label: '角色状态', children: stateTabContent },
          { key: 'memory', label: '记忆与知识库', children: memoryTabContent },
          { key: 'token', label: 'Token 管理', children: tokenTabContent },
          { key: 'image', label: '图片生成', children: imageTabContent },
          { key: 'reading', label: '阅读外观', children: <ReadingSettingsPanel /> },
        ]}
      />
      <div className="config-panel-actions">
        <Button
          type="primary"
          icon={<SaveOutlined />}
          onClick={onSaveConfig}
          className="config-save-btn"
          block
        >
          保存设置
        </Button>
      </div>
    </div>
  );
};

export default ConfigPanel;
