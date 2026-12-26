# AGENTS.md — VigilX

## 项目是什么

VigilX（值守）是跨端的 AI 运维工作台：SSH 终端 + 零 Agent 监控 + SFTP + 片段库 + AI 助手（BYOK、审批分级、多机矩阵）；P1 扩展 RDP 文件复制和用户自备 S3 兼容同步，未配置同步即完全关闭。
产品规划：`docs/product-plan.md`；本地 PRD：`docs/prd/vigilx-prd.html`（不进 Git）。开发流程：`docs/ai-dev-workflow.md`（强制）。

## 技术栈（固定，不擅自更换）

- 壳：Tauri v2（Rust），代码在 `src-tauri/`
- 前端：SolidJS 2.x + TypeScript + Vite 8，代码在 `src/`。工具链固定：`@solidjs/web`（DOM/JSX）、`@solidjs/vite-plugin` 3.x、`@solidjs/testing-library` 1.x；`solid-js` 与 `@solidjs/web` 版本必须对齐。
- 终端：xterm.js 6 + WebGL addon；WebGL 不可用回退内建渲染；SSH / SFTP：`russh` + `russh-sftp`
- 监控：SSH 定时 exec 一段 `/proc` 采集脚本，Rust 侧解析，环形缓冲
- 图表：uPlot；M1 远程编辑：系统默认编辑器 + 冲突检测（ADR-0006）；存储：SQLite（`tauri-plugin-sql`）+ `keyring`
- 样式：CSS 变量 token（见 product-plan §6.4），不写死颜色
- 包管理：pnpm；Rust stable

## 目录（规划，脚手架后以实际为准）

```text
vigilx/
├── AGENTS.md
├── README.md                # 项目入口与文档索引
├── docs/
│   ├── product-plan.md      # 产品规划
│   ├── prd/                 # PRD HTML（gitignore；版本化契约落 specs/）
│   ├── ai-dev-workflow.md   # 开发流水线
│   ├── specs/               # 规格
│   ├── adr/                 # 架构决策记录
│   ├── plans/               # 实施计划（file:line）
│   ├── reviews/             # 评审记录
│   ├── lessons.md           # 项目错题本（规则 + 证据 + Seen N×；三振晋升为门禁 / 约定）
│   └── reference/ui-screenshots/  # 第三方界面截图（本地保留，gitignore）
├── src/                     # SolidJS 前端
├── src-tauri/               # Rust 核心
├── .github/workflows/       # ci.yml / e2e-native.yml / release.yml（docs/ci-release.md）
├── e2e/                     # WebdriverIO（browser + native 两模式）
├── scripts/                 # install-skills.mjs · ci/check-env.mjs · 后续 ci/perf/e2e
├── .env.example             # 本地环境模板；真实值用 .env.local（gitignore）
├── .agents/skills/          # 第三方（本地恢复，gitignore）；项目专有 vigilx-* 随仓库提交
├── .claude/skills/          # Claude Code 入口（本地 junction，gitignore）
├── skills-lock.json         # skills 锁文件
└── package.json / pnpm-lock.yaml / tauri.conf.json
```

第三方 skills 由 `skills-lock.json` 固定，`node scripts/install-skills.mjs` 恢复到 `.agents/skills/` 并链接 Claude Code（不进 Git）。**项目专有 `vigilx-*` skill 随仓库提交**（见 Skills 节），`.agents/skills/vigilx-khalidzk` 为本地个人画像（gitignore）。只在以 `vigilx/` 为工作目录的会话里自动加载。工作区根 `.agents/skills/` 里的 `golang-*` 与本项目无关，勿用。

## 命令（M0 脚手架后回填）

