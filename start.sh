#!/usr/bin/env bash
# ============================================================
#  Creative Cafe - 快速启动脚本（macOS + Linux 统一版）
#  [2026-12-16] 增补：
#    - --check 体检模式（只检测，不安装不启动）
#    - 依赖新鲜度校验（package-lock.json 比安装记录新则重装）
#    - npm 安装失败自动重试
#    - 后台启动改用 nohup，脚本退出不会带走 dev server
#  用法:
#    ./start.sh              正常启动
#    ./start.sh --check      只做环境/依赖/端口体检
# ============================================================
set -uo pipefail

cd "$(dirname "$0")"

# ================= 参数 =================
CHECK_ONLY=false
for arg in "$@"; do
  case "$arg" in
    --check) CHECK_ONLY=true ;;
    -h|--help)
      echo "用法: ./start.sh [--check]"
      echo "  --check  只做环境体检与依赖状态检查，不安装、不启动"
      exit 0
      ;;
  esac
done

# ================= 配置 =================
APP_NAME="Creative Cafe"
NODE_MIN_VERSION=22
PORTABLE_NODE_VERSION="v22.14.0"
VITE_PORT="${VITE_PORT:-5174}"
LAN_PORT=8787
NPM_MIRROR="https://registry.npmmirror.com"
NPM_OFFICIAL="https://registry.npmjs.org"
ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
NODE_MIRROR="https://npmmirror.com/mirrors/node/"
NODE_OFFICIAL="https://nodejs.org/dist/"
RUNTIME_DIR="$PWD/.runtime"
PORTABLE_NODE_DIR="$RUNTIME_DIR/node"

fail() {
  echo ""
  echo "  [失败] $1"
  if [ "${2:-}" != "" ]; then echo "  $2"; fi
  echo "  排查指引:"
  echo "    1. 检查网络连接（国内网络请确认可访问 npmmirror.com）"
  echo "    2. 依赖问题: 重新运行本脚本（会自动重装）"
  echo "    3. 端口问题: 见端口冲突检测"
  exit 1
}

echo "============================================================"
echo "  $APP_NAME - 快速启动脚本"
if [ "$CHECK_ONLY" = true ]; then echo "  模式: 仅体检（--check）"; fi
echo "============================================================"
echo ""

# ================= [1/7] 环境检测 =================
echo "[1/7] 环境检测..."
OS_NAME="$(uname -s)"
case "$OS_NAME" in
  Darwin) echo "  操作系统: macOS $(sw_vers -productVersion 2>/dev/null || echo 未知)" ;;
  Linux)
    echo "  操作系统: Linux"
    if [ -r /etc/os-release ]; then
      . /etc/os-release
      echo "  发行版: ${PRETTY_NAME:-未知}"
    fi
    for pm in apt dnf pacman; do
      if command -v "$pm" >/dev/null 2>&1; then
        echo "  包管理器: $pm [仅报告，安装走便携方案]"
      fi
    done
    ;;
  *) echo "  操作系统: $OS_NAME [未适配，尝试继续]" ;;
esac
echo "  处理器架构: $(uname -m)"

# 本项目全程使用项目目录内运行时（.runtime/node / .venv），系统 Node/Python 仅作信息展示、不会被调用
if command -v node >/dev/null 2>&1; then
  echo "  系统 Node.js: $(node --version) [仅报告，不启用；始终使用项目内 .runtime/node]"
else
  echo "  系统 Node.js: 未检测到 [仅报告，不启用；始终使用项目内 .runtime/node]"
fi
if [ -x "$PORTABLE_NODE_DIR/bin/node" ]; then
  echo "  便携 Node.js: $("$PORTABLE_NODE_DIR/bin/node" --version) (.runtime/node) [OK]"
else
  echo "  便携 Node.js: 缺失 (.runtime/node) [将自动下载 $PORTABLE_NODE_VERSION]"
fi
if command -v git >/dev/null 2>&1; then
  echo "  Git: $(git --version) [仅更新源码时使用，正常运行不需要]"
else
  echo "  Git: 未检测到 [仅更新源码时使用，正常运行不需要]"
fi
if [ -x ".venv/bin/python3" ]; then
  echo "  Python: $(.venv/bin/python3 --version 2>&1) (.venv) [项目内置]"
elif [ -x ".venv/bin/python" ]; then
  echo "  Python: $(.venv/bin/python --version 2>&1) (.venv) [项目内置]"
