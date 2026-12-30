# VigilX · AI 编程开发模式（v0.4）

> 目的：规定人和 AI 代理在 VigilX 上如何协作——从需求到提交的固定流水线、每阶段的产物与门禁、用到的 skills、质量与安全边界。
> 适用：Codex / Claude Code 等代理；单代理串行或多代理并行皆可。
> 配套：本地 PRD `docs/prd/vigilx-prd.html`、产品规划 `docs/product-plan.md`；代理规则 `AGENTS.md`。

## 0. 原则

1. **PRD 先行、门禁推进**：没有 PRD requirement ID、批准的规格 / 计划，不写代码。
2. **产物即上下文**：规格、ADR、计划、评审记录都落盘在 `docs/`，代理之间靠文档交接，不靠聊天记忆。
3. **小步、可验证**：每个任务都有测试或验证命令；TDD 先于实现。
4. **实现与评审分离**：评审者用独立上下文（sub-agent），不信任实现者的自述，只看 diff + 规格。
5. **没验证不算完成**：构建 / 测试 / lint / 性能预算跑过才算完成，报告要贴命令与结果。
6. **安全边界不可逾越**：密钥不经过模型；不对真实主机做破坏性操作；不自动 push。

## 1. 角色

| 角色 | 职责 | 承担者 |
|---|---|---|
| 产品负责人 | 需求、优先级、门禁批准 | 人 |
| 规格作者 | 把需求写成 spec（目标 / 非目标 / 验收 / 接口） | 代理 A |
| 架构师 | 技术决策与 ADR | 代理 A 或独立代理 |
| 实现者 | 按计划编码、写测试 | 代理 B（可并行多个） |
| 评审者 | 对照规格与编码标准评审 diff | 独立代理 C（新上下文） |
| 验证者 | 跑门禁命令、性能预算、安全扫描 | 代理 D 或 CI |

单代理模式下同一代理切换角色，但评审必须开新上下文。

## 2. 流水线

| 阶段 | 输入 | 动作 | Skill | 产物 | 门禁 |
|---|---|---|---|---|---|
| 0 探索 | PRD requirement ID + 需求 | 读 PRD 摘要、product-plan、ADR、相关代码（有 `.codegraph/` 先用 CodeGraph） | — | 探索笔记（聊天内） | — |
| 1 澄清 | PRD / 需求 | 提问、给方案与取舍、列出决策点 | `brainstorming` | 决策清单 | 人确认方向 |
| 2 规格 | 决策 + PRD requirement ID | 写 spec：目标 / 非目标 / 验收 / 接口 / 风险 / PRD 追溯 | `spec-driven-development` | `docs/specs/NNNN-<feature>.md` | 规格通过 |
| 3 决策 | 规格中的技术选择 | 写 ADR：背景 / 选项 / 决定 / 后果 | `architecture-decision-records` | `docs/adr/NNNN-*.md` | ADR 接受 |
| 4 计划 | spec + ADR | 拆任务到 file:line，每步含验证方式 | `writing-plans` | `docs/plans/YYYY-MM-DD-<feature>.md` | **门禁 A：计划批准** |
| 5 执行 | 计划 | 按任务 TDD 实现；大计划用 sub-agent 分任务 | `executing-plans` / `subagent-driven-development` + `test-driven-development` | 代码 + 测试 | 每任务自测通过 |
| 6 调试 | 失败 | 复现 → 根因 → 修复 → 回归 | `systematic-debugging` | 根因说明 | 回归通过 |
| 7 评审 | diff | 两轴评审：编码标准 + 规格符合度；安全相关改动加扫描 | `requesting-code-review` → `code-review`；`open-code-review-delegate`；`security-diff-scan` | `docs/reviews/YYYY-MM-DD-<feature>.md` | **门禁 B：无阻塞项** |
| 8 验证 | 分支 | 构建测试 lint + 性能预算 + 手动场景 | `verification-before-completion` | 验证报告（命令 + 结果） | **门禁 C：验证通过** |
| 9 收尾 | 验证报告 | 提交拆分提案 → 等指令提交；PR 默认草稿 | — | commit(s) / PR | "提交吧" 才 commit；push 另行指令 |

