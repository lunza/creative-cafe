# 2026-11-10 启动失败：package.json 被写成 BOM + 中文二次编码

## 现象

- 用户反馈「项目启动不起来了」「卡在 7/7」（start.bat 第 7 步轮询 5174，60 秒后报失败）。
- 实际 `npm run dev` 立即退出，日志关键行：
  `[Failed to load PostCSS config ... Unexpected token '锘?' ... "name"... is not valid JSON]`
- `package.json` 头字节：`EF BB BF 7B`（UTF-8 BOM + `{`）；description 已损坏：
  `创想` → `鍒涙兂`（UTF-8 字节被按 GBK 解码后又以 UTF-8 保存，典型二次编码）。

## 根因

- 上一次版本号 bump（→1.29.1）疑似用 PowerShell `Get-Content / ConvertFrom-Json / Set-Content` 改写 package.json：
  - PS 读取时按 ANSI（GBK）解码 UTF-8 中文 → mojibake；
  - 写回时带 UTF-8 BOM。
- Vite 的 PostCSS 配置加载器（lilconfig，searchPlaces 含 `package.json`）用 `JSON.parse(content)`，不剥 BOM → 启动即崩。
- `start.bat` 的 [7/7] 只是轮询 5174 端口；Vite 已崩 → 60 秒后提示「开发服务器未监听」，所以表象是「卡在 7/7」。

## 修复

- 用 Node 读入（剥 BOM）→ 从 `git show HEAD:package.json` 取回正确 description →
  `JSON.stringify(..., 2) + "\n"` 以 UTF-8 无 BOM 写回；version 保持 **1.29.1**。
- 结果 `git diff -- package.json` 只剩 version 一行。
- 同批扫描发现 `CODE_WIKI.md`、`docs/user-manual.md` 也带 BOM（中文未损坏），已删 BOM；
  `src/renderer/stores/characterTraitStore.ts` 的 BOM 在 HEAD 中已存在，未动。

## 运行时验证（2026-11-10 02:10–02:15）

- `npm run dev`：Vite ready in 429ms，5174 LISTEN；main 构建 27.7s 完成；Electron 4 进程。
- 主进程日志：`[App] userData redirected (dev): G:\AI\creative-cafe\appData`、
  `[setting-handler] 设置加载成功`、`[LanApi] ... 8787`。
- 渲染层：`setting:load` IPC 到达主进程（证明 React 已执行）。
- CDP（临时 renderer-only 配置 + `--remote-debugging-port=9333`）：
  - `href=http://localhost:5174/`，title = 创想咖啡厅 Creative Café
  - `#root` 有子树、`.ant-app` 存在、无 `vite-error-overlay`、bodyText 含导航与「v1.29.1」
  - 截图 `tmp/ui-evidence/snapshot-1794248047837.png`（2079×1256）
  - 4 个按钮可见（帮助 / 刷新 / 跟随系统等）
- 唯一 console.error 是既有的 React `Maximum update depth exceeded`（`CreationCenter.tsx:161`），
  不影响启动，本次未处理。

## 防复发

- **禁止**用 PowerShell 管道 / `ConvertFrom-Json` 改写 `package.json`（中文必坏 + 可能带 BOM）；
  统一用 Node JSON 读写。
- 改写 JSON 配置后检查头 3 字节是否为 `EF BB BF`。
- `start.bat` 卡 [7/7] 时，直接看 `npm run dev` 的真实报错，不要反复重跑脚本。
