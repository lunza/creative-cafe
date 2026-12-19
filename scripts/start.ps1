# ============================================================
#  Creative Cafe - 一键启动脚本（Windows / PowerShell 主体）
#  [2026-12-16] 由 start.bat 重写而来：
#    - 规避 .bat 在 UTF-8 代码页下中文被拆断的问题
#    - 新增 --Check 体检模式（只检测，不安装不启动）
#    - 依赖新鲜度校验（package-lock.json 比安装记录新则重装）
#    - 安装/下载失败自动重试，明确错误提示
#  用法:
#    start.bat                正常启动
#    start.bat --check        只做环境/依赖/端口体检
#    start.bat --no-pause     结束时不等待（无人值守）
# ============================================================

param(
    [switch]$Check,
    [switch]$NoPause,
    [switch]$Help
)

# 说明：不能用 Stop。npm/git 会把普通提示（如 LF/CRLF warning）写到 stderr，
# 在 Stop 下会被 PowerShell 5.1 当成终止错误，导致重试逻辑根本走不到。
# 所有外部命令一律用 $LASTEXITCODE 判断成败，关键失败点显式 Exit-Fail。
$ErrorActionPreference = 'Continue'

# 控制台统一 UTF-8，避免中文在不同代码页下乱码
try {
    & chcp.com 65001 | Out-Null
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
} catch { }

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
Set-Location $ProjectRoot

# ================= 配置 =================
$AppName            = 'Creative Cafe'
$NodeMinVersion     = 22
$PortableNodeVer    = 'v22.14.0'
$VitePort           = 5174
$LanPort            = 8787
$NpmMirror          = 'https://registry.npmmirror.com'
$NpmOfficial        = 'https://registry.npmjs.org'
$ElectronMirror     = 'https://npmmirror.com/mirrors/electron/'
$NodeMirror         = 'https://npmmirror.com/mirrors/node/'
$NodeOfficial       = 'https://nodejs.org/dist/'
$RuntimeDir         = Join-Path $ProjectRoot '.runtime'
$PortableNodeDir    = Join-Path $RuntimeDir 'node'
$ElectronBin        = Join-Path $ProjectRoot 'node_modules\electron\dist\electron.exe'
$BsqlBin            = Join-Path $ProjectRoot 'node_modules\better-sqlite3\build\Release\better_sqlite3.node'
$NativePrebuild     = Join-Path $ProjectRoot 'scripts\native-prebuilds\better-sqlite3-v11.10.0-electron-v130-win32-x64.tar.gz'

if ($Help) {
    Write-Host '用法:'
    Write-Host '  start.bat            启动应用（自动装依赖 / 便携 Node / 端口检测）'
    Write-Host '  start.bat --check    只做环境体检与依赖状态检查，不安装、不启动'
    Write-Host '  start.bat --no-pause 结束时不等待按键（适合脚本/CI 调用）'
    exit 0
}

function Exit-Fail {
    param([string]$Message, [string[]]$Hints = @())
    Write-Host ''
    Write-Host "  [失败] $Message" -ForegroundColor Red
    if ($Hints.Count -gt 0) {
        Write-Host '  排查指引:'
        foreach ($h in $Hints) { Write-Host "    - $h" }
    }
    if (-not $NoPause) { Read-Host '按回车键退出...' | Out-Null }
    exit 1
}

function Get-NodeMajor {
    param([string]$Version)
    $v = $Version.TrimStart('v')
    $major = ($v -split '\.')[0]
    return [int]($major -replace '[^0-9].*$', '0')
}

Write-Host '============================================================'
Write-Host "  $AppName - 一键启动脚本"
if ($Check) { Write-Host '  模式: 仅体检（--check）' }
Write-Host '============================================================'
Write-Host ''

# ================= [1/7] 环境检测 =================
Write-Host '[1/7] 环境检测...'
$os = Get-CimInstance Win32_OperatingSystem
$arch = $env:PROCESSOR_ARCHITECTURE
Write-Host "  操作系统: $($os.Caption) $($os.Version)"
Write-Host "  处理器架构: $arch"

# 本项目全程使用项目目录内运行时（.runtime\node / .venv），系统 Node/Python 仅作信息展示、不会被调用
$systemNodeVersion = '未检测到'
if (Get-Command node -ErrorAction SilentlyContinue) {
    $systemNodeVersion = (& node --version) 2>$null
}
Write-Host "  系统 Node.js: $systemNodeVersion  [仅报告，不启用；始终使用项目内 .runtime\node]"