阶段 1–4 允许往返；阶段 5 之后改规格必须回到阶段 2 更新 spec 并记录原因。

### 2.1 PRD 追溯与冲突协议

- PRD 是产品意图源，位置为 `docs/prd/vigilx-prd.html`；该目录按 `.gitignore` 不进 Git。公开仓库的 canonical 契约是 `docs/specs/requirements.json`。
- `docs/specs/` 是可提交、可评审、可被 CI 引用的版本化契约；spec 必须写出承接的 PRD requirement ID。
- 代码、spec、ADR、plan、PRD 有不一致或逻辑冲突时，**停止写代码**；先写冲突说明，更新 PRD / spec / ADR，确认后再回到阶段 2。
- 每个执行任务和内部 PR 必须提供追溯表：`PRD ID -> spec section -> plan task -> test name -> code path -> verification command`（外部贡献者按 `docs/contributors.md` 走「先查伤害」清单）。
- RDP 协议库、剪贴板策略、驱动器映射兜底，以及 S3 同步范围、加密与冲突策略，必须先在 ADR 固化；未批准不得实现。

### 2.2 每阶段的测试动作

| 阶段 | 测试动作 |
|---|---|
| 2 规格 | 写验收标准时同时写"每条验收对应的测试层级与用例名" |
| 4 计划 | 每个任务写明验证命令 + 预期结果（testing.md §11） |
| 5 执行 | TDD：先失败测试再实现；只跑目标测试，任务完成跑模块级全量 |
| 6 调试 | 先写失败测试复现根因（systematic-debugging） |
| 7 评审 | 检查测试质量：新行为有测试、无 skip、fixture 与协议一致、mock 与 bindings 一致 |
| 8 验证 | 跑门禁命令全集 + E2E（browser mode 必跑；合并前 Windows native 必跑） |

分层、工具、覆盖率与协议规范详见 `docs/testing.md`。

## 3. 授权短语

| 短语 | 含义 |
|---|---|
| "用方案 N" | 选定方向，继续走流水线到门禁 A |
| "可以，执行吧" / "开始吧" | 门禁 A 通过：按计划执行到门禁 C，中途不逐步请示 |
| "修吧" | 按评审意见修复并重新评审 |
| "提交吧" | 按提交拆分提案 commit（只 commit 显式路径） |
| "推吧" / "push" | push（默认不推） |

### 3.1 提交与合并红线

- **提交红线**：commit 前必须全量 Rust / TS 单测与集成、IPC 契约、类型检查、lint、浏览器流程 E2E、依赖审计通过；由 `.githooks/pre-commit` / `pre-push` 强制（`core.hooksPath` 由 `pnpm install` 的 prepare 自动写入）；禁止 `--no-verify`。
- **合并红线**：merge 前必须 CI required checks 全绿、独立评审无阻塞项、Windows 原生 E2E 通过；安全相关 diff 必须扫描通过。
- **测试红线**：禁止新增 skip / ignore；flaky 是合并阻断项，修复根因前不得移入 nightly 规避。
- CI 是最终权威；本地 pre-commit / pre-push hook 是提前失败机制，不能替代 required checks。
## 4. 上下文工程

