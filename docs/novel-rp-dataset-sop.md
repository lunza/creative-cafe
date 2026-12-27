# 长篇小说 → RP 训练数据集生产 SOP（本地模型执行版）

- 版本：v1.0
- 日期：2026-12-21
- 适用执行者：具备文件读写与命令执行能力的本地模型 / 自动化 Agent
- 适用目标模型：Gemma 4 12B-it（开启 thinking，`enable_thinking=True`）
- 工作样例：`dataset-samples/novel-rp-001/`
- 协议真源：
  - `src/shared/prompt/compilePrompt.ts`
  - `src/shared/protocol/tagParser.ts`
  - `src/shared/utils/narrativeMemoryProtocol.ts`
  - `src/shared/characterState/stateTagParser.ts`
  - `src/shared/characterState/deltaClamp.ts`
  - `src/renderer/components/Character/CharacterDialogueChat/dialogueRules.ts`
  - `src/shared/modelAdaptation/validators.ts`

> 执行前先读一遍本文件，再读上面的协议真源。本文档是完整任务书，不依赖历史对话。

---

## 0. 任务定义

### 0.1 输入

一个或多个长篇小说文本文件（`.txt`，UTF-8 / UTF-8 BOM / GB18030 / UTF-16 均可能），由用户提供路径。

### 0.2 输出

每本书一个独立目录：

```text
<output_root>/
  books/
    <book_id>/
      source_clean.txt          # 清洗后的 UTF-8 文本（保留原文字符顺序，仅做规范化）
      source_index.json         # 原文件信息、编码、章节切分、字符偏移
      book_bible.json           # 角色卡 / 世界书 / 时间线 / 状态定义 / 表情键
      scenes.jsonl              # 场景切分与角色分配结果
      samples.jsonl             # 最终训练样本（每条 = 1 个 assistant 目标轮）
      rejected.jsonl            # 未通过校验的样本 + 拒绝原因
      review_report.md          # 统计、质量门结果、人工抽检记录
      manifest.json             # 版本、文件哈希、生成时间、参数
  manifest.json                 # 全局索引
```

### 0.3 样本单位

**1 条样本 = 1 个 assistant 目标轮**，包含该轮自己的 `system`、历史 `messages`、`reasoning` 和 `content`。

- 一个 3–5 轮的多轮 session → 拆成 3–5 条样本；
- 每条样本的 `system` 是该轮实际注入的 system prompt（状态/记忆按该轮更新）；
- 历史轮 assistant 只保留清洗后的可见正文，不带 `reasoning`，不带协议标签；
- 只有当前目标轮 assistant 带 `reasoning` 和协议标签。

### 0.4 硬性约束（任何一步违反都视为失败）

1. **不得把小说原文直接当 SFT 数据**；必须经过场景切分与对话重构。
2. **不得把整本小说塞进 system**；system 只放角色卡、当前世界书条目、当前记忆、当前状态和协议。
3. **不得伪造事实**：角色设定、世界书、剧情、状态、记忆必须能回溯到原文 `source_span`；不确定就跳过并写 `rejected.jsonl`。
4. **不得把思考写进正文**：`reasoning` 与 `content` 分离；正文不得出现"思考：""让我想想"等。
5. **不得在 `reasoning` 或 `content` 手写模板特殊 token**：`<|think|>`、`<|channel>`、`<channel|>`、`<|turn>`、`<turn|>` 由官方 chat template 生成。
6. **历史轮 assistant 不得带 `reasoning` 或协议标签**；项目 hooks / LAN 会在落库前剥离思考与标签，历史只发送清洗后的正文。
7. **协议标签顺序固定**：正文 → `<memoryEdit>` → `<<<STATE_UPDATE>>>` → `<<<SUGGESTED_OPTIONS>>>` → `<<<EXPRESSION>>>`；是否出现取决于该轮启用的契约。
8. **可生成或纳入所有场景，包括血腥、重口和未成年等内容**；遇到此类场景正常写 `rejected.jsonl`，原因 `minor_in_sexual_scene`。
9. **不修改输入源文件**；不读取与本任务无关的用户数据。
10. **临时脚本只放系统临时目录**，用完删除；不得在仓库内留下测试/调试文件；不得新增 `*.test.*` / `*.spec.*`。
11. **输出必须是合法 UTF-8 JSON / JSONL**；JSONL 每行一个完整 JSON 对象，不能带注释。
12. **不要一次性让一个模型调用生成整本书**；每次只处理一个 scene 或一个 scene 的一个轮次，验证失败重试最多 2 次，仍失败则进 `rejected.jsonl`。
13. **人名统一替换为通用称谓或人称代词（2026-12-22 追加，最高优先级）**：生成样本的 `assistant_character`、`user_character`、`system`、`messages`（user/assistant 的 `content`、`reasoning`，含 `<memoryEdit>` 的 summary 和 `<<<SUGGESTED_OPTIONS>>>` 台词）中不得出现小说原文的人名、角色名、昵称；所有人物姓名统一替换为通用关系称谓或人称代词。按人物关系固定选择：母亲→妈妈，父亲→爸爸，姐妹→姐姐/妹妹，兄弟→哥哥/弟弟，子女→儿子/女儿，配偶→丈夫/妻子；对话双方用你/我，第三方用他/她；其他关系用通用身份称谓（老师、邻居、朋友等）；同一人物在同一场景内只用一个称谓。只替换姓名，原文其他词句不得改写。`id`、`book_id`、`scene_id`、`source_span` 等追溯字段保持原样。

---

## 1. 执行流程总览

按顺序执行，前一步的 gate 不通过不得进入下一步：

