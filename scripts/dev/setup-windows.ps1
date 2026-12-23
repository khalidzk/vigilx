#Requires -Version 5.1
<#
.SYNOPSIS
    VigilX Windows 开发环境前置检查与安装（幂等，可重复执行）。

.DESCRIPTION
    检查并按需安装以下组件，最后逐项验证：
      1. Visual Studio 2022 Build Tools + "使用 C++ 的桌面开发" 工作负载
         提供 MSVC link.exe；Rust msvc 工具链与 Tauri 构建必需，无替代方案。
      2. Rustup + stable-x86_64-pc-windows-msvc + clippy / rustfmt
      3. WebView2 Runtime（Tauri WebView 必需；Windows 11 自带）
      4. Node.js >= 22.12 + pnpm（版本以 package.json 的 packageManager 为准）

    已安装的项会被跳过，可放心重复执行。
    安装 Build Tools 需要 UAC 管理员授权，请在弹窗中允许。

.PARAMETER CheckOnly
    只检查、不安装。任何必需项缺失时以退出码 1 结束（新终端自检 / CI 用）。
.PARAMETER InstallDeps
    前置项全部就绪后执行 pnpm install --frozen-lockfile。
.PARAMETER SkipBuildTools
    跳过 Visual Studio Build Tools。
.PARAMETER SkipRust
    跳过 Rust 工具链。
.PARAMETER SkipWebView2
    跳过 WebView2 Runtime。