$portableNodeExe = Join-Path $PortableNodeDir 'node.exe'
if (Test-Path $portableNodeExe) {
    $portableNodeVersion = (& $portableNodeExe --version) 2>$null
    Write-Host "  便携 Node.js: $portableNodeVersion (.runtime\node) [OK]"
} else {
    Write-Host "  便携 Node.js: 缺失 (.runtime\node) [将自动下载 $PortableNodeVer]"
}

$gitVersion = '未检测到'
if (Get-Command git -ErrorAction SilentlyContinue) {
    $gitVersion = (& git --version) 2>$null
}
Write-Host "  Git: $gitVersion  [仅更新源码时使用，正常运行不需要]"

$venvPython = Join-Path $ProjectRoot '.venv\python.exe'
if (Test-Path $venvPython) {
    $pythonVersion = ((& $venvPython --version 2>&1) | Out-String).Trim()
    Write-Host "  Python: $pythonVersion (.venv) [项目内置]"
} else {
    Write-Host '  Python: 未检测到 (.venv) [可选，仅 ModelScope 模型下载加速使用]'
}

try {
    $freeGb = [math]::Round((Get-PSDrive (Get-Item $ProjectRoot).PSDrive.Name).Free / 1GB, 1)
    Write-Host "  磁盘可用: $freeGb GB"
} catch {
    Write-Host '  磁盘可用: 未知'
}

$writeOk = $false
try {
    $probe = Join-Path $ProjectRoot '.write-test.tmp'
    [System.IO.File]::WriteAllText($probe, 'ok')
    $writeOk = Test-Path $probe
    Remove-Item $probe -Force -ErrorAction SilentlyContinue
} catch { }
Write-Host ("  项目目录可写: " + $(if ($writeOk) { '[OK]' } else { '[失败] 请检查权限' }))

# ================= [2/7] 运行时准备 =================
Write-Host ''
Write-Host '[2/7] 运行时准备...'
if (-not (Test-Path $portableNodeExe)) {
    if ($Check) {
        Exit-Fail '缺少项目内便携 Node 运行时（--check 不下载）' @(
            '去掉 --check 正常启动一次，脚本会自动下载到 .runtime\node',
            "或手动下载并解压到 .runtime\node: $NodeMirror$PortableNodeVer"
        )
    }
    $zipName = "node-$($PortableNodeVer.TrimStart('v'))-win-x64.zip"
    $extractDirName = "node-$($PortableNodeVer.TrimStart('v'))-win-x64"
    $zipPath = Join-Path $RuntimeDir $zipName
    New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null

    $urls = @(
        "$NodeMirror$PortableNodeVer/$zipName",
        "$NodeOfficial$PortableNodeVer/$zipName"
    )
    $downloaded = $false
    foreach ($url in $urls) {
        for ($attempt = 1; $attempt -le 3; $attempt++) {
            try {
                Write-Host "  [下载] $url （第 $attempt 次）"
                $ProgressPreference = 'SilentlyContinue'
                Invoke-WebRequest -Uri $url -OutFile $zipPath -TimeoutSec 300
                $downloaded = $true
                break
            } catch {
                Write-Host "  下载失败: $($_.Exception.Message)"
                Start-Sleep -Seconds 3
            }
        }
        if ($downloaded) { break }
        Write-Host '  [镜像不可达] 切换到下一个下载源...'
    }

    if (-not $downloaded) {
        Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
        Exit-Fail 'Node.js 便携版自动下载失败' @(
            "浏览器打开国内镜像手动下载并解压到 .runtime\node: $NodeMirror$PortableNodeVer/$zipName",
            '完成后重新运行本脚本即可'
        )
    }

    Write-Host '  [解压] 解压到 .runtime\node ...'
    Expand-Archive -Path $zipPath -DestinationPath $RuntimeDir -Force
    if (-not (Test-Path (Join-Path $RuntimeDir $extractDirName))) {
        Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
        Exit-Fail '解压未完成，请检查 .runtime 目录空间与权限（需要约 100MB）'
    }
    if (Test-Path $PortableNodeDir) { Remove-Item $PortableNodeDir -Recurse -Force }
    Move-Item (Join-Path $RuntimeDir $extractDirName) $PortableNodeDir
    Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
}

# 始终把项目内便携 Node 放到 PATH 最前，忽略系统 Node/npm
$env:Path = "$PortableNodeDir;$env:Path"
$PortableNpm = Join-Path $PortableNodeDir 'npm.cmd'
$nodeVersion = (& $portableNodeExe --version) 2>$null
$npmVersion = (& $PortableNpm --version) 2>$null
Write-Host "  [便携运行时] 已启用 .runtime\node（Node $nodeVersion / npm $npmVersion）"

# ================= [3/7] 镜像可用性验证 =================
Write-Host ''
Write-Host '[3/7] 镜像可用性验证...'
$npmRegistry = $NpmMirror