| 用途 | 命令 |
|---|---|
| Windows 环境准备 | `pnpm setup:win`（幂等：Build Tools / Rust / WebView2 / Node / pnpm；加 `-CheckOnly` 只检查） |
| 安装依赖 | `pnpm install` |
| 恢复 Skills | `node scripts/install-skills.mjs` |
| 环境护栏 | `node scripts/ci/check-env.mjs` |
| PRD 契约门禁 | `node scripts/ci/check-prd-sync.mjs` |
| 测试红线扫描 | `node scripts/ci/check-no-skip.mjs`（CI hygiene 同款） |
| 第三方产品名红线 | `node scripts/ci/check-forbidden-terms.mjs`（CI hygiene 同款） |
| 工作流加固检查 | `node scripts/ci/check-workflows.mjs`（CI hygiene 同款） |
| 版本一致性 | `node scripts/ci/check-version-sync.mjs`（三处版本 = 当前行起点，如 `0.1.0`） |
| 行就绪度 | `node scripts/ci/check-release-readiness.mjs --line 0.1`（Stable 晋升门禁） |
| 更新器配置 | `node scripts/ci/check-updater-config.mjs`（公钥 / 通道端点） |
| PR 标题约定 | `node scripts/ci/check-pr-title.mjs`（CI 由 PR 标题传入） |
| PR 追溯 | `node scripts/ci/check-pr-trace.mjs`（CI 由 PR 正文 / 作者归属传入） |
| 安全评审门禁 | `node scripts/ci/check-security-review.mjs`（敏感模块 PR 必须带 security-reviewed 标签） |
| skills 完整性 | `node scripts/ci/check-skills-lock.mjs --strict`（pre-push） |
| 依赖许可证 | `cargo deny check licenses`（CI，白名单见 `src-tauri/deny.toml`） |
| 架构边界 | `node scripts/ci/check-boundaries.mjs`（组件不直连 Tauri；平台服务不反向依赖） |
| AGENTS 预算 | `node scripts/ci/check-agents-budget.mjs`（≤160 行；超出下沉到 skill / docs） |
| 发版产物版本断言 | `node scripts/ci/check-release-version.mjs --version <x.y.z> --dir <bundle>`（release 流水线） |
| 核心层纯净度 | `node scripts/ci/check-core-purity.mjs`（`vigilx-core` 不得依赖壳层 / 桌面 crate） |
| 性能探针 | `pnpm perf:build` → `pnpm perf:echo` / `pnpm perf:memory`；冷启动 / 空闲内存：`scripts/perf/mem-probe.ps1`（基线见 `docs/benchmarks.md`） |
| 索引同步 | `codegraph sync .`（会话开始；代码有改动后） |
| SSH 开发靶机 | `pnpm ssh-dev:up` / `ssh-dev:down`（Docker，仅 127.0.0.1:2222，`vigilx` / 占位密码；见 `docker/sshd/README.md`） |
| i18n 门禁 | `node scripts/ci/check-i18n.mjs`（zh-CN / en-US 键集合、占位符、ICU） |
| token 编译 / 对比度 | `pnpm tokens:build` 生成；`pnpm tokens:check` 校验无 diff + WCAG 对比度 |
| 禁止硬编码颜色 | `node scripts/ci/check-tokens.mjs`（组件只能用 semantic token） |
| 插件清单 Schema | `pnpm check:plugins`（`plugins/schema/plugin.schema.json`，ajv） |
| 开发 | `pnpm tauri dev` |
| 类型检查 | `pnpm ts:check` |
| 前端测试 | `pnpm test` |
| 前端覆盖率 | `pnpm test:coverage` |
| E2E | `pnpm e2e:browser`；原生：`pnpm e2e:native:build`（含 WDIO 桥接的 debug 二进制）→ `pnpm e2e:native` |
| Rust 检查 | `cd src-tauri && cargo fmt --all --check && cargo clippy --workspace --all-targets --all-features -- -D warnings && cargo test --workspace --all-features` |
| 依赖审计 | `pnpm --registry=https://registry.npmjs.org/ audit --prod --audit-level high`（显式官方源，镜像无 audit 端点；cargo audit 在 CI） |
| 体积门禁 | `node scripts/ci/check-size.mjs --platform windows --budget-mb 20 --dir src-tauri/target/release/bundle` |
| 桌面构建 | `pnpm tauri build` |
| 移动端 | `pnpm tauri android build` / `pnpm tauri ios build` |