else
  echo "  Python: 未检测到 (.venv) [可选，仅 ModelScope 模型下载加速使用]"
fi
DF_AVAIL="$(df -h . 2>/dev/null | awk 'NR==2 {print $4}')"
echo "  磁盘可用: ${DF_AVAIL:-未知}"
if [ -w "." ]; then echo "  项目目录可写: [OK]"; else echo "  项目目录可写: [失败] 请检查权限"; fi

# ================= [2/7] 运行时准备 =================
echo ""
echo "[2/7] 运行时准备..."
if [ ! -x "$PORTABLE_NODE_DIR/bin/node" ]; then
  if [ "$CHECK_ONLY" = true ]; then
    fail "缺少项目内便携 Node 运行时（--check 不下载）" "去掉 --check 正常启动一次，脚本会自动下载到 .runtime/node"
  fi
  case "$OS_NAME" in
    Darwin)
      case "$(uname -m)" in
        arm64)  NODE_TARGET="darwin-arm64" ;;
        x86_64) NODE_TARGET="darwin-x64" ;;
        *) fail "不支持的 macOS 架构: $(uname -m)" ;;
      esac ;;
    Linux)
      case "$(uname -m)" in
        x86_64)  NODE_TARGET="linux-x64" ;;
        aarch64) NODE_TARGET="linux-arm64" ;;
        *) fail "不支持的 Linux 架构: $(uname -m)" ;;
      esac ;;
    *) fail "未适配的操作系统: $OS_NAME" ;;
  esac
  NODE_PKG="node-${PORTABLE_NODE_VERSION}-${NODE_TARGET}.tar.xz"
  echo "  [自动安装] 从镜像下载 Node.js ${PORTABLE_NODE_VERSION} 便携版（${NODE_TARGET}）..."
  mkdir -p "$RUNTIME_DIR"
  DL_OK=false
  for URL in "$NODE_MIRROR$PORTABLE_NODE_VERSION/$NODE_PKG" "$NODE_OFFICIAL$PORTABLE_NODE_VERSION/$NODE_PKG"; do
    for attempt in 1 2 3; do
      echo "  下载源: $URL（第 $attempt 次）"
      if curl -fL --retry 2 --retry-delay 2 --max-time 300 -o "$RUNTIME_DIR/$NODE_PKG" "$URL" >/dev/null 2>&1; then
        DL_OK=true
        break
      fi
      sleep 3
    done
    [ "$DL_OK" = true ] && break
    echo "  [镜像不可达] 切换下一个下载源..."
  done
  if [ "$DL_OK" != true ]; then
    rm -f "$RUNTIME_DIR/$NODE_PKG"
    fail "Node.js 便携版自动下载失败" "手动下载解压到 $PORTABLE_NODE_DIR ：国内 $NODE_MIRROR$PORTABLE_NODE_VERSION/$NODE_PKG"
  fi
  echo "  [解压] 解压到 .runtime/node ..."
  mkdir -p "$PORTABLE_NODE_DIR"
  if ! tar -xJf "$RUNTIME_DIR/$NODE_PKG" -C "$PORTABLE_NODE_DIR" --strip-components 1; then
    rm -f "$RUNTIME_DIR/$NODE_PKG"
    fail "解压失败，请检查 .runtime 目录空间与权限"
  fi
  rm -f "$RUNTIME_DIR/$NODE_PKG"
  [ -x "$PORTABLE_NODE_DIR/bin/node" ] || fail "解压未完成，未找到 .runtime/node/bin/node"
fi
# 始终把项目内便携 Node 放到 PATH 最前，忽略系统 Node/npm
export PATH="$PORTABLE_NODE_DIR/bin:$PATH"
echo "  [便携运行时] 已启用 $PORTABLE_NODE_DIR （$(node --version) / npm $(npm --version)）"

# ================= [3/7] 镜像可用性验证 =================
echo ""
echo "[3/7] 镜像可用性验证..."
NPM_REGISTRY="$NPM_MIRROR"
if curl -sI --max-time 6 "$NPM_MIRROR" >/dev/null 2>&1; then
  echo "  npm 镜像: $NPM_REGISTRY [可用]"
else
  echo "  [回退] npm 镜像不可达，切换官方源..."
  NPM_REGISTRY="$NPM_OFFICIAL"
  echo "  npm 源: $NPM_REGISTRY [官方]"
