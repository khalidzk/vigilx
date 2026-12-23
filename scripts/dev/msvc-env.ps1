#Requires -Version 5.1
<#
.SYNOPSIS
    输出 VS 2022 Build Tools（vcvars64）的环境变量，供构建脚本 / git 钩子注入。
.DESCRIPTION
    cc-rs 调 cl.exe 编译 C 依赖（ring 等）需要 INCLUDE / LIB / Path 指向 MSVC 与 Windows SDK。
    GitHub runner 自带；本机普通 PowerShell / Git Bash 没有这些变量时，用它注入。
.PARAMETER Shell
    sh   ：输出 `export NAME='value'`（Git Bash 用 eval）
    ps   ：输出 `$env:NAME='value'`（PowerShell 用 Invoke-Expression）
.EXAMPLE
    eval "$(powershell -NoProfile -ExecutionPolicy Bypass -File scripts/dev/msvc-env.ps1 -Shell sh)"
.EXAMPLE
    Invoke-Expression (powershell -NoProfile -ExecutionPolicy Bypass -File scripts/dev/msvc-env.ps1 -Shell ps | Out-String)
#>
[CmdletBinding()]
param(
    [ValidateSet("sh", "ps")]
    [string]$Shell = "sh"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$vswhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path -LiteralPath $vswhere)) {
    [Console]::Error.WriteLine("vswhere 不存在：请先安装 Visual Studio 2022 Build Tools（pnpm setup:win）")
    exit 1
}
$installPath = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $installPath) {
    [Console]::Error.WriteLine("未找到含 C++ 工具链的 VS 2022 安装（pnpm setup:win）")
    exit 1
}
$vcvars = Join-Path $installPath "VC\Auxiliary\Build\vcvars64.bat"
if (-not (Test-Path -LiteralPath $vcvars)) {
    [Console]::Error.WriteLine("缺少 vcvars64.bat：$vcvars")
    exit 1
}

$lines = & cmd.exe /c "`"$vcvars`" >nul 2>&1 && set"
if ($LASTEXITCODE -ne 0) {
    [Console]::Error.WriteLine("vcvars64.bat 执行失败（退出码 $LASTEXITCODE）")
    exit 1
}

$pathEntries = New-Object System.Collections.Generic.List[string]
foreach ($line in $lines) {
    if ($line -notmatch '^([^=]+)=(.*)$') { continue }
    $name = $Matches[1]
    $value = $Matches[2]
    if ($name -ieq "Path") {
        foreach ($entry in ($value -split ';')) { if ($entry) { $pathEntries.Add($entry) } }
        continue
    }
    if ($name -match '^(INCLUDE|LIB|LIBPATH|WindowsSdkDir|WindowsSDKVersion|VCINSTALLDIR|VCToolsInstallDir|VCToolsVersion|VSCMD_ARG_.*|UniversalCRTSdkDir|UCRTVersion)$') {
        if ($Shell -eq "sh") {
            "export $name='$($value -replace "'", "'\\''")'"
        } else {
            "`$env:$name='$($value -replace "'", "''")'"
        }
    }
}

$joinedPath = ($pathEntries -join ";")
if ($Shell -eq "sh") {
    # Git Bash 运行时只认 MSYS 形式的 PATH（/c/...），Windows 形式 C:/... 会让后续命令全部找不到。
    $unixPath = ($pathEntries | ForEach-Object {
        $p = $_ -replace '\\', '/'
        if ($p -match '^([A-Za-z]):(.*)$') { "/$($Matches[1].ToLower())$($Matches[2])" } else { $p }
    }) -join ":"
    "export PATH='$unixPath`:`$PATH'"
} else {
    '$env:Path=' + "'" + ($joinedPath -replace "'", "''") + ';' + '$env:Path' + "'"
}