## 测试（强制）

完整体系见 `docs/testing.md`。铁律：

- TDD：先写失败测试再实现；测试名描述行为（`parse_debian12_without_ss_degrades_to_partial_result`）。
- 禁止 `#[ignore]` / `it.skip` / `describe.skip` 留存；禁止为变绿改断言。
- 提交前必须全量单测、契约测试和流程测试通过；合并前 CI required checks、独立评审和 Windows 原生流程测试必须通过。禁止 `--no-verify`。
- 红线由 `.githooks/`（pre-commit / pre-push）在本地强制，`pnpm install` 自动启用；绕过钩子等于绕过红线。
- 公开仓库可提交内容中不得出现第三方竞品名及其来源账号（禁词清单见 `scripts/ci/check-forbidden-terms.mjs`，由门禁强制）；竞品分析一律用中性代号（竞品 A），原始资料只留本地（`docs/local/`、`docs/reference/ui-screenshots/`，均已 gitignore）。
- 代码与 PRD 内容或逻辑冲突时立即停止实现；先更新 PRD / spec / ADR 并获得确认。
- SSH 集成测试用进程内 russh 服务端 + 临时密钥，**不连真实主机**；测试夹具只用占位符。
- 监控采集协议（`collect.sh` 的 `key=value` 行）变更 = spec 变更，parser 与 `src-tauri/crates/vigilx-core/tests/fixtures/monitor/` 同步更新。
- 宣称完成前跑门禁 C（testing.md §11）并贴命令与结果。

## CI / 发布（ADR-0003：持续发版 + 双通道）

- `.github/workflows/`：`ci.yml`（PR 门禁 + gate）、`e2e-native.yml`（Windows 原生 E2E 为合并红线）、`release-edge.yml`（CI 在 main 成功后自动出 `v0.<行>.<n>` Pre-release + 签名更新器产物 + `channels/daily.json`）、`release-promote.yml`（PRD 行就绪 + CI/原生 E2E + 浸泡 24h → Latest + `stable.json`）、`release.yml`（手动重建已存在 tag）。
- 版本：仓库三处版本 = 当前行起点（M1 `0.1.0`、M2 `0.2.0`…），Edge 构建注入 `0.<行>.<run_number>`；改里程碑 = bump 版本的 PR。tag 不可复用、不可移动。
- PR 标题用 Conventional Commits（`feat(terminal): …` / `fix(ci): …` / `docs: …`，≤ 72 字符）+ 类型标签（feature/bug/ai/rdp/sync/ci/docs），决定 Release Notes 类目；实现某 PRD 条目的 PR 同时把 `requirements.json` 状态改为 implemented 并填 evidence。
- 分支保护必须要求 PR、required CI checks 和 Windows 原生 E2E；禁止 force push；stale review 失效。
- 所有 action 钉 commit SHA；顶层 `permissions: {}`；改流水线必须按 `docs/ci-release.md` §5/§6 用 `github-actions-hardening` skill 复审并用 `npx -y js-yaml` 校验。
- 发布：Edge 自动（Pre-release，不抢 Latest）；Stable 只能晋升（门禁见 ADR-0003）；更新包必须签名（私钥只在 GitHub Secrets）；不自动 push 代码。

## 编码约定

