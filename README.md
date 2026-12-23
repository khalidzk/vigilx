# VigilX（值守）

跨端 AI 运维工作台：SSH 终端 + 零 Agent 监控 + SFTP + 片段库 + AI 助手（BYOK、审批分级、多机矩阵）。
P1 扩展 RDP 文件复制和用户自备 S3 兼容同步；未配置同步时完全关闭。

技术栈：Tauri v2（Rust）+ SolidJS 2 + TypeScript + Vite。

## 文档

| 位置 | 内容 |
|---|---|
| `docs/product-plan.md` | 产品规划：定位、范围、AI 设计、布局、架构、里程碑、待决策 |
| `docs/ai-dev-workflow.md` | AI 编程开发模式：流水线、门禁、授权短语、skills 映射 |
| `docs/testing.md` | 测试体系：分层、工具、覆盖率、协议规范、AI 代理测试协议 |
| `docs/ci-release.md` | CI 与发布：三个 workflow、体积门禁、安全加固、发版手册 |
| `AGENTS.md` | 代理规则：技术栈、命令、编码约定、安全边界 |
| `docs/specs/` · `docs/adr/` · `docs/plans/` · `docs/reviews/` | 规格 / 决策 / 计划 / 评审，按流水线落盘 |

## 许可证与安全

- 许可证：**MITNC-1.0**（MIT + NO CLAUDE，禁止 Anthropic / Claude 系模型训练与使用，见 `LICENSE`）。GitHub 会把它显示为 "Other"（非 OSI 标准许可证），以 `LICENSE` 文件为准。
- 安全问题请走 GitHub 私密漏洞报告（**Security** → **Report a vulnerability**），不要开公开 Issue；范围与响应目标见 `SECURITY.md`。

## 状态

- 阶段：M0 Windows 验证实现中；SSH 连接 / exec / PTY、xterm 6 终端、监控解析、浏览器与 Windows 原生 E2E 已落地。
- M0：只验证 Windows 桌面 SSH 工作台基础路径；Android、RDP、S3 同步后置。性能基线见 `docs/benchmarks.md`（冷启动首启 407 ms、1 终端空闲内存 105.9 MB、回显 p95 17.3 ms）。PRD-M0-001…010 全部 implemented（CI 在 PR 与 main 上全绿，含 Windows / Linux 原生 E2E）。
- 红线：代码与 PRD 冲突即停止；提交/合并必须单测与流程测试全绿。
- 流水线：`ci.yml` / `e2e-native.yml` / `release.yml` 已落地，等待首次 GitHub Actions 验证。
- 待决策：见 `docs/product-plan.md` §11（同步范围与冲突策略、RDP 实现拆分）。

## 环境准备（Windows）

一条命令检查并按需安装全部前置项（Visual Studio 2022 Build Tools + MSVC、Rust stable msvc、WebView2、Node.js 22+、pnpm）。脚本幂等，已安装的项会跳过；安装 Build Tools 时需要 UAC 授权。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/dev/setup-windows.ps1
```

- 只检查不安装：追加 `-CheckOnly`，缺失项以退出码 1 报告。
- 装完前置项顺带装依赖：追加 `-InstallDeps`。
- 也可以 `pnpm setup:win` 调用同一脚本。

AI 代码索引是可选开发工具，不参与产品构建：`pnpm setup:codegraph` 会全局安装固定版本的 CodeGraph（Windows 原生二进制约 264 MiB）并初始化本机索引；`.codegraph/` 始终不进 Git。

## 开发命令

```bash
pnpm install
pnpm tauri dev
pnpm ts:check
pnpm test
pnpm e2e:browser
pnpm e2e:native
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

提交与推送由 `.githooks/` 强制门禁（`pnpm install` 自动启用 `core.hooksPath`）；绕过钩子等于绕过合并红线。

Windows 若 `cl.exe` 报 `D8050 ... c1.dll`，先按 `docs/testing.md` §14 检查仓库目录的 Low 完整性标签。

前端为 SolidJS 2：工具链是 `@solidjs/web` + `@solidjs/vite-plugin`，`vite-plugin-solid` 与 `solid-js/web` 属于 1.x，不可引入。

## 分支与版本

默认分支 `main` 永远可发布（PR + `CI / gate` + Windows 原生 E2E 为合并红线）；持续发版：每次合入 main 自动产出 `v0.<行>.<n>` 的 Edge Pre-release，Stable 由晋升产生（该行 PRD 条目全部完成 + 浸泡 24h）。M1 → `0.1.x`、M2 → `0.2.x`、M3 → `0.3.x`、M4 → `0.4.x`，之后进入 `1.0` 稳定承诺行。详见 `docs/adr/0003-continuous-release-channels.md` 与 `docs/ci-release.md`。

## 新会话启动

1. 在 `vigilx/` 目录打开 Codex / Claude Code。
2. 先读 `AGENTS.md`，再按 `docs/ai-dev-workflow.md` 的流水线工作。
3. 当前任务：M0 Windows 验证收尾（`docs/plans/2026-12-22-m0-windows-validation.md`）。
