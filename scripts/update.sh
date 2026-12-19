#!/usr/bin/env bash
# ============================================================
#  Creative Cafe - 一键升级脚本（macOS + Linux）
#  [2026-12-16] 新增：
#    - 从 GitHub 拉取 main，仅允许快进合并
#    - 升级前把本地改动备份为 patch + git stash 双保险
#    - 升级后检测依赖声明变化并自动同步依赖
#    - --dry-run 只检查是否有更新，不改动工作区
#  用法:
#    ./scripts/update.sh              正常升级
#    ./scripts/update.sh --dry-run    只检查更新，不修改工作区
# ============================================================
set -uo pipefail

cd "$(dirname "$0")/.."

REPO_URL="https://github.com/lunza/creative-cafe.git"
NPM_MIRROR="https://registry.npmmirror.com"
NPM_OFFICIAL="https://registry.npmjs.org"

DRY_RUN=false
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    -h|--help)
      echo "用法: ./update.sh [--dry-run]"
      echo "  --dry-run  只检查是否有更新，不改动工作区"
      exit 0
      ;;
  esac
done

fail() {
  echo ""
  echo "  [失败] $1"
  if [ "${2:-}" != "" ]; then echo "  $2"; fi
  exit 1
}

echo "============================================================"
echo "  Creative Cafe - 一键升级（从 GitHub 拉取最新源码）"
if [ "$DRY_RUN" = true ]; then echo "  模式: 仅检查（--dry-run）"; fi
echo "============================================================"
echo ""

# ================= [1/7] 环境检查 =================
echo "[1/7] 环境检查..."
command -v git >/dev/null 2>&1 || fail "未检测到 Git" "安装: https://git-scm.com/downloads"
[ -d ".git" ] || fail "当前目录不是 Git 仓库（缺少 .git 目录）" "请使用 git clone $REPO_URL 获取项目"
echo "  Git: $(git --version)"

BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)"
[ "$BRANCH" = "main" ] || fail "当前分支为 $BRANCH，本脚本只更新 main 分支" "请先执行: git checkout main"
echo "  当前分支: $BRANCH"

OLD_SHA="$(git rev-parse HEAD)"
if OLD_TAG="$(git describe --tags --abbrev=0 2>/dev/null)"; then :; else OLD_TAG="${OLD_SHA:0:8}"; fi
echo "  当前版本: $OLD_TAG"

# ================= [2/7] 本地改动备份 =================
echo ""
echo "[2/7] 本地改动检查与备份..."
DIRTY_COUNT="$(git status --porcelain | grep -v '^??' | wc -l | tr -d ' ')"
UNTRACKED_COUNT="$(git status --porcelain | grep '^??' | wc -l | tr -d ' ')"

BACKUP_DIR=""
STASHED=false

if [ "$DIRTY_COUNT" -gt 0 ]; then
  echo "  检测到 $DIRTY_COUNT 个已跟踪文件有未提交改动:"
  git status --short --untracked-files=no
  STAMP="$(date +%Y%m%d-%H%M%S)"
  BACKUP_DIR=".backups/update-$STAMP"
  mkdir -p "$BACKUP_DIR"
  git diff HEAD > "$BACKUP_DIR/local-changes.patch" 2>/dev/null || true
  git status --short --untracked-files=no > "$BACKUP_DIR/changed-files.txt" 2>/dev/null || true
  echo "  已备份本地改动到: $BACKUP_DIR"

  if [ "$DRY_RUN" = true ]; then
    echo "  [dry-run] 仅备份与检查，不执行 stash / 合并。"
  else
    if ! git stash push -m "update.sh auto-stash $STAMP" >/dev/null 2>&1; then
      fail "暂存本地改动失败" "补丁已备份在: $BACKUP_DIR/local-changes.patch"
    fi
    STASHED=true
    echo "  本地改动已暂存（git stash），升级后自动恢复。"
  fi
else
  echo "  已跟踪文件无改动，可直接更新。"
fi
if [ "$UNTRACKED_COUNT" -gt 0 ]; then
  echo "  [提示] 有 $UNTRACKED_COUNT 个未跟踪文件，将原样保留（不暂存、不删除）。"
fi

# ================= [3/7] 拉取远端 =================
echo ""
echo "[3/7] 从 GitHub 拉取最新代码..."
if ! git fetch --tags --prune origin main 2>/dev/null; then
  if [ "$STASHED" = true ]; then git stash pop >/dev/null 2>&1 || true; echo "  已恢复你之前的本地改动。"; fi
  fail "无法连接 GitHub" "检查网络或代理；如有本地代理可执行: git config --global http.proxy http://127.0.0.1:7897"
fi

