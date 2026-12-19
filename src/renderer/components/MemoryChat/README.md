# 记忆中心使用说明

记忆表格已下线（不兼容旧表格数据）。记忆中心保留两个页签：

## 1. 叙事记忆

- 数据来源：角色对话与群聊在开启叙事记忆后，每轮自动写入的「事件时间线 + 事实档案 + 分层摘要」。
- 视图能力：按角色/对话查看时间线事件、摘要、事实档案，并支持：
  - 新增 / 修改 / 删除事实档案
  - 编辑 / 删除事件
  - 手动压缩更早的事件为摘要
  - 查看真实注入上下文
- 配置位置：角色对话配置面板 →「记忆」页签（记忆模式 narrative/off、自动记录开关、写入档位、摘要间隔）。
- 群聊记忆：在群聊配置面板 →「记忆」页签启用全局/分角色叙事记忆。

## 2. 聊天记录

- 展示角色卡聊天记录文件（角色、文件名、大小、消息数、更新时间、缩略图）。
- 支持编辑 JSON 内容、向量化（供对话历史 RAG 检索）与删除。

## 技术架构

- 主进程服务：`NarrativeMemoryStore`（SQLite）、`characterChatRecordService`、`ChatVectorizationService`。
- 渲染进程：`MemoryChatManager`（容器）→ `NarrativeMemoryPanel` / `NarrativeMemoryView`、`ChatManager`。
- 存储目录：`data/memories/`（由 `memory:getMemoryDirectory` 返回）。