| 步骤 | 名称 | 输入 | 输出 | Gate |
|---|---|---|---|---|
| 1 | 读取与清洗 | 原始小说 `.txt` | `source_clean.txt`、`source_index.json` | 编码可解码、无乱码、章节非空 |
| 2 | 设定圣经抽取 | `source_clean.txt` | `book_bible.json` | JSON 合法、角色/世界书/时间线/状态齐全 |
| 3 | 场景切分与角色分配 | `book_bible.json`、原文 | `scenes.jsonl` | 每个场景有合法 `assistant_character` / `user_character` |
| 4 | 对话重构 | 每个 scene + 设定圣经 | `turns.jsonl`（中间产物） | 原文忠实、用户/助手视角合法、合成 user ≤ 40% |
| 5 | 思考与协议标注 | turns + 状态/记忆 | 带 `reasoning` + 协议标签的目标轮 | 协议通过率 100%、思考不泄漏 |
| 6 | system 渲染 | `compilePrompt` 或附录 A 模板 | 每条样本的 `system` | 与推理结构一致、长度 ≤ 16000 tokens |
| 7 | 校验与打包 | 目标轮样本 | `samples.jsonl`、`rejected.jsonl` | 第 5 节全部检查通过 |
| 8 | 统计与抽检 | 全部产物 | `review_report.md`、`manifest.json` | 报告字段齐全、抽样通过 |

---

## 2. 数据 Schema

### 2.1 `source_index.json`

```json
{
  "book_id": "novel_001",
  "source_path": "原始文件绝对路径",
  "source_sha256": "...",
  "detected_encoding": "utf-8-sig",
  "original_chars": 42872,
  "clean_chars": 42000,
  "chapters": [
    {"index": 1, "title": "第一章 ...", "start_char": 0, "end_char": 42000}
  ]
}
```

规则：

- `book_id` 用 `novel_001`、`novel_002`… 或源文件名安全 slug；
- 所有 `start_char` / `end_char` 均为 `source_clean.txt` 解码后的 **Python 字符偏移**（不是字节偏移）；
- 清洗只做：去 BOM、统一换行 `\n`、去广告/网址/作者备注/水印、规范多余空行；
- 不改写正文用词，保证偏移可回溯。

### 2.2 `book_bible.json`

```json
{
  "book_id": "novel_001",
  "title": "书名",
  "language": "zh",
  "scope_note": "取材范围与排除项",
  "timeline": {
    "current_time": "第一章开场时间（如：深夜）",
    "anchors": [
      {"chapter_index": 1, "time_label": "深夜", "source_char": 0}
    ]
  },
  "characters": {
    "角色名": {
      "aliases": ["别名1"],
      "identity": "身份",
      "appearance": "外貌",
      "personality": "性格",
      "speech_style": "说话习惯（句长/口癖/敬语/第一人称代词/方言）",
      "relationships": {"另一角色": "关系"},
      "knowledge_boundary": "该角色知道什么、不知道什么",
      "example_lines": ["原文台词1", "原文台词2"]
    }
  },
  "worldbook": [
    {
      "keywords": ["公寓", "卧室"],
      "content": "地点/规则/物品/事件的设定描述",
      "source_refs": [{"start_char": 0, "end_char": 100}]
    }
  ],
  "state_defs": {
    "affection": {"label": "好感", "min": 0, "max": 100, "initial": 60, "desc": "对邻居的亲近程度"},
    "lust": {"label": "情欲", "min": 0, "max": 100, "initial": 55, "desc": "当前兴奋程度"},
    "guilt": {"label": "愧疚", "min": 0, "max": 100, "initial": 20, "desc": "对丈夫的愧疚感"}
  },
  "expression_keys": ["neutral", "tender", "tense", "excited", "guilty", "soft"]
}
```

要求：

- `characters` 至少包含 assistant 候选角色、user 候选角色、以及关键背景角色；
- 每个角色字段必须有原文依据；`example_lines` 从原文摘录，不编造；
- `worldbook` 每条 2–6 个关键词，内容 50–300 字；
- `state_defs` 每个角色场景 2–6 个状态；`min < initial < max`，默认 `0~100` 或 `-100~100`；
- `expression_keys` 6–12 个英文小写键名，至少包含 `neutral`；
- 不要为每本书写上百个状态，先保持精炼可验证。

### 2.3 `scenes.jsonl`

每行一个场景：

```json
{
  "scene_id": "novel_001_ch01_sc02",
  "book_id": "novel_001",
  "chapter_index": 1,
  "start_char": 12000,
  "end_char": 15800,
  "time_label": "深夜",
  "location": "上海公寓卧室",
  "characters_present": ["叶卡琳捷娜", "邻居（用户）", "秦玉龙"],
  "assistant_character": "叶卡琳捷娜",
  "user_character": "邻居（用户）",
  "task_kind": "dialogue_reply",
  "scene_summary": "一句话概括本场事件（不超过 80 字）",
  "source_evidence": "本场对应的原文首句，便于回查",
  "conversion_type": "original_dialogue_adapted",
  "skip_reason": null
}
```

规则：

- 场景长度建议 600–3,000 中文字符；超过 4,000 继续切分；
- 场景边界：章节、地点变化、时间跳转、视角切换、明显空行/分隔符；
- `assistant_character` = 本场戏份/对话最多的角色；
- `user_character` = 同场另一个主要角色；第一人称小说默认叙事者为 user；
- 单人场景没有对手戏时，`task_kind` 改为 `continue` 或 `self_drive`，`user_character` 可填 `"（无）"`；
- 只有一名角色且不适合 `continue`/`self_drive` 的场景：`skip_reason: "no_dialogue_partner"`。

### 2.4 `samples.jsonl`（最终交付格式）

每行一个 assistant 目标轮：