function Test-Url {
    param([string]$Url)
    try {
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -Uri $Url -Method Head -TimeoutSec 6 -UseBasicParsing | Out-Null
        return $true
    } catch {
        return $false
    }
}

if (Test-Url $NpmMirror) {
    Write-Host "  npm 镜像: $npmRegistry  [可用]"
} else {
    Write-Host '  [回退] npm 镜像不可达，切换到官方源...'
    $npmRegistry = $NpmOfficial
    Write-Host "  npm 源: $npmRegistry  [官方]"
}

if (Test-Url $ElectronMirror) {
    Write-Host "  Electron 镜像: $ElectronMirror  [可用]"
    $env:ELECTRON_MIRROR = $ElectronMirror
} else {
    Write-Host '  [回退] Electron 镜像不可达，Electron 二进制将尝试官方 GitHub 下载'
    Remove-Item Env:ELECTRON_MIRROR -ErrorAction SilentlyContinue
}

# ================= [4/7] 依赖检查与安装 =================
Write-Host ''
Write-Host '[4/7] 依赖检查与安装...'

$needInstall = $false
$reason = ''
$installedLock = Join-Path $ProjectRoot 'node_modules\.package-lock.json'
$projectLock = Join-Path $ProjectRoot 'package-lock.json'
$vitePkg = Join-Path $ProjectRoot 'node_modules\vite\package.json'

if (-not (Test-Path $installedLock)) {
    $needInstall = $true
    $reason = 'node_modules 未初始化'
} elseif (-not (Test-Path $vitePkg)) {
    $needInstall = $true
    $reason = '核心依赖 vite 缺失'
} elseif ((Test-Path $projectLock) -and ((Get-Item $projectLock).LastWriteTimeUtc -gt (Get-Item $installedLock).LastWriteTimeUtc)) {
    $needInstall = $true
    $reason = 'package-lock.json 已更新（升级或改依赖）'
}

if ($needInstall) {
    Write-Host "  依赖状态: 需要安装（$reason）"
} else {
    Write-Host '  依赖状态: 已就绪（与 package-lock.json 一致）'
}