- **AGENTS.md 分层**：工作区根（通用）→ `vigilx/AGENTS.md`（项目规则）。项目规则只放不变的东西：栈、命令、约定、边界。
- **事实与意图分层**：产品意图优先级为 PRD > spec > ADR > plan > 聊天；运行事实以代码、测试和日志为准。冲突时先停止实现，修订文档后重新批准，不允许“边写代码边解释”。
- **定位代码**：有 `.codegraph/` 先 CodeGraph，其次 `rg`；读文件用 `outline` / `slice`，不整文件塞入。
- **索引新鲜度（红线）**：会话开始 `codegraph sync .`；依赖检索结论前 `node scripts/ci/check-codegraph.mjs`；钩子自动 sync + 校验。索引过期时先 sync 再下结论。
- **索引工具链**：CodeGraph 是可选 AI 工具，由 `pnpm setup:codegraph` 安装固定版本并初始化本机索引；升级 CLI 后先 `codegraph sync .`，若提示重建则 `codegraph index .`，再跑门禁。`.codegraph/` 是本机资产，不进 Git。该工具不是 `agent-database-cli`；后者只用于本机数据库访问，配置与密钥留在用户目录，永不提交。
- **大输出**：构建 / 测试日志用 compact 过滤，只保留错误行。
- **文档同步**：每个阶段结束更新对应文档，不把结论只留在聊天里。
- **拆分**：任务超过一个上下文窗口时，把计划拆成独立任务，用 sub-agent 隔离上下文。

## 5. Skills 映射

`vigilx/skills-lock.json` 固定 22 个第三方 skills；`node scripts/install-skills.mjs` 恢复到项目级 `vigilx/.agents/skills/`，并链接 Claude Code。这些目录不进 Git。
注意：这些 skill 只在以 `vigilx/` 为工作目录的会话里自动加载；在工作区根开会话不会带上它们，这是有意的隔离。

| 类别 | skill | 来源 | 用在 |
|---|---|---|---|
| 工作流 | `using-superpowers` | obra/superpowers | 会话开始时决定调用哪个 skill |
| | `brainstorming` | obra/superpowers | 阶段 1 |
| | `spec-driven-development` | addyosmani/agent-skills | 阶段 2 |
| | `architecture-decision-records` | wshobson/agents | 阶段 3 |
| | `writing-plans` / `executing-plans` | obra/superpowers | 阶段 4 / 5 |
| | `subagent-driven-development` | obra/superpowers | 阶段 5 多代理 |
| | `test-driven-development` | obra/superpowers | 阶段 5 |
| | `systematic-debugging` | obra/superpowers | 阶段 6 |
| | `requesting-code-review` | obra/superpowers | 阶段 7 |
| | `code-review` | mattpocock/skills | 阶段 7 两轴评审 |
| | `verification-before-completion` | obra/superpowers | 阶段 8 |
| Tauri | `tauri-v2` | nodnarbnitram/claude-code-extensions | 配置、command、IPC、插件 |
| | `tauri-security` | full-stack-skills/tauri-skills | capabilities / 权限最小化 |
| Solid | `solidjs-v2` | khmm12/solidjs-v2-skills | Solid 2 写法、store、异步 |
| Rust | `rust-style-clippy` / `rust-testing` / `rust-concurrency` / `rust-observability` | full-stack-skills/rust-skills | Rust 核心编码 |
| 前端测试 | `vitest-testing` | secondsky/claude-skills | 前端单测 |
| CI | `github-actions` | callstackincubator/agent-skills | 工作流编写 |
| | `github-actions-hardening` | github/awesome-copilot | 工作流安全评审 |

全局已装、本项目直接用：`frontend-design`、`tailwind-4-docs`、`vite`、`open-code-review-delegate`、codex-security 系列（`assess-patch-risk` / `security-diff-scan` / `verify-fix` / `threat-model`）。

待沉淀的项目专有 skill（M0–M2 期间写成 `vigilx/.agents/skills/vigilx-*`）：

| skill | 内容 |
|---|---|
| `vigilx-russh-ssh` | russh 连接、跳板链、agent / keyboard-interactive 认证的坑与模式 |
| `vigilx-monitor-script` | `/proc` 采集脚本、输出协议、解析与降频策略 |
| `vigilx-xterm` | 分屏、广播、搜索、移动端软键盘与附件键行 |
| `vigilx-ai-tools` | 工具集、风险分级、审批执行器、审计写入的实现约定 |