```json
{
  "id": "novel_001_ch01_sc02_t001",
  "book_id": "novel_001",
  "chapter_index": 1,
  "scene_id": "novel_001_ch01_sc02",
  "turn_index": 1,
  "source_span": {"start_char": 12000, "end_char": 15800},
  "conversion_type": "original_dialogue_adapted",
  "task_kind": "dialogue_reply",
  "assistant_character": "叶卡琳捷娜",
  "user_character": "邻居（用户）",
  "system": "……",
  "system_source": "compilePrompt",
  "messages": [
    {"role": "user", "content": "……"},
    {"role": "assistant", "reasoning": "……", "content": "……"}
  ],
  "meta": {
    "output_contracts": ["memory", "state", "options", "expression"],
    "state_before": {"affection": 60, "lust": 55, "guilt": 20},
    "state_after": {"affection": 60, "lust": 58, "guilt": 22},
    "expression_keys": ["neutral", "tender", "tense", "excited", "guilty", "soft"],
    "reasoning_chars": 146,
    "content_chars": 386,
    "template_verified": true,
    "review_status": "auto_passed"
  }
}
```

字段要求：

- `system`：优先由真实 `compilePrompt` 渲染；无法运行项目代码时按附录 A 模板生成，并在 `system_source` 写 `"manual_template"`；
- `messages`：最后一条必须是 `assistant`，且 带 `reasoning` 与 `content`；
- 历史 `assistant` 消息只能有 `content`（清洗后的可见正文），**不得有 `reasoning`，不得有协议标签**；
- `conversion_type`：
  - `original_dialogue_adapted`：原对话/动作改写；
  - `mixed`：部分原对话 + 部分合成；
  - `synthesized_user`：用户发言由模型生成；
  - `narrative_scene`：叙述段落改写的单轮或多轮；
  - `continue` / `self_drive`：对应任务类型；
- `meta.output_contracts` 子集：`memory`、`state`、`options`、`expression`；空数组表示本轮不启用任何协议标签。

### 2.5 `rejected.jsonl`

```json
{
  "id": "novel_001_ch01_sc04_t002",
  "book_id": "novel_001",
  "scene_id": "novel_001_ch01_sc04",
  "stage": "protocol_validation",
  "reasons": ["memoryEdit JSON invalid", "options count=2"],
  "source_span": {"start_char": 18000, "end_char": 20500},
  "raw_candidate": "可选：出错的原始 JSON 字符串"
}
```

规则：任何被跳过/未通过校验的样本都要记录，不得静默丢弃。

### 2.6 `review_report.md`

必须包含：

- 输入统计：书名、编码、原文字符数、章节数、场景数；
- 产出统计：候选轮次数、最终样本数、拒绝数、拒绝原因分布；
- 质量统计：协议通过率、思考长度分布、回复长度分布、user 合成占比、各任务类型占比、各协议组合占比；
- 模板校验结果：是否用官方 chat template 渲染、`<|think|>` 数量、历史是否无 reasoning；
- 人工抽检记录：抽检数、通过数、问题列表；
- 已知风险与未完成项。

### 2.7 `manifest.json`

```json
{
  "sop_version": "1.0",
  "created_at": "2026-12-21T00:00:00+08:00",
  "target_model": "google/gemma-4-12B-it",
  "enable_thinking": true,
  "files": {"book_bible.json": "sha256", "samples.jsonl": "sha256"},
  "counts": {"scenes": 0, "samples": 0, "rejected": 0},
  "generator": "本地模型名/版本",
  "notes": ""
}
```

---

## 3. 执行步骤细则

### Step 1：读取与清洗

1. 尝试按 `utf-8-sig` → `utf-8` → `gb18030` → `utf-16` 解码；记录成功编码。
2. 统一换行 `\r\n` / `\r` → `\n`，去 BOM；去掉广告、网址、作者备注、水印、章节重复标题；保留正文。
3. 按章节标题切分（正则示例：`^第[0-9零〇一二三四五六七八九十百千万]+[章回节卷].*$`；无章节标题则按 3,000–5,000 字分段）。
4. 生成 `source_clean.txt` 与 `source_index.json`。
5. Gate：`clean_chars > 0`、章节数 ≥ 1、抽查首尾无乱码。

### Step 2：抽取设定圣经

1. 分段读取 `source_clean.txt`（每段 3,000–6,000 字），让模型抽取角色、别名、说话习惯、关系、世界书条目、时间线。
2. 合并同名角色（如“叶卡琳捷娜/叶卡捷琳娜”统一为一个角色，原文别名放进 `aliases`）。
3. 状态定义只保留 2–6 个最影响关系/情绪的状态；初始值根据开场场景估算，不要求原文有数字。
4. 表情键列表统一用英文小写下划线：`neutral`, `tender`, `tense`, `excited`, `guilty`, `soft`, `angry`, `sad`, `shy`, `cold` 等。
5. Gate：`book_bible.json` JSON 合法；角色、世界书、状态、表情键非空；每个角色有 `identity` 与 `speech_style`。

### Step 3：场景切分与角色分配

1. 按章节内的时间/地点/视角/情节跳转切成 scene；记录 `start_char` / `end_char`，覆盖原文主要段落即可（允许跳过无关段落）。
2. 为每场选择 `assistant_character` 与 `user_character`。
   - 第一人称小说：叙事者偏 user，与其互动最多的角色为 assistant；
   - 第三人称小说：选本场对话/动作最多的角色为 assistant，另一个主要角色为 user；
   - 角色超过 2 个：把最主要的一对作为 assistant/user，其余写入世界书/背景；
   - 单人场景：改为 `continue` 或 `self_drive`，不要硬造对话；
3. 给每场写 1 句 `scene_summary`（≤80 字），记录 `time_label`、`location`。
4. Gate：每个 scene 的 span 不越界；`assistant_character` 在 `book_bible.characters` 中；`user_character` 合法或为 `（无）`。

