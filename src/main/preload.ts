import { contextBridge, ipcRenderer } from 'electron';
import type { BatchFixRequest } from '../shared/types/writing.types';
// Spec: settings-feature-optimization-report / N6, M-17（setting 命名空间全类型化）
import type { AppSetting } from '../renderer/types/setting';
import type { CrossCheckStreamEvent } from '../shared/types/cross-chapter-review.types';
import type {
  WritingProject,
  WritingConfig,
  OutlineGenerationRequest,
  ShardOutlineGenerationRequest,
  ShardContentGenerationRequest,
  V2LoadProjectsResult,
  V2CreateProjectResult,
  V2BoolResult,
  V2GenerateOutlineResult,
  V2ExportResult,
  V2AISplitRequest,
  V2AIMergeRequest,
  V2SuggestionResult,
  V2ParseOutlineResult,
  AISplitSuggestion,
  AIMergeSuggestion,
  ShardOutlineGenerationResult,
  V2OutlineStreamChunkEvent,
  V2ShardStreamStartEvent,
  V2ShardStreamProgressEvent,
  V2ShardStreamReasoningEvent,
  V2ShardStreamCompleteEvent,
  V2ShardStreamErrorEvent,
  V2PlotCheckResult,
  V2ChapterDeAiCheckResult,
  V2DeAiStreamEvent,
  V2AutoFixRequest,
  V2AutoFixResult,
  V2LogicRecordsResult,
  V2TableDataResult,
  V2TableConfigResult,
  V2TableTemplatesResult,
  V2TableOrganizeResult,
  V2ReorganizeRowResult,
  V2TableTemplateInput,
  V2TableTemplateOpResult,
  V2ChapterOrganizeStatusResult,
  V2IdConsistencyReportResult,
  V2VersionSnapshotResult,
  V2TableOrganizeProgressEvent,
  WritingTableConfig,
  V2ResourceCandidate,
  V2ResourceCandidateListResult,
  V2StyleUploadResult,
  V2StyleListResult,
  V2StyleGetResult,
  V2StyleActiveTasksResult,
  V2StyleErrorEvent,
  V2TemplateListResult,
  V2TemplateSaveResult,
  CustomNovelTypeTemplate,
  CustomWritingStyleTemplate,
  PipelineEnvelope,
  PipelineResourcesData,
  PipelineCreateCharacterParams,
  PipelineCharacterResult,
  PipelineInitParams,
  PipelineInitData,
  PipelineOutlineData,
  PipelineChapterData,
  PipelineComposeData,
  PipelineRunAllData,
  PipelineStatusData,
  PipelineProgressEvent,
  PipelineE2EParams,
  PipelineE2EResult,
  MangaReadingOrder,
  MangaPageSummary,
  MangaMetaInfo,
  MangaAnalysisResult,
  V2MangaScanResult,
  V2MangaAnalyzeResult,
  V2MangaContextResult,
  V2MangaOutlineResult,
  V2MangaAuditResult,
  V2MangaProjectDraftResult,
  V2MangaCharacterGenResult,
  V2MangaExportResult,
} from '../shared/types/writing-v2.types';
import { ExportFormat } from '../shared/types/writing.types';
import type { ModelConfig } from '../shared/types/writing.types';
import type { CharacterTraitManifestV2 } from '../shared/types/characterTrait.types';
import type { GroupChatGenerateSetupRequest } from '../shared/types/groupChat.types';


// 存储 subscription 映射，以便 off 方法可以正确移除监听器
type IpcSubscription = (event: unknown, ...args: unknown[]) => void;
const subscriptionMap = new Map<string, Map<Function, IpcSubscription>>();

