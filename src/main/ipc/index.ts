import { settingHandlers } from './handlers/settingHandlers';
import { worldBookHandlers } from './handlers/worldBookHandlers';
import { characterHandlers } from './handlers/characterHandlers';
import { avatarHandlers } from './handlers/avatarHandlers';
import { fileHandlers } from './handlers/fileHandlers';
import { appHandlers } from './handlers/appHandlers';
import { pluginHandlers } from './handlers/pluginHandlers';
import { documentHandlers } from './handlers/documentHandlers';
import { updateHandlers } from './handlers/updateHandlers';
import { registerMemoryHandlers } from './handlers/memoryHandlers';
import { registerCharacterChatHandlers } from './handlers/characterChatHandlers';
// 随机点数鉴定 IPC（Spec: implement-random-check-system / Task 2）
// 暴露 check:roll 通道，主进程使用 crypto.randomInt(1, 101) 产生公平 1-100 点数
import { registerCheckHandlers } from './handlers/checkHandlers';
// 人类表达基线 IPC（Spec: build-human-style-sample-calibration / Task 6）
// 暴露 humanStyle:getStatus / listSamples / buildPrompt / analyze / approve / reject / clear
import { registerHumanStyleHandlers } from './handlers/humanStyleHandlers';
import { registerCharacterQualityCheckHandlers } from './handlers/characterQualityCheckHandlers';
import { registerCharacterStyleHandlers } from './handlers/characterStyleHandlers';
import { registerWritingHandlers } from './handlers/writingHandlers';
import { registerWritingV2Handlers } from './handlers/writingV2Handlers';
import { registerWritingPipelineHandlers } from './handlers/writingPipelineHandlers';
import { isDevRuntime } from '../utils/appPath';
import { registerMangaHandlers } from './handlers/mangaHandlers';
// 群聊模式 IPC（Spec: add-group-chat-mode / Task 1.3）
// 暴露 groupChat:listSessions / loadSession / saveSession / deleteSession
import { registerGroupChatHandlers } from './handlers/groupChatHandlers';

import { registerPromptHandlers } from './handlers/promptHandlers';
import { registerTokenHandlers } from './handlers/tokenHandlers';
import { registerExpressionHandlers } from './handlers/expressionHandlers';
import { registerCharacterTraitHandlers } from './handlers/characterTraitHandlers';
import { registerAssetHandlers } from './handlers/assetHandlers';
// 角色信息审计 IPC（Spec: audit-character-info-from-images / Task 3）
// 暴露 character-info-audit:run / :cancel / :logApply，进度事件 character-info-audit:progress
import { registerCharacterInfoAuditHandlers } from './handlers/characterInfoAuditHandlers';
// 角色形态锚点 IPC（[2026-10-24] 修复「非人类角色生成出人类面孔」）
// 暴露 character-form:analyze，运行时动态分析角色物种 / 结构，供 Qwen 提示词注入
import { registerCharacterFormHandlers } from './handlers/characterFormHandlers';
import { registerSdGenerationHandlers } from './handlers/sdGenerationHandlers';
import { registerCharacterTraitAIHandlers } from './handlers/characterTraitAIHandlers';
import { registerCategoryDictionaryHandlers } from './handlers/categoryDictionaryHandlers';
import { registerLoraHandlers } from './handlers/loraHandlers';
import { registerCharacterLoraHandlers } from './handlers/characterLoraHandlers';
import { registerPersonaAssetHandlers } from './handlers/personaAssetHandlers';
import './handlers/aiHandlers';
import { registerAgentHandlers } from './handlers/agentHandlers';
import { registerWebSearchHandlers } from './handlers/webSearchHandlers';
import { registerTagHandlers } from './handlers/tagHandlers';
// RAG 标签库 IPC（Spec: rag-tag-library-for-ai-trait-generation / Task 7）
// 暴露 tagRag:getStatus / startVectorization / cancelVectorization / search / clearIndex
// 进度事件 tagRag:progress 由 tagRagProgressEmitter 主动广播（非 invoke 通道）
import { registerTagRagHandlers } from './handlers/tagRagHandlers';
// 缩略图管线 IPC（Spec: optimize-system-rendering-performance / Task 7）
// 暴露 thumbnail:get / thumbnail:invalidate 通道，基于 nativeImage 生成缩略图
import { registerThumbnailHandlers } from './handlers/thumbnailHandlers';
// 文档读取 IPC（读取项目根目录 docs/ 下的文档文件内容）
// 暴露 docs:read 通道，供渲染进程读取本地技术文档
import { docsHandlers } from './handlers/docsHandlers';
import { getStorageService } from '../services/storageService';
import { embeddingService } from '../services/EmbeddingService';
import { embeddingWorkerService } from '../services/EmbeddingWorkerService';
import { vectorStoreService } from '../services/VectorStoreService';
import { knowledgeBaseService } from '../services/KnowledgeBaseService';
import { knowledgeBaseDocumentService } from '../services/KnowledgeBaseDocumentService';
import { contextManager } from '../services/ContextManager';
import { modelDownloadService } from '../services/ModelDownloadService';
// RAG 标签库服务（Spec: rag-tag-library-for-ai-trait-generation / Task 5）
// 在 setupIpcHandlers 末尾调用 initialize() 恢复 meta 状态 + 注册事件监听
import { tagRagService } from '../services/tagRagService';