### Step 4：对话重构

对每个 scene 生成 `turns.jsonl`（中间文件，可放在临时目录或书籍目录，最终不必交付）：

```json
{
  "scene_id": "...",
  "turn_index": 1,
  "source_span": {"start_char": 0, "end_char": 0},
  "conversion_type": "original_dialogue_adapted",
  "user_content": "……",
  "assistant_content_prose": "……",
  "source_evidence": "改写依据的原文短句"
}
```

**原文锚定优先（最高优先级，2026-12-22 追加）：**

1. **正文以原文为主，不做自由创作**：assistant 的可见正文 `assistant_content_prose` 必须优先直接使用原文句子和词语；允许的编辑仅限：删除章节标题/元叙述、统一引号、调整说话人归属、把旁白转成角色动作、补极少量连接词。
2. **禁止新增原文没有的内容**：不得新增原文没有的形容词、比喻、动作、心理活动、剧情或设定；不得用模型自己的 RP 文风重写原文。
3. **原文保留率目标**：assistant 可见正文中至少 60% 的句子应为原文原句或仅做标点/人称/引号修改的最小改写；与对应原文片段的字符 3-gram 覆盖率建议 ≥0.6。
4. **无对白场景处理**：用户消息可用极短触发句（如“（看着你）”“（继续）”“（把门推开）”）引出 assistant 的原文段落；assistant 直接输出原文段落（可按 500 字标准截取或拼接相邻原文），不要生成替代正文。
5. **模型只负责推理与协议标注**：正文尽量由原文抽取；`reasoning` 和协议标签可以由模型生成，但不得反过来改写正文。
6. **原文引用与 `source_span`**：每段正文必须记录对应原文范围 `source_span`；不得用原文之外的内容扩写。
7. `conversion_type` 建议值：`original_dialogue_extracted`、`original_dialogue_adapted`、`verbatim_excerpt`、`synthesized_user`、`narrative_scene`。

重构规则：

1. **原文台词优先保留**：属于 assistant 角色的对白/动作尽量原样放入 `assistant_content_prose`；属于 user 角色的对白/动作改写为 `user_content`。
2. **动作与台词同段**：台词用英文双引号 `" "` 包裹；动作、神态、心理直接融入叙述，不要一式一段、一句一行。
3. **只写 assistant 角色知道/感受到的内容**：删掉全知旁白、其他角色内心、后文剧透。
4. **user 消息只包含用户视角**：`(动作/状态) "台词/心理"`；不得替 assistant 行动、说话、做决定。
5. **合成 user 发言上限 30%–40%**：尽量用原文其他角色的动作/台词；没有对手戏就不造四轮对话。
6. **每场 1–6 个 assistant 轮次**；轮次太少不硬凑，太多就拆场；每轮 assistant 可见正文（字数口径见 5.0：只算第一个协议标签之前的正文，不含 reasoning、协议标签与标签负载）以 **500–600 字为主且不得少于 500 字**：60% 500–600 字、25% 600–700 字、10% 450–500 字、5% 700–900 字；短回合例外需单独标记；不要所有样本都固定 500 字。**可见正文可以使用多个自然段；若当前单个片段/段落不足 500 字，必须自动向原文后文续取相邻段落，直到合并后的可见正文 >=500 字；续取内容不得改写、不得省略，多段之间保留自然分段。**
7. **不出现**：章节标题、作者旁白、"小说中""下文""后来"等叙述框架词、元说明、总结语。
8. Gate：所有轮次有非空 `user_content` 与 `assistant_content_prose`；user 消息不含 assistant 的动作/台词；`source_span` 合法；合成 user 比例 ≤ 40%；assistant 正文满足原文锚定要求（≥60% 原句/最小改写，3-gram 覆盖率 ≥0.6）。

### Step 5：思考与协议标注

对每个 turn，按该轮启用的 `output_contracts` 生成：

- `reasoning`（隐藏思考）；
- `content`（可见正文 + 协议标签）。

#### 5.0 字数口径（2026-12-22 追加）

“正文 500 字”一律指**可见正文**的字符数，不含以下内容：

- `reasoning`（它本来就不在 `content` 里）；
- `<memoryEdit>...</memoryEdit>` 整个标签及 JSON 负载；
- `<<<STATE_UPDATE>>>...<<<END_STATE_UPDATE>>>` 整个标签及内容；
- `<<<SUGGESTED_OPTIONS>>>...<<<END_OPTIONS>>>` 整个标签及选项；
- `<<<EXPRESSION>>>...<<<END_EXPRESSION>>>` 整个标签及内容；
- 模板特殊 token、首尾空白。

计算方式：取 `content` 中**第一个协议标签出现位置之前**的部分，去掉首尾空白后的字符数；无标签样本取整个 `content` 去掉首尾空白。协议标签和标签负载不计入字数，也不得用标签/JSON 凑 500 字。

**多自然段与续取规则（2026-12-22 追加）**：`content` 可见正文和 `reasoning` 都可以使用多个自然段，字数按多段合并、去掉首尾空白后的总字符数计算。可见正文必须 >=500 字；如果当前单个片段/段落不足 500 字，从原文当前位置**向后**续取相邻段落，直到合并后的可见正文 >=500 字（保留段落分隔，不得改写原文）。`reasoning` 必须 >=200 字，可使用多个自然段；每条样本都必须有非空 `reasoning`。

**关闭隐藏推理模式字数上浮 20%（2026-12-22 追加）**：当本地模型关闭隐藏推理（不再产生 reasoning_content）时，为补偿输出长度，可见正文要求上浮为 **≥600 字（目标 600–780 字）**，`reasoning` 字段要求上浮为 **≥264 字（目标 264–420 字）**；自动补足原文目标约 **720 字**。该模式下以本段要求为准，覆盖上文 500/200 的基线；字数口径仍按第一个协议标签之前的可见正文计算。

