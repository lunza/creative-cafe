# ============================================================
#  Creative Cafe - 一键升级脚本（Windows / PowerShell 主体）
#  [2026-12-16] 重写：
#    - 从 GitHub 拉取 main，仅允许快进合并（不产生本地合并提交）
#    - 升级前把本地改动同时备份为 patch 文件与 git stash 双保险
#    - 升级后检测依赖声明是否变化并自动同步依赖
#    - --DryRun 只检查是否有更新，不改动工作区
#  用法:
#    scripts\update.bat              正常升级
#    scripts\update.bat --dry-run    只检查更新，不修改工作区
#    scripts\update.bat --no-pause   结束时不等待（无人值守）
# ============================================================

param(
    [switch]$DryRun,
    [switch]$NoPause,
    [switch]$Help
)

# 说明：不能用 Stop。git 会把 LF/CRLF 等提示写到 stderr，
# 在 Stop 下会被 PowerShell 5.1 当成终止错误而中断脚本。
# 所有外部命令一律用 $LASTEXITCODE 判断成败，关键失败点显式 Exit-Fail。
$ErrorActionPreference = 'Continue'

try {
    & chcp.com 65001 | Out-Null
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
    $OutputEncoding = [System.Text.UTF8Encoding]::new()
} catch { }

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
Set-Location $ProjectRoot

$RepoUrl = 'https://github.com/lunza/creative-cafe.git'
$NpmMirror = 'https://registry.npmmirror.com'
$NpmOfficial = 'https://registry.npmjs.org'

if ($Help) {
    Write-Host '用法:'
    Write-Host '  scripts\update.bat             从 GitHub 拉取最新 main 并同步依赖'
    Write-Host '  scripts\update.bat --dry-run   只检查是否有更新，不改动工作区'
    Write-Host '  scripts\update.bat --no-pause  结束时不等待按键'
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

function Invoke-Git {
    param([string[]]$GitArgs)
    $out = & git @GitArgs 2>&1
    return @{ Code = $LASTEXITCODE; Output = ($out | Out-String).Trim() }
}

Write-Host '============================================================'
Write-Host '  Creative Cafe - 一键升级（从 GitHub 拉取最新源码）'
if ($DryRun) { Write-Host '  模式: 仅检查（--dry-run）' }
Write-Host '============================================================'
Write-Host ''

# ================= [1/7] 环境检查 =================
Write-Host '[1/7] 环境检查...'
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Exit-Fail '未检测到 Git' @(
        '安装地址: https://git-scm.com/download/win',
        "或下载 ZIP: $RepoUrl/archive/refs/heads/main.zip"
    )
}
if (-not (Test-Path (Join-Path $ProjectRoot '.git'))) {
    Exit-Fail '当前目录不是 Git 仓库（缺少 .git 目录）' @(
        'ZIP 解压得到的项目无法自动升级，请改用: git clone ' + $RepoUrl
    )
}
Write-Host "  Git: $((Invoke-Git @('--version')).Output)"

$branch = (Invoke-Git @('rev-parse', '--abbrev-ref', 'HEAD')).Output
if ($branch -ne 'main') {
    Exit-Fail "当前分支为 $branch，本脚本只更新 main 分支" @('请先执行: git checkout main')
}
Write-Host "  当前分支: $branch"

$oldSha = (Invoke-Git @('rev-parse', 'HEAD')).Output
$oldTagResult = Invoke-Git @('describe', '--tags', '--abbrev=0')
$oldTag = if ($oldTagResult.Code -eq 0 -and $oldTagResult.Output) { $oldTagResult.Output } else { $oldSha.Substring(0, [Math]::Min(8, $oldSha.Length)) }
Write-Host "  当前版本: $oldTag"

# ================= [2/7] 本地改动备份 =================
Write-Host ''
Write-Host '[2/7] 本地改动检查与备份...'
$status = (Invoke-Git @('status', '--porcelain')).Output
$trackedDirty = @()
$untracked = @()
if ($status) {
    foreach ($line in ($status -split "`r?`n")) {
        if (-not $line.Trim()) { continue }
        if ($line.StartsWith('??')) { $untracked += $line.Substring(3) } else { $trackedDirty += $line }
    }
}

$backupDir = $null
$stashed = $false