contextBridge.exposeInMainWorld('electronAPI', {
  // 通用 invoke 方法，用于直接调用 IPC handler
  invoke: (channel: string, ...args: any[]) => ipcRenderer.invoke(channel, ...args),

  // 通用方法，用于监听 IPC 事件
  on: (channel: string, callback: (...args: any[]) => void) => {
    const subscription = (_event: any, ...args: any[]) => callback(...args);
    ipcRenderer.on(channel, subscription);
    
    // 保存 subscription 到映射中
    if (!subscriptionMap.has(channel)) {
      subscriptionMap.set(channel, new Map());
    }
    subscriptionMap.get(channel)!.set(callback, subscription);
    
    // 返回移除监听器的函数
    return () => {
      ipcRenderer.removeListener(channel, subscription);
      subscriptionMap.get(channel)?.delete(callback);
    };
  },
  off: (channel: string, callback: (...args: any[]) => void) => {
    // 从映射中获取对应的 subscription
    const channelMap = subscriptionMap.get(channel);
    if (channelMap && channelMap.has(callback)) {
      const subscription = channelMap.get(callback);
      if (subscription) {
        ipcRenderer.removeListener(channel, subscription);
      }
      channelMap.delete(callback);
    }
  },
  // Spec: settings-feature-optimization-report / N6, M-17（setting IPC 全类型化，禁 any 穿透）
  setting: {
    load: (): Promise<import('../shared/types/setting.types').SettingLoadResult> =>
      ipcRenderer.invoke('setting:load'),
    save: (setting: AppSetting): Promise<import('../shared/types/setting.types').SettingSaveResult> =>
      ipcRenderer.invoke('setting:save', setting),
    getPath: (): Promise<import('../shared/types/setting.types').SettingPathResult> =>
      ipcRenderer.invoke('setting:getPath'),
    // 【M-16/N5】设置变更事件订阅（写盘确认成功后主进程广播），返回取消订阅函数
    onChanged: (callback: (payload: { presetName?: string; engineCount: number }) => void) => {
      const subscription = (_event: unknown, payload: { presetName?: string; engineCount: number }) => callback(payload);
      ipcRenderer.on('setting:changed', subscription);
      return () => ipcRenderer.removeListener('setting:changed', subscription);
    }
  },
  worldBook: {
    list: () => ipcRenderer.invoke('worldBook:list'),
    read: (path: string) => ipcRenderer.invoke('worldBook:read', path),
    write: (path: string, data: any) => ipcRenderer.invoke('worldBook:write', path, data),
    delete: (path: string) => ipcRenderer.invoke('worldBook:delete', path),
    import: (sourcePath: string, fileName: string) => ipcRenderer.invoke('worldBook:import', sourcePath, fileName),
    optimize: (path: string) => ipcRenderer.invoke('worldBook:optimize', path),
    getDirectory: () => ipcRenderer.invoke('worldBook:getDirectory'),
    readTags: (path: string) => ipcRenderer.invoke('worldBook:readTags', path),
    writeTags: (path: string, data: any) => ipcRenderer.invoke('worldBook:writeTags', path, data),
    deleteTags: (path: string) => ipcRenderer.invoke('worldBook:deleteTags', path),
    saveToKnowledgeBase: (data: any, fileName: string) => ipcRenderer.invoke('worldBook:saveToKnowledgeBase', data, fileName),
    checkFileExists: (fileName: string) => ipcRenderer.invoke('worldBook:checkFileExists', fileName),
    vectorize: (path: string) => ipcRenderer.invoke('worldBook:vectorize', path),
    // Task 17.2: autoGenerated 草稿条目审阅流（世界书自驱）
    listAutoGenerated: (path: string) => ipcRenderer.invoke('worldBook:listAutoGenerated', path),
    approveAutoGenerated: (path: string, entryUid: string | number) => ipcRenderer.invoke('worldBook:approveAutoGenerated', path, entryUid),
    rejectAutoGenerated: (path: string, entryUid: string | number) => ipcRenderer.invoke('worldBook:rejectAutoGenerated', path, entryUid),
    approveAllAutoGenerated: (path: string) => ipcRenderer.invoke('worldBook:approveAllAutoGenerated', path)
  },
  // ============================================================================
  // 世界书编写智能体 API（Spec: implement-worldbook-authoring-agent / Task 5.1）
  // ============================================================================
  // 5 个 IPC 通道 + 2 个事件流：
  //   - worldbookAgent:run       启动编写会话（入参 {userPrompt, worldBookPath, allowedWorldBookPaths, config?}）
  //   - worldbookAgent:cancel    取消会话（入参 {sessionId}）
  //   - worldbookAgent:status    查询状态（入参 {sessionId?}）
  //   - worldbookAgent:resume    续跑会话（入参 {sessionId}）
  //   - worldbookAgent:answer    回答澄清问题（入参 {sessionId, answers}）
  //   - worldbookAgent:progress  进度事件流（主进程 → 渲染进程推送）
  //   - worldbookAgent:clarify   澄清问题事件流（预留）
  //
  // 【重点标记 - 参数包装】IPC handler 期望对象参数（如 { sessionId }），
  // preload 桥接负责将 hook 的原始参数包装为对象后透传。
  worldBookAgent: {
    run: (params: any) => ipcRenderer.invoke('worldbookAgent:run', params),
    cancel: (sessionId: string) => ipcRenderer.invoke('worldbookAgent:cancel', { sessionId }),
    status: (sessionId?: string) => ipcRenderer.invoke('worldbookAgent:status', { sessionId }),
    resume: (sessionId: string) => ipcRenderer.invoke('worldbookAgent:resume', { sessionId }),
    answer: (sessionId: string, answers: any) => ipcRenderer.invoke('worldbookAgent:answer', { sessionId, answers }),
    onProgress: (callback: (data: any) => void) => {
      const listener = (_event: any, data: any) => callback(data);
      ipcRenderer.on('worldbookAgent:progress', listener);
      return () => ipcRenderer.removeListener('worldbookAgent:progress', listener);
    },
    onClarify: (callback: (data: any) => void) => {
      const listener = (_event: any, data: any) => callback(data);
      ipcRenderer.on('worldbookAgent:clarify', listener);
      return () => ipcRenderer.removeListener('worldbookAgent:clarify', listener);
    },
  },
  webSearch: {
    test: (config: { provider: string; apiKey: string; endpoint: string }) =>
      ipcRenderer.invoke('webSearch:test', config),
    search: (args: { query: string; maxResults?: number }) =>
      ipcRenderer.invoke('webSearch:search', args),
  },
  // ============================================================================
  // 标签自动推荐 API（Spec: implement-local-tag-autocomplete / Task 3）
  // ============================================================================
  // 4 个 IPC 通道：tag:search / tag:getLoadStatus / tag:reload / tag:setCsvPath
  // 用于 AssetGenerateModal 临时标签输入框的实时推荐，调用 tagAutocompleteService
  tag: {
    // 查询标签库（子串匹配 + 排序，返回最多 50 条结果）
    search: (args: { query: string; sortBy?: 'relevance' | 'count' | 'alphabetical'; limit?: number }) =>
      ipcRenderer.invoke('tag:search', args),
    // 获取加载状态（loaded / loading / totalCount / csvPath / error?）
    getLoadStatus: () => ipcRenderer.invoke('tag:getLoadStatus'),
    // 重新加载标签库（不传 csvPath 沿用当前路径；传入则切换路径并重新加载）
    reload: (args?: { csvPath?: string }) => ipcRenderer.invoke('tag:reload', args),
    // 设置新 CSV 路径并重新加载（必传 csvPath；语义等同于 tag:reload 传 csvPath）
    setCsvPath: (args: { csvPath: string }) => ipcRenderer.invoke('tag:setCsvPath', args),
  },
  // ============================================================================
  // RAG 标签库 API（Spec: rag-tag-library-for-ai-trait-generation / Task 8）
  // ============================================================================
  // 5 个 IPC 通道 + 1 个进度事件订阅：
  //   tagRag:getStatus / startVectorization / cancelVectorization / search / clearIndex
  //   tagRag:progress（主进程 → 渲染进程单向广播，向量化进度）
  // 用于将 31.7 万标签向量化后语义检索，引导 AI 使用有效标签（防止生成标签库以外的新 tag）
  //
  // 多轮标签审计扩展（Spec: add-multi-round-tag-audit / Task 1.3）：
  //   tagRag:getUserSynonymMap / addUserSynonymMapping / removeUserSynonymMapping
  //   用于末轮人工审核入口持久化用户指定的替换映射，下次 L0 首轮命中
  tagRag: {
    // 获取当前状态快照（idle / vectorizing / ready / error / stale）
    getStatus: () => ipcRenderer.invoke('tagRag:getStatus'),
    // 启动向量化（异步长任务，返回时已完成；进度通过 onProgress 实时推送）
    startVectorization: (args?: { force?: boolean }) =>
      ipcRenderer.invoke('tagRag:startVectorization', args),
    // 取消进行中的向量化（在当前批次结束后生效）
    cancelVectorization: () => ipcRenderer.invoke('tagRag:cancelVectorization'),
    // 暂停进行中的向量化（当前批次结束后挂起，已写入数据保留）
    pauseVectorization: () => ipcRenderer.invoke('tagRag:pauseVectorization'),
    // 继续已暂停的向量化（挂起的 worker 立即恢复）
    resumeVectorization: () => ipcRenderer.invoke('tagRag:resumeVectorization'),
    // 语义检索相关标签（query 必填；返回 score 降序的相关标签列表）
    search: (args: {
      query: string;
      topK?: number;
      minScore?: number;
      categoryFilter?: number[];
    }) => ipcRenderer.invoke('tagRag:search', args),
    // 清空索引（删除向量数据 + meta 文件；vectorizing 中需先 cancel）
    clearIndex: () => ipcRenderer.invoke('tagRag:clearIndex'),
    // 订阅向量化进度事件（返回取消订阅函数）
    onProgress: (callback: (event: any) => void) => {
      const listener = (_event: any, data: any) => callback(data);
      ipcRenderer.on('tagRag:progress', listener);
      return () => {
        ipcRenderer.removeListener('tagRag:progress', listener);
      };
    },
    // 读取用户自定义同义词映射表（key 小写 → 替换词；文件不存在/损坏返回空对象）
    getUserSynonymMap: () => ipcRenderer.invoke('tagRag:getUserSynonymMap'),
    // 新增/更新一条用户自定义同义词映射（末轮人工审核替换时调用，持久化到 user-synonym-map.json）
    addUserSynonymMapping: (args: { original: string; replacement: string }) =>
      ipcRenderer.invoke('tagRag:addUserSynonymMapping', args),
    // 删除一条用户自定义同义词映射（撤销手动替换时调用；幂等）
    removeUserSynonymMapping: (args: { original: string }) =>
      ipcRenderer.invoke('tagRag:removeUserSynonymMapping', args),
  },
  character: {
    list: () => ipcRenderer.invoke('character:list'),
    read: (path: string) => ipcRenderer.invoke('character:read', path),
    write: (path: string, data: any) => ipcRenderer.invoke('character:write', path, data),
    createFromImage: (filePath: string, imageDataBase64: string, characterData: any) => ipcRenderer.invoke('character:createFromImage', filePath, imageDataBase64, characterData),
    delete: (path: string) => ipcRenderer.invoke('character:delete', path),
    optimize: (path: string) => ipcRenderer.invoke('character:optimize', path),
    getDirectory: () => ipcRenderer.invoke('character:getDirectory'),
    import: (sourcePath: string, fileName: string) => ipcRenderer.invoke('character:import', sourcePath, fileName),
    getWorldBookRelations: (path: string) => ipcRenderer.invoke('character:getWorldBookRelations', path),
    setWorldBookRelations: (path: string, relations: any[]) => ipcRenderer.invoke('character:setWorldBookRelations', path, relations),
    // 数值驱动角色状态：角色卡 character_state 字段读写（旧卡回退内置好感度态）
    getCharacterState: (path: string) => ipcRenderer.invoke('character:getCharacterState', path),
    setCharacterState: (path: string, defs: any[]) => ipcRenderer.invoke('character:setCharacterState', path, defs),
    savePNGToDirectory: (base64Data: string, filename: string) => ipcRenderer.invoke('character:savePNGToDirectory', base64Data, filename),
    exportCharacterCard: (params: { base64Image: string; filename: string; characterData: any }) => ipcRenderer.invoke('character:exportCharacterCard', params)
  },
  favorites: {
    /** 读取收藏列表（[{ path, name, addedAt }]，path 为角色卡绝对路径） */
    read: () => ipcRenderer.invoke('favorites:read'),
    /** 全量替换收藏（接受 path 或 name；与移动端共用同一份持久化数据） */
    write: (items: Array<{ path?: string; name?: string; addedAt?: number }>) => ipcRenderer.invoke('favorites:write', items),
    /** 主进程收藏文件是否存在且非空（用于 localStorage 旧数据一次性迁移判断） */
    hasStored: () => ipcRenderer.invoke('favorites:hasStored')
  },
  characterConfig: {
    save: (characterCardId: string, config: any) => ipcRenderer.invoke('characterConfig:save', characterCardId, config),
    load: (characterCardId: string) => ipcRenderer.invoke('characterConfig:load', characterCardId)
  },
  // 数值驱动角色状态：运行时状态（per-chatId）
  characterState: {
    load: (chatId: string, defs: any[]) => ipcRenderer.invoke('characterState:load', chatId, defs),
    save: (state: any) => ipcRenderer.invoke('characterState:save', state),
    update: (chatId: string, defs: any[], deltas: any[], maxDelta?: number, decay?: { enabled: boolean; step: number }) => ipcRenderer.invoke('characterState:update', chatId, defs, deltas, maxDelta, decay),
    reset: (chatId: string, defs: any[]) => ipcRenderer.invoke('characterState:reset', chatId, defs),
    restoreFromVersion: (chatId: string, opts: { versionLinkId?: string; targetTimestamp?: number }) => ipcRenderer.invoke('characterState:restoreFromVersion', chatId, opts)
  },
  // 随机点数鉴定（主进程产出 1-100 点数，渲染层不传参数）
  check: {
    roll: () => ipcRenderer.invoke('check:roll'),
  },
  avatar: {
    list: () => ipcRenderer.invoke('avatar:list'),
    read: (path: string) => ipcRenderer.invoke('avatar:read', path),
    write: (path: string, data: any) => ipcRenderer.invoke('avatar:write', path, data),
    delete: (path: string) => ipcRenderer.invoke('avatar:delete', path),
    getDirectory: () => ipcRenderer.invoke('avatar:getDirectory')
  },
  // 用户人设素材管理 API
  // 存储路径：{userData}/data/persona-assets/{personaId}/
  personaAsset: {
    list: (personaId: string) => ipcRenderer.invoke('persona-asset:list', { personaId }),
    save: (args: { personaId: string; imageId: string; imageBase64: string }) =>
      ipcRenderer.invoke('persona-asset:save', args),
    delete: (args: { personaId: string; imageId: string }) =>
      ipcRenderer.invoke('persona-asset:delete', args),
    getImagePath: (args: { personaId: string; imageId: string }) =>
      ipcRenderer.invoke('persona-asset:getImagePath', args),
    clearAll: (personaId: string) =>
      ipcRenderer.invoke('persona-asset:clearAll', { personaId }),
  },
  plugin: {
    getAvailable: (forceRefresh?: boolean) => ipcRenderer.invoke('plugin:getAvailable', forceRefresh),
    getInstalled: () => ipcRenderer.invoke('plugin:getInstalled'),
    toggle: (pluginId: string, enabled: boolean) => ipcRenderer.invoke('plugin:toggle', pluginId, enabled),
    uninstall: (pluginId: string) => ipcRenderer.invoke('plugin:uninstall', pluginId),
    getDirectory: () => ipcRenderer.invoke('plugin:getDirectory'),
    checkUpdates: () => ipcRenderer.invoke('plugin:checkUpdates'),
    updateDescriptions: (translatedPlugins: any[]) => ipcRenderer.invoke('plugin:updateDescriptions', translatedPlugins),
    install: (url: string, branch?: string) => ipcRenderer.invoke('plugin:install', url, branch),
    uninstallById: (pluginId: string) => ipcRenderer.invoke('plugin:uninstallById', pluginId)
  },
  file: {
    selectDirectory: () => ipcRenderer.invoke('file:selectDirectory'),
    selectFile: (filters: any[]) => ipcRenderer.invoke('file:selectFile', filters),
    exists: (path: string) => ipcRenderer.invoke('file:exists', path),
    read: (path: string) => ipcRenderer.invoke('file:read', path),
    write: (path: string, content: string) => ipcRenderer.invoke('file:write', path, content),
    writeBinary: (path: string, content: string, isBase64?: boolean) => ipcRenderer.invoke('file:writeBinary', path, content, isBase64),
    copyFile: (sourcePath: string, targetPath: string) => ipcRenderer.invoke('file:copyFile', sourcePath, targetPath),
    openFolder: (path: string) => ipcRenderer.invoke('file:openFolder', path),
    openFile: (path: string) => ipcRenderer.invoke('file:openFile', path),
    readJson: (fileName: string) => ipcRenderer.invoke('file:readJson', fileName),
    readAsBase64: (path: string) => ipcRenderer.invoke('file:readAsBase64', path),
    validatePath: (path: string) => ipcRenderer.invoke('file:validatePath', path)
  },
  // 文档读取 API：读取项目根目录 docs/ 下的文档文件内容
  docs: {
    read: (fileName: string) => ipcRenderer.invoke('docs:read', fileName),
  },
  app: {
    getVersion: () => ipcRenderer.invoke('app:getVersion'),
    getPlatform: () => ipcRenderer.invoke('app:getPlatform'),
    openPath: (path: string) => ipcRenderer.invoke('app:openPath', path),
    getUserDataPath: () => ipcRenderer.invoke('app:getUserDataPath'),
    getUserDataSize: () => ipcRenderer.invoke('app:getUserDataSize'),
    getRootPath: () => ipcRenderer.invoke('app:getRootPath'),
    openConfigFile: () => ipcRenderer.invoke('app:openConfigFile')
  },
  update: {
    check: () => ipcRenderer.invoke('update:check'),
    pull: () => ipcRenderer.invoke('update:pull')
  },
  // 日志事件监听
  // 记忆插件 API
  memory: {
    // 获取记忆目录
    getMemoryDirectory: () => ipcRenderer.invoke('memory:getMemoryDirectory'),
    // 表格模板管理
    getAllTemplates: () => ipcRenderer.invoke('memory:getAllTemplates'),
    getTemplate: (templateId: string) => ipcRenderer.invoke('memory:getTemplate', templateId),
    createTemplate: (template: any) => ipcRenderer.invoke('memory:createTemplate', template),
    updateTemplate: (templateId: string, updates: any) => ipcRenderer.invoke('memory:updateTemplate', templateId, updates),
    deleteTemplate: (templateId: string) => ipcRenderer.invoke('memory:deleteTemplate', templateId),
    createTableFile: (chatId: string, templateId: string) => ipcRenderer.invoke('memory:createTableFile', chatId, templateId),
    readTableFile: (chatId: string) => ipcRenderer.invoke('memory:readTableFile', chatId),
    updateTableFile: (chatId: string, sheetName: string, data: any[]) => ipcRenderer.invoke('memory:updateTableFile', chatId, sheetName, data),
    getVersionHistory: (templateId: string) => ipcRenderer.invoke('memory:getVersionHistory', templateId),
    restoreVersion: (templateId: string, version: string) => ipcRenderer.invoke('memory:restoreVersion', templateId, version),
    getTemplateBindingStatus: () => ipcRenderer.invoke('memory:getTemplateBindingStatus'),
    
    // 聊天记录管理
    getChatSessions: () => ipcRenderer.invoke('memory:getChatSessions'),
    getChatSession: (chatId: string) => ipcRenderer.invoke('memory:getChatSession', chatId),
    getChatMessages: (chatId: string, page: number, pageSize: number) => ipcRenderer.invoke('memory:getChatMessages', chatId, page, pageSize),
    searchChatMessages: (keyword: string, chatId?: string) => ipcRenderer.invoke('memory:searchChatMessages', keyword, chatId),
    filterChatMessages: (chatId: string, filters: any) => ipcRenderer.invoke('memory:filterChatMessages', chatId, filters),
    processChatWithAI: (chatId: string, templateId: string, config: any) => ipcRenderer.invoke('memory:processChatWithAI', chatId, templateId, config),
    applyAIResults: (chatId: string, results: any[]) => ipcRenderer.invoke('memory:applyAIResults', chatId, results),
    deleteChatSession: (chatId: string) => ipcRenderer.invoke('memory:deleteChatSession', chatId),
    associateTemplate: (chatId: string, templateId: string) => ipcRenderer.invoke('memory:associateTemplate', chatId, templateId),
    getAssociatedTemplate: (chatId: string) => ipcRenderer.invoke('memory:getAssociatedTemplate', chatId),
    processChat: (chatId: string, templateId: string, selectedMessageIds: string[], config: { apiKey: string; apiUrl: string; modelName: string; apiMode: string }) => ipcRenderer.invoke('memory:processChat', chatId, templateId, selectedMessageIds, config),
    processChatProgressive: (chatId: string, templateId: string, config: { apiKey: string; apiUrl: string; modelName: string; apiMode: string }, options?: { continueFromLast?: boolean; minInterval?: number }) => ipcRenderer.invoke('memory:processChatProgressive', chatId, templateId, config, options),
    stopOrganizing: (chatId: string) => ipcRenderer.invoke('memory:stopOrganizing', chatId),
    processChatFull: (chatId: string, templateId: string, config: { apiKey: string; apiUrl: string; modelName: string; apiMode: string }) => ipcRenderer.invoke('memory:processChatFull', chatId, templateId, config),
    executeTableEditCommands: (chatId: string, commands: any[]) => ipcRenderer.invoke('memory:executeTableEditCommands', chatId, commands),
    parseTableEdit: (content: string) => ipcRenderer.invoke('memory:parseTableEdit', content),
    updateRowInTable: (chatId: string, tableIndex: number, rowIndex: number, rowData: Record<string, string>) =>
      ipcRenderer.invoke('memory:updateRowInTable', chatId, tableIndex, rowIndex, rowData),
    getOrganizingProgress: (chatId: string) => ipcRenderer.invoke('memory:getOrganizingProgress', chatId),
    clearOrganizingProgress: (chatId: string) => ipcRenderer.invoke('memory:clearOrganizingProgress', chatId),
    clearTableData: (chatId: string) => ipcRenderer.invoke('memory:clearTableData', chatId),
    // [2026-12-07] 清空对话：记忆表格 + 叙事记忆一起清空
    clearConversation: (chatId: string) => ipcRenderer.invoke('memory:clearConversation', chatId),
    copyTemplate: (sourceTemplateId: string, newTemplateName: string) => ipcRenderer.invoke('memory:copyTemplate', sourceTemplateId, newTemplateName),// 表格数据管理
    getTableData: (chatId: string) => ipcRenderer.invoke('memory:getTableData', chatId),
    saveTableData: (chatId: string, sheetName: string, sheetData: any[]) => ipcRenderer.invoke('memory:saveTableData', chatId, sheetName, sheetData),
    restoreTableFromSnapshot: (chatId: string, versionLinkId: string) => ipcRenderer.invoke('memory:restoreTableFromSnapshot', chatId, versionLinkId),
    // Spec: refactor-memory-table-to-narrative-timeline / Task 5 —— 叙事记忆（与旧表格通道并存）
    narrative: {
      getContext: (chatId: string, opts?: { maxContextTokens?: number; budgetTokens?: number }) =>
        ipcRenderer.invoke('memory:narrative:getContext', chatId, opts),
      ingest: (chatId: string, turn: number, text: string, level?: 'lite' | 'structured', options?: { compactEveryTurns?: number }) =>
        ipcRenderer.invoke('memory:narrative:ingest', chatId, turn, text, level, options),
      rollback: (chatId: string, cutoffTurn: number) =>
        ipcRenderer.invoke('memory:narrative:rollback', chatId, cutoffTurn),
      list: (chatId: string) => ipcRenderer.invoke('memory:narrative:list', chatId),
      search: (chatId: string, query: { keywords?: string; entity?: string; fromTurn?: number; toTurn?: number; limit?: number }) =>
        ipcRenderer.invoke('memory:narrative:search', chatId, query),
      updateEvent: (chatId: string, seq: number, summary: string) =>
        ipcRenderer.invoke('memory:narrative:updateEvent', chatId, seq, summary),
      deleteEvent: (chatId: string, seq: number) =>
        ipcRenderer.invoke('memory:narrative:deleteEvent', chatId, seq),
      clear: (chatId: string) => ipcRenderer.invoke('memory:narrative:clear', chatId),
      snapshot: (chatId: string) => ipcRenderer.invoke('memory:narrative:snapshot', chatId),
      restore: (chatId: string, snapshot: unknown) => ipcRenderer.invoke('memory:narrative:restore', chatId, snapshot),
      migrateFromTable: (chatId: string) => ipcRenderer.invoke('memory:narrative:migrateFromTable', chatId),
    },
    autoInitializeSession: (chatId: string) => ipcRenderer.invoke('memory:autoInitializeSession', chatId),

    getCharacterChatRecords: () => ipcRenderer.invoke('memory:getCharacterChatRecords'),
    getCharacterChatRecord: (fileName: string) => ipcRenderer.invoke('memory:getCharacterChatRecord', fileName),
    saveCharacterChatRecord: (fileName: string, content: string) => ipcRenderer.invoke('memory:saveCharacterChatRecord', fileName, content),
    deleteCharacterChatRecord: (fileName: string, characterCardName: string) => ipcRenderer.invoke('memory:deleteCharacterChatRecord', fileName, characterCardName),
    vectorizeCharacterChat: (fileName: string) => ipcRenderer.invoke('memory:vectorizeCharacterChat', fileName),
    getCharacterThumbnail: (characterCardName: string) => ipcRenderer.invoke('memory:getCharacterThumbnail', characterCardName),

    // 外部系统调用 API（供其他系统调用）
    external: {
      processSingleChat: (request: any) => ipcRenderer.invoke('memory:external:processSingleChat', request),
      processBatchChat: (request: any) => ipcRenderer.invoke('memory:external:processBatchChat', request)
    }
  },
  // AI 请求 API
  ai: {
    request: (config: { url: string; method: string; headers: Record<string, string>; body: any; timeout?: number; streaming?: boolean; requestId?: string }) =>
      ipcRenderer.invoke('ai:request', config),
    cancel: () => ipcRenderer.invoke('ai:cancel'),
    listModels: (params: { apiUrl?: string; apiKey?: string; apiKeyTransmission?: string }) =>
      ipcRenderer.invoke('ai:listModels', params),
    // AI 辅助角色特征生成（Spec: add-asset-and-trait-management / Task 12）
    // 基于角色卡 description/personality/scenario 调用 LLM 生成「带分类」视觉特征列表 + 角色外观描述
    // 返回 { success, traits?: CategorizedTrait[], appearanceDescription?: string, error?: string }，traits 可能为空数组
    // 【重点标记 - AI 自动归类增强】traits 由 string[] 升级为 CategorizedTrait[]（{ text, categoryId }），
    // 使 AI 生成的特征直接携带系统分类信息，进入 store 后无需用户手动归类
    generateCharacterTraits: (args: {
      characterCardId: string;
      description: string;
      personality?: string;
      scenario?: string;
      includeImage?: boolean;
    }) => ipcRenderer.invoke('ai:generateCharacterTraits', args),
    // AI 图片识别特征提取（Spec: add-model-capability-detection-and-image-recognition / Task 6）
    // 通过多模态模型识别角色卡 PNG 图片，提取「带分类」视觉特征列表 + 角色外观描述
    // 前置条件：当前 AI 引擎 supportsVision=true（由前端判断）
    // 返回 { success, traits?: CategorizedTrait[], appearanceDescription?: string, error?: string }，traits 可能为空数组
    recognizeImageTraits: (args: { characterCardPath: string; characterName?: string }) =>
      ipcRenderer.invoke('ai:recognizeImageTraits', args),
    // 提示词生成（Spec: add-prompt-generation-in-asset-modal）
    // 入参：{ prompt: string, baseTraits?: string }
    // 返回：{ success, traits?: CategorizedTrait[], error?, ragDebug? }
    //   - traits 携带 categoryId / translation / originalText，可直接追加到 editedTraits
    //   - ragDebug 为 L0-L5 审计质检报告（与 generateCharacterTraits.ragDebug 结构兼容）
    // 错误场景：空输入（不调用 LLM）/ AI 引擎未配置 / 引擎参数缺失 / 调用失败 / 解析失败
    generateTraitPrompts: (args: {
      prompt: string;
      baseTraits?: string;
    }) => ipcRenderer.invoke('ai:generateTraitPrompts', args),
    // AI 自定义情绪提示词生成（Spec: enhance-custom-emotion-system）
    // 入参：{ emotionLabel: string }（情绪关键词，如"热恋"）
    // 返回：{ success, positive?, nlPrompt?, auditDetails?, error? }
    //   - positive 为 4 维度合并的 SDXL tag 字符串
    //   - nlPrompt 为 NL 自然语言描述
    //   - auditDetails 为标签审计结果
    generateEmotionPrompts: (args: { emotionLabel: string; existingKeys?: string[] }) =>
      ipcRenderer.invoke('ai:generateEmotionPrompts', args),
    // AI 标签优化（Spec: add-ai-trait-optimization-for-image-gen）
    // 入参：{ traits: Array<{ text, weight?, categoryId? }>, conversationContext }
    // 返回：{ success, tagsToRemove?: Array<{ text, reason? }>, error? }
    //   - tagsToRemove 为 AI 建议删除的标签列表（含原因），前端据此提示用户确认删除
    // 错误场景：空对话上下文 / 空标签 / AI 引擎未配置 / 引擎参数缺失 / 调用失败 / 解析失败
    optimizeTraitsForContext: (args: {
      traits: Array<{ text: string; weight?: number; categoryId?: string }>;
      conversationContext: string;
    }) => ipcRenderer.invoke('ai:optimizeTraitsForContext', args),
    // [2026-10-23] 对话上下文 → Qwen-Image 2.1 自然语言画面描述
    // Spec: qwen-image-2-1-qwen-image-2-1-ui-qwen-image-2-1-0973fa75（Task 8）
    // 与 generateTraitPrompts（输出标签）互斥：引擎为 qwen-image-2.1 时使用本通道。
    // 入参：{ conversationContext, characterName?, emotionLabel? }
    // 返回：{ success, scene?（一段中文自然语言描述）, error? }
    rewriteSceneAsNaturalLanguage: (args: {
      conversationContext: string;
      characterName?: string;
      emotionLabel?: string;
    }) => ipcRenderer.invoke('ai:rewriteSceneAsNaturalLanguage', args),
    // 图片生成阶段进度事件订阅（Spec: enhance-conversation-image-bubble / Task 3）
    // 主进程在 ai:generateTraitPrompts handler 内推送 { phase } 进度事件，
    // 渲染进程据此切换占位文案（「标签生成中…」/「标签审核中…」）。
    // 【Phase 1 / H4 - conversation-mode-optimization-report】标准订阅模式：
    // 返回 unsubscribe 函数，仅移除本次注册的监听器（removeListener 精确卸载），
    // 取代原先 offTraitPromptProgress 一次性 removeAllListeners 的非标准模式
    // （后者会误删其他组件注册的监听器，且卸载时机与注册不对称存在泄漏风险）。
    onTraitPromptProgress: (callback: (data: { phase: 'tag-generating' | 'tag-auditing' | 'image-generating' }) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, data: { phase: 'tag-generating' | 'tag-auditing' | 'image-generating' }) => callback(data);
      ipcRenderer.on('ai:traitPromptProgress', listener);
      return () => {
        ipcRenderer.removeListener('ai:traitPromptProgress', listener);
      };
    },
    offTraitPromptProgress: () => {
      ipcRenderer.removeAllListeners('ai:traitPromptProgress');
    },
    // 探测 AI 模型能力（Spec: add-model-capability-detection-and-image-recognition / Task 3）
    // 并行探测 vision / thinking / tool-calling，返回 { success, capabilities?, error? }
    probeCapabilities: (args: { apiUrl: string; apiKey: string; apiKeyTransmission: string; modelName: string }) =>
      ipcRenderer.invoke('ai:probeCapabilities', args),

    // 故障转移 API（Spec: optimize-agent-interaction-from-openclaw / Task 10）
    // 2 个 IPC 通道 + 1 个事件订阅：
    //   - ai:getFallbackProviders  获取备用 provider 列表
    //   - ai:setFallbackProviders  设置备用 provider 列表
    //   - ai:failover              故障转移事件订阅（主进程 → 渲染进程）
    failover: {
      getProviders: () => ipcRenderer.invoke('ai:getFallbackProviders'),
      setProviders: (providers: any[]) =>
        ipcRenderer.invoke('ai:setFallbackProviders', { providers }),
      onFailover: (callback: (data: any) => void) => {
        const subscription = (_event: unknown, data: any) => callback(data);
        ipcRenderer.on('ai:failover', subscription);
        return () => ipcRenderer.removeListener('ai:failover', subscription);
      },
    },
  },
  // 创意数据 API
  creative: {
    load: () => ipcRenderer.invoke('creative:load'),
    save: (data: any) => ipcRenderer.invoke('creative:save', data),
    export: () => ipcRenderer.invoke('creative:export'),
    import: (jsonData: string) => ipcRenderer.invoke('creative:import', jsonData),
    getDirectory: () => ipcRenderer.invoke('creative:getDirectory')
  },
  // 角色卡对话数据 API
  characterChat: {
    getTestChat: (creativeId: string, characterCardId: string) => ipcRenderer.invoke('characterChat:getTestChat', creativeId, characterCardId),
    // 【Spec: enhance-conversation-image-auditability / Task 7.2】
    // 第 5 个参数 sessionTraits（可选）：对话级临时特征覆盖，undefined 表示重置
    saveTestChat: (creativeId: string, characterCardId: string, characterCardName: string, messages: any[], sessionTraits?: any[]) => ipcRenderer.invoke('characterChat:saveTestChat', creativeId, characterCardId, characterCardName, messages, sessionTraits),
    deleteTestChat: (creativeId: string, characterCardId: string) => ipcRenderer.invoke('characterChat:deleteTestChat', creativeId, characterCardId),
    getAllTestChats: () => ipcRenderer.invoke('characterChat:getAllTestChats'),
    clearCache: () => ipcRenderer.invoke('characterChat:clearCache')
  },
  // [2026-10-29] Spec: build-human-style-sample-calibration / Task 7
  // 人类表达基线 API（采集状态 / 样本分页 / 提示词预览 / 分析 / 人工验收 / 清除）
  // 本期边界：基线不注入对话提示词
  humanStyle: {
    getStatus: () => ipcRenderer.invoke('humanStyle:getStatus'),
    listSamples: (page?: number, pageSize?: number) => ipcRenderer.invoke('humanStyle:listSamples', page, pageSize),
    buildPrompt: () => ipcRenderer.invoke('humanStyle:buildPrompt'),
    analyze: () => ipcRenderer.invoke('humanStyle:analyze'),
    approve: (summary: string, trial: string) => ipcRenderer.invoke('humanStyle:approve', summary, trial),
    reject: (note?: string) => ipcRenderer.invoke('humanStyle:reject', note),
    clear: () => ipcRenderer.invoke('humanStyle:clear')
  },
  // 【Phase 4 / L4 - conversation-mode-optimization-report】对话质量检查与人设一致性检查 API
  characterQuality: {
    check: (request: any) => ipcRenderer.invoke('characterQuality:check', request),
    fixIssue: (request: any) => ipcRenderer.invoke('characterQuality:fixIssue', request),
    getHistory: (characterCardId: string) => ipcRenderer.invoke('characterQuality:getHistory', characterCardId),
    clearHistory: (characterCardId: string) => ipcRenderer.invoke('characterQuality:clearHistory', characterCardId)
  },
  // 【Phase 4 / L5 - conversation-mode-optimization-report】角色风格学习 API（基于对话历史）
  characterStyle: {
    learn: (request: any) => ipcRenderer.invoke('characterStyle:learn', request),
    list: () => ipcRenderer.invoke('characterStyle:list'),
    get: (characterCardId: string) => ipcRenderer.invoke('characterStyle:get', characterCardId),
    delete: (characterCardId: string) => ipcRenderer.invoke('characterStyle:delete', characterCardId)
  },
  // 聊天记录版本管理 API
  chatVersion: {
    getVersions: (characterCardName: string) => ipcRenderer.invoke('chatVersion:getVersions', characterCardName),
    getVersionContent: (filePath: string) => ipcRenderer.invoke('chatVersion:getVersionContent', filePath),
    deleteVersion: (filePath: string) => ipcRenderer.invoke('chatVersion:deleteVersion', filePath),
    getVersionsDir: (characterCardName: string) => ipcRenderer.invoke('chatVersion:getVersionsDir', characterCardName),
    getLinkedVersion: (characterCardName: string, versionLinkId: string) => ipcRenderer.invoke('chatVersion:getLinkedVersion', characterCardName, versionLinkId),
    createLinkedVersion: (characterCardName: string, options: any) => ipcRenderer.invoke('chatVersion:createLinkedVersion', characterCardName, options),
    getVersionIndex: (characterCardName: string) => ipcRenderer.invoke('chatVersion:getVersionIndex', characterCardName),
    getChangeLog: (characterCardName: string, options?: any) => ipcRenderer.invoke('chatVersion:getChangeLog', characterCardName, options),
    verifyConsistency: (characterCardName: string) => ipcRenderer.invoke('chatVersion:verifyConsistency', characterCardName),
    getTableSnapshot: (characterCardName: string, versionLinkId: string) => ipcRenderer.invoke('chatVersion:getTableSnapshot', characterCardName, versionLinkId),
    getTableSnapshots: (characterCardName: string) => ipcRenderer.invoke('chatVersion:getTableSnapshots', characterCardName),
    getSnapshotContent: (filePath: string) => ipcRenderer.invoke('chatVersion:getSnapshotContent', filePath)
  },
  // 通用存储 API
  storage: {
    get: (key: string) => ipcRenderer.invoke('storage:get', key),
    set: (data: { key: string; value: any }) => ipcRenderer.invoke('storage:set', data),
    delete: (key: string) => ipcRenderer.invoke('storage:delete', key),
    clear: () => ipcRenderer.invoke('storage:clear'),
    has: (key: string) => ipcRenderer.invoke('storage:has', key),
    getAll: () => ipcRenderer.invoke('storage:getAll'),
    import: (data: string) => ipcRenderer.invoke('storage:import', data)
  },
  embedding: {
    generate: (text: string) => ipcRenderer.invoke('embedding:generate', { text }),
    generateBatch: (texts: string[]) => ipcRenderer.invoke('embedding:generateBatch', { texts }),
    testConnection: (config?: any) => ipcRenderer.invoke('embedding:testConnection', config),
    listModels: (config?: any) => ipcRenderer.invoke('embedding:listModels', config),
    probeModel: (params: { remoteApiUrl: string; remoteApiKey?: string; remoteApiKeyTransmission?: 'header' | 'body'; model?: string }) => ipcRenderer.invoke('embedding:probeModel', params),
    setMode: (mode: string) => ipcRenderer.invoke('embedding:setMode', { mode }),
    getMode: () => ipcRenderer.invoke('embedding:getMode'),
    localTest: (params?: { modelName?: string }) => ipcRenderer.invoke('embedding:localTest', params || {}),
    localGenerate: (text: string) => ipcRenderer.invoke('embedding:localGenerate', { text }),
    localInit: (modelName?: string) => ipcRenderer.invoke('embedding:localInit', { modelName }),
    checkModelStatus: (modelName: string) => ipcRenderer.invoke('embedding:checkModelStatus', { modelName })
  },
  vector: {
    add: (id: string, vector: number[], metadata: Record<string, any>) =>
      ipcRenderer.invoke('vector:add', { id, vector, metadata }),
    addBatch: (items: Array<{ id: string; vector: number[]; metadata: Record<string, any> }>) =>
      ipcRenderer.invoke('vector:addBatch', { items }),
    search: (query: number[], topK: number, filter?: Record<string, any>, scopeIds?: string[]) =>
      ipcRenderer.invoke('vector:search', { query, topK, filter, scopeIds }),
    getById: (id: string) => ipcRenderer.invoke('vector:getById', { id }),
    update: (id: string, vector: number[], metadata?: Record<string, any>) =>
      ipcRenderer.invoke('vector:update', { id, vector, metadata }),
    delete: (id: string) => ipcRenderer.invoke('vector:delete', { id }),
    count: () => ipcRenderer.invoke('vector:count'),
    rebuildIndex: () => ipcRenderer.invoke('vector:rebuildIndex'),
    testStorage: (scopeIds?: string[]) => ipcRenderer.invoke('vector:testStorage', { scopeIds }),
    getStorePath: () => ipcRenderer.invoke('vector:getStorePath'),
    testEmbedding: () => ipcRenderer.invoke('vector:testEmbedding'),
    testAll: () => ipcRenderer.invoke('vector:testAll'),
    getAvailableScopes: () => ipcRenderer.invoke('vector:getAvailableScopes')
  },
  document: {
    process: (filePath: string) => ipcRenderer.invoke('document:process', { filePath }),
    list: () => ipcRenderer.invoke('document:list'),
    delete: (docId: string) => ipcRenderer.invoke('document:delete', { docId }),
    deleteBatch: (docIds: string[]) => ipcRenderer.invoke('document:deleteBatch', { docIds }),
    getInfo: (docId: string) => ipcRenderer.invoke('document:getInfo', { docId }),
    getChunks: (docId: string) => ipcRenderer.invoke('document:getChunks', { docId }),
    searchVectors: (queryText: string, topK: number, docId?: string) => ipcRenderer.invoke('document:searchVectors', { queryText, topK, docId }),
    getVectorStats: () => ipcRenderer.invoke('document:getVectorStats'),
    generateEmbedding: (text: string) => ipcRenderer.invoke('document:generateEmbedding', { text }),
    selectFile: () => ipcRenderer.invoke('document:selectFile')
  },
  knowledge: {
    list: (filter?: Record<string, any>, page?: number, pageSize?: number) =>
      ipcRenderer.invoke('knowledge:list', { filter, page, pageSize }),
    create: (item: any) => ipcRenderer.invoke('knowledge:create', { item }),
    createBatch: (items: any[]) => ipcRenderer.invoke('knowledge:createBatch', { items }),
    update: (id: string, updates: any) => ipcRenderer.invoke('knowledge:update', { id, updates }),
    delete: (id: string) => ipcRenderer.invoke('knowledge:delete', { id }),
    deleteBatch: (ids: string[]) => ipcRenderer.invoke('knowledge:deleteBatch', { ids }),
    search: (query: string, options?: any) => ipcRenderer.invoke('knowledge:search', { query, options }),
    vectorize: (id: string) => ipcRenderer.invoke('knowledge:vectorize', { id }),
    vectorizeAll: () => ipcRenderer.invoke('knowledge:vectorizeAll'),
    uploadDocument: (filePath: string, options?: { category?: string[]; tags?: string[]; source?: string }) =>
      ipcRenderer.invoke('knowledge:uploadDocument', { filePath, options }),
    selectDocumentFile: () => ipcRenderer.invoke('knowledge:selectDocumentFile')
  },
  context: {
    retrieve: (conversation: any[], options: any) =>
      ipcRenderer.invoke('context:retrieve', { conversation, options }),
    retrieveWithKeywords: (
      conversation: any[], 
      options: any, 
      enableKeywordMatch?: boolean,
      scanDepth?: number,
      globalScanData?: {
        personaDescription?: string;
        characterDescription?: string;
        characterPersonality?: string;
        characterDepthPrompt?: string;
        scenario?: string;
        creatorNotes?: string;
      }
    ) =>
      ipcRenderer.invoke('context:retrieveWithKeywords', { 
        conversation, 
        options, 
        enableKeywordMatch,
        scanDepth,
        globalScanData 
      }),
    compress: (items: any[], maxTokens: number) =>
      ipcRenderer.invoke('context:compress', { items, maxTokens }),
    retrieveWithHybrid: (query: string, options: any) =>
      ipcRenderer.invoke('context:retrieveWithHybrid', { query, options })
  },
  worldbook: {
    matchKeywords: (text: string, worldBookPaths?: string[], options?: any) =>
      ipcRenderer.invoke('worldbook:matchKeywords', { text, worldBookPaths, options })
  },
  model: {
    download: (modelName: string) => ipcRenderer.invoke('model:download', { modelName }),
    isDownloaded: (modelName: string) => ipcRenderer.invoke('model:isDownloaded', { modelName }),
    getCacheDir: () => ipcRenderer.invoke('model:getCacheDir')
  },
  chatVector: {
    vectorize: (characterId: string, messages: any[]) => ipcRenderer.invoke('chatVector:vectorize', characterId, messages),
    delete: (characterId: string) => ipcRenderer.invoke('chatVector:delete', characterId),
    search: (characterId: string, query: string, topK?: number) => ipcRenderer.invoke('chatVector:search', characterId, query, topK)
  },
  // 对话历史 RAG API（Spec: optimize-chat-ai-intelligence / Task 7.4）
  // retrieve - 检索本会话历史消息的向量相似片段（topK=3, minScore=0.6 默认），返回 {content, score, timestamp}[]
  // vectorizeIncremental - 增量向量化最近消息（跳过已向量化的 messageId），fire-and-forget
  chatHistory: {
    retrieve: (chatId: string, queryText: string, topK?: number, minScore?: number) =>
      ipcRenderer.invoke('chatHistory:retrieve', chatId, queryText, topK, minScore),
    vectorizeIncremental: (chatId: string, messages: any[]) =>
      ipcRenderer.invoke('chatHistory:vectorizeIncremental', chatId, messages)
  },
  // ============================================================================
  // 写作模式 2.0（V2）API（Spec: refactor-writing-mode-v2 / Phase 0）
  // ============================================================================
  // 全类型化契约（见 shared/types/writing-v2.types.ts 的 WritingV2API）。
  // 复用现有 writing:* IPC 通道（主进程 handler 零改动）。
  //
  // 流式事件通道复用说明：
  //   - 大纲流：writing:stream:chunk
  //   - 分片流：writing:chunk:start / progress / complete / error（chunkIndex = shardIndex）
  writingV2: {
    // ---------- 项目 CRUD ----------
    loadProjects: (): Promise<V2LoadProjectsResult> => ipcRenderer.invoke('writing:loadProjects'),
    createProject: (config: WritingConfig): Promise<V2CreateProjectResult> =>
      ipcRenderer.invoke('writing:createProject', config),
    saveProject: (project: WritingProject): Promise<V2BoolResult> =>
      ipcRenderer.invoke('writing:saveProject', project),
    deleteProject: (projectId: string): Promise<V2BoolResult> =>
      ipcRenderer.invoke('writing:deleteProject', projectId),

    // ---------- 大纲 ----------
    generateOutline: (request: OutlineGenerationRequest): Promise<V2GenerateOutlineResult> =>
      ipcRenderer.invoke('writing:generateOutline', request),
    // 解析大纲原始文本（V2 专用通道：不创建项目）
    parseOutline: (rawContent: string): Promise<V2ParseOutlineResult> =>
      ipcRenderer.invoke('writingV2:parseOutline', rawContent),
    cancelGeneration: (projectId: string): Promise<V2BoolResult> =>
      ipcRenderer.invoke('writing:cancelGeneration', projectId),

    // ---------- 章节内容持久化 ----------
    autoSaveChapter: (params: {
      projectId: string;
      chapterIndex: number;
      content: string;
    }): Promise<V2BoolResult> => ipcRenderer.invoke('writing:autoSaveChapter', params),
    // Humanizer 文本转写（独立接口，仅适配 jialinyyzz/humanizer 模型）
    humanizeChapter: (params: {
      projectId: string;
      chapterIndex: number;
      content: string;
    }): Promise<{ success: boolean; rewritten?: string; chunks?: number; error?: string }> =>
      ipcRenderer.invoke('writing:humanizeChapter', params),
    saveVersion: (params: {
      projectId: string;
      chapterIndex: number;
      content: string;
      note?: string;
    }): Promise<V2BoolResult> => ipcRenderer.invoke('writing:saveVersion', params),
    restoreVersion: (params: {
      projectId: string;
      chapterIndex: number;
      versionId: string;
    }): Promise<V2BoolResult> => ipcRenderer.invoke('writing:restoreVersion', params),

    // ---------- shard 分片生成流水线（V2 唯一流水线） ----------
    generateShardOutline: (request: ShardOutlineGenerationRequest): Promise<
      ShardOutlineGenerationResult & { success: boolean; error?: string }
    > => ipcRenderer.invoke('writing:generateShardOutline', request),
    generateShardContent: (request: ShardContentGenerationRequest): Promise<V2BoolResult> =>
      ipcRenderer.invoke('writing:generateShardContent', request),

    // ---------- AI 章节拆并建议 ----------
    aiSuggestSplit: (request: V2AISplitRequest): Promise<V2SuggestionResult<AISplitSuggestion>> =>
      ipcRenderer.invoke('writing:aiSuggestSplit', request),
    aiSuggestMerge: (request: V2AIMergeRequest): Promise<V2SuggestionResult<AIMergeSuggestion>> =>
      ipcRenderer.invoke('writing:aiSuggestMerge', request),

    // ---------- 导出（替代 V1 EXPORT 空壳，V2 专用通道） ----------
    exportWithChapters: (
      projectId: string,
      format: ExportFormat,
      chapterIndices: number[]
    ): Promise<V2ExportResult> =>
      ipcRenderer.invoke('writingV2:exportWithChapters', projectId, format, chapterIndices),

    // ---------- P2：剧情检查（复用 writing: 通道） ----------
    checkChapter: (params: {
      projectId: string;
      chapterIndex: number;
      content: string;
      previousChapters?: { index: number; title: string; content: string }[];
    }): Promise<V2PlotCheckResult> => ipcRenderer.invoke('writing:checkChapter', params),
    checkChapterDeAi: (params: {
      chapterTitle: string;
      content: string;
      modelConfig: import('../shared/types/writing.types').ModelConfig;
      /** 用户自定义审核要求（可选，最高优先级） */
      customPrompt?: string;
    }): Promise<V2ChapterDeAiCheckResult> =>
      ipcRenderer.invoke('writing:checkChapterDeAi', params),
    /** 中止进行中的章节 AI 味审核 */
    cancelDeAiCheck: (): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('writing:cancelDeAiCheck'),
    autoFixIssue: (params: V2AutoFixRequest): Promise<V2AutoFixResult> =>
      ipcRenderer.invoke('writing:autoFixIssue', params),
    batchFixIssues: (req: BatchFixRequest): Promise<import('../shared/types/writing.types').BatchFixResult> =>
      ipcRenderer.invoke('writing:batchFixIssues', req),
    getLogicCheckRecords: (): Promise<V2LogicRecordsResult> =>
      ipcRenderer.invoke('writing:getLogicCheckRecords'),
    clearLogicCheckRecords: (): Promise<V2BoolResult> =>
      ipcRenderer.invoke('writing:clearLogicCheckRecords'),

    // ---------- 跨章节连贯性审查（Spec: add-cross-chapter-coherence-review，writing:crossCheck* 通道） ----------
    crossCheckReview: (params: {
      projectId: string;
      params: import('../shared/types/cross-chapter-review.types').CrossCheckParams;
    }): Promise<{
      success: boolean;
      report: import('../shared/types/cross-chapter-review.types').CrossCheckReport | null;
      error: string | null;
    }> => ipcRenderer.invoke('writing:crossCheckReview', params),
    crossCheckCancel: (): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('writing:crossCheckCancel'),
    crossCheckSuggestFix: (params: {
      projectId: string;
      issue: import('../shared/types/cross-chapter-review.types').CrossCheckIssue;
      checkedPositions: number[];
      customPrompt?: string;
    }): Promise<{
      success: boolean;
      suggestion?: import('../shared/types/cross-chapter-review.types').CrossCheckFixSuggestion;
      error?: string;
    }> => ipcRenderer.invoke('writing:crossCheckSuggestFix', params),

    // ---------- P2：表格整理子域（复用 writing:table:* 通道） ----------
    table: {
      getTableData: (projectId: string): Promise<V2TableDataResult> =>
        ipcRenderer.invoke('writing:table:getTableData', projectId),
      saveTableData: (
        projectId: string,
        sheetName: string,
        sheetData: Record<string, unknown>[]
      ): Promise<V2BoolResult> =>
        ipcRenderer.invoke('writing:table:saveTableData', projectId, sheetName, sheetData),
      clearTableData: (projectId: string): Promise<V2BoolResult> =>
        ipcRenderer.invoke('writing:table:clearTableData', projectId),
      updateRowInTable: (
        projectId: string,
        sheetName: string,
        rowIndex: number,
        rowData: Record<string, unknown>
      ): Promise<V2BoolResult & { result?: boolean }> =>
        ipcRenderer.invoke('writing:table:updateRowInTable', projectId, sheetName, rowIndex, rowData),
      getTableConfig: (projectId: string): Promise<V2TableConfigResult> =>
        ipcRenderer.invoke('writing:table:getTableConfig', projectId),
      saveTableConfig: (projectId: string, config: WritingTableConfig): Promise<V2BoolResult> =>
        ipcRenderer.invoke('writing:table:saveTableConfig', projectId, config),
      associateTableTemplate: (
        projectId: string,
        templateId: string,
        templateName: string,
        templateSheets: Array<{ name: string; headers: string[]; description?: string }>
      ): Promise<V2BoolResult> =>
        ipcRenderer.invoke(
          'writing:table:associateTableTemplate',
          projectId,
          templateId,
          templateName,
          templateSheets
        ),
      getAllTemplates: (): Promise<V2TableTemplatesResult> =>
        ipcRenderer.invoke('writing:table:getAllTemplates'),
      organizeTable: (
        projectId: string,
        modelConfig: ModelConfig,
        chapterIndex?: number,
        requirements?: string,
        skipOrganized?: boolean
      ): Promise<V2TableOrganizeResult> =>
        ipcRenderer.invoke(
          'writing:table:organizeTable',
          projectId,
          modelConfig,
          chapterIndex,
          requirements,
          skipOrganized
        ),
      organizeSingleSheet: (
        projectId: string,
        sheetName: string,
        modelConfig: ModelConfig,
        chapterIndex?: number,
        requirements?: string
      ): Promise<V2TableOrganizeResult> =>
        ipcRenderer.invoke(
          'writing:table:organizeSingleSheet',
          projectId,
          sheetName,
          modelConfig,
          chapterIndex,
          requirements
        ),
      reorganizeRow: (
        projectId: string,
        sheet: string,
        rowIndex: number,
        rowData: Record<string, unknown>,
        requirements: string,
        modelConfig: ModelConfig
      ): Promise<V2ReorganizeRowResult> =>
        ipcRenderer.invoke(
          'writing:table:reorganizeRow',
          projectId,
          sheet,
          rowIndex,
          rowData,
          requirements,
          modelConfig
        ),
      saveTableTemplate: (template: V2TableTemplateInput): Promise<V2TableTemplateOpResult> =>
        ipcRenderer.invoke('writing:table:saveTableTemplate', template),
      deleteTableTemplate: (id: string): Promise<V2TableTemplateOpResult> =>
        ipcRenderer.invoke('writing:table:deleteTableTemplate', id),
      getChapterOrganizeStatus: (projectId: string): Promise<V2ChapterOrganizeStatusResult> =>
        ipcRenderer.invoke('writing:table:getChapterOrganizeStatus', projectId),
      cancelOrganize: (projectId: string): Promise<V2BoolResult> =>
        ipcRenderer.invoke('writing:table:cancelOrganize', projectId),
      // ID 一致性按需重扫（只读校验，不改数据、不触发整理）
      getIdConsistencyReport: (projectId: string): Promise<V2IdConsistencyReportResult> =>
        ipcRenderer.invoke('writing:table:getIdConsistencyReport', projectId),
      getVersionSnapshot: (projectId: string): Promise<V2VersionSnapshotResult> =>
        ipcRenderer.invoke('writing:table:getVersionSnapshot', projectId),
      confirmVersion: (projectId: string): Promise<V2BoolResult> =>
        ipcRenderer.invoke('writing:table:confirmVersion', projectId),
      rollbackVersion: (projectId: string): Promise<V2BoolResult> =>
        ipcRenderer.invoke('writing:table:rollbackVersion', projectId),
      onOrganizeProgress: (callback: (data: V2TableOrganizeProgressEvent) => void) => {
        const handler = (_event: unknown, projectId: string, payload: Omit<V2TableOrganizeProgressEvent, 'projectId'>) =>
          callback({ projectId, ...payload });
        ipcRenderer.on('writing:table:organizeProgress', handler);
        return () => ipcRenderer.removeListener('writing:table:organizeProgress', handler);
      }
    },

    // ---------- P3：素材绑定子域（复用 V1 列表通道，preload 内归一化为 {id,name,path}） ----------
    resources: {
      listWorldBooks: async (): Promise<V2ResourceCandidateListResult> => {
        try {
          const result = (await ipcRenderer.invoke('worldBook:list')) as Array<{ path: string; name?: string }> | null;
          if (!Array.isArray(result)) return { success: false, candidates: [], error: '世界书列表不可用' };
          return {
            success: true,
            candidates: result.map((wb) => ({
              id: wb.path,
              name: (wb.name || wb.path).replace(/\.(json|json5)$/i, ''),
              path: wb.path,
            })),
          };
        } catch (error) {
          return { success: false, candidates: [], error: error instanceof Error ? error.message : '获取世界书列表失败' };
        }
      },
      listCharacters: async (): Promise<V2ResourceCandidateListResult> => {
        try {
          const result = (await ipcRenderer.invoke('character:list')) as Array<{ path: string; characterName?: string; name?: string }> | null;
          if (!Array.isArray(result)) return { success: false, candidates: [], error: '角色卡列表不可用' };
          return {
            success: true,
            candidates: result.map((ch) => ({
              id: ch.path,
              name: ch.characterName || (ch.name || ch.path).replace(/\.(png|jpg|jpeg|webp)$/i, ''),
              path: ch.path,
            })),
          };
        } catch (error) {
          return { success: false, candidates: [], error: error instanceof Error ? error.message : '获取角色卡列表失败' };
        }
      },
      listPersonas: async (): Promise<V2ResourceCandidateListResult> => {
        try {
          const result = (await ipcRenderer.invoke('avatar:list')) as Array<{ path: string }> | null;
          if (!Array.isArray(result)) return { success: false, candidates: [], error: '人设列表不可用' };
          const personaFiles = result.filter((p) => p.path.endsWith('.json') && !p.path.includes('user-profile.json'));
          const candidates: V2ResourceCandidate[] = [];
          for (const p of personaFiles) {
            let name = p.path.replace(/\.json$/i, '');
            let description = '';
            try {
              const content = (await ipcRenderer.invoke('avatar:read', p.path)) as { name?: string; description?: string } | null;
              if (content) {
                name = content.name || name;
                description = content.description || '';
              }
            } catch {
              // 单个文件读取失败不阻断整体列表
            }
            candidates.push({ id: p.path, name, path: p.path, description });
          }
          return { success: true, candidates };
        } catch (error) {
          return { success: false, candidates: [], error: error instanceof Error ? error.message : '获取人设列表失败' };
        }
      },
      loadResources: async (params: {
        worldBookIds?: string[];
        characterCardIds?: string[];
        userPersonaIds?: string[];
      }): Promise<{ success: boolean; summary?: string; error?: string }> => {
        const result = (await ipcRenderer.invoke('writing:loadResources', params)) as {
          success: boolean;
          summary?: string;
          error?: string;
        };
        return { success: result.success, summary: result.summary, error: result.error };
      },
    },

    // ---------- P3：风格学习子域（复用 writing:style:* 通道） ----------
    style: {
      upload: (req: { filePath: string; fileName: string; fileSize: number }): Promise<V2StyleUploadResult> =>
        ipcRenderer.invoke('writing:style:upload', req),
      list: (): Promise<V2StyleListResult> => ipcRenderer.invoke('writing:style:list'),
      get: (resourceId: string): Promise<V2StyleGetResult> =>
        ipcRenderer.invoke('writing:style:get', resourceId),
      remove: (resourceId: string): Promise<V2BoolResult> =>
        ipcRenderer.invoke('writing:style:delete', resourceId),
      cancel: (taskId: string): Promise<V2BoolResult> =>
        ipcRenderer.invoke('writing:style:cancel', taskId),
      getActiveTasks: (): Promise<V2StyleActiveTasksResult> =>
        ipcRenderer.invoke('writing:style:getActiveTasks'),
      onError: (callback: (data: V2StyleErrorEvent) => void) => {
        const handler = (_event: unknown, data: V2StyleErrorEvent) => callback(data);
        ipcRenderer.on('writing:style:error', handler);
        return () => ipcRenderer.removeListener('writing:style:error', handler);
      },
    },

    // ---------- P3：模板管理子域（复用 writing:template:* 通道） ----------
    templates: {
      novelTypeList: (): Promise<V2TemplateListResult<CustomNovelTypeTemplate>> =>
        ipcRenderer.invoke('writing:template:novelType:list'),
      novelTypeSave: (template: CustomNovelTypeTemplate): Promise<V2TemplateSaveResult> =>
        ipcRenderer.invoke('writing:template:novelType:save', template),
      novelTypeDelete: (id: string): Promise<V2BoolResult> =>
        ipcRenderer.invoke('writing:template:novelType:delete', id),
      writingStyleList: (): Promise<V2TemplateListResult<CustomWritingStyleTemplate>> =>
        ipcRenderer.invoke('writing:template:writingStyle:list'),
      writingStyleSave: (template: CustomWritingStyleTemplate): Promise<V2TemplateSaveResult> =>
        ipcRenderer.invoke('writing:template:writingStyle:save', template),
      writingStyleDelete: (id: string): Promise<V2BoolResult> =>
        ipcRenderer.invoke('writing:template:writingStyle:delete', id),
    },

    // ---------- 流式事件监听（每个返回 unsubscribe 函数） ----------
    onOutlineChunk: (callback: (data: V2OutlineStreamChunkEvent) => void) => {
      const handler = (_event: unknown, data: V2OutlineStreamChunkEvent) => callback(data);
      ipcRenderer.on('writing:stream:chunk', handler);
      return () => ipcRenderer.removeListener('writing:stream:chunk', handler);
    },
    onShardStreamStart: (callback: (data: V2ShardStreamStartEvent) => void) => {
      const handler = (_event: unknown, data: V2ShardStreamStartEvent) => callback(data);
      ipcRenderer.on('writing:chunk:start', handler);
      return () => ipcRenderer.removeListener('writing:chunk:start', handler);
    },
    onShardStreamProgress: (callback: (data: V2ShardStreamProgressEvent) => void) => {
      const handler = (_event: unknown, data: V2ShardStreamProgressEvent) => callback(data);
      ipcRenderer.on('writing:chunk:progress', handler);
      return () => ipcRenderer.removeListener('writing:chunk:progress', handler);
    },
    onShardStreamReasoning: (callback: (data: V2ShardStreamReasoningEvent) => void) => {
      const handler = (_event: unknown, data: V2ShardStreamReasoningEvent) => callback(data);
      ipcRenderer.on('writing:chunk:reasoning', handler);
      return () => ipcRenderer.removeListener('writing:chunk:reasoning', handler);
    },
    onDeAiStream: (callback: (data: V2DeAiStreamEvent) => void) => {
      const handler = (_event: unknown, data: V2DeAiStreamEvent) => callback(data);
      ipcRenderer.on('writing:deai:stream', handler);
      return () => ipcRenderer.removeListener('writing:deai:stream', handler);
    },
    onCrossCheckStream: (callback: (data: CrossCheckStreamEvent) => void) => {
      const handler = (_event: unknown, data: CrossCheckStreamEvent) => callback(data);
      ipcRenderer.on('writing:crossCheck:stream', handler);
      return () => ipcRenderer.removeListener('writing:crossCheck:stream', handler);
    },
    onShardStreamComplete: (callback: (data: V2ShardStreamCompleteEvent) => void) => {
      const handler = (_event: unknown, data: V2ShardStreamCompleteEvent) => callback(data);
      ipcRenderer.on('writing:chunk:complete', handler);
      return () => ipcRenderer.removeListener('writing:chunk:complete', handler);
    },
    onShardStreamError: (callback: (data: V2ShardStreamErrorEvent) => void) => {
      const handler = (_event: unknown, data: V2ShardStreamErrorEvent) => callback(data);
      ipcRenderer.on('writing:chunk:error', handler);
      return () => ipcRenderer.removeListener('writing:chunk:error', handler);
    },

    // ========== 全流程创作流水线（writing:pipeline:* 通道） ==========
    pipeline: {
      listResources: (): Promise<PipelineEnvelope<PipelineResourcesData>> =>
        ipcRenderer.invoke('writing:pipeline:listResources'),
      createCharacterCard: (params: PipelineCreateCharacterParams): Promise<PipelineEnvelope<PipelineCharacterResult>> =>
        ipcRenderer.invoke('writing:pipeline:createCharacterCard', params),
      init: (params: PipelineInitParams): Promise<PipelineEnvelope<PipelineInitData>> =>
        ipcRenderer.invoke('writing:pipeline:init', params),
      generateOutline: (projectId: string): Promise<PipelineEnvelope<PipelineOutlineData>> =>
        ipcRenderer.invoke('writing:pipeline:generateOutline', projectId),
      generateChapter: (
        projectId: string,
        chapterIndex: number,
        shardCount?: number
      ): Promise<PipelineEnvelope<PipelineChapterData>> =>
        ipcRenderer.invoke('writing:pipeline:generateChapter', projectId, chapterIndex, shardCount),
      compose: (
        projectId: string,
        format: ExportFormat,
        chapterIndices?: number[]
      ): Promise<PipelineEnvelope<PipelineComposeData>> =>
        ipcRenderer.invoke('writing:pipeline:compose', projectId, format, chapterIndices),
      runAll: (params: PipelineInitParams): Promise<PipelineEnvelope<PipelineRunAllData>> =>
        ipcRenderer.invoke('writing:pipeline:runAll', params),
      status: (projectId: string): Promise<PipelineEnvelope<PipelineStatusData>> =>
        ipcRenderer.invoke('writing:pipeline:status', projectId),
      cancel: (projectId: string): Promise<PipelineEnvelope> =>
        ipcRenderer.invoke('writing:pipeline:cancel', projectId),
      runE2E: (params: PipelineE2EParams): Promise<PipelineEnvelope<PipelineE2EResult>> =>
        ipcRenderer.invoke('writing:pipeline:runE2E', params),
      onProgress: (callback: (event: PipelineProgressEvent) => void): (() => void) => {
        const handler = (_event: unknown, data: PipelineProgressEvent) => callback(data);
        ipcRenderer.on('writing:pipeline:progress', handler);
        return () => ipcRenderer.removeListener('writing:pipeline:progress', handler);
      },
    },

    // ---------- 漫画解析子域（manga:* 通道，Spec: integrate-comic-parsing-mode） ----------
    manga: {
      scanFolder: (folderPath: string): Promise<V2MangaScanResult> =>
        ipcRenderer.invoke('manga:scanFolder', folderPath),
      analyzePage: (params: {
        imagePath: string;
        imageDataUri?: string;
        readingOrder: MangaReadingOrder;
        previousSummaries: MangaPageSummary[];
        pageIndex: number;
        userGuidance?: string;
        mangaMeta?: MangaMetaInfo;
        customPrompt?: string;
      }): Promise<V2MangaAnalyzeResult> =>
        ipcRenderer.invoke('manga:analyzePage', params),
      buildContextTable: (summaries: MangaPageSummary[]): Promise<V2MangaContextResult> =>
        ipcRenderer.invoke('manga:buildContextTable', summaries),
      generateOutline: (
        summaries: MangaPageSummary[],
        mangaMeta?: MangaMetaInfo,
        customPrompt?: string
      ): Promise<V2MangaOutlineResult> =>
        ipcRenderer.invoke('manga:generateOutline', summaries, mangaMeta, customPrompt),
      auditOutline: (
        outline: string,
        mangaMeta?: MangaMetaInfo,
        summaries?: MangaPageSummary[],
        customPrompt?: string
      ): Promise<V2MangaAuditResult> =>
        ipcRenderer.invoke('manga:auditOutline', outline, mangaMeta, summaries, customPrompt),
      generateProjectDraft: (
        summaries: MangaPageSummary[],
        outline: string,
        mangaMeta?: MangaMetaInfo,
        customPrompt?: string
      ): Promise<V2MangaProjectDraftResult> =>
        ipcRenderer.invoke('manga:generateProjectDraft', summaries, outline, mangaMeta, customPrompt),
      generateCharacterInfo: (params: {
        imagePath: string;
        imageDataUri?: string;
        summaries?: MangaPageSummary[];
        mangaMeta?: MangaMetaInfo;
        currentCharacters?: string;
        customPrompt?: string;
      }): Promise<V2MangaCharacterGenResult> =>
        ipcRenderer.invoke('manga:generateCharacterInfo', params),
      cancel: (
        key?: 'analyzePage' | 'generateOutline' | 'auditOutline' | 'generateProjectDraft' | 'generateCharacterInfo'
      ): Promise<{ success: boolean; cancelledCount: number }> =>
        ipcRenderer.invoke('manga:cancel', key),
      exportAnalysis: (params: {
        result: MangaAnalysisResult;
        savePath: string;
      }): Promise<V2MangaExportResult> =>
        ipcRenderer.invoke('manga:exportAnalysis', params),
    },
  },


  prompt: {
    getAll: () => ipcRenderer.invoke('prompt:getAll'),
    get: (moduleId: string) => ipcRenderer.invoke('prompt:get', moduleId),
    save: (template: any, modifiedBy: string, changeSummary: string) =>
      ipcRenderer.invoke('prompt:save', template, modifiedBy, changeSummary),
    getHistory: (moduleId: string) => ipcRenderer.invoke('prompt:getHistory', moduleId),
    rollback: (moduleId: string, recordId: string, modifiedBy: string) =>
      ipcRenderer.invoke('prompt:rollback', moduleId, recordId, modifiedBy),
    clearHistory: (moduleId: string) => ipcRenderer.invoke('prompt:clearHistory', moduleId),
    build: (moduleId: string, variables: Record<string, string>, template?: any) =>
      ipcRenderer.invoke('prompt:build', moduleId, variables, template),
    validate: (template: any) => ipcRenderer.invoke('prompt:validate', template),
    reset: (moduleId: string) => ipcRenderer.invoke('prompt:reset', moduleId),
    resetAll: () => ipcRenderer.invoke('prompt:resetAll'),
    // 【FP-06 用量统计】获取各模板使用频次
    usageStats: () => ipcRenderer.invoke('prompt:usageStats'),
    optimize: (request: any) => ipcRenderer.invoke('prompt:optimize', request),
    // 【FP-02】全量导出/导入（strategy: overwrite | skip | rename）
    exportAll: () => ipcRenderer.invoke('prompt:exportAll'),
    import: (strategy: string) => ipcRenderer.invoke('prompt:import', strategy)
  },
  // Token 计数 API（精确 cl100k_base，主进程加载）
  token: {
    count: (text: string): Promise<number> => ipcRenderer.invoke('token:count', text),
    countBatch: (messages: Array<{ id: string; text: string }>): Promise<Array<{ id: string; count: number }>> =>
      ipcRenderer.invoke('token:countBatch', messages)
  },
  // 角色卡表情管理 API（Spec: add-character-expression-system / Task 1）
  // 存储路径：{userData}/data/character-expressions/{sha256(characterCardId).slice(0,16)}/
  // 每个角色卡一个 manifest.json + 多个 {emotionKey}.png
  expression: {
    list: (characterCardId: string) => ipcRenderer.invoke('expression:list', characterCardId),
    saveImage: (args: {
      characterCardId: string;
      emotionKey: string;
      imageBase64: string;
      isCustom: boolean;
      label?: string;
    }) => ipcRenderer.invoke('expression:saveImage', args),
    deleteImage: (args: { characterCardId: string; emotionKey: string }) =>
      ipcRenderer.invoke('expression:deleteImage', args),
    addCustomEmotion: (args: { characterCardId: string; key: string; label: string; prompts?: { positive: string; negative?: string; nlPrompt: string } }) =>
      ipcRenderer.invoke('expression:addCustomEmotion', args),
    updateCustomEmotion: (args: { characterCardId: string; key: string; label?: string; prompts?: { positive: string; negative?: string; nlPrompt: string } }) =>
      ipcRenderer.invoke('expression:updateCustomEmotion', args),
    removeCustomEmotion: (args: { characterCardId: string; key: string }) =>
      ipcRenderer.invoke('expression:removeCustomEmotion', args),
    getImagePath: (args: { characterCardId: string; emotionKey: string }) =>
      ipcRenderer.invoke('expression:getImagePath', args)
  },
  // ============================================================================
  // 角色特征管理 API（Spec: add-asset-and-trait-management / Task 2）
  // ============================================================================
  // 为每个角色卡持久化「视觉特征清单」（如 white fur, dog girl, black shirt），
  // 在 SD 生成素材时自动携带该特征 tag，保证角色一致性。
  // 存储路径：{userData}/data/character-traits/{sha256(characterCardId).slice(0,16)}/traits.json
  characterTrait: {
    // 读取角色卡视觉特征 tag 数组；文件不存在时返回 []（不抛异常）
    // @deprecated 改用 loadData 获取完整 v2 数据
    list: (characterCardId: string) =>
      ipcRenderer.invoke('character-trait:list', characterCardId),
    // 覆盖保存角色卡视觉特征 tag 数组（可附带外观描述）
    // @deprecated 改用 saveData 保存完整 v2 数据
    save: (args: { characterCardId: string; traits: string[]; appearanceDescription?: string }) =>
      ipcRenderer.invoke('character-trait:save', args),
    // 读取角色卡外观描述（中文自然语言）；不存在时返回空串
    loadDescription: (characterCardId: string) =>
      ipcRenderer.invoke('character-trait:loadDescription', characterCardId),
    // 清除角色卡视觉特征文件（删除 traits.json，幂等）
    clear: (characterCardId: string) =>
      ipcRenderer.invoke('character-trait:clear', characterCardId),
    // 读取角色卡完整 v2 数据（含分类/组合/启用状态）；文件不存在返回空白 v2，v1 数据自动迁移
    // Spec: add-trait-category-grouping / Task 3
    loadData: (characterCardId: string) =>
      ipcRenderer.invoke('character-trait:loadData', characterCardId),
    // 覆盖保存角色卡完整 v2 数据（version 强制为 2，含分类/组合/启用状态）
    // Spec: add-trait-category-grouping / Task 3
    saveData: (args: { characterCardId: string; data: CharacterTraitManifestV2 }) =>
      ipcRenderer.invoke('character-trait:saveData', args)
  },
  // ============================================================================
  // 全局特征分类字典 API（Spec: fix-asset-trait-and-scene-defects / Task 3）
  // ============================================================================
  // 跨角色卡共享的自定义分类字典，持久化到 {userData}/data/trait-categories.json
  // 取代 CharacterTraitManifestV2.customCategories 作为分类的唯一读取源
  // 系统分类（SYSTEM_TRAIT_CATEGORIES）仍由代码常量提供，不写入此字典
  categoryDictionary: {
    // 读取全局分类字典；文件不存在或损坏时返回空白字典（categories=[]）
    load: () => ipcRenderer.invoke('category-dictionary:load'),
    // 新增自定义分类（重名时返回既有分类，不创建副本）
    add: (args: { name: string; icon?: string }) =>
      ipcRenderer.invoke('category-dictionary:add', args),
    // 按 id 删除自定义分类（幂等：id 不存在视为成功）
    delete: (args: { id: string }) => ipcRenderer.invoke('category-dictionary:delete', args),
    // 按 id 重命名自定义分类（newName 为空或重名时返回 success=false）
    rename: (args: { id: string; newName: string }) =>
      ipcRenderer.invoke('category-dictionary:rename', args),
    // 检查全局字典中是否已存在指定名称的分类（大小写不敏感）
    has: (args: { name: string }) => ipcRenderer.invoke('category-dictionary:has', args),
  },
  // ============================================================================
  // 角色卡 LoRA 管理 API（2026-07-29 bug 修复 - 按角色独立存储）
  // ============================================================================
  // 【重点标记】原实现将 LoRA 存在全局 AppSetting.sdWebui.selectedLoras 中，
  // 导致 A 角色 LoRA 污染 B 角色。现改为按角色卡独立持久化。
  // 存储路径：{userData}/data/character-loras/{sha256(characterCardId).slice(0,16)}/loras.json
  characterLora: {
    // 读取角色卡 LoRA 模型清单；文件不存在时返回 []（不抛异常）
    list: (characterCardId: string) =>
      ipcRenderer.invoke('character-lora:list', characterCardId),
    // 覆盖保存角色卡 LoRA 模型清单
    save: (args: { characterCardId: string; loras: Array<{ name: string; weight: number }> }) =>
      ipcRenderer.invoke('character-lora:save', args),
  },
  // ============================================================================
  // 素材管理 API（Spec: add-asset-and-trait-management / Task 7）
  // ============================================================================
  // 通用素材管理，新增三种素材类型：illustration / general / three-view。
  // 表情类型（expression）继续走 expressionService.ts，不纳入本命名空间。
  // 存储路径：{userData}/data/character-assets/{sha256(characterCardId).slice(0,16)}/{assetType}/...
  asset: {
    // 读取角色卡 × assetType 的素材包 manifest；不存在返回默认空 manifest
    list: (args: { characterCardId: string; assetType: string }) =>
      ipcRenderer.invoke('asset:list', args),
    // 保存素材图像（base64，可含 data URI 前缀）并更新 manifest；返回图像绝对路径
    save: (args: {
      characterCardId: string;
      assetType: string;
      assetId: string;
      imageBase64: string;
      slot?: string;
    }) => ipcRenderer.invoke('asset:save', args),
    // 删除指定素材的图像文件并从 manifest 移除条目（幂等）
    delete: (args: { characterCardId: string; assetType: string; assetId: string }) =>
      ipcRenderer.invoke('asset:delete', args),
    // 获取指定素材的图像绝对路径；不存在返回 null。
    // 【重点标记 - CSP 兼容】渲染进程应通过 file.readAsBase64 转 data URL 后再用于 <img src>
    getImagePath: (args: { characterCardId: string; assetType: string; assetId: string }) =>
      ipcRenderer.invoke('asset:getImagePath', args),
    // [2026-10-24] 素材生成设置（固定 seed，用于稳定画风）。seed = -1 表示随机
    getGenerationSettings: (args: { characterCardId: string }) =>
      ipcRenderer.invoke('asset:getGenerationSettings', args),
    saveGenerationSettings: (args: { characterCardId: string; seed: number }) =>
      ipcRenderer.invoke('asset:saveGenerationSettings', args)
  },
  // ============================================================================
  // 角色信息审计 API（Spec: audit-character-info-from-images / Task 3）
  // ============================================================================
  // 用已有图片素材反向推导角色外观特征，与「角色信息」字段比对后返回可审核的建议。
  // - run：收集图片 → 逐图多模态分析 → 聚合共性 → 生成建议（含审计日志）
  // - cancel：取消正在运行的分析（AbortController）
  // - merge：把用户确认的条目交给 AI 自然融合进描述/标签（[2026-10-24] 新增）
  // - logApply：记录用户对建议的采用/编辑/驳回决策与字段前后值
  // 进度事件 character-info-audit:progress 由 run 期间主进程主动推送。
  characterInfoAudit: {
    run: (args: {
      characterCardId: string;
      characterName?: string;
      fields: { description: string; tags: string };
      runId?: string;
    }) => ipcRenderer.invoke('character-info-audit:run', args),
    cancel: (runId: string) => ipcRenderer.invoke('character-info-audit:cancel', { runId }),
    // [2026-10-24] AI 自然融合应用：输入当前字段 + 已确认条目，返回整段改写后的字段
    merge: (args: {
      characterCardId?: string;
      characterName?: string;
      fields: { description: string; tags: string };
      accepted: Array<{
        id: string;
        field: 'description' | 'tags';
        kind: 'conflict' | 'missing';
        original: string;
        suggested: string;
      }>;
    }) => ipcRenderer.invoke('character-info-audit:merge', args),
    logApply: (args: {
      characterCardId: string;
      runId: string;
      decisions: Array<{
        id: string;
        field: 'description' | 'tags';
        kind: 'conflict' | 'missing';
        action: 'accept' | 'edit' | 'reject';
        original: string;
        suggested: string;
      }>;
      before: { description: string; tags: string };
      after: { description: string; tags: string };
      /** [2026-10-24] 应用方式：ai-merge = AI 自然融合；local-apply = 本地替换兜底 */
      strategy?: 'ai-merge' | 'local-apply';
    }) => ipcRenderer.invoke('character-info-audit:logApply', args),
    // 标准订阅模式：返回 unsubscribe 函数，组件卸载时精确移除本次监听器
    onProgress: (callback: (data: {
      runId: string;
      phase: 'collecting' | 'analyzing' | 'aggregating' | 'done' | 'cancelled';
      current: number;
      total: number;
      imageLabel?: string;
      message?: string;
    }) => void): (() => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        data: {
          runId: string;
          phase: 'collecting' | 'analyzing' | 'aggregating' | 'done' | 'cancelled';
          current: number;
          total: number;
          imageLabel?: string;
          message?: string;
        }
      ) => callback(data);
      ipcRenderer.on('character-info-audit:progress', listener);
      return () => {
        ipcRenderer.removeListener('character-info-audit:progress', listener);
      };
    }
  },
  // ============================================================================
  // [2026-10-24] 角色形态 / 画风锚点 + 提示词融合 API（Spec: fix-qwen-nonhuman-face-and-style-drift）
  // ============================================================================
  // 点击「生成」时调用（所有 Qwen 素材生成统一走这里），4 步管线：
  //   ① 画面描述 = basePrompt；② AI 分析参考图 + 角色描述 + 性格；
  //   ③ AI 融合出完整提示词；④ 渲染层用 prompt + 参考图调 Qwen 生图。
  // 分析结果带缓存；失败时返回 success=false，调用方沿用原画面描述继续生成。
  characterForm: {
    compose: (args: {
      characterCardId: string;
      characterName?: string;
      basePrompt: string;
      referenceImages?: string[];
      forceRefresh?: boolean;
      // [2026-10-25] 一般图像：允许 AI 对用户的简略描述做背景/动作/表情等细节润色
      allowEnrich?: boolean;
    }) => ipcRenderer.invoke('character-form:compose', args),
    // [2026-10-25] 反馈驱动重生成：AI 根据用户反馈修正上一次的提示词
    revise: (args: {
      basePrompt: string;
      feedback: string;
      parameters?: string;
      mode?: string;
      promptFormat?: 'natural' | 'tags';
    }) => ipcRenderer.invoke('character-form:revise', args)
  },
  // ============================================================================
  // SD 表情生成 API（Spec: add-ai-expression-generation / Task 2 + integrate-nl-driven-sd-models / Task 5）
  // ============================================================================
  // 调用 sdGenerationService 通过 SD WebUI img2img / txt2img 端点生成角色卡表情图片
  // 支持单次生成与批量生成（含进度推送与取消）
  // 注意：本命名空间合并了 Task 6 的 checkStatus / getModels（改用 { endpoint } 包装），
  //       sdHandlers.ts 不再注册，由 sdGenerationHandlers.ts 统一提供全部 6 个通道
  sd: {
    // [2026-11-13] Task 3：入参扩为联合（向后兼容字符串 endpoint）。契约形状见
    // sdGenerationHandlers.ts 的 sd:checkStatus：string | { endpoint?, modelType?, animaCheckpoint?, minimaxComfyUrl? }
    checkStatus: (
      input?:
        | string
        | {
            endpoint?: string;
            modelType?: 'sdxl' | 'qwen-image-2.1' | 'anima' | 'minimax-h3';
            animaCheckpoint?: string;
            minimaxComfyUrl?: string;
          },
    ) => ipcRenderer.invoke('sd:checkStatus', input),
    getModels: (endpoint: string) => ipcRenderer.invoke('sd:getModels', { endpoint }),
    generateExpression: (args: {
      characterCardPath: string;
      emotionKey: string;
      prompt: string;
      negativePrompt: string;
      options?: any;
    }) => ipcRenderer.invoke('sd:generateExpression', args),
    generateTxt2Img: (args: {
      endpoint: string;
      prompt: string;
      negativePrompt?: string;
      options?: any;
    }) => ipcRenderer.invoke('sd:generateTxt2Img', args),
    /**
     * [2026-10-23] Qwen-Image 2.1 原生参考图生成（独立通道，与 SDXL 的 img2img 互不干扰）。
     * references 可传纯 base64 或 data URI，主进程会统一剥离前缀后交给 Forge ImageStitch。
     */
    generateQwenWithReferences: (args: {
      endpoint: string;
      prompt: string;
      negativePrompt?: string;
      references: Array<{ base64: string; role?: 'avatar' | 'asset' | 'manual'; label?: string }>;
      referenceEnabled?: boolean;
      options?: any;
    }) => ipcRenderer.invoke('sd:generateQwenWithReferences', args),
    // [2026-10-24] 批量表情改由渲染层逐张复用单个表情管线，
    // generateAllExpressions / cancelGeneration / 进度事件监听已无调用方，一并移除。
  },
  // ============================================================================
  // 群聊模式 API（Spec: add-group-chat-mode / Task 1.4）
  // ============================================================================
  // 会话独立落盘到 {userData}/data/groupChats，与既有角色对话 chats 隔离
  groupChat: {
    listSessions: () => ipcRenderer.invoke('groupChat:listSessions'),
    loadSession: (id: string) => ipcRenderer.invoke('groupChat:loadSession', id),
    saveSession: (session: unknown) => ipcRenderer.invoke('groupChat:saveSession', session),
    deleteSession: (id: string) => ipcRenderer.invoke('groupChat:deleteSession', id),
    generateOutline: (request: unknown) => ipcRenderer.invoke('groupChat:generateOutline', request),
    directSpeaker: (request: unknown) => ipcRenderer.invoke('groupChat:directSpeaker', request),
    generateSetup: (request: GroupChatGenerateSetupRequest) =>
      ipcRenderer.invoke('groupChat:generateSetup', request),
  },

  // ============================================================================
  // LoRA 模型列表 API（Spec: add-lora-model-selection / Task 3）
  // ============================================================================
  // 通过 SD WebUI API 获取可用 LoRA 模型列表，含预览图 URL 和 JSON 元数据
  // 返回 { success, loras?: LoraModel[], error? }
  lora: {
    list: (endpoint: string) => ipcRenderer.invoke('lora:list', { endpoint }),
  },

  // ============================================================================
  // Agent 智能体底座 API（Spec: implement-agent-foundation-and-fix-defects / Task 9）
  // ============================================================================
  // 9 个 IPC 通道：agent:run / agent:cancel / agent:token / agent:toolCall / agent:done
  //               + skill:list / skill:invoke + memory:search + learning:dream
  //
  // 流式事件订阅：渲染进程通过 onToken / onToolCall / onDone 订阅事件，
  //              返回取消订阅函数（与 on() 模式一致）。
  agent: {
    // 启动 agent 运行（返回 { success, result?, error? }）
    run: (intent: {
      systemPrompt: string;
      messages: Array<{ role: 'user' | 'assistant'; content: string }>;
      context?: { sessionId?: string; characterId?: string; mode?: 'dialogue' | 'writing' | 'game' };
      maxIterations?: number;
      timeoutMs?: number;
    }) => ipcRenderer.invoke('agent:run', intent),

    // 取消当前 agent 运行（返回 { success, error? }）
    cancel: () => ipcRenderer.invoke('agent:cancel'),

    // 订阅 token 流式事件（返回取消订阅函数）
    onToken: (callback: (data: { chunk: string; timestamp: number }) => void) => {
      const subscription = (_event: unknown, data: { chunk: string; timestamp: number }) => callback(data);
      ipcRenderer.on('agent:token', subscription);
      return () => ipcRenderer.removeListener('agent:token', subscription);
    },

    // [2026-10-29] 订阅思考增量事件（agent 路径的 delta.reasoning_content）
    // 缺少此通道时，智能体模式下「思考内容处理=折叠」的折叠块永远收不到内容。
    onReasoning: (callback: (data: { reasoning: string; timestamp: number }) => void) => {
      const subscription = (_event: unknown, data: { reasoning: string; timestamp: number }) => callback(data);
      ipcRenderer.on('agent:reasoning', subscription);
      return () => ipcRenderer.removeListener('agent:reasoning', subscription);
    },

    // 订阅工具调用事件（返回取消订阅函数）
    onToolCall: (callback: (data: {
      name: string;
      args: Record<string, unknown>;
      phase: 'start' | 'end';
      result?: unknown;
      durationMs?: number;
      timestamp: number;
    }) => void) => {
      const subscription = (_event: unknown, data: any) => callback(data);
      ipcRenderer.on('agent:toolCall', subscription);
      return () => ipcRenderer.removeListener('agent:toolCall', subscription);
    },

    // 订阅 agent 完成事件（返回取消订阅函数）
    onDone: (callback: (data: {
      finishReason: string;
      iterations: number;
      error?: string;
      timestamp: number;
    }) => void) => {
      const subscription = (_event: unknown, data: any) => callback(data);
      ipcRenderer.on('agent:done', subscription);
      return () => ipcRenderer.removeListener('agent:done', subscription);
    },

    // Agent 模式管理 API（Spec: add-agent-mode-management-and-center）
    // 3 个 IPC 通道 + 1 个事件广播：
    //   - agent:isModeActive    查询 Agent 模式是否激活
    //   - agent:getModeStatus   获取完整模式状态
    //   - agent:setModeOverride 设置覆盖开关（auto / force-on / force-off）
    //   - agent:modeChanged     模式变更事件广播（主进程 → 渲染进程）
    mode: {
      getStatus: () => ipcRenderer.invoke('agent:getModeStatus'),
      isModeActive: () => ipcRenderer.invoke('agent:isModeActive'),
      setOverride: (override: 'auto' | 'force-on' | 'force-off') =>
        ipcRenderer.invoke('agent:setModeOverride', { override }),
      onModeChanged: (callback: (status: any) => void) => {
        const subscription = (_event: unknown, status: any) => callback(status);
        ipcRenderer.on('agent:modeChanged', subscription);
        return () => ipcRenderer.removeListener('agent:modeChanged', subscription);
      },
    },

    // Agent 配置管理 API（Spec: add-agent-mode-management-and-center / Task 5.2）
    // 8 个 IPC 通道：
    //   - agent-config:list          列出全部智能体配置
    //   - agent-config:get           获取单个智能体配置
    //   - agent-config:update        更新智能体配置（Partial<AgentConfig>）
    //   - agent-config:toggle        切换智能体启用/禁用状态
    //   - agent-config:updateSkills  更新技能白名单
    //   - agent-config:create        创建用户自定义智能体
    //   - agent-config:delete        删除用户自定义智能体（系统预置不可删除）
    //   - agent-config:changed       配置变更事件广播（主进程 → 渲染进程）
    config: {
      list: () => ipcRenderer.invoke('agent-config:list'),
      get: (id: string) => ipcRenderer.invoke('agent-config:get', { id }),
      update: (id: string, patch: any) => ipcRenderer.invoke('agent-config:update', { id, patch }),
      toggle: (id: string) => ipcRenderer.invoke('agent-config:toggle', { id }),
      updateSkills: (id: string, skills: string[]) => ipcRenderer.invoke('agent-config:updateSkills', { id, skills }),
      create: (config: any) => ipcRenderer.invoke('agent-config:create', { config }),
      delete: (id: string) => ipcRenderer.invoke('agent-config:delete', { id }),
      onConfigChanged: (callback: (data: any) => void) => {
        const listener = (_event: any, data: any) => callback(data);
        ipcRenderer.on('agent-config:changed', listener);
        return () => ipcRenderer.removeListener('agent-config:changed', listener);
      },
    },
  },

  // 技能系统 API（阶段 3 完整接入，当前为占位）
  skill: {
    list: () => ipcRenderer.invoke('skill:list'),
    invoke: (args: { skillName: string; args: Record<string, unknown>; context?: any }) =>
      ipcRenderer.invoke('skill:invoke', args),
    importFromDir: (dirPath: string) => ipcRenderer.invoke('skill:importFromDir', dirPath),
    importFromUrl: (url: string) => ipcRenderer.invoke('skill:importFromUrl', url),
    uninstall: (skillName: string) => ipcRenderer.invoke('skill:uninstall', skillName),
    getDetail: (skillName: string) => ipcRenderer.invoke('skill:getDetail', skillName),
    create: (params: { name: string; description: string; emoji?: string; body: string }) =>
      ipcRenderer.invoke('skill:create', params),
    edit: (params: { name: string; description: string; emoji?: string; body: string }) =>
      ipcRenderer.invoke('skill:edit', params),
    getPromptSnippet: () => ipcRenderer.invoke('skill:getPromptSnippet'),
  },

  // Agent 记忆检索 API
  agentMemory: {
    search: (query: {
      query: string;
      types?: string[];
      limit?: number;
      characterId?: string;
      sessionId?: string;
    }) => ipcRenderer.invoke('memory:search', query),
  },

  // ============================================================================
  // Agent 学习系统 API（Spec: implement-agent-foundation-and-fix-defects / Task 18）
  // ============================================================================
  // 11 个 IPC 通道（Task 18 完整接入）：
  //   - learning:dream                  手动触发 dreaming（短期→长期记忆摘要）
  //   - learning:cancelDream            取消正在进行的 dreaming
  //   - learning:getDreamingStatus      查询 dreaming 运行状态
  //   - learning:createGoal             创建会话目标
  //   - learning:getGoal                获取当前会话目标
  //   - learning:updateGoal             更新目标状态（complete | blocked）
  //   - learning:clearGoal              清除会话目标
  //   - learning:steer                  写入引导消息（注入下一轮 LLM 请求前）
  //   - learning:listSteer              列出 pending 引导消息
  //   - learning:recordFeedback         记录用户反馈（thumb_down/low_rating/...）
  //   - learning:runReflection          触发反馈反思（LLM 生成经验记忆）
  learning: {
    // 手动触发 dreaming（返回 { success, result?, error? }）
    dream: (args: { sessionId?: string }) => ipcRenderer.invoke('learning:dream', args),

    // 取消正在进行的 dreaming
    cancelDream: () => ipcRenderer.invoke('learning:cancelDream'),

    // 查询 dreaming 运行状态
    getDreamingStatus: () => ipcRenderer.invoke('learning:getDreamingStatus'),

    // 创建会话目标（仅用户/system 显式请求可创建）
    createGoal: (args: {
      sessionId: string;
      characterId?: string;
      objective: string;
      tokenBudget?: number;
    }) => ipcRenderer.invoke('learning:createGoal', args),

    // 获取当前会话目标（无未完成目标时返回 null）
    getGoal: (sessionId: string) => ipcRenderer.invoke('learning:getGoal', sessionId),

    // 更新目标状态（complete | blocked）
    updateGoal: (args: {
      sessionId: string;
      status: 'complete' | 'blocked';
      note?: string;
      blocker?: string;
      tokensDelta?: number;
      actor?: 'user' | 'agent' | 'system';
    }) => ipcRenderer.invoke('learning:updateGoal', args),

    // 清除会话目标（用户主动清除，标记为 complete 而非物理删除）
    clearGoal: (sessionId: string) => ipcRenderer.invoke('learning:clearGoal', sessionId),

    // 写入引导消息（source: user/system/agent）
    steer: (args: {
      sessionId: string;
      content: string;
      source: 'user' | 'system' | 'agent';
      label?: string;
    }) => ipcRenderer.invoke('learning:steer', args),

    // 列出 pending 引导消息
    listSteer: (sessionId: string) => ipcRenderer.invoke('learning:listSteer', sessionId),

    // 记录用户反馈（不触发反思）
    recordFeedback: (args: {
      sessionId: string;
      characterId?: string;
      agentResponse?: string;
      userComment?: string;
      kind: 'thumb_down' | 'low_rating' | 'comment' | 'correction';
      rating?: number;
    }) => ipcRenderer.invoke('learning:recordFeedback', args),

    // 触发反馈反思（LLM 反思 → 写回经验记忆）
    runReflection: (args: {
      sessionId: string;
      agentResponse?: string;
      userComment?: string;
    }) => ipcRenderer.invoke('learning:runReflection', args),
  },

  // ============================================================================
  // 会话管理 API（Spec: optimize-agent-interaction-from-openclaw / Task 6）
  // ============================================================================
  // 7 个 IPC 通道：
  //   - session:create       创建新会话
  //   - session:list         列出当前角色所有会话
  //   - session:switch       切换会话（更新 lastActiveAt）
  //   - session:delete       删除会话（同时删除消息历史文件）
  //   - session:rename       重命名会话标题
  //   - session:saveMessages 保存会话消息历史
  //   - session:loadMessages 加载会话消息历史
  session: {
    // 创建新会话（默认标题"新对话"）
    create: (args: { characterCardId: string; title?: string }) =>
      ipcRenderer.invoke('session:create', args),

    // 列出当前角色所有会话（按最后活跃时间降序）
    list: (characterCardId: string) =>
      ipcRenderer.invoke('session:list', { characterCardId }),

    // 切换会话（更新 lastActiveAt）
    switch: (args: { characterCardId: string; sessionId: string }) =>
      ipcRenderer.invoke('session:switch', args),

    // 删除会话（同时删除消息历史文件）
    delete: (args: { characterCardId: string; sessionId: string }) =>
      ipcRenderer.invoke('session:delete', args),

    // 重命名会话标题
    rename: (args: { characterCardId: string; sessionId: string; newTitle: string }) =>
      ipcRenderer.invoke('session:rename', args),

    // 保存会话消息历史
    saveMessages: (args: {
      characterCardId: string;
      sessionId: string;
      messages: Array<{ role: string; content: string; timestamp?: number; [key: string]: unknown }>;
    }) => ipcRenderer.invoke('session:saveMessages', args),

    // 加载会话消息历史（文件不存在时返回空数组）
    loadMessages: (characterCardId: string, sessionId: string) =>
      ipcRenderer.invoke('session:loadMessages', { characterCardId, sessionId }),
  },

  // ============================================================================
  // 缩略图管线 API（Spec: optimize-system-rendering-performance / Task 7）
  // ============================================================================
  // 2 个 IPC 通道（主进程实现见 thumbnailHandlers.ts / thumbnailService.ts）：
  //   - thumbnail:get          生成/读取缩略图 dataUrl（命中内存→磁盘→重新生成）
  //   - thumbnail:invalidate    粗粒度清空全部缩略图缓存（内存 LRU + 磁盘目录）
  // 供渲染进程 <LazyImage>（Task 6.1）+ imageCache（Task 8.1）走 IPC 取压缩缩略图，
  // 避免渲染进程直接加载大图导致首屏/滚动掉帧。基于 Electron nativeImage（零新原生依赖）。
  // 返回的 dataUrl 可直接用于 <img src>（CSP 兼容，无需渲染进程再读盘）。
  thumbnail: {
    // 生成或读取指定源图片的缩略图 dataUrl
    // 成功返回 { dataUrl, mime, fromCache }；失败返回 { error }
    get: (args: { sourcePath: string; size?: 256 | 384 }) =>
      ipcRenderer.invoke('thumbnail:get', args),
    // 粗粒度清空全部缩略图缓存（内存 LRU + 磁盘 thumbnails 目录内容）
    invalidate: () => ipcRenderer.invoke('thumbnail:invalidate'),
  }
});