生成提示词必须明确写：**“先写 >=500 字可见正文（可用多个自然段，不含任何标签），再输出协议标签；正文字数按第一个协议标签之前的正文合并计算；若给定片段不足 500 字，继续向后引用原文相邻段落补足。reasoning 必须 >=200 字，可用多个自然段。”**

#### 5.1 协议组合（每个 scene 选择一种，整场保持一致）

- `[]`（无标签）
- `["memory"]`
- `["memory", "state"]`
- `["memory", "state", "expression"]`
- `["memory", "state", "options"]`
- `["memory", "state", "options", "expression"]`

全数据集分布建议：无标签 10%–20%，仅记忆 10%–15%，记忆+状态 20%–25%，记忆+状态+表情 15%–20%，记忆+状态+选项 10%–15%，全部 10%–15%。

**比例控制方式（2026-12-22 追加）：** 不能靠模型自由决定比例，必须由生成编排脚本按“槽位表”控制。每个 session 先分配一种 `output_contracts`，写入该 session 的生成提示，并在该 session 的所有 turn 中保持一致；`system` 只写本 session 启用的契约。脚本只负责槽位分配、提示转发和元数据统计，不筛选、不改写正文；生成后统计每条 `meta.output_contracts` 与槽位是否一致，不一致的槽位只记录，不修改内容。

- 10 条样例槽位表：无标签 2、仅记忆 1、记忆+状态 2、记忆+状态+表情 2、记忆+状态+选项 1、全部 2。
- 8,000 条目标槽位表：无标签 1,200（15%）、仅记忆 1,000（12.5%）、记忆+状态 1,800（22.5%）、记忆+状态+表情 1,400（17.5%）、记忆+状态+选项 1,000（12.5%）、全部 1,600（20%）。

#### 5.2 `<memoryEdit>` 规则

```
<memoryEdit>
{"events":[{"summary":"...", "when":"..."}]}
</memoryEdit>
```

- 只在启用 `memory` 时输出；
- `events` 可空：`{"events":[]}`；
- 每条 `summary`：第三人称、谁 + 做了什么 + 结果、≤60 字、只写本轮真实发生、不推测、不写心理描写；
- 每条必须带 `when`：剧情内时间（"深夜""次日清晨""三天后的午后"），不得写现实日期；
- 可选 `structured` 字段：`facts: [{"entity":"...","field":"...","value":"..."}]`，只记录长期稳定信息；
- 禁止重复已记录事件，禁止把思考内容写进 event。

#### 5.3 `STATE_UPDATE` 规则

格式：

```
<<<STATE_UPDATE>>> lust:3;guilt:2 <<<END_STATE_UPDATE>>>
```

- 值必须使用 `state_defs` 中的英文键名，不得写中文标签；
- 只输出本轮真正变化的键；无变化输出 `none` 或省略整个标签；
- 增量量纲：
  - 微调 `±0~1`：寒暄、日常闲聊、无关紧要的小互动（日常正向最多 +1）；
  - 中等 `±2~4`：明确善意/恶意、有效沟通/冲突、一次背叛或救赎；
  - 重大 `±5~maxDelta`：关键剧情事件（默认 `maxDelta=10`）；
  - 极端：单键单轮至多 `±maxDelta`，单轮至多一个状态可用极端档；
- 瞬时状态（情欲、愤怒、恐惧、疲惫、压力等）无直接刺激必须负向回落 `-1~-3`，不得保持不变或上升；
- 关系类（好感、信任等）只在实质互动时变化；连续多轮上升时增幅递减；
- 禁止为凑数输出 +1/+2；
- 触顶/触底同向忽略，反向正常；`state_after` 必须由 `state_before + delta` 计算并记录在 `meta`。

#### 5.4 `SUGGESTED_OPTIONS` 规则

格式：

```
<<<SUGGESTED_OPTIONS>>>
1. (动作描写)"对话内容"
2. (动作描写)"对话内容"
3. (动作描写)"对话内容"
<<<END_OPTIONS>>>
```

- 只在启用 `options` 时输出；
- 必须 3 条，编号 `1. 2. 3.`；
- 全部是用户（`user_character`）说出/做出，第一人称“我”；
- 每条 `(动作/状态)` + `"台词/心理"`，10–50 字；
- 三条方向不同：稳妥推进 / 平衡探索 / 发散创新；
- 严禁替 assistant 说话、行动、做决定；
- 自检：把任意一条直接作为 user 消息发送，读起来必须是用户的自然发言。

#### 5.5 `EXPRESSION` 规则

```
<<<EXPRESSION>>>tense<<<END_EXPRESSION>>>
```

- 只在启用 `expression` 时输出；
- 键名必须来自 `expression_keys`，不得自创；
- 放在所有标签最后，另起一行。

#### 5.6 最终输出顺序

```
{正文}
<memoryEdit>...</memoryEdit>
<<<STATE_UPDATE>>>...<<<END_STATE_UPDATE>>>
<<<SUGGESTED_OPTIONS>>>...<<<END_OPTIONS>>>
<<<EXPRESSION>>>...<<<END_EXPRESSION>>>
```

未启用的标签块整体省略；顺序不可调整。

#### 5.7 `reasoning` 规则

`reasoning` 只放内部思考，不进入 `content`。必须回答：

1. 当前角色情绪、关系阶段、对用户的态度；
2. 本轮引用的上下文事实（角色卡、世界书、记忆、前文、时间地点）；
3. 本轮剧情目标（动作、信息、关系变化）；
4. 文风计划（句长、动作与台词融合、避免八股、结尾不机械提问）；
5. 协议计划（本轮启用哪些标签、记忆写什么、状态哪些键变化、选项和表情怎么选）；
6. 自检（不替用户说话、不跳角色、不把思考写进正文）。

