# [2026-10-23] 开发模式预设（`dev`）的交付与验证记录

## 目标

在「创造模式」全部能力之上，新增长期记忆：每次工作前必须完整仔细阅读工作空间的 `AGENTS.md`。

## 实现

- 基线：内置 `cordis` 预设（Web 端 UI 里显示为「创造模式」），插件清单逐行复制。
- 新增两条 `@deepseek-ai/dsh-persona` 段：`memory-workflow`（强制记忆工作流）与 `creator-mode-guidance`（创造模式能力声明）。
- `agent-instructions` 的 `maxBytes` 由 65536 提到 262144，避免大仓库 AGENTS.md 被截断。
- 长期记忆载体：`AGENTS.md` + `.dsh/memory/MEMORY.md`（+ 可选 `records/`），不依赖任何记忆插件。
- 交付物：`G:\AI\creative-cafe\.dsh\presets\dsh-dev-preset\`（`package.json` + `cordis.patch.yml`），
  以 `@local/dsh-dev-preset` 安装进 desktop profile。

## 证据（可复核）

| 证据 | 内容 |
|---|---|
| Host 插件行 | `plugin_manager list_plugins` → `include:preset-dev`，`enabled: true`，`fiberPhase: active` |
| 隔离 host 启动 | 独立 profile `dev-verify` 启动成功，stdout 打印 `dsh web: http://127.0.0.1:<port>/?token=…`，无预设相关启动失败 |
| 浏览器渲染 | 无头 Chrome 加载页面，`扩展管理`/新任务 hero 正常渲染，console 无 error |
| 源码复核 | `dsh/presets/cordis.patch.yml`（app.asar 内）与本文件预设的插件行逐条对应 |

## 未验证项

- 无。原记录的两条未验证项已于同日修复并复验，见下节。

## 修复：显示「加载失败」（2026-10-23 当日）

- 现象：设置 → Agent 预设里出现「开发模式」卡片，但标着「加载失败」。
- 根因（悬停徽标读到的 `brokenTip`）：
  `memory-workflow (@deepseek-ai/dsh-persona): prompt section "deployment:persona-prefix" is already registered in this scope`
  —— 我写了三个 `@deepseek-ai/dsh-persona` 行，而该插件在同一 scope 只能注册一次。
- 修复：把「原 prefix + 长期记忆段 + 创造模式能力段」合并为唯一一个 persona 行（插件行 25→23）。
  预设以 `link:` 方式安装，改工作区文件即生效，重启宿主即可。

## 修复后的证据（隔离宿主 `dev-verify`）

| 证据 | 内容 |
|---|---|
| 设置页卡片 | 「开发模式 · 自定义 · dev」摘要正常，`hasFailed: false`，无「加载失败」徽标 |
| 设为新任务默认 | 点击后卡片变为「开发模式 · 新任务默认 · dev」 |
| 新任务 chip | 点「新建任务」后模式 chip 显示 `开发模式` |
| 真实会话 | 发一句「记忆自检」后新会话以 `开发模式` 运行，模型第一步即 `read` AGENTS.md 与 `.dsh/memory/MEMORY.md`（当时工作区是 default-workspace，两文件不存在，属预期） |

## 复验方法

1. 在真实 GUI 新任务页确认模式 chip 为「开发模式」，发一句普通消息。
2. 看模型第一步是否在读 `AGENTS.md` 与 `.dsh/memory/MEMORY.md`。
3. 若卡片再次显示「加载失败」，悬停徽标读 `brokenTip`——mount 错误不会打印到宿主 stdout。

## 维护提醒

- 内置 `cordis` 预设升级后，需人工比对新插件行并同步到 `cordis.patch.yml`。
- 修改预设后重新 `plugin_manager install_bundle`（或编辑 profile patch），新会话才会使用新版本。