## 6. 质量门禁命令

| 范围 | 命令 | 通过标准 |
|---|---|---|
| Rust | `cargo fmt --check` · `cargo clippy --workspace --all-targets --all-features -- -D warnings` · `cargo test --workspace --all-features` | 0 警告，测试全绿 |
| IPC 契约 | `cargo test export_bindings && git diff --exit-code -- src/lib/ipc/bindings` | 无 diff |
| 前端 | `pnpm ts:check` · `pnpm lint` · `pnpm test:coverage` | 0 错误，覆盖率不低于基线 |
| 单测 / 契约 | `cargo test --workspace --all-features` · `pnpm test:coverage` · bindings diff 检查 | 全绿；覆盖率不低于基线 |
| 流程 E2E | `pnpm e2e:browser`（commit / PR）；`pnpm e2e:native`（合并前 Windows 必跑，M3 前不要求 Android） | 全部路径通过 |
| 依赖审计 | `pnpm --registry=https://registry.npmjs.org/ audit --prod --audit-level high`（显式官方源：npmmirror 等镜像无 audit 端点）；cargo audit 在 CI（`taiki-e/install-action` 预编译 `cargo-audit`） | 无高危 |
| 打包体积 | `node scripts/ci/check-size.mjs --platform … --budget-mb … --dir … [--enforce]` | ≤ product-plan §7.4 |
| 移动端 | `pnpm tauri android build --apk …`；手工清单见 testing.md §9 | 真机安装并启动 |
| 性能 | 空闲内存 / 冷启动 / 回显延迟 | product-plan §7.4 |
| PRD 追溯 | `node scripts/ci/check-prd-sync.mjs` | manifest、spec、plan 和本地 PRD ID 集合一致 |
| 版本一致性 | `node scripts/ci/check-version-sync.mjs` | `package.json` / `tauri.conf.json` / `Cargo.toml` 三处 SemVer 一致（= 当前行起点） |
| 行就绪度 | `node scripts/ci/check-release-readiness.mjs --line 0.1` | 该行 PRD 条目全部 `implemented` / `deferred`（带原因）；Stable 晋升前必跑 |
| 更新器配置 | `node scripts/ci/check-updater-config.mjs` | `plugins.updater.pubkey` 已填且为 minisign 公钥；端点指向 `channels` 分支 |
| PR 标题 | `node scripts/ci/check-pr-title.mjs`（CI） | Conventional Commits：`feat(terminal): …`（≤ 72 字符） |
| PR 追溯 | `node scripts/ci/check-pr-trace.mjs`（CI） | 内部 PR：PRD/NFR ID + 追溯表；外部 PR：先查伤害清单；依赖升级豁免 |
| 安全评审 | `node scripts/ci/check-security-review.mjs`（CI） | 敏感模块改动必须带 security-reviewed 标签 |
| skills 完整性 | `node scripts/ci/check-skills-lock.mjs --strict` | lock 内 skill 全部已安装；无未登记目录 |
| 依赖许可证 | `cargo deny check licenses`（CI） | 允许清单见 `src-tauri/deny.toml`（含 MITNC 与 LicenseRef-ring） |
| 架构边界 | `node scripts/ci/check-boundaries.mjs` | 导入方向无违例（组件→ipc→Tauri；平台服务为叶子） |
| AGENTS 预算 | `node scripts/ci/check-agents-budget.mjs` | ≤160 行，超出即下沉 |
| CodeGraph 新鲜度 | `node scripts/ci/check-codegraph.mjs`（钩子自动；未装 CLI 则跳过） | 无 pending / mismatch / rebuild；索引 complete；无待重索引与解析失败；extractor 版本一致 |
| i18n 门禁 | `node scripts/ci/check-i18n.mjs` | zh-CN / en-US 键集合一致、ICU 占位符一致、全部可解析 |
| 主题 token | `pnpm tokens:check` · `node scripts/ci/check-tokens.mjs` | 生成文件无 diff；两套主题对比度 ≥ WCAG AA；组件无硬编码颜色 |
| 插件清单 | `pnpm check:plugins` | 示例插件通过 JSON Schema 与语义校验 |
| 环境变量 | `node scripts/ci/check-env.mjs` | `.env.example` 只有占位符；`.env*` 非 example 被忽略；tracked 文件无密钥特征 |
| 第三方产品名红线 | `node scripts/ci/check-forbidden-terms.mjs` | 可提交文件集合（tracked + 未忽略）中 0 处禁词（清单见脚本本体） |
| 门禁脚本自测 | `pnpm test`（含 `scripts/ci/*.test.mjs`） | no-skip / workflow 加固 / 体积门禁脚本的用例全绿 |
| 工作流加固 | `node scripts/ci/check-workflows.mjs` | 顶层 `permissions: {}`、无 `pull_request_target`、action 全部钉 40 位 SHA、run 无可控输入插值 |
| 安全 | 改动触及 ssh / RDP / 同步 / 凭据 / AI / 审计时：`security-diff-scan` + `verify-fix` | 无高危 |