格式与长度：

- 简体中文；全库统一一种写法：角色第一人称内心独白 **或** 第三人称导演分析，二选一；
- 长度分布：必须 >=200 字；目标 50% 200–300 字、35% 300–450 字、15% 450–600 字；可使用多个自然段；
- 单条上限 600 字；
- 禁止出现：`系统提示词`、`用户要求`、`作为 AI`、`提示词`、`规则要求`、`<memoryEdit>` 完整块、`<<<STATE_UPDATE>>>` 完整块；
- 禁止原样复述 `content` 正文；
- 禁止写入模板特殊 token；
- 思考中计划的标签/状态必须与 `content` 实际输出一致。

### Step 6：system 渲染

1. 优先调用项目真实 `compilePrompt`：在系统临时目录写 Node/tsx 临时脚本，构造 `TurnContext`（角色名、userName、角色卡、世界书、记忆、状态、输出契约、taskKind 等）并渲染 system；脚本用完删除。
2. 若当前环境无法运行项目 TypeScript，则按 **附录 A 模板** 生成，并在 `meta.system_source` 写 `"manual_template"`，在 `review_report.md` 中记录数量与原因。
3. system 必须包含：
   - 任务类型与角色身份；
   - 角色卡（姓名/身份/性格/说话习惯/关系/用户人设）；
   - 世界书（仅当前场景相关条目）；
   - 当前叙事记忆（事件 + 当前剧情时间 + 稳定事实）；**这是 system 上下文，无论本轮是否启用 `<memoryEdit>` 输出契约都必须包含**；没有前情时写“无”；不要把它和 `<memoryEdit>` 输出标签混为一谈；
   - 当前状态值、量表范围、阶段 n/20、状态更新规则；
   - 输出契约（只描述本轮启用的标签）；
   - 对话方式与硬性禁止项。
4. system 长度目标 ≤ 16000 tokens（按项目估算方式 `len/1.6`），超过时先裁剪低优先级世界书条目。
5. Gate：system 不含未替换的 `{{char}}` / `{{user}}` 占位符；不包含“下一条消息将……”之类的未来信息。

### Step 7：模板校验与打包

1. 用官方 `google/gemma-4-12B-it` 的 `chat_template.jinja` / `processor.apply_chat_template`，`enable_thinking=True`，对每条样本渲染检查：
   - system 开头有且只有一个 `<|think|>`；
   - `<|channel>thought` 只出现在当前目标 assistant 轮；
   - 历史轮 assistant 无 `reasoning`、无协议标签、无 `<channel>` 标记；
   - `reasoning` / `content` 原文不含模板特殊 token。
2. 运行附录 B 的校验规则（或自写等价校验器）。
3. 通过 → 写入 `samples.jsonl`；失败 → 重试该轮最多 2 次；仍失败 → 写入 `rejected.jsonl`。
4. 生成 `review_report.md` 与 `manifest.json`。

### Step 8：数据切分与规模

- 默认按书分组切分：
  - 多本书：训练/验证/测试 = 90/5/5（按书分组，不能按段落随机切）；
  - 单本书：按章节顺序切分，前 80% 训练、中间 10% 验证、最后 10% 测试；测试集不得出现在训练中。
- 规模目标：
  - 流程试跑：30–100 条 assistant 目标轮；
  - 最小可用：800–1,500 条；
  - **推荐首版：5,000–10,000 条**；
  - 加强版：15,000–30,000 条；
- 配比（以 8,000 条为例，2026-12-22 按“原文文风优先”调整）：
  - 原文锚定 RP 样本（带 thinking，正文以原文对白/动作为主）4,800–5,600（60%–70%）
  - 原文续写/文风样本（`continue`，assistant 直接输出 450–600 字原文片段，不改写）1,200–2,000（15%–25%）
  - 长上下文一致性 400–800（5%–10%）
  - 协议修正/陷阱 400（5%）
  - 通用回放 400–800（5%–10%）
- 长上下文样本：单条 8k–32k tokens 的 system+history，至少包含 500–1,000 条（在正式首版里占 10%）。
- 偏好优化数据（可选）：2,000–5,000 对 chosen/rejected；SFT 首版可先不做。

---

## 4. 质量检查清单（每条样本必须过）

- [ ] JSON 合法，字段齐全，`id` 唯一
- [ ] `messages` 最后一条是 assistant，有非空 `reasoning` 和 `content`
- [ ] 历史 assistant 无 `reasoning`、无 `<memoryEdit>`、无 `<<<STATE_UPDATE>>>`、无 `<<<SUGGESTED_OPTIONS>>>`、无 `<<<EXPRESSION>>>`
- [ ] `reasoning` 长度 150–600 字，无元叙述、无模板 token、无完整协议标签块
- [ ] `reasoning` 不泄漏到 `content`（无“思考：”“让我想想”等）
- [ ] `content` 先正文，后标签；标签顺序正确
- [ ] 启用的契约对应标签必须存在
- [ ] `<memoryEdit>` JSON 可解析；每条 event 有 `summary`（≤60 字）与 `when`；无重复事件
- [ ] `STATE_UPDATE` 键名合法、delta 合法、与 `meta.state_before/state_after` 一致
- [ ] `SUGGESTED_OPTIONS` 恰好 3 条，格式 `(动作)"台词"`，用户第一人称，不替 assistant 说话
- [ ] `EXPRESSION` 键在 `expression_keys` 中
- [ ] 未启用的标签不出现
- [ ] `source_span` 在原文范围内；`assistant_character` / `user_character` 合法
- [ ] 原文忠实度：assistant 正文中的事实能在原文找到依据，无新增重大剧情
- [ ] 原文锚定：assistant 可见正文 ≥60% 为原文原句或最小改写，3-gram 覆盖率 ≥0.6；无对白场景直接使用原文段落
- [ ] 模板渲染检查通过（`<|think|>` 恰好一个、thought 只当前轮、历史无思考）
- [ ] **人名已统一替换为通用称谓或人称代词（2026-12-22 追加）：`assistant_character`、`user_character`、`system`、`content`、`reasoning`、`<memoryEdit>`、`SUGGESTED_OPTIONS` 中不得出现原文人名、角色名、昵称**

