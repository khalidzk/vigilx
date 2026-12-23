---
name: vigilx-windows-toolchain
description: VigilX 在 Windows 本机构建 Rust/Tauri 时踩过的工具链坑与标准处理——MSVC 环境注入、TEMP 写入策略、ring/aws-lc/NASM、cc-rs D8050、Git Bash PATH 形式、rust-toolchain 自动安装。遇到 cargo/cl/linker/NASM 相关报错先读这里，不要再从头排查。
---

# Windows 工具链（VigilX 实测）

> 2026-12-22 用了数小时定位的坑。钩子 `.githooks/*` 的 `prepare_msvc_env` 已自动处理；手动跑 cargo 时按 §1 做。

## 1. 手动跑 cargo 的标准前置（PowerShell）

```powershell
$repo = (Resolve-Path .).Path; $tmp = Join-Path $repo ".ci-out\tmp"; New-Item -ItemType Directory -Force $tmp | Out-Null
Invoke-Expression (powershell -NoProfile -ExecutionPolicy Bypass -File scripts/dev/msvc-env.ps1 -Shell ps | Out-String)
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"; $env:TMP = $tmp; $env:TEMP = $tmp; $env:AWS_LC_SYS_PREBUILT_NASM = "1"
cd src-tauri; cargo build
```
四件事缺一不可：MSVC 的 `INCLUDE/LIB`（`scripts/dev/msvc-env.ps1` 从 vcvars64 导出）、`.cargo\bin` 进 PATH（旧终端会话没有）、**TMP/TEMP 指到仓库内可写目录**、`AWS_LC_SYS_PREBUILT_NASM=1`。

## 2. 症状 → 根因 → 处理

| 症状 | 根因 | 处理 |
|---|---|---|
| `ring` / `aws-lc-sys` 构建脚本失败，`cl.exe ... exit code 2`，`error D8050: 无法执行 c1.dll: 未能将命令行放入调试记录中` | 本机策略拒绝**非系统目录的 exe** 写 `%TEMP%`（cmd/PowerShell 可写，cl.exe/cargo 子进程不可写）；cl 把命令行写进 TEMP 的调试记录失败 | `TMP`/`TEMP` 指到仓库内 `.ci-out/tmp`（钩子已做）。不是 Job Object、不是 PATH 长度、不是 VSLANG——都排除过 |
| `fatal error C1083: 无法打开包括文件 stddef.h` | 子进程没有 `INCLUDE`（vcvars 未导出） | `msvc-env.ps1` |
| `aws-lc-sys` 要 NASM | 默认汇编路径需要 NASM | `AWS_LC_SYS_PREBUILT_NASM=1`（用预编译汇编对象）；GitHub runner 自带 NASM |
| Git Bash 里 `eval` 完环境后 `mkdir/powershell` 全部 command not found | `msvc-env.ps1 -Shell sh` 旧版输出 `C:/...` 形式 PATH，MSYS 运行时不认 | 已改为 `/c/...`；若再改脚本，保持该转换 |
| `cargo` 不存在 | 终端在 rustup 安装前打开 | 重开终端或手动加 `.cargo\bin` |
| 首次 cargo 触发 rustup 下载 `1.100-x86_64-pc-windows-msvc` | `rust-toolchain.toml` 钉了 `1.100`（与 `stable` 是不同 channel） | 正常现象；`scripts/dev/setup-windows.ps1` 会按钉的 channel 预装 |
| 从 Codex 沙箱里启动 GUI exe 报 `拒绝访问`（Tauri setup） | 沙箱拒绝写 `%LOCALAPPDATA%`（WebView2 数据目录） | 用计划任务在用户交互会话里跑冒烟（见 `docs/testing.md`） |

## 3. 诊断手法（按顺序，别跳）

1. `CC_ENABLE_DEBUG_OUTPUT=1` 让 cc-rs 打印实际执行的 cl 命令与部分环境。
2. 用一个 10 行 Rust 包装器当 `CC`（dump 全部环境 + 转调 cl.exe），比对"cc-rs 派生时的环境"与"手动环境"的差异——本次就是靠它定位到 TEMP 写入被拒。
3. 在干净 `cmd /c "call vcvars64.bat && cl ..."` 里复现同一条命令：成功 → 问题在派生环境；失败 → 问题在工具链本身。
4. `Start-Process` 仍在父进程 Job 内，要彻底脱离用计划任务（`schtasks /create ... /run`，用完 `/delete`）。

## 4. 不要再做的事

- 不要用 `2>$null` 判断原生 exe 退出码（PowerShell 管道会吞）；用 `ProcessStartInfo` 读 stderr。
- 不要把 Windows 形式 `C:\` 路径直接塞进 Git Bash 的 `export PATH=`。
- 不要在 `src-tauri` 之外跑 cargo（`could not find Cargo.toml`）。