fi
if curl -sI --max-time 6 "$ELECTRON_MIRROR" >/dev/null 2>&1; then
  echo "  Electron 镜像: $ELECTRON_MIRROR [可用]"
  export ELECTRON_MIRROR
else
  echo "  [回退] Electron 镜像不可达，将尝试官方 GitHub 下载"
  unset ELECTRON_MIRROR 2>/dev/null || true
fi

# ================= [4/7] 依赖检查与安装 =================
echo ""
echo "[4/7] 依赖检查与安装..."
NEED_INSTALL=false
REASON=""
if [ ! -f "node_modules/.package-lock.json" ]; then
  NEED_INSTALL=true; REASON="node_modules 未初始化"
elif [ ! -f "node_modules/vite/package.json" ]; then
  NEED_INSTALL=true; REASON="核心依赖 vite 缺失"
elif [ -f "package-lock.json" ] && [ "package-lock.json" -nt "node_modules/.package-lock.json" ]; then
  NEED_INSTALL=true; REASON="package-lock.json 已更新（升级或改依赖）"
fi

if [ "$NEED_INSTALL" = true ]; then
  echo "  依赖状态: 需要安装（$REASON）"
else
  echo "  依赖状态: 已就绪（与 package-lock.json 一致）"
fi

if [ "$CHECK_ONLY" = true ]; then
  case "$OS_NAME" in
    Darwin) ELE_BIN="node_modules/electron/dist/Electron.app/Contents/MacOS/Electron" ;;
    *)      ELE_BIN="node_modules/electron/dist/electron" ;;
  esac
  if [ -x "$ELE_BIN" ]; then echo "  Electron 二进制: [OK]"; else echo "  Electron 二进制: [缺失] 启动时会自动安装"; fi
  if [ -f "node_modules/better-sqlite3/build/Release/better_sqlite3.node" ]; then
    echo "  better-sqlite3 原生模块: [OK]"
  else
    echo "  better-sqlite3 原生模块: [缺失] 启动时会预编译/编译"
  fi
else
  if [ "$NEED_INSTALL" = true ]; then
    echo "  [安装] npm ci 首次安装依赖（纯 JS 包，原生模块稍后单独处理）..."
    INSTALL_OK=false
    for attempt in 1 2 3; do
      if npm ci --registry "$NPM_REGISTRY" --no-audit --no-fund --ignore-scripts; then
        INSTALL_OK=true
        break
      fi
      echo "  安装失败（第 $attempt 次），5 秒后重试..."
      sleep 5
    done
    if [ "$INSTALL_OK" != true ]; then
      echo "  [回退] npm ci 失败，自动改用 npm install 自修复..."
      npm install --registry "$NPM_REGISTRY" --no-audit --no-fund --ignore-scripts || \
        fail "依赖安装失败" "可手动删除 node_modules 后重试，或设置镜像: npm config set registry $NPM_MIRROR"
    fi
    echo "  依赖安装完成"
  fi

  case "$OS_NAME" in
    Darwin) ELE_BIN="node_modules/electron/dist/Electron.app/Contents/MacOS/Electron" ;;
    *)      ELE_BIN="node_modules/electron/dist/electron" ;;
  esac
  if [ -x "$ELE_BIN" ]; then
    echo "  Electron 二进制: [OK]"
  else
    echo "  [安装] Electron 二进制缺失，带镜像重装..."
    rm -rf node_modules/electron
    npm install electron --save-dev --registry "$NPM_REGISTRY" --no-audit --no-fund
    if [ -x "$ELE_BIN" ]; then
      echo "  Electron 二进制: [OK]"
    else
      echo "  [警告] Electron 二进制安装失败，应用窗口可能无法打开。"
    fi
  fi

  if [ -f "node_modules/better-sqlite3/build/Release/better_sqlite3.node" ]; then
    echo "  better-sqlite3 原生模块: [OK]"
  else
    ELE_TARGET="$(node -p "require('electron/package.json').version" 2>/dev/null || echo "")"
    echo "  [预编译] 下载 Electron $ELE_TARGET 预编译二进制（prebuild-install）..."
    (cd node_modules/better-sqlite3 && npx --no-install prebuild-install --runtime electron --target "$ELE_TARGET") >/dev/null 2>&1
    if [ -f "node_modules/better-sqlite3/build/Release/better_sqlite3.node" ]; then
      echo "  better-sqlite3 原生模块: [OK]"
    else
      echo "  [编译] 预编译下载失败，执行 electron-rebuild（需要 Xcode CLT 或 VS C++ 工具链）..."
      npm run rebuild:native
      if [ -f "node_modules/better-sqlite3/build/Release/better_sqlite3.node" ]; then
        echo "  better-sqlite3 原生模块: [OK]"
      else
        echo "  [警告] 原生模块不可用，向量数据库功能受限。"
        echo "         macOS: xcode-select --install 后重跑本脚本"
        echo "         Linux: 安装 build-essential + python3 后重跑本脚本"
      fi
    fi
  fi