- **Rust**：clippy `-D warnings`；核心路径不 `unwrap` / `expect`，错误用类型化错误（`thiserror`）；异步统一 `tokio`；公开 API 写文档注释；模块按职责划分，不出现 `utils` 大杂烩。读取 / 解析 / 校验失败 = unknown：禁止用默认值冒充空结果，守门清单读不到就 fail closed，损坏文件先隔离再写；`Debug` 不得输出凭据。
- **TypeScript**：`strict`；写任何前端代码前先读 `solidjs-v2` skill（第三方锁定，勿改）。Solid 2 用 `createSignal` / `createStore`，不套 React 模式，也**禁止 1.x 写法**：`vite-plugin-solid`、`solid-js/web`、`mergeProps` / `splitProps`、单参 `createEffect`、解构 props、`classList`、`on:` / `attr:`。`jsxImportSource` 为 `@solidjs/web`。每个视图独立 lazy chunk；文件 kebab-case，组件 PascalCase。
- **平台服务（ADR-0004，强制）**：UI 文案一律 `useI18n().t(key, params)`（键来自 `src/lib/i18n/messages/zh-CN.json`，新增键必须同时补 en-US）；Rust 不写 UI 文案，错误用 `VigilxError::coded(code, 英文技术说明)`，前端 `describeError` 本地化；颜色只能用 semantic token（`--surface-*` / `--text-*` / `--accent` / `--status-*`），主题改 `src/styles/tokens/*.tokens.json` 后 `pnpm tokens:build`；可配置项进 `src/lib/settings/schema.ts`；新 UI 位置先在 `src/lib/extensions/slots.ts` 加插槽类型，再由 `register*` 登记，外壳只渲染插槽。
- **插件（ADR-0005，强制）**：插件只能运行在沙箱 Worker（无 Tauri IPC），能力以 `plugins/schema/plugin.schema.json` 的 `permissions` 枚举为准；任何新的宿主能力必须先改 Schema + spec，再写宿主实现；永不给插件开原生代码、凭据、SSH 直连。
- **IPC**：Rust command 命名 `snake_case`，事件名 `terminal://output` 风格；payload 类型在 `src/lib/ipc/` 与 Rust 结构体一一对应，改动两侧同步；监听必须先于触发事件的 invoke 注册。
- **文案**：中文优先、短；按钮 2–4 字；副标题一行说清。

## 工作流（强制）

- 按 `docs/ai-dev-workflow.md` 流水线：spec → ADR → plan → 批准 → 执行 → 评审 → 验证 → 提交。
- 没有批准的计划不写代码；评审用独立上下文；宣称完成前跑门禁命令并贴结果。
- 功能开发（feat）没有稳定 PRD requirement ID 不允许进入执行，feat PR 正文必须写明 PRD/NFR ID；fix / ci / docs / chore / refactor 等不要求 PRD（bug 的追溯对象是缺陷与"没有它会红的测试"）；外部贡献者按 `docs/contributors.md` 走「先查伤害」清单；提交体记录怎么验证。
- 授权短语："可以，执行吧" = 开始执行；"提交吧" = commit；push 需单独指令。

## 安全与边界

- 密钥、令牌、私钥、连接串不得出现在聊天、文档、提交、测试夹具中；测试一律用占位符。
- 开发期间不对真实远程主机执行破坏性命令；SSH 集成测试用本地容器或回环地址。
- RDP 协议库、剪贴板策略和文件传输兜底；S3 同步范围、加密与冲突策略，未形成 ADR 前不得实现。
- 只 commit 显式路径；不 push；不 force；不删除不属于本任务的文件。
- 读大文件用 `rg` / `slice`；有 `.codegraph/` 时先用 CodeGraph。
- **CodeGraph 新鲜度红线**：会话开始先 `codegraph sync .`；代码有改动后、依赖 `codegraph explore` 结论前先 `node scripts/ci/check-codegraph.mjs`（pre-commit / pre-push 自动执行）。索引过期（pending、重建、解析失败、extractor 版本不一致等门禁判定）时**不得凭旧索引下结论或改代码**。

## Skills

本项目 skills 清单与阶段映射见 `docs/ai-dev-workflow.md` §5。会话开始先看 `using-superpowers`，再按阶段选用对应 skill。
- 改代码前先读 `docs/lessons.md`（项目错题本）：每条 = 规则 + 证据 + `Seen N× (日期)`；同类教训出现 ≥3 次升格为门禁或编码约定。
本地协作画像 skill `vigilx-khalidzk`（源在 `docs/local/skills/`，junction 到 `.agents/skills/`，均不进 Git）：会话开始时先读它——它记录了维护者的决策协议、红线偏好与持续追加的纠正日志；追加日志是代理职责，修改其红线/画像正文需维护者确认。