export function setupIpcHandlers() {
  getStorageService();

  settingHandlers();
  worldBookHandlers();
  characterHandlers();
  avatarHandlers();
  fileHandlers();
  appHandlers();
  pluginHandlers();
  documentHandlers();
  updateHandlers();

  // Task 25.2: 从 main/index.ts 迁入的 registerXxxHandlers 调用，
  // 使 main/index.ts 仅依赖 setupIpcHandlers 单一入口
  registerMemoryHandlers();
  registerCharacterChatHandlers();
  // 随机点数鉴定 IPC（Spec: implement-random-check-system / Task 2）
  // 无状态投掷：规则与修正随入参传入，主进程只返回随机数与命中结果
  registerCheckHandlers();
  // 人类表达基线 IPC（Spec: build-human-style-sample-calibration / Task 6）
  registerHumanStyleHandlers();
  // 【Phase 4 / L4】对话质量检查与人设一致性检查（N2：参考 V2PlotCheckPanel）
  // 暴露 characterQuality:check / fixIssue / getHistory / clearHistory 四个通道
  registerCharacterQualityCheckHandlers();
  // 【Phase 4 / L5】角色风格学习（N6：基于对话历史学习角色语言风格）
  // 暴露 characterStyle:learn / list / get / delete 四个通道
  registerCharacterStyleHandlers();
  registerWritingHandlers();
  // 写作模式 2.0 专用通道（parseOutline / exportWithChapters）
  registerWritingV2Handlers();
  // 无头写作流水线 API（writing:pipeline:*）：渲染层 0 调用方，仅供 dev 自动化/E2E 使用，
  // 生产包不注册，避免携带未使用的 10 个通道与流水线编排入口
  if (isDevRuntime()) {
    registerWritingPipelineHandlers();
  }
  // 漫画解析 IPC（Spec: integrate-comic-parsing-mode）
  // 暴露 manga:scanFolder / analyzePage / buildContextTable / generateOutline / exportAnalysis 共 5 个通道
  registerMangaHandlers();
  // 群聊模式会话 CRUD（独立目录 data/groupChats，不影响既有 chats）
  registerGroupChatHandlers();

  registerPromptHandlers();
  registerTokenHandlers();
  // 表情管理系统 IPC（Spec: add-character-expression-system / Task 1）
  registerExpressionHandlers();
  // 角色特征管理 IPC（Spec: add-asset-and-trait-management / Task 2）
  // 暴露 character-trait:loadDescription / clear / loadData / saveData 通道，参数与返回值对齐 characterTraitService
  registerCharacterTraitHandlers();
  // 素材管理 IPC（Spec: add-asset-and-trait-management / Task 7）
  // 暴露 asset:list / save / delete / getImagePath 四个通道，参数含 assetType
  // 表情类型继续由 expressionHandlers 管理，不纳入本服务
  registerAssetHandlers();
  // 角色信息审计 IPC（Spec: audit-character-info-from-images / Task 3）
  // 收集角色卡关联全部图片 → 逐图多模态特征提取 → 聚合共性 → 生成字段修正建议
  registerCharacterInfoAuditHandlers();
  // [2026-10-24] 角色形态锚点：动态分析角色卡内容（视觉可用时含角色卡图），
  // 输出「非人类形态 + 结构锚点」，供 Qwen 出图前注入提示词
  registerCharacterFormHandlers();
  // SD 表情生成 IPC（Spec: add-ai-expression-generation / Task 2）
  // 统一注册全部 5 个通道（checkStatus / getModels / generateExpression /
  // generateAllExpressions / cancelGeneration），取代 Task 6 的 sdHandlers.ts
  registerSdGenerationHandlers();
  // AI 辅助角色特征生成 IPC（Spec: add-asset-and-trait-management / Task 12）
  // 暴露 ai:generateCharacterTraits / ai:recognizeImageTraits 通道，
  // 调用 LLM 从角色描述或角色卡 PNG 图片提取视觉特征 tag
  // 与 aiHandlers.ts 的 ai:request（低层 HTTP 转发）不同，本通道是高层业务通道
  registerCharacterTraitAIHandlers();
  // 全局分类字典 IPC（Spec: fix-asset-trait-and-scene-defects / Task 3）
  // 暴露 category-dictionary:load / add / delete / rename / has 共 5 个通道，
  // 持久化到 {userData}/data/trait-categories.json，跨角色卡共享自定义分类
  registerCategoryDictionaryHandlers();
  // LoRA 模型列表获取 IPC（Spec: add-lora-model-selection / Task 3）
  // 暴露 lora:list 通道，调用 loraService.fetchLoraList 获取可用 LoRA 列表
  registerLoraHandlers();
  // 角色卡 LoRA 管理 IPC（2026-07-29 bug 修复 - 按角色独立存储）
  // 【重点标记】暴露 character-lora:list / save 通道，按角色卡独立持久化 LoRA 配置
  registerCharacterLoraHandlers();

  // 用户人设素材管理 IPC
  // 暴露 persona-asset:list / save / delete / getImagePath / clearAll 通道
  registerPersonaAssetHandlers();

  // Agent 智能体底座 IPC（Spec: implement-agent-foundation-and-fix-defects / Task 9）
  // 暴露 agent:run / agent:cancel / agent:token / agent:toolCall / agent:done
  //       + skill:list / skill:invoke + memory:search + learning:dream 共 9 个通道
  registerAgentHandlers();

  // Web 搜索 IPC（webSearch:test / webSearch:search）
  registerWebSearchHandlers();

  // 本地标签自动推荐 IPC（Spec: implement-local-tag-autocomplete / Task 3）
  // 暴露 tag:search / tag:getLoadStatus / tag:reload / tag:setCsvPath 共 4 个通道
  // 调用 tagAutocompleteService 单例，提供 31.7 万 tag 库的实时子串匹配查询
  registerTagHandlers();

  // RAG 标签库 IPC（Spec: rag-tag-library-for-ai-trait-generation / Task 7）
  // 暴露 tagRag:getStatus / startVectorization / cancelVectorization / search / clearIndex 共 5 个通道
  // 调用 tagRagService 单例，将 31.7 万标签向量化后语义检索，引导 AI 使用有效标签
  // 进度事件 tagRag:progress 由 tagRagProgressEmitter 主动广播
  registerTagRagHandlers();
  // 初始化 RAG 服务：从 meta 文件恢复状态 + 注册 CSV/维度变更事件监听
  // 注意：不自动触发向量化（需用户在 UI 手动点击）
  tagRagService.initialize();

  // 缩略图管线 IPC（Spec: optimize-system-rendering-performance / Task 7）
  // 暴露 thumbnail:get（生成/读取缩略图 data URL，含内存+磁盘缓存）
  //       thumbnail:invalidate（粗粒度清空全部缩略图缓存）共 2 个通道
  // 基于 Electron nativeImage（零新原生依赖），供渲染进程 LazyImage 走 IPC 取缩略图
  registerThumbnailHandlers();

  // 文档读取 IPC：暴露 docs:read 通道，读取项目根目录 docs/ 下的文档文件内容
  docsHandlers();

  embeddingService.initialize();
  embeddingService.registerIpcHandlers();

  vectorStoreService.initialize();
  vectorStoreService.registerIpcHandlers();

  knowledgeBaseService.initialize();
  knowledgeBaseService.registerIpcHandlers();
  knowledgeBaseDocumentService.registerIpcHandlers();

  contextManager.registerIpcHandlers();

  modelDownloadService.registerIpcHandlers();

  embeddingWorkerService.initialize();
  embeddingWorkerService.registerIpcHandlers();
}