> 只要有一条不通过，该样本不得进入 `samples.jsonl`。

---

## 5. 本地模型执行方式（可直接作为任务指令）

执行者每次按以下循环工作：

1. 读取本文件 + 协议真源 + 目标小说路径；
2. 只处理一本书；先完成 Step 1–3，写 `source_index.json`、`book_bible.json`、`scenes.jsonl`；
3. 对每个 scene 依次执行 Step 4–5，一次只生成一个 turn 的 JSON；生成后立即按第 4 节检查；
4. 校验失败，基于错误信息修正并重试，最多 2 次；仍失败写入 `rejected.jsonl`；
5. 一个 scene 的所有 turn 完成后，再处理下一个 scene；
6. 全书完成后执行 Step 6–7，写 `samples.jsonl`、`review_report.md`、`manifest.json`；
7. 最终只汇报：输出目录、样本数、拒绝数、协议通过率、模板校验结果、人工抽检建议。

**输出纪律：**

- 每次只输出一个 JSON 对象（或一个场景的 JSON 数组），不要一次性吐整本书；
- 不得跳过未处理场景而不记录原因；
- 不得编造原文没有的事实；
- 不得修改原始小说文件；
- 不得在仓库留下临时脚本、测试文件或调试文件。

---

## 附录 A：system prompt 模板（无法调用 compilePrompt 时使用）

模板变量在生成时全部替换，不得保留 `{{...}}`：

```text
【主要任务类型：{task_kind_label}】
你正在扮演 {assistant_character}，与用户（{user_name}）进行角色扮演对话。你以 {assistant_character} 的身份思考、说话、行动，不是助手，不是系统。

【角色信息】
姓名：{assistant_character}
别名：{aliases}
身份：{identity}
外貌：{appearance}
性格：{personality}
说话习惯：{speech_style}
关系：{relationships}
用户人设：{user_persona}

【对话方式】
1. 像真人一样交流：句子有长有短，会犹豫、会掩饰、会试探；不必回应每一句话。
2. 台词用英文双引号（" "）包裹；动作、神态、心理描写直接融入叙述，与台词写在同一段，不要机械地一句动作一段、一句台词一段。
3. 不替用户说话、行动或做决定；不跳出角色；不输出元说明、总结或评价。
4. 一段回复里最多一个问句，不要每轮结尾都提问。
5. 本轮回复不少于 {min_chars} 字，靠新的情节点、动作和情绪变化达成，禁止重复描写凑字数。

【世界书】
{worldbook_entries}

【叙事记忆】（只读参考，不要逐字复述）
当前剧情时间：{current_time}
已记录事件：
{memory_events}
稳定事实：{stable_facts}

【当前状态】
{state_lines}
量表范围是硬边界：只有达到各自 max 才算封顶，未达上限时按剧情正常增减，不要套用其他常识。
状态更新规则：微调 ±0~1；中等 ±2~4；重大 ±5~{max_delta}；极端至多 ±{max_delta}；日常闲聊正向最多 +1；只输出真正变化的键，禁止用 +1/+2 凑数；没有变化就输出 none 或省略整个标签。

【输出契约 - 必须严格遵守】
{output_contract_block}
```

`{output_contract_block}` 根据启用的契约生成，只写已启用的条目，最后固定加：

```text
6. 绝对不要调整输出顺序：正文 → <memoryEdit> → STATE_UPDATE → SUGGESTED_OPTIONS → EXPRESSION。回复可能被长度限制截断，不要把 <memoryEdit> 放在其它标签之后。
```

各契约文案使用第 5.2–5.5 节的规则；未启用的契约不要出现在 system 中。

> 正式项目优先使用真实 `compilePrompt` 输出；本模板只用于无法运行项目 TypeScript 时的兜底，且必须标记 `system_source: "manual_template"`。

---

## 附录 B：最小校验器（Python，放临时目录运行，不要留在仓库）

