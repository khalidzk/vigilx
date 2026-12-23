# M0 性能基线（Windows x64）

> 日期：2026-12-23 · 机器：维护者开发机（Windows 11，x64）· 构建：release profile（Rust 1.100，Tauri 2.13.1，WebView2 / Chrome 159）
> 预算来源：`docs/product-plan.md` §7.4 · 需求：`PRD-M0-003` / `PRD-M0-006` / `PRD-M0-007`
> 原则：口径写死、脚本可复现、数字如实。没测到的部分明确写"未测"。

## 1. 结果

| 指标 | 预算 | 实测 | 结论 | 探针 |
|---|---|---|---|---|
| 冷启动（进程启动 → 主窗口出现） | ≤ 1 s | 构建后首次启动 **407 ms**；之后每轮首个启动 54–68 ms；热启动中位数 **31 ms**（n=5） | ✔ 达标 | `scripts/perf/mem-probe.ps1 -Exe … -StartupRuns 5` |
| 空闲内存 · 无会话（私有工作集，进程树） | ≤ 120 MB | **84.1 MB**（应用 4.4 + WebView2 79.7；工作集合计 363.8 MB 仅参考） | ✔ 达标 | `mem-probe.ps1 -Exe … -IdleSeconds 30 -Samples 5` |
| 空闲内存 · 1 终端（真实 SSH 到回环 Docker 靶机，空闲 30 s） | ≤ 120 MB | **105.9 MB**（应用 6.5 + WebView2 99.5；工作集合计 417.7 MB 仅参考） | ✔ 达标；"1 监控会话"部分 M0 无采集器，**未测**，M1 补 | `pnpm perf:memory` |
| 回显 · SSH/PTY 往返（进程内 russh 服务端，回环） | ≤ 50 ms | p50 0.12 ms / **p95 0.27 ms** / max 0.62 ms（n=200） | ✔ 达标 | `cargo test -p vigilx-core --test ssh_it pty_echo_round_trip -- --nocapture` |
| 回显 · 前端 write → 下一帧（真实 WebView2，WebGL 渲染） | ≤ 50 ms | p50 16.7 ms / **p95 17.3 ms** / max 22.9 ms（n=300，每次 334 B 带颜色的回显） | ✔ 达标 | `pnpm perf:echo` |
| 安装包（NSIS x64） | ≤ 20 MB | 4.42 MB | ✔ 达标 | `node scripts/ci/check-size.mjs --platform windows … --enforce` |

端到端回显估算：SSH/PTY 往返 0.27 ms + 前端呈现 17.3 ms ≈ **17.6 ms**（本机回环；真实广域网要叠加网络 RTT，不在 M0 范围）。

## 2. 口径说明（为什么这样测）

- **冷启动**：`Start-Process` 到 `MainWindowHandle != 0`（主窗口出现），每 5 ms 轮询。无法安全刷新 OS 文件缓存，所以"冷"指**进程冷**（无运行实例）：构建后第一次启动（407 ms）最接近真冷启动，之后的首个启动已受文件缓存加温。窗口出现早于 WebView 首屏渲染，所以这是启动时间的下界口径。
- **空闲内存**：进程树（应用 + 其子孙 `msedgewebview2.exe`）的**私有工作集**之和（`Win32_PerfFormattedData_PerfProc_Process.WorkingSetPrivate`，字节），空闲 30 s 后每 2 s 采样 5 次取中位数。不按"各进程 WorkingSet 求和"判定——Chromium 多进程共享 DLL 页会被重复计数（本机 364–418 MB），只作参考输出。断言用 `-Metric privateWorkingSet`（默认），CI 可加 `-TolerancePercent 10`。
- **回显 · 前端**：在真实 WebView2 里拿到 `TerminalPane` 暴露的真实 xterm 实例，`terminal.write()` → 写完回调 → 下一个 `requestAnimationFrame`。因此数值天然 ≥ 一个帧间隔（60 Hz ≈ 16.7 ms），测的是**用户感知的"下一帧出现"**；纯 JS 解析 + 写入成本在 1 ms 内。IPC 为 mock，不含 SSH 段。
- **回显 · SSH/PTY 段**：进程内 russh 服务端 + 真实 PTY 通道，写 1 个标记 → 读到回显的往返，200 次取分位数。覆盖 russh client/server、我们的 session 代码与 PTY 读循环，不覆盖前端。
- **1 终端场景**用的是 release + `wdio` feature 的二进制（多一个 WebDriver 插件，开销 < 2 MB），因为正式构建不带 WebDriver、无法自动建立会话。

## 3. 复现

```powershell
# 冷启动 + 无会话空闲内存（release 二进制）
pwsh -NoProfile -File scripts/perf/mem-probe.ps1 -Exe src-tauri/target/release/vigilx.exe -StartupRuns 5 -IdleSeconds 30 -Samples 5 -Out .tmp/perf/startup-idle.json
# 1 终端真实 SSH 的空闲内存（先 pnpm ssh-dev:up）
pnpm perf:build; pnpm perf:memory
# 前端回显 p95
pnpm perf:echo
# SSH/PTY 往返 p95
cd src-tauri; cargo test -p vigilx-core --all-features --test ssh_it pty_echo_round_trip -- --nocapture
```

探针不进合并门禁（计时测试只在性能命令里跑）；`mem-probe.ps1` 退出码可直接用于 CI 性能 job。

## 4. 未测 / 已知局限

- "1 监控会话"内存：M0 无监控采集生产者，待 M1 采集器落地后用同一探针补测。
- 真正的端到端按键回显（键盘 → PTY → 远端 → xterm → 屏幕）未做单次测量：上面两段分别测，相加为估算；M1 若需更严口径，再加带真实 SSH 的原生 E2E 性能探针。
- 真冷启动（OS 缓存已清）未测：只有"构建后首次启动"一个样本。