CI 跑的是同一套命令（`docs/ci-release.md`）；本地门禁 = CI 的最小复现。

## 7. 多代理模式

- **何时拆**：计划中任务相互独立（如 SFTP 与监控）；或需要独立评审。
- **怎么拆**：实现者按任务领上下文（spec + 计划片段 + 相关文件清单），不共享彼此聊天；评审者只拿 diff + spec + 编码标准 + 测试报告。
- **合并**：主代理按计划顺序整合，每合并一个任务跑一次对应门禁。
- **并行上限**：同时不超过 3 个实现代理；共用工作树时按文件边界分工，避免冲突。
- **等待类任务必须委派（2026-12-29 固化）**：CI 轮询、长时构建、远端验证等纯等待工作，主会话派**只读子代理**轮询并汇报，主会话继续推进不依赖该结果的工作（规划、收口、下一片）。子代理只报告不操作：修复、打标签、push 仍由主会话执行并经用户授权。实测（PR #41）：子代理盯 CI 的同时主会话完成 AI-002/003 收口，零阻塞。
- **push / 合并等待不阻塞规划（2026-12-30 固化）**：用户已明确授权 push 与合并指定分支/PR，且本地门禁、CI、独立评审、Windows 原生 E2E 全绿后，主会话可把“push → 创建 PR → 监控 CI → squash 合并 → 核验”整条链委派给单任务子代理，自己继续做下一阶段规划。子代理不得删分支、不得产生新提交、不得绕过门禁；授权不明确、分支/PR 不匹配或状态非 `MERGEABLE/CLEAN` 时必须停下回报。
- **独立评审必须换上下文**：安全评审 / 代码评审由与实现者不同的子代理执行，只拿 diff + spec + ADR；评审员不得修改文件。

## 8. 提交与 PR

