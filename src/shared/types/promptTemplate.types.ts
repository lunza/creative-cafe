// Prompt framework types based on docs/提示词工程.md
export type PromptFramework = 'CHAT' | 'BROKE' | 'ICIO' | 'CRISPE' | 'CUSTOM';

// Module IDs
export type PromptModuleId =
  | 'character-card.generate'
  | 'character-card.translate'
  | 'character-card.polish'
  | 'world-book.translate'
  | 'world-book.polish-keyword'
  | 'world-book.polish-comment'
  | 'world-book.polish-content'
  | 'world-book.audit-content'
  | 'world-book.generate-keywords'
  | 'world-book.generate-tags'
  | 'world-book.generate-entry-tags'
  | 'world-book.sort-entries'
  | 'world-book.generate-entries'
  | 'world-book.generate-from-template'
  | 'world-book.expand-keywords'
  | 'world-book.generate-description'
  | 'world-book.generate-world-description'
  | 'world-book.generate-new-entries'
  | 'world-book.generate-from-characters'
  | 'creative-chat.dialogue'
  | 'creative-chat.continuation'
  | 'creative-chat.async-table-instructions'
  | 'creative-chat.context-regions';

// Variable definition within a prompt template
export interface PromptVariable {
  name: string;          // e.g. 'character_name' (without braces)
  description: string;   // Human-readable description
  source: string;        // Where the value comes from (e.g. 'formValues.name')
  required: boolean;     // Whether the variable must be provided
  defaultValue?: string; // Default value if not provided
}

// A single part/section of a prompt
export interface PromptPart {
  id: string;            // Unique part identifier
  type: 'fixed' | 'editable';  // Fixed = system structure, editable = business content
  label: string;         // Display name (e.g. "角色定义", "背景信息", "输出格式")
  content: string;       // The actual text content (template with {{variables}})
  source: string;        // Source description (e.g. "系统固定结构", "用户可编辑")
  order: number;         // Assembly order (0-based)
  role: 'system' | 'user';  // Whether this part goes into system or user prompt
  variables: string[];   // Variable names used in this part (without braces)
}

// Metadata for version tracking
export interface PromptMetadata {
  version: number;
  createdAt: number;     // Unix timestamp
  updatedAt: number;
  createdBy: string;
  modifiedBy: string;
  changeSummary?: string; // Summary of changes for this version
}

// Complete prompt template
export interface PromptTemplate {
  id: string;            // Unique identifier
  moduleId: PromptModuleId; // e.g. 'character-card.generate'
  name: string;          // Display name
  description: string;   // Usage description
  framework: PromptFramework;
  parts: PromptPart[];   // Ordered parts
  assemblyOrder: number[]; // Part IDs in assembly order (usually same as parts.order)
  variables: PromptVariable[]; // All variable definitions
  metadata: PromptMetadata;
}

// Validation result
export interface ValidationIssue {
  level: 'error' | 'warning';
  partId?: string;       // Which part has the issue
  message: string;
  suggestion?: string;   // Fix suggestion
}

export interface ValidationResult {
  valid: boolean;        // True if no errors (warnings allowed)
  issues: ValidationIssue[];
}

// History record
export interface PromptHistoryRecord {
  // 【P1 修复 R-05/O-3】自增主键：回滚按 recordId 精确定位，避免同一 version 在
  // 历史中多条记录（回滚前快照与原始记录同号）时 find 命中错误记录。存量记录
  // 由 loadHistory 迁移补 id。version 仅作展示。
  recordId: string;
  version: number;
  timestamp: number;
  modifiedBy: string;
  changeSummary: string;
  template: PromptTemplate; // Snapshot of the template at this version
}

// Build result
export interface BuiltPrompt {
  systemPrompt: string;
  userPrompt: string;
  // 【P1 修复 R-02/O-5】构建时被替换为空串的变量名（既未提供又无默认值）。
  // 用于预览展示（含可选变量，提示"将为空"）。
  missingVariables?: string[];
  // 【P1 修复 FU-04】其中 required:true 的缺失变量。调用方据此中止 AI 请求：
  // 必填变量缺失意味着提示词残缺，静默发出会得到不可预测的输出。
  missingRequiredVariables?: string[];
  // 【P1 修复 FU-04/O-5】模板未找到（用户模板与默认种子均缺失）时返回空提示词并置位，
  // 调用方据此中止而非用空提示词发起 AI 请求。
  missingTemplate?: boolean;
}

// AI polish request — combines original prompt + task type + framework reference
export interface PromptPolishRequest {
  content: string;          // Original prompt content to polish
  framework: string;        // Current template's framework (for reference)
  moduleId: string;         // Current task type (product module ID)
  taskDescription?: string; // Human-readable task description (from MODULE_GROUPS)
}

// AI polish result — structured response with recommendation + reasoning
export interface PromptPolishResult {
  recommendedFramework: string;  // Recommended framework name, e.g. "CHAT"
  frameworkReasoning: string;    // Detailed reasoning for the recommendation
  polishedContent: string;       // Polished prompt content
  optimizationPoints: string[];  // Specific optimization points
}

// ========== FP-02 导出导入 ==========

// 全量备份包：模板 + 历史记录合并为单文件，用于备份/迁移/跨机器同步/分享
export interface PromptExportBundle {
  _type: 'prompt-template-backup';
  schemaVersion: number;
  exportedAt: number;
  templates: Record<string, PromptTemplate>;
  history: Record<string, PromptHistoryRecord[]>;
}

// 导入冲突策略：同名 moduleId 已存在时的处理
//  - overwrite 覆盖：用导入的模板替换现有（备份恢复场景）
//  - skip      跳过：保留现有，跳过冲突项
//  - rename    重命名：导入为 <moduleId>-imported-<n>（合并场景，避免覆盖）
export type ImportStrategy = 'overwrite' | 'skip' | 'rename';

// 导入结果统计
export interface PromptImportResult {
  imported: string[];              // 成功导入（新增或覆盖）的 moduleId
  skipped: string[];               // 冲突且策略为 skip 而跳过的 moduleId
  renamed: Record<string, string>; // 策略为 rename 时：原 moduleId -> 新 moduleId
  historyImported: number;         // 导入的历史记录条数
}