.PARAMETER SkipNode
    跳过 Node.js / pnpm 检查。

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/dev/setup-windows.ps1
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/dev/setup-windows.ps1 -CheckOnly
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/dev/setup-windows.ps1 -InstallDeps
#>
[CmdletBinding()]
param(
    [switch]$CheckOnly,
    [switch]$InstallDeps,
    [switch]$SkipBuildTools,
    [switch]$SkipRust,
    [switch]$SkipWebView2,
    [switch]$SkipNode
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$global:LASTEXITCODE = 0

$script:Failures = New-Object System.Collections.Generic.List[string]
$script:Installs = New-Object System.Collections.Generic.List[string]

function Write-Step {
    param([string]$Message)
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Write-Ok {
    param([string]$Message)
    Write-Host "    [ok]   $Message" -ForegroundColor Green
}

function Write-Warn {
    param([string]$Message)
    Write-Host "    [warn] $Message" -ForegroundColor Yellow
}

function Write-Fail {
    param([string]$Message)
    Write-Host "    [fail] $Message" -ForegroundColor Red
    $script:Failures.Add($Message)
}

function Test-Command {
    param([string]$Name)
    return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Invoke-NativeCapture {
    param([string]$File, [string[]]$Arguments = @())
    $previous = $ErrorActionPreference
    try {
        $ErrorActionPreference = "Continue"
        $output = & $File @Arguments 2>&1
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
    $text = ($output | ForEach-Object { [string]$_ }) -join "`n"
    return [pscustomobject]@{ ExitCode = $code; Text = $text }
}

function Update-Path {
    $parts = @()
    $cargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
    if (Test-Path -LiteralPath $cargoBin) { $parts += $cargoBin }
    $parts += [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    $parts += [System.Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$($env:Path);$($parts -join ';')"
}

function Invoke-WingetInstall {
    param(
        [string]$Id,
        [string]$Label,
        [string[]]$ExtraArgs = @()
    )
    if ($CheckOnly) {
        Write-Warn "$Label 缺失（-CheckOnly 模式不执行安装）"
        return $false
    }
    $wingetArgs = @(
        "install", "--id", $Id, "--exact",
        "--accept-source-agreements", "--accept-package-agreements",
        "--disable-interactivity"
    )
    if (-not ($ExtraArgs -contains "--override")) { $wingetArgs += "--silent" }
    $wingetArgs += $ExtraArgs
    Write-Host "    > winget $($wingetArgs -join ' ')"
    & winget @wingetArgs
    $code = $LASTEXITCODE
    if ($code -eq 0) {
        $script:Installs.Add($Label)
        Write-Ok "$Label 安装完成"
        return $true
    }
    if ($code -eq -1978335189) {
        Write-Ok "$Label 已是最新 / 已安装"
        return $true
    }
    if ($code -eq 1602) {
        Write-Fail "$Label 安装被取消（UAC 被拒绝或安装器被关闭）"
        return $false
    }
    Write-Fail "$Label 安装失败（winget 退出码 $code）"
    return $false
}

function Get-VsBuildToolsPath {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
    if (-not (Test-Path -LiteralPath $vswhere)) { return $null }
    $result = Invoke-NativeCapture -File $vswhere -Arguments @(
        "-products", "*",
        "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
        "-property", "installationPath"
    )
    if ($result.ExitCode -ne 0) { return $null }
    $path = $result.Text.Trim()
    if ([string]::IsNullOrWhiteSpace($path)) { return $null }
    return $path
}

function Get-MsvcLinkPath {
    $vsRoot = Get-VsBuildToolsPath
    if (-not $vsRoot) { return $null }
    $pattern = Join-Path $vsRoot "VC\Tools\MSVC\*\bin\Hostx64\x64\link.exe"
    $link = Get-ChildItem -Path $pattern -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $link) { return $null }
    return $link.FullName
}

function Test-RustToolchain {
    if (-not (Test-Command "cargo")) { Update-Path }
    if (-not (Test-Command "cargo")) { return $false }
    $verbose = Invoke-NativeCapture -File "rustc" -Arguments @("-vV")
    if ($verbose.ExitCode -ne 0) { return $false }
    if ($verbose.Text -notmatch "host:\s*x86_64-pc-windows-msvc") { return $false }
    if (Test-Command "rustup") {
        $active = Invoke-NativeCapture -File "rustup" -Arguments @("show", "active-toolchain")
        if ($active.ExitCode -ne 0) { return $false }
        $channel = Get-PinnedRustChannel
        if (-not $channel -or $channel -eq "stable") { $channel = "stable" }
        return ($active.Text -match [regex]::Escape("$channel-x86_64-pc-windows-msvc"))
    }
    return $true
}

function Get-PinnedRustChannel {
    $manifest = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) "rust-toolchain.toml"
    if (-not (Test-Path -LiteralPath $manifest)) { return $null }
    $line = Get-Content -LiteralPath $manifest | Where-Object { $_ -match '^\s*channel\s*=\s*"([^"]+)"' } | Select-Object -First 1
    if (-not $line) { return $null }
    return $Matches[1]
}

function Get-RustVersionText {
    return (Invoke-NativeCapture -File "rustc" -Arguments @("--version")).Text.Trim()
}

function Test-WebView2 {
    $registryPaths = @(
        "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        "HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
    )
    foreach ($registryPath in $registryPaths) {
        if (Test-Path -LiteralPath $registryPath) {
            $pv = Get-ItemPropertyValue -LiteralPath $registryPath -Name pv -ErrorAction SilentlyContinue
            if (-not [string]::IsNullOrWhiteSpace($pv) -and $pv -ne "0.0.0.0") { return $true }
        }
    }
    $binaryRoots = @(
        (Join-Path ${env:ProgramFiles(x86)} "Microsoft\EdgeWebView\Application"),
        (Join-Path $env:ProgramFiles "Microsoft\EdgeWebView\Application")
    )
    foreach ($root in $binaryRoots) {
        $binary = Get-ChildItem -Path (Join-Path $root "*\msedgewebview2.exe") -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($binary) { return $true }
    }
    return $false
}

function Get-NodeMajorVersion {
    if (-not (Test-Command "node")) { return $null }
    $result = Invoke-NativeCapture -File "node" -Arguments @("--version")
    if ($result.ExitCode -ne 0) { return $null }
    if ($result.Text -match "^v(\d+)\.") { return [int]$Matches[1] }
    return $null
}

function Get-NodeVersionText {
    return (Invoke-NativeCapture -File "node" -Arguments @("--version")).Text.Trim()
}

function Get-PnpmVersion {
    if (-not (Test-Command "pnpm")) { return $null }
    $result = Invoke-NativeCapture -File "pnpm" -Arguments @("--version")
    if ($result.ExitCode -ne 0) { return $null }
    return $result.Text.Trim()
}

function Get-RequiredPnpmVersion {
    $manifest = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) "package.json"
    if (-not (Test-Path -LiteralPath $manifest)) { return $null }
    $json = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
    $property = $json.PSObject.Properties["packageManager"]
    if (-not $property) { return $null }
    $packageManager = [string]$property.Value
    if ([string]::IsNullOrWhiteSpace($packageManager)) { return $null }
    if ($packageManager -match "^pnpm@([^@\s]+)") { return $Matches[1] }
    return $null
}

$scriptRoot = $PSScriptRoot
$repoRoot = Split-Path -Parent (Split-Path -Parent $scriptRoot)

Write-Host "VigilX Windows 开发环境检查" -ForegroundColor White
Write-Host "仓库: $repoRoot"
if ($CheckOnly) { Write-Host "模式: 仅检查（不安装）" -ForegroundColor Yellow }

Update-Path
if (-not (Test-Command "winget")) {
    Write-Fail "未找到 winget。请从 Microsoft Store 安装「应用安装程序」(App Installer)，或手动安装下列组件后重跑。"
    Write-Host ""
    Write-Host "总结: 1 项失败" -ForegroundColor Red
    exit 1
}
Write-Ok "winget 可用"

if (-not $SkipBuildTools) {
    Write-Step "1/4 Visual Studio 2022 Build Tools（MSVC 链接器）"
    $linkPath = Get-MsvcLinkPath
    if ($linkPath) {
        Write-Ok "已安装: $linkPath"
    } else {
        $override = "--quiet --norestart --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
        [void](Invoke-WingetInstall -Id "Microsoft.VisualStudio.2022.BuildTools" -Label "Visual Studio 2022 Build Tools" -ExtraArgs @("--override", $override))
        Update-Path
        $linkPath = Get-MsvcLinkPath
        if ($linkPath) { Write-Ok "安装后验证通过: $linkPath" }
        else { Write-Fail "MSVC link.exe 仍不可用；请打开「Visual Studio Installer」确认已勾选「使用 C++ 的桌面开发」" }
    }
}

if (-not $SkipRust) {
    Write-Step "2/4 Rust 工具链（stable-x86_64-pc-windows-msvc）"
    if (Test-RustToolchain) {
        Write-Ok "已安装: $(Get-RustVersionText)"
    } else {
        [void](Invoke-WingetInstall -Id "Rustlang.Rustup" -Label "Rustup")
        Update-Path
        if (Test-Command "rustup") {
            if (-not $CheckOnly) {
                [void](Invoke-NativeCapture -File "rustup" -Arguments @("default", "stable-x86_64-pc-windows-msvc"))
                $channel = Get-PinnedRustChannel
                if ($channel -and $channel -ne "stable") {
                    [void](Invoke-NativeCapture -File "rustup" -Arguments @("toolchain", "install", $channel, "--profile", "minimal", "--component", "clippy", "--component", "rustfmt"))
                } else {
                    [void](Invoke-NativeCapture -File "rustup" -Arguments @("component", "add", "clippy", "rustfmt"))
                }
            }
        }
        if (Test-RustToolchain) {
            Write-Ok "安装后验证通过: $(Get-RustVersionText)"
        } else {
            Write-Fail "Rust 工具链不可用；请重开终端后执行 rustup default stable-x86_64-pc-windows-msvc"
        }
    }
}

if (-not $SkipWebView2) {
    Write-Step "3/4 WebView2 Runtime"
    if (Test-WebView2) {
        Write-Ok "已安装"
    } else {
        [void](Invoke-WingetInstall -Id "Microsoft.EdgeWebView2Runtime" -Label "WebView2 Runtime")
        if (Test-WebView2) { Write-Ok "安装后验证通过" }
        else { Write-Fail "WebView2 Runtime 不可用" }
    }
}

if (-not $SkipNode) {
    Write-Step "4/4 Node.js + pnpm"
    $nodeMajor = Get-NodeMajorVersion
    if ($null -eq $nodeMajor) {
        [void](Invoke-WingetInstall -Id "OpenJS.NodeJS.LTS" -Label "Node.js LTS")
        Update-Path
        $nodeMajor = Get-NodeMajorVersion
    }
    if ($null -eq $nodeMajor) {
        Write-Fail "Node.js 不可用"
    } elseif ($nodeMajor -lt 22) {
        Write-Fail "Node.js 版本过低（当前 v$nodeMajor，需要 >= 22.12）"
    } else {
        Write-Ok "Node.js $(Get-NodeVersionText)"
    }

    $pnpmVersion = Get-PnpmVersion
    $requiredPnpm = Get-RequiredPnpmVersion
    if (-not $pnpmVersion) {
        [void](Invoke-WingetInstall -Id "pnpm.pnpm" -Label "pnpm")
        Update-Path
        $pnpmVersion = Get-PnpmVersion
    }
    if (-not $pnpmVersion) {
        Write-Fail "pnpm 不可用"
    } elseif ($requiredPnpm -and ($pnpmVersion -ne $requiredPnpm)) {
        Write-Warn "pnpm 版本 $pnpmVersion，package.json 要求 $requiredPnpm；建议执行 corepack enable 并重新打开终端"
    } else {
        Write-Ok "pnpm $pnpmVersion"
    }
}

if ($InstallDeps -and -not $CheckOnly -and $script:Failures.Count -eq 0) {
    Write-Step "安装项目依赖（pnpm install --frozen-lockfile）"
    Push-Location $repoRoot
    try {
        & pnpm install --frozen-lockfile
        if ($LASTEXITCODE -eq 0) { Write-Ok "依赖安装完成" }
        else { Write-Fail "pnpm install 失败（退出码 $LASTEXITCODE）" }
    } finally {
        Pop-Location
    }
}

Write-Host ""
Write-Host "================ 总结 ================" -ForegroundColor White
if ($script:Installs.Count -gt 0) {
    Write-Host "本次新安装: $($script:Installs -join '、')"
}
if ($script:Failures.Count -eq 0) {
    Write-Host "全部前置项就绪。下一步: pnpm tauri dev" -ForegroundColor Green
    exit 0
}
Write-Host "失败 $($script:Failures.Count) 项:" -ForegroundColor Red
foreach ($failure in $script:Failures) { Write-Host "  - $failure" -ForegroundColor Red }
exit 1
