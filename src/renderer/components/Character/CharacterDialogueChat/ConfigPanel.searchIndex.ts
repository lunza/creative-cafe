// 【Phase 2 / M3 - conversation-mode-optimization-report】可搜索参数索引（U3：操作路径 3 步 → 1-2 步）。
// 输入参数名（中/英文均可）→ 命中项点击后自动切换到对应 Tab 并高亮提示目标参数。
export interface ConfigSearchEntry {
  keywords: string[];
  label: string;
  tab: string;
  /** [2026-12-18] O-07：对应字段锚点（ParameterPanel 内 data-param-id），命中后滚动定位并高亮 */
  fieldId?: string;
}

export const CONFIG_SEARCH_INDEX: ConfigSearchEntry[] = [
  { keywords: ['temperature', 'temp', '温度'], label: 'Temperature 温度', tab: 'ai', fieldId: 'temperature' },
  { keywords: ['top_p', 'top-p', '核采样', 'nucleus'], label: 'Top P 核采样', tab: 'ai', fieldId: 'top_p' },
  { keywords: ['top_k', 'top-k'], label: 'Top K', tab: 'ai', fieldId: 'top_k' },
  { keywords: ['min_p', 'min-p'], label: 'Min P', tab: 'ai', fieldId: 'min_p' },
  { keywords: ['repetition', 'repetition_penalty', '重复惩罚', '重复'], label: 'Repetition Penalty 重复惩罚', tab: 'ai', fieldId: 'repetition_penalty' },
  { keywords: ['frequency_penalty', 'frequency penalty', '频率惩罚'], label: 'Frequency Penalty 频率惩罚', tab: 'ai', fieldId: 'frequency_penalty' },
  { keywords: ['presence_penalty', 'presence penalty', '存在惩罚'], label: 'Presence Penalty 存在惩罚', tab: 'ai', fieldId: 'presence_penalty' },
  { keywords: ['max_tokens', 'max tokens', '最大输出', '输出长度'], label: 'Max Tokens 最大输出', tab: 'ai', fieldId: 'max_tokens' },
  { keywords: ['dry', 'dry_multiplier', 'dry_base', '防重复'], label: 'DRY 防重复采样', tab: 'ai', fieldId: 'dry_multiplier' },
  { keywords: ['no_repeat_ngram_size', 'ngram', '重复片段'], label: 'No Repeat Ngram Size', tab: 'ai', fieldId: 'no_repeat_ngram_size' },
  { keywords: ['min_response_chars', '回复长度', '字数', '长度引导'], label: '回复长度引导', tab: 'ai', fieldId: 'min_response_chars' },
  { keywords: ['stop', '停止序列'], label: '自定义停止序列', tab: 'ai', fieldId: 'custom_stop_sequences' },
  { keywords: ['think', '思考标签'], label: 'Think 标签处理模式', tab: 'ai', fieldId: 'think_tag_mode' },
  { keywords: ['assist', '辅助模式'], label: '辅助模式', tab: 'ai', fieldId: 'assist_mode' },
  { keywords: ['language', '语言'], label: '语言要求', tab: 'ai', fieldId: 'language' },
  { keywords: ['persona', '人设'], label: '角色人设', tab: 'ai', fieldId: 'persona' },
  { keywords: ['expression', '表情'], label: '开启表情', tab: 'ai', fieldId: 'expression_display' },
  { keywords: ['memory', '记忆', '叙事记忆'], label: '叙事记忆', tab: 'memory' },
  { keywords: ['vector', '向量', '知识库', 'knowledge'], label: '知识库向量检索', tab: 'memory' },
  { keywords: ['token', '上下文', '裁剪', 'token管理'], label: 'Token 管理', tab: 'token' },
  { keywords: ['image', '图片', '生图', 'sd', '图像'], label: '图片生成设置', tab: 'image' },
  { keywords: ['size', '尺寸', '分辨率'], label: '图片尺寸', tab: 'image' },
  { keywords: ['weight', '权重', '互动标签'], label: '互动标签权重', tab: 'image' },
  { keywords: ['optimize', '标签优化', 'ai优化'], label: 'AI 标签优化', tab: 'image' },
  { keywords: ['trait', '特征', '角色特征'], label: '角色特征分类', tab: 'image' },
  { keywords: ['state', '状态', '好感度', '信任度', '数值'], label: '角色状态', tab: 'state' },
  { keywords: ['palette', '配色', '换色', '主题色', '苔绿', '米黄', '雾蓝', '不累眼'], label: '阅读外观 · 对话配色', tab: 'reading' },
  { keywords: ['reading', '阅读', '字号', '字体'], label: '阅读外观 · 字体与字号', tab: 'reading' },
  { keywords: ['font', '字体', 'font-family', '中文字体'], label: '阅读外观 · 字体预设', tab: 'reading' },
  { keywords: ['line-height', '行距', '行高'], label: '阅读外观 · 行距', tab: 'reading' },
  { keywords: ['letter-spacing', '字距'], label: '阅读外观 · 字距', tab: 'reading' },
  { keywords: ['width', '行宽', '宽度'], label: '阅读外观 · 行宽', tab: 'reading' },
  { keywords: ['paragraph', '段落', '缩进', '首行缩进'], label: '阅读外观 · 段落样式', tab: 'reading' },
  { keywords: ['dialogue', 'action', '对白', '动作', '高亮'], label: '阅读外观 · 语义高亮', tab: 'reading' },
  { keywords: ['theme', '主题', '护眼', '夜间', '高对比'], label: '阅读外观 · 阅读主题', tab: 'reading' },
  { keywords: ['noise', '降噪', '背景'], label: '阅读外观 · 背景降噪', tab: 'reading' },
  { keywords: ['immersive', '沉浸', '沉浸阅读'], label: '阅读外观 · 沉浸阅读', tab: 'reading' },
];

export function searchConfigParams(searchText: string): ConfigSearchEntry[] {
  const q = searchText.trim().toLowerCase();
  if (!q) return [];
  return CONFIG_SEARCH_INDEX.filter(entry =>
    entry.keywords.some(k => k.toLowerCase().includes(q)) || entry.label.toLowerCase().includes(q)
  ).slice(0, 8);
}