if ($Check) {
    $eleState = if (Test-Path $ElectronBin) { '[OK]' } else { '[缺失] 启动时会自动安装' }
    $bsqlState = if (Test-Path $BsqlBin) { '[OK]' } else { '[缺失] 启动时会预编译/编译' }
    Write-Host "  Electron 二进制: $eleState"
    Write-Host "  better-sqlite3 原生模块: $bsqlState"
} else {
    if ($needInstall) {
        Write-Host '  [安装] 执行 npm ci（纯 JS 包，原生模块稍后单独处理）...'
        $installOk = $false
        for ($attempt = 1; $attempt -le 3; $attempt++) {
            & $PortableNpm ci --registry $npmRegistry --no-audit --no-fund --ignore-scripts
            if ($LASTEXITCODE -eq 0) { $installOk = $true; break }
            Write-Host "  安装失败（第 $attempt 次），5 秒后重试..."
            Start-Sleep -Seconds 5
        }
        if (-not $installOk) {
            Write-Host '  [回退] npm ci 连续失败，自动改用 npm install 自修复...'
            & $PortableNpm install --registry $npmRegistry --no-audit --no-fund --ignore-scripts
            if ($LASTEXITCODE -eq 0) { $installOk = $true }
        }
        if (-not $installOk) {
            Exit-Fail '依赖安装失败，已重试 3 次' @(
                "检查网络，或手动执行: `"$PortableNpm`" config set registry $NpmMirror",
                '删除 node_modules 目录后重新运行本脚本',
                '确认 node_modules 是否随绿色包完整解压'
            )
        }
        Write-Host '  依赖安装完成'
    }

    if (Test-Path $ElectronBin) {
        Write-Host '  Electron 二进制: [OK]'
    } else {
        Write-Host '  [安装] Electron 二进制缺失，带镜像重装...'
        if (Test-Path (Join-Path $ProjectRoot 'node_modules\electron')) {
            Remove-Item (Join-Path $ProjectRoot 'node_modules\electron') -Recurse -Force
        }
        & $PortableNpm install electron --save-dev --registry $npmRegistry --no-audit --no-fund
        if (Test-Path $ElectronBin) {
            Write-Host '  Electron 二进制: [OK]'
        } else {
            Write-Host '  [警告] Electron 二进制安装失败，应用窗口可能无法打开。' -ForegroundColor Yellow
            Write-Host '         排查: 检查网络后执行 npm install electron'
        }
    }

    if (Test-Path $BsqlBin) {
        Write-Host '  better-sqlite3 原生模块: [OK]'
    } else {
        Write-Host '  [预编译] 部署仓库内置预编译二进制（无需 VS / 无需管理员）...'
        if (Test-Path $NativePrebuild) {
            & tar -xzf $NativePrebuild -C (Join-Path $ProjectRoot 'node_modules\better-sqlite3') 2>$null
        }
        if (Test-Path $BsqlBin) {
            Write-Host '  better-sqlite3 原生模块: [OK]'
        } else {
            Write-Host '  [编译] 预编译包不适用（依赖版本可能已变更），执行 electron-rebuild...'
            & $PortableNpm run rebuild:native
            if (Test-Path $BsqlBin) {
                Write-Host '  better-sqlite3 原生模块: [OK]'
            } else {
                Write-Host '  [警告] 原生模块不可用，向量数据库功能受限。' -ForegroundColor Yellow
                Write-Host '         安装 Visual Studio Build Tools 的 C++ 工作负载后重跑，或执行 npm run rebuild:native'
            }
        }
    }
}

# ================= [5/7] 目录初始化 =================
Write-Host ''
Write-Host '[5/7] 目录初始化（数据区 appData + 便携运行时）...'
$dirs = @('appData', 'appData\data', 'appData\database', 'appData\models', 'appData\logs', 'tmp', '.runtime')
foreach ($d in $dirs) {
    $full = Join-Path $ProjectRoot $d
    if (-not (Test-Path $full)) {
        New-Item -ItemType Directory -Force -Path $full | Out-Null
        Write-Host "  创建 $d"
    }
}
Write-Host '  目录初始化完成（已存在目录自动跳过）'

# ================= [6/7] 端口冲突检测 =================
Write-Host ''
Write-Host '[6/7] 端口冲突检测...'
$portBusy = $false
$vitePid = $null
$lanPid = $null
try {
    $viteConn = Get-NetTCPConnection -State Listen -LocalPort $VitePort -ErrorAction SilentlyContinue
    if ($viteConn) { $vitePid = ($viteConn | Select-Object -First 1).OwningProcess; $portBusy = $true }
    $lanConn = Get-NetTCPConnection -State Listen -LocalPort $LanPort -ErrorAction SilentlyContinue
    if ($lanConn) { $lanPid = ($lanConn | Select-Object -First 1).OwningProcess; $portBusy = $true }
} catch { }

if ($portBusy) {
    Write-Host '  [冲突] 端口被占用:' -ForegroundColor Yellow
    if ($vitePid) { Write-Host "    端口 $VitePort（vite 开发服务器）被 PID $vitePid 占用" }
    if ($lanPid) { Write-Host "    端口 $LanPort（LAN API）被 PID $lanPid 占用" }
    Write-Host ''
    Write-Host '  处置指引（二选一）:'
    Write-Host '    1. 结束占用进程: taskkill /F /PID 对应PID'
    Write-Host '    2. 换端口启动: 修改 vite.config.ts 的 server.port 后重试'
    if ($Check) {
        Write-Host ''
        Write-Host '[体检未通过] 存在阻塞项，请按上方提示处理后重试' -ForegroundColor Red
        exit 1
    }
    Exit-Fail '端口冲突导致无法启动'
}
Write-Host "  端口 $VitePort / $LanPort 均可用 [OK]"

# ================= [7/7] 启动与成功验证 =================
if ($Check) {
    Write-Host ''
    Write-Host '============================================================'
    Write-Host '  [体检通过] 环境与服务依赖均满足启动条件'
    Write-Host '  （未安装依赖、未启动应用；去掉 --check 即可正常启动）'
    Write-Host '============================================================'
    exit 0
}

Write-Host ''
Write-Host "[7/7] 启动 $AppName ..."
Write-Host '============================================================'
Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', 'npm run dev' -WindowStyle Minimized | Out-Null

$started = $false
for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 2
    try {
        $conn = Get-NetTCPConnection -State Listen -LocalPort $VitePort -ErrorAction SilentlyContinue
        if ($conn) { $started = $true; break }
    } catch { }
    if ($i -eq 29) { break }
}

if ($started) {
    Write-Host '============================================================'
    Write-Host "  [成功] $AppName 已启动" -ForegroundColor Green
    Write-Host "  开发服务器: http://localhost:$VitePort"
    Write-Host "  LAN API:    http://localhost:$LanPort"
    Write-Host '  Electron 窗口即将自动打开'
    Write-Host '============================================================'
    exit 0
}

Exit-Fail "60 秒内开发服务器未监听端口 $VitePort" @(
    '查看弹出的 Creative-Cafe-Dev 窗口中的报错信息',
    '依赖问题: 重新运行本脚本（会自动重装）',
    '端口问题: 见上一步端口冲突检测'
)