- 只 commit 显式路径；多模块分开提交。
- 提交信息：中文主题，格式 `<模块>: <做了什么>`（如 `ssh: 跳板链连接与 keepalive`），正文写动机与验证。
- **PR 标题约定**：Conventional Commits，≤ 72 字符（`feat(terminal): 多会话分屏` / `fix(ci): …` / `docs: …`；类型 feat|fix|docs|ci|build|test|refactor|perf|chore|revert|style，scope 可选）。门禁 `check-pr-title.mjs`；标题决定 Release Notes 类目（ADR-0003 §2.4）。不再要求 `[M<n>][PRD-ID]` 前缀（PRD 在本地不进仓库，外部贡献者拿不到；里程碑用 GitHub Milestones）。
- **PR 标签**（决定 Release Notes 类目，见 `.github/release.yml`）：`feature` / `bug` / `ai` / `rdp` / `sync` / `ci` / `docs`；不希望进 Notes 的打 `skip-release`。PR 同时挂 GitHub Milestone（M0 … M4）。
- **PR 创建唯一入口**：`node scripts/dev/pr-create.mjs`（`gh pr create` 后立刻本地跑标题 / 追溯 / 敏感路径预检，失败即非 0）。直接用 `gh pr create` 等于绕过预检（lessons §15：PR #41 因此在 CI 上多跑一轮）。触及敏感路径（`.github/`、`**/ssh`、`src/lib/ipc`、capabilities）时必须先完成独立安全评审，再以 `--security-reviewed` 创建；评审结论写进 PR 正文。
- **PRD 状态流转是 PR 的一部分**：实现某条目的 PR 把 `docs/specs/requirements.json` 中该条 `status` 改为 `implemented`，并填 `tests` / `code` / `evidence`（PR 号 / run 链接）；决定不做则改 `deferred` 并写 `deferredReason`。`check-prd-sync.mjs` 强制这些规则。
- PR 默认草稿；描述含 spec / plan 链接、验证报告、残余风险。
- PR 描述必须包含 PRD 追溯表；没有 requirement ID 或验证证据的 PR 不进入评审。
- PR CI 必须绿（同一套门禁命令，见 `docs/ci-release.md`）；红着不合并。
- 不自动 push；不自动合并。

## 9. 反模式

- 跳过 spec / plan 直接改代码；计划没有 file:line 和验证方式。
- 评审者和实现者是同一上下文；评审只看自述不看 diff。
- 没跑门禁就说"完成"；只贴测试通过不贴命令。
- 把整文件、整日志塞进上下文。
- 在真实主机上测试危险命令；把密钥 / 令牌贴进聊天或文档。
- 未经"提交吧"就 commit；未经指令 push。

## 10. 完成定义（DoD）

- [ ] 代码：`cargo fmt --check` / `cargo clippy -D warnings` / `pnpm ts:check` / `pnpm lint` 全绿
- [ ] 测试：新行为有测试且通过；无 `#[ignore]` / `.skip`；覆盖率不低于基线
- [ ] 契约：bindings 有 diff 时为刻意变更，已重导出并提交
- [ ] E2E：受影响路径 browser mode 通过
- [ ] 文档：spec / plan / ADR 落盘；协议变更已同步 fixtures、parser、bindings
- [ ] PRD：涉及的需求条目状态已更新（implemented 带 evidence / deferred 带原因），`check-prd-sync` 通过
- [ ] 安全：触及敏感模块已跑 `security-diff-scan` / `verify-fix`；无密钥入仓
- [ ] 评审：docs/reviews/ 有本功能的独立评审记录（模板 docs/reviews/template.md），阻塞项已清零
- [ ] CI：PR CI 绿（含 PR 标题 / 追溯表 / 安全评审门禁）
- [ ] 报告：验证报告贴命令与结果，不贴"测试都过了"这种空话
- [ ] 连续性：`docs/local/now.md` 已更新（做到哪 / 下一步 / 悬而未决）；本阶段卡点已沉淀为 `vigilx-*` skill 或 `lessons.md`

## 11. 第一次实践：M0 验证任务

按本流水线走一遍：PRD（`docs/prd/vigilx-prd.html`，v0.4）→ spec（M0 Windows 验收：包体 / 内存 / 冷启动 / 回显 / SSH 连通 / CI 首跑 / PRD 追溯门禁）→ plan（安装 rustup、脚手架、russh 连接、xterm 回显、监控脚本、提交与合并 gate、CI 首跑）→ 执行 → 评审 → 验证报告 → 等提交指令。RDP、S3 同步、Android 真机和移动端手工清单均不进入 M0。