NEW_COMMITS="$(git rev-list --count HEAD..origin/main)"
if [ "$NEW_COMMITS" -eq 0 ]; then
  echo "  已是最新版本，无需更新。"
  if [ "$STASHED" = true ]; then git stash pop >/dev/null 2>&1 || true; echo "  已恢复你之前的本地改动。"; fi
  exit 0
fi
echo "  发现 $NEW_COMMITS 个新提交:"
git log --oneline --no-decorate -n 20 HEAD..origin/main

if [ "$DRY_RUN" = true ]; then
  echo ""
  echo "============================================================"
  echo "  [dry-run] 可更新 $NEW_COMMITS 个提交；未修改工作区。"
  echo "  去掉 --dry-run 即可执行升级。"
  echo "============================================================"
  exit 0
fi

# ================= [4/7] 依赖变化检测 =================
echo ""
echo "[4/7] 检查依赖声明变化..."
DEPS_CHANGED=false
if git diff --name-only HEAD..origin/main | grep -Eq '(^|/)package(-lock)?\.json$'; then
  DEPS_CHANGED=true
  echo "  package.json / package-lock.json 有变动，升级后将同步依赖。"
else
  echo "  依赖声明无变化，跳过依赖安装。"
fi

# ================= [5/7] 应用更新 =================
echo ""
echo "[5/7] 应用更新（仅快进合并）..."
if ! git merge --ff-only origin/main >/dev/null 2>&1; then
  if [ "$STASHED" = true ]; then git stash pop >/dev/null 2>&1 || true; echo "  已恢复你之前的本地改动。"; fi
  fail "无法快进合并：本地分支与远端已经分叉" "请手动处理后再运行本脚本，例如: git pull --rebase"
fi
NEW_SHA="$(git rev-parse HEAD)"
if NEW_TAG="$(git describe --tags --abbrev=0 2>/dev/null)"; then :; else NEW_TAG="${NEW_SHA:0:8}"; fi
echo "  版本: $OLD_TAG -> $NEW_TAG"

# ================= [6/7] 依赖同步 =================
echo ""
echo "[6/7] 依赖同步..."
if [ "$DEPS_CHANGED" = true ]; then
  if command -v npm >/dev/null 2>&1; then
    REGISTRY="$NPM_MIRROR"
    if curl -sI --max-time 6 "$NPM_MIRROR" >/dev/null 2>&1; then
      echo "  npm 镜像: $REGISTRY [可用]"
    else
      REGISTRY="$NPM_OFFICIAL"
      echo "  [回退] npm 镜像不可达，使用官方源: $REGISTRY"
    fi
    echo "  [安装] 同步新增/更新的依赖（npm ci）..."
    OK=false
    for attempt in 1 2 3; do
      if npm ci --registry "$REGISTRY" --no-audit --no-fund --ignore-scripts; then
        OK=true
        break
      fi
      echo "  安装失败（第 $attempt 次），5 秒后重试..."
      sleep 5
    done
    if [ "$OK" != true ]; then
      echo "  [回退] npm ci 失败，改用 npm install 自修复..."
      if npm install --registry "$REGISTRY" --no-audit --no-fund --ignore-scripts; then
        OK=true
      fi
    fi
    if [ "$OK" = true ]; then
      echo "  依赖同步完成"
    else
      echo "  [警告] 依赖同步失败，请运行 ./start.sh 自动重装。"
    fi
  else
    echo "  [警告] 未检测到 npm，依赖未同步；请运行 ./start.sh 完成安装。"
  fi
else
  echo "  依赖声明无变化，无需同步。"
fi

# ================= [7/7] 恢复本地改动 =================
echo ""
echo "[7/7] 恢复本地改动..."
if [ "$STASHED" = true ]; then
  if git stash pop >/dev/null 2>&1; then
    echo "  已恢复你之前的本地改动。"
  else
    echo "  [注意] 自动恢复本地改动失败（可能存在冲突）。"
    CONFLICTS="$(git diff --name-only --diff-filter=U | tr '\n' ' ')"
    if [ -n "$CONFLICTS" ]; then
      echo "    冲突文件: $CONFLICTS"
      echo "    处理方式: 编辑冲突文件（搜索 <<<<<<<）后执行 git add <文件>"
    fi
    echo "    改动仍保存在 git stash 中，可手动执行: git stash list / git stash pop"
    if [ -n "$BACKUP_DIR" ]; then echo "    补丁备份: $BACKUP_DIR/local-changes.patch"; fi
  fi
else
  echo "  无需恢复（升级前无已跟踪改动）。"
fi

echo ""
echo "============================================================"
echo "  更新完成"
echo "============================================================"
if [ -f "start.sh" ]; then
  echo "  运行 ./start.sh 即可启动项目。"
fi
exit 0