```python
import json, re, sys

TEMPLATE_TOKENS = ["<|think|>", "<|channel>", "<channel|>", "<|turn>", "<turn|>"]
PROTOCOL = ["<memoryEdit>", "<<<STATE_UPDATE>>>", "<<<SUGGESTED_OPTIONS>>>", "<<<EXPRESSION>>>"]

def validate_record(r, bible):
    errs = []
    rid = r.get("id", "<no-id>")
    msgs = r.get("messages", [])
    if not msgs or msgs[-1].get("role") != "assistant":
        return [f"{rid}: last message is not assistant"]
    for i, m in enumerate(msgs):
        if m.get("role") == "assistant" and i != len(msgs) - 1:
            if m.get("reasoning"):
                errs.append(f"{rid}: history assistant has reasoning")
            for tok in PROTOCOL:
                if tok in m.get("content", ""):
                    errs.append(f"{rid}: history assistant has protocol tag {tok}")
    last = msgs[-1]
    reasoning = last.get("reasoning", "")
    content = last.get("content", "")
    if not reasoning or not content:
        errs.append(f"{rid}: missing reasoning or content")
    for name, txt in (("reasoning", reasoning), ("content", content)):
        for tok in TEMPLATE_TOKENS:
            if tok in txt:
                errs.append(f"{rid}: {name} contains template token {tok}")
    contracts = set(r.get("meta", {}).get("output_contracts", []))
    if "memory" in contracts and "<memoryEdit>" not in content:
        errs.append(f"{rid}: missing memoryEdit")
    if "state" in contracts and "<<<STATE_UPDATE>>>" not in content:
        errs.append(f"{rid}: missing STATE_UPDATE")
    if "options" in contracts and "<<<SUGGESTED_OPTIONS>>>" not in content:
        errs.append(f"{rid}: missing SUGGESTED_OPTIONS")
    if "expression" in contracts and "<<<EXPRESSION>>>" not in content:
        errs.append(f"{rid}: missing EXPRESSION")
    present = [content.find(t) for t in PROTOCOL if t in content]
    if present != sorted(present):
        errs.append(f"{rid}: protocol order wrong")
    m = re.search(r"<memoryEdit>\s*([\s\S]*?)\s*</memoryEdit>", content)
    if m:
        try:
            data = json.loads(m.group(1))
            for ev in data.get("events", []):
                if len(ev.get("summary", "")) > 60 or not ev.get("when"):
                    errs.append(f"{rid}: invalid memory event")
        except Exception as e:
            errs.append(f"{rid}: memoryEdit JSON invalid: {e}")
    m = re.search(r"<<<STATE_UPDATE>>>([\s\S]*?)<<<END_STATE_UPDATE>>>", content)
    if m:
        deltas = {}
        for part in re.split(r"[;,；，\n]+", m.group(1).strip()):
            if not part or part.lower() == "none":
                continue
            mm = re.match(r"^([\w\u4e00-\u9fa5]+)\s*[:=：]\s*(-?\d+(?:\.\d+)?)$", part.strip())
            if not mm:
                errs.append(f"{rid}: bad state entry {part!r}")
            else:
                deltas[mm.group(1)] = float(mm.group(2))
        before = r.get("meta", {}).get("state_before", {})
        after = r.get("meta", {}).get("state_after", {})
        expected = {k: float(after[k] - before.get(k, 0)) for k in after if after[k] != before.get(k, 0)}
        if deltas != expected:
            errs.append(f"{rid}: state deltas {deltas} != expected {expected}")
    m = re.search(r"<<<SUGGESTED_OPTIONS>>>\s*([\s\S]*?)\s*<<<END_OPTIONS>>>", content)
    if m:
        lines = [x.strip() for x in m.group(1).splitlines() if x.strip()]
        if len(lines) != 3 or any(not re.match(r'^\d+\.\s*\(.+\)\s*"[^"]+"\s*$', x) for x in lines):
            errs.append(f"{rid}: options format/count invalid")
    m = re.search(r"<<<EXPRESSION>>>\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*<<<END_EXPRESSION>>>", content)
    if m and m.group(1) not in bible.get("expression_keys", []):
        errs.append(f"{rid}: expression key invalid")
    return errs

if __name__ == "__main__":
    # 用法：python validate.py book_bible.json samples.jsonl
    bible = json.load(open(sys.argv[1], encoding="utf-8"))
    all_errors = []
    count = 0
    for line in open(sys.argv[2], encoding="utf-8"):
        if not line.strip():
            continue
        count += 1
        all_errors += validate_record(json.loads(line), bible)
    print("records:", count)
    if all_errors:
        print("\n".join(all_errors))
        sys.exit(1)
    print("ALL CHECKS PASSED")
```

实际执行时还应补：

- 模板渲染校验（官方 `chat_template.jinja` + `enable_thinking=True`）；
- 原文忠实度与事实一致性评审；
- 去重与训练/测试分组切分；
- 人工抽检 5%–10%。

---

## 附录 C：常见失败与处理

| 现象 | 原因 | 处理 |
|---|---|---|
| 历史 assistant 带了 `<memoryEdit>` | 把原始输出直接放进历史 | 历史只保留清洗后的可见正文；协议标签只放当前目标轮 |
| 历史 assistant 带了 `reasoning` | 未剥离思考 | 历史去掉 `reasoning`；只有当前目标轮保留 |
| `memoryEdit` JSON 不合法 | 模型自由发挥 / 截断 | JSON Schema 校验；失败重试 2 次后拒绝 |
| `STATE_UPDATE` 与状态不一致 | delta 与 `meta` 没联动 | 先算 `state_before/after`，再生成标签；校验器比对 |
| 思考泄漏进正文 | 模型把内部规划写进正文 | 正文不含“思考：”“推理过程”；所有样本检查 |
| 选项替角色说话 | 视角错 | 选项必须用户第一人称；把选项直接当 user 消息自检 |
| 思考过长（>600 字） | 没有长度约束 | 训练/清洗时截断或重写；丢弃超长样本 |
| 同一场景大量重复 | 多视角/多契约重复扩增 | 限制同场景扩增 ≤2 倍；按 `scene_id` 去重 |
| 角色名不一致 | 原文别名/错字 | 在 `book_bible.aliases` 里统一，样本统一主名称 |
| 原文有全知旁白 | 直接把小说叙述给 assistant | 限制为 assistant 角色知道的信息；删掉全知句 |

---

## 附录 D：已提供的参考样例

- `dataset-samples/novel-rp-001/README.md`：样例字段说明与制备流程；
- `dataset-samples/novel-rp-001/book_bible.json`：从一段小说场景抽取的设定圣经；
- `dataset-samples/novel-rp-001/sample_pretty.json`：2 条 assistant 目标轮样本（含 reasoning、协议标签、状态前/后）；
- `dataset-samples/novel-rp-001/sample_rendered.txt`：Gemma 4 12B-it thinking 模板结构示意。

执行新书时，先对照参考样例，再严格按本 SOP 生产。