if ($trackedDirty.Count -gt 0) {
    Write-Host "  检测到 $($trackedDirty.Count) 个已跟踪文件有未提交改动:"
    $trackedDirty | ForEach-Object { Write-Host "    $_" }

    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $backupDir = Join-Path $ProjectRoot ".backups\update-$stamp"
    New-Item -ItemType Directory -Force -Path $backupDir | Out-Null

    # 备份 1：完整 diff 补丁（即使 stash 丢失也能还原）
    & git diff HEAD > (Join-Path $backupDir 'local-changes.patch') 2>$null
    # 备份 2：改动文件清单
    $trackedDirty | Set-Content (Join-Path $backupDir 'changed-files.txt') -Encoding UTF8
    # 备份 3：未跟踪文件清单（内容不复制，仅记录，避免把大文件/隐私数据拷进仓库）
    if ($untracked.Count -gt 0) {
        $untracked | Set-Content (Join-Path $backupDir 'untracked-files.txt') -Encoding UTF8
    }
    Write-Host "  已备份本地改动到: $backupDir"

    if ($DryRun) {
        Write-Host '  [dry-run] 仅备份与检查，不执行 stash / 合并。'
    } else {
        & git stash push -m "update.ps1 auto-stash $stamp" 2>$null | Out-Null
        if ($LASTEXITCODE -ne 0) {
            Exit-Fail '暂存本地改动失败' @('请先手动提交或清理改动后重试', "补丁已备份在: $backupDir")
        }
        $stashed = $true
        Write-Host '  本地改动已暂存（git stash），升级后自动恢复。'
    }
} else {
    Write-Host '  已跟踪文件无改动，可直接更新。'
}
if ($untracked.Count -gt 0) {
    Write-Host "  [提示] 有 $($untracked.Count) 个未跟踪文件，将原样保留（不暂存、不删除）。"
}

# ================= [3/7] 拉取远端 =================
Write-Host ''
Write-Host '[3/7] 从 GitHub 拉取最新代码...'
& git fetch --tags --prune origin main 2>$null
if ($LASTEXITCODE -ne 0) {
    if ($stashed) { & git stash pop 2>$null | Out-Null; Write-Host '  已恢复你之前的本地改动。' }
    Exit-Fail '无法连接 GitHub' @(
        '检查网络或代理是否正常后重试',
        '如有本地代理（如 Clash），可执行: git config --global http.proxy http://127.0.0.1:7897',
        '然后重新运行本脚本'
    )
}

$countResult = Invoke-Git @('rev-list', '--count', 'HEAD..origin/main')
$newCommits = [int]($countResult.Output)
if ($newCommits -eq 0) {
    Write-Host '  已是最新版本，无需更新。'
    if ($stashed) { & git stash pop 2>$null | Out-Null; Write-Host '  已恢复你之前的本地改动。' }
    if (-not $NoPause) { Read-Host '按回车键退出...' | Out-Null }
    exit 0
}
Write-Host "  发现 $newCommits 个新提交:"
& git log --oneline --no-decorate -n 20 HEAD..origin/main 2>$null

if ($DryRun) {
    Write-Host ''
    Write-Host '============================================================'
    Write-Host "  [dry-run] 可更新 $newCommits 个提交；未修改工作区。"
    Write-Host '  去掉 --dry-run 即可执行升级。'
    Write-Host '============================================================'
    exit 0
}

# ================= [4/7] 记录依赖文件变化 =================
Write-Host ''
Write-Host '[4/7] 检查依赖声明变化...'
$depsChanged = $false
$diffNames = (Invoke-Git @('diff', '--name-only', 'HEAD..origin/main')).Output
if ($diffNames -match 'package-lock\.json') { $depsChanged = $true }
if ($diffNames -match '^package\.json$') { $depsChanged = $true }
if ($depsChanged) {
    Write-Host '  package.json / package-lock.json 有变动，升级后将同步依赖。'
} else {
    Write-Host '  依赖声明无变化，跳过依赖安装。'
}