fi

# ================= [5/7] 目录初始化 =================
echo ""
echo "[5/7] 目录初始化（数据区 appData + 便携运行时）..."
for d in appData appData/data appData/database appData/models appData/logs tmp .runtime; do
  if [ ! -d "$d" ]; then
    mkdir -p "$d"
    echo "  创建 $d"
  fi
done
echo "  目录初始化完成（已存在目录自动跳过）"

# ================= [6/7] 端口冲突检测 =================
echo ""
echo "[6/7] 端口冲突检测..."
port_pid() {
  if command -v lsof >/dev/null 2>&1; then
    lsof -ti TCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1
  elif command -v ss >/dev/null 2>&1; then
    ss -tlnp 2>/dev/null | grep ":$1 " | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2
  fi
  return 0
}
PORT_BUSY=false
PID_VITE="$(port_pid "$VITE_PORT" || true)"
PID_LAN="$(port_pid "$LAN_PORT" || true)"
if [ -n "${PID_VITE:-}" ]; then PORT_BUSY=true; fi
if [ -n "${PID_LAN:-}" ]; then PORT_BUSY=true; fi
if [ "$PORT_BUSY" = true ]; then
  echo "  [冲突] 端口被占用:"
  if [ -n "${PID_VITE:-}" ]; then echo "    端口 $VITE_PORT（vite 开发服务器）被 PID $PID_VITE 占用"; fi
  if [ -n "${PID_LAN:-}" ]; then echo "    端口 $LAN_PORT（LAN API）被 PID $PID_LAN 占用"; fi
  echo ""
  echo "  处置指引（二选一）:"
  echo "    1. 结束占用进程: kill -9 对应PID"
  echo "    2. 换端口启动: 修改 vite.config.ts 的 server.port 后重试"
  if [ "$CHECK_ONLY" = true ]; then
    echo ""
    echo "[体检未通过] 存在阻塞项，请按上方提示处理后重试"
    exit 1
  fi
  fail "端口冲突导致无法启动"
fi
echo "  端口 $VITE_PORT / $LAN_PORT 均可用 [OK]"

if [ "$CHECK_ONLY" = true ]; then
  echo ""
  echo "============================================================"
  echo "  [体检通过] 环境与服务依赖均满足启动条件"
  echo "  （未安装依赖、未启动应用；去掉 --check 即可正常启动）"
  echo "============================================================"
  exit 0
fi

# ================= [7/7] 启动与成功验证 =================
echo ""
echo "[7/7] 启动 $APP_NAME ..."
echo "============================================================"
# nohup：脚本退出后 dev server 不被 SIGHUP 带走
nohup npm run dev > appData/logs/dev-start.log 2>&1 &
DEV_PID=$!
disown "$DEV_PID" 2>/dev/null || true

ok=false
for _ in $(seq 1 30); do
  sleep 2
  if curl -s -o /dev/null --max-time 2 "http://localhost:$VITE_PORT/"; then
    ok=true
    break
  fi
  kill -0 "$DEV_PID" 2>/dev/null || break
done

if [ "$ok" = true ]; then
  echo "============================================================"
  echo "  [成功] $APP_NAME 已启动"
  echo "  开发服务器: http://localhost:$VITE_PORT"
  echo "  LAN API:    http://localhost:$LAN_PORT"
  echo "  Electron 窗口即将自动打开（后台 PID $DEV_PID，日志 appData/logs/dev-start.log）"
  echo "============================================================"
  exit 0
else
  fail "60 秒内开发服务器未监听端口 $VITE_PORT" "可手动执行 npm run dev 查看完整输出，日志见 appData/logs/dev-start.log"
fi