# ================= [5/7] 应用更新 =================
Write-Host ''
Write-Host '[5/7] 应用更新（仅快进合并）...'
& git merge --ff-only origin/main 2>$null
if ($LASTEXITCODE -ne 0) {
    if ($stashed) { & git stash pop 2>$null | Out-Null; Write-Host '  已恢复你之前的本地改动。' }
    Exit-Fail '无法快进合并：本地分支与远端已经分叉' @(
        '请手动处理后再运行本脚本，例如: git pull --rebase',
        '若不确定如何操作，可先执行: git stash list 查看暂存'
    )
}
$newSha = (Invoke-Git @('rev-parse', 'HEAD')).Output
$newTagResult = Invoke-Git @('describe', '--tags', '--abbrev=0')
$newTag = if ($newTagResult.Code -eq 0 -and $newTagResult.Output) { $newTagResult.Output } else { $newSha.Substring(0, [Math]::Min(8, $newSha.Length)) }
Write-Host "  版本: $oldTag -> $newTag"

# ================= [6/7] 依赖同步 =================
Write-Host ''
Write-Host '[6/7] 依赖同步...'
if ($depsChanged) {
    if (Get-Command npm -ErrorAction SilentlyContinue) {
        $registry = $NpmMirror
        try {
            $ProgressPreference = 'SilentlyContinue'
            Invoke-WebRequest -Uri $NpmMirror -Method Head -TimeoutSec 6 -UseBasicParsing | Out-Null
            Write-Host "  npm 镜像: $registry  [可用]"
        } catch {
            $registry = $NpmOfficial
            Write-Host "  [回退] npm 镜像不可达，使用官方源: $registry"
        }

        Write-Host '  [安装] 同步新增/更新的依赖（npm ci）...'
        $ok = $false
        for ($attempt = 1; $attempt -le 3; $attempt++) {
            & npm ci --registry $registry --no-audit --no-fund --ignore-scripts
            if ($LASTEXITCODE -eq 0) { $ok = $true; break }
            Write-Host "  安装失败（第 $attempt 次），5 秒后重试..."
            Start-Sleep -Seconds 5
        }
        if (-not $ok) {
            Write-Host '  [回退] npm ci 失败，改用 npm install 自修复...'
            & npm install --registry $registry --no-audit --no-fund --ignore-scripts
            if ($LASTEXITCODE -eq 0) { $ok = $true }
        }
        if (-not $ok) {
            Write-Host '  [警告] 依赖同步失败，请运行 start.bat 自动重装。' -ForegroundColor Yellow
        } else {
            Write-Host '  依赖同步完成'
        }
    } else {
        Write-Host '  [警告] 未检测到 npm，依赖未同步；请运行 start.bat 完成安装。' -ForegroundColor Yellow
    }
} else {
    Write-Host '  依赖声明无变化，无需同步。'
}

# ================= [7/7] 恢复本地改动 =================
Write-Host ''
Write-Host '[7/7] 恢复本地改动...'
if ($stashed) {
    & git stash pop 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Host '  [注意] 自动恢复本地改动失败（可能存在冲突）。' -ForegroundColor Yellow
        $conflictFiles = (Invoke-Git @('diff', '--name-only', '--diff-filter=U')).Output
        if ($conflictFiles) {
            Write-Host "    冲突文件: $($conflictFiles -replace "`r?`n", ', ')"
            Write-Host '    处理方式: 编辑冲突文件（搜索 <<<<<<<）后执行 git add <文件>'
        }
        Write-Host '    改动仍保存在 git stash 中，可手动执行: git stash list / git stash pop'
        if ($backupDir) { Write-Host "    补丁备份: $backupDir\local-changes.patch" }
    } else {
        Write-Host '  已恢复你之前的本地改动。'
    }
} else {
    Write-Host '  无需恢复（升级前无已跟踪改动）。'
}

Write-Host ''
Write-Host '============================================================'
Write-Host '  更新完成'
Write-Host '============================================================'
$startBat = Join-Path $ProjectRoot 'start.bat'
if (-not (Test-Path $startBat)) {
    Write-Host '  未找到 start.bat，请手动启动项目。'
    exit 0
}
if ($NoPause) {
    Write-Host '  使用 start.bat 启动项目。'
    exit 0
}
$run = Read-Host '  是否现在启动 Creative Cafe? [Y/N]'
if ($run -match '^[Yy]') {
    Start-Process -FilePath $startBat -WorkingDirectory $ProjectRoot | Out-Null
} else {
    Write-Host '  稍后双击 start.bat 即可启动。'
}
exit 0
