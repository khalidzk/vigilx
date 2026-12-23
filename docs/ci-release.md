# VigilX · CI 与发布（v0.2 · 持续发版）

> 目的：说明 `.github/workflows/` 五条流水线怎么跑、怎么改、怎么发版（模型见 ADR-0003）。测试内容见 `docs/testing.md`。
> 版本流：`0.<行>.<构建号>`（行 = 里程碑 M1→0.1 … M4→0.4，1.0 = 稳定承诺行）；Edge 每次 main 合入自动发 Pre-release，Stable 由晋升产生。
> 现状：M0 只验证 Windows 桌面；Android 发布在 M3 后按 ADR 另立（当前流水线不含 Android job）。

## 1. 流水线总览

| workflow | 文件 | 触发 | jobs | 产物 |
|---|---|---|---|---|
| CI | `ci.yml` | push main / `release/**` · PR → main / `release/**` · 手动 | hygiene · frontend · rust(ubuntu+windows) · monitor-script · security · e2e-browser · bundle-linux · bundle-windows · gate | coverage、monitor live fixtures、bundle-*-ci |
| E2E native | `e2e-native.yml` | PR / push（main、`release/**`）· 手动 | windows-native（PR 必跑）；linux-native（仅 push / 手动） | e2e 日志 |
| Release (edge) | `release-edge.yml` | `workflow_run`：CI 在 main 成功后 | guard（版本 / 签名密钥）→ desktop 三平台（版本注入包内 + 产物版本断言）→ publish（构建全绿后才打 tag → 草稿 → 上传 → 校验和 / daily.json → 发布 Pre-release） | `v0.<行>.<n>` tag + Pre-release + 签名更新器产物 |
| Release (promote) | `release-promote.yml` | 手动（tag / urgent / highlights） | PRD 行就绪 + CI/原生 E2E + 浸泡 → 翻 Latest → stable.json → 关 Milestone | Stable Release + `channels/stable.json` |
| Release (rebuild) | `release.yml` | 手动（已存在 tag） | guard → desktop 三平台（clobber）→ checksums（刷新通道文件） | 重建后的 Release 资产 |

## 2. CI 细则

- **权限模型**：顶层 `permissions: {}`（默认拒绝），job 级最小授权；checkout `persist-credentials: false`。
- **缓存**：pnpm（setup-node `cache: pnpm`）、`Swatinem/rust-cache`（workspaces: src-tauri）。
- **超时**：frontend 20m · rust 45m · monitor-script 20m · security 15m · e2e 25m · bundle 40m。
- **矩阵**：rust 在 ubuntu + windows 双平台跑（Windows 是主战场）；`fail-fast: false` 看全貌。
- **hygiene**：`check-env` / `check-prd-sync` / `check-no-skip`（测试红线）/ `check-workflows`（permissions、SHA 钉死、插值）/ `git diff --check` / gitleaks（v3.0.0 SHA 钉死，个人仓库免 license）。
- **gate**：聚合所有 CI job；分支保护唯一 required check 名为 `CI / gate`。
- **体积门禁**：CI / PR 阶段 `check-size.mjs` 不带 `--enforce` 只报告，M2 起加 `--enforce`；预算见 §4。

### 2.1 提交、合并与发布红线

- **提交红线**：commit 前全量单测、集成 / 契约、类型检查、lint、浏览器流程 E2E 和依赖审计必须通过；禁止 `--no-verify`。
- **环境与契约红线**：`.env.example` 只有占位符；`.env`、`.env.local`、`.env.*.local` 和证书 / 密钥文件必须忽略；本地 pre-commit 与 CI hygiene 都跑 `check-env.mjs`、`check-prd-sync.mjs`、`check-no-skip.mjs`、`check-workflows.mjs` 和 gitleaks。Secret Scanning / Push Protection 对公开仓库默认开启，Settings → Code security 里核对。
- **合并红线**：merge 前必须配置分支保护，要求 PR、required CI checks、Windows 原生 E2E、独立评审无阻塞项；禁止 force push，stale review 失效。
- **发布红线**：Edge 只在 CI（gate）全绿后自动出版本，且必须有签名私钥（未签名更新包禁止发布）；Stable 只能由 `release-promote.yml` 晋升，门禁 = PRD 行就绪 + CI / 原生 E2E 成功 + 浸泡 24h；tag 不可复用、不可移动。
- **本地钩子**：`.githooks/`（`core.hooksPath` 由 `pnpm install` 的 prepare 脚本写入）；pre-commit = 提交红线全集，pre-push = 全量重跑。
- **pnpm audit 与镜像**：本机 registry 可能是 npmmirror（无 `/-/npm/v1/security/advisories/bulk` 端点），钩子里显式 `pnpm --registry=https://registry.npmjs.org/ audit …`；CI 用默认源不受影响。

## 3. Release 细则（持续发版 + 双通道）

- **版本**：`0.<行>.<构建号>`。行来自仓库版本（`package.json` / `tauri.conf.json` / `Cargo.toml` 三处一致，`check-version-sync.mjs` 守卫，如 `0.1.0`；当前 M0 = `0.0.1`，行 `0.0`）；构建号 = `release-edge.yml` 的 `run_number`。构建时把版本经 `--config {"version":…}` 合并进 tauri.conf（安装包文件名、exe 版本资源、updater 的 `current_version` 都由它决定），同时设 `VIGILX_BUILD_VERSION`（`AppInfo.version`）；不改仓库文件。`check-release-version.mjs` 断言产物文件名带该版本，防止 tag 与包内版本脱钩。行切换（M1 结束）= 一个 bump 版本的 PR。
- **Edge**（`release-edge.yml`，`workflow_run` 守卫：同仓 + main + success）：
  - guard：版本解析 → `check-updater-config.mjs`（公钥 / 端点）→ 签名私钥必须存在。**不建 tag**（只读权限）。
  - desktop：复合动作 `.github/actions/build-release`（三平台；`--config src-tauri/tauri.release.conf.json --config <version 注入>` 开启更新器产物 + 签名并注入版本；size gate `--enforce`；`check-release-version.mjs` 产物版本断言；只上传 artifact，`inputs` 一律经 env 进脚本）。
  - publish：三平台全部成功后才创建 annotated tag（已存在即终止；tag 不复用，构建失败不留孤儿 tag）→ 草稿 Release → 上传产物 → `SHA256SUMS.txt` → `release-artifacts.mjs`（平台 ↔ 产物 ↔ `.sig`）→ `release-channels.mjs` 生成 `daily.json` → GitHub `generate-notes`（类目见 `.github/release.yml`）+ Install 区的最终 Notes → 以 **Pre-release** 发布（不抢 Latest）→ 推送 `channels` 分支 `daily.json`。
- **Stable 晋升**（`release-promote.yml`）：tag 必须是纯 `vX.Y.Z`；门禁 = `check-release-readiness.mjs --line X.Y`（该行 PRD 条目全部 implemented / deferred 带原因）+ 该 commit `CI` 与 `E2E (native)` 成功 + Edge 发布 ≥ 24h（`urgent` 跳过）→ `--prerelease=false --latest`（亮点可追加到 Notes 顶部）→ 按实际 asset 重建 `stable.json` → 关闭对应 Milestone（标题以 `M<n> ` 开头）。
- **重建**（`release.yml`）：仅 `workflow_dispatch` 指定已存在 tag，三平台 `--clobber` 覆盖资产；若 `channels` 的 daily/stable 指向该版本则同步刷新。
- **更新器挂钩**：`tauri-plugin-updater`（Rust 侧 command `check_for_updates` / `install_update`），端点 `https://raw.githubusercontent.com/khalidzk/vigilx/channels/{daily,stable}.json`，签名校验由插件按 `plugins.updater.pubkey` 强制；pubkey 为空时命令返回 Config 错误、Edge guard 直接失败。UI（通道切换 / 重启提示）在 M2 PRD-SET-006 完成。
- **Android / iOS**：M3 后另立 ADR 接入（Android 需 `tauri android init` + `VIGILX_ANDROID_ENABLED` 变量；iOS 需开发者账号）。

## 4. 体积门禁

- 脚本：`node scripts/ci/check-size.mjs --platform <linux|macos|windows|android> --budget-mb N --dir <bundle 目录> [--enforce]`；按扩展名找产物，写 `$GITHUB_STEP_SUMMARY`，`--enforce` 时超预算 exit 1。
- CI 的 bundle job 与 Edge 都用 `--enforce`（2026-12-23：report-only 让 Linux AppImage 81MB 一路绿灯，到 Edge enforce 才拦）。根因与修复：`src-tauri/Cargo.toml` 增加 `[profile.release] strip = "symbols"`（未剥离符号的 Linux 二进制 81MB）。
- 预算：桌面 20MB / APK 12MB（`docs/product-plan.md` §7.4）。
- 超预算处理：先优化（删依赖、压缩资源、字体子集化），调预算必须改 spec + ADR，禁止悄悄放宽。

## 5. 安全加固规则（写 / 改 workflow 必须遵守）

- 所有 action 用完整 40 位 commit SHA 钉死；dependabot 每周提更新 PR。
- 顶层 `permissions: {}`；按 job 最小授权；禁止 `write-all`。
- `run:` 脚本不直接插值可控输入（`github.event.*`、`head_ref`、`inputs.tag` 等）——一律经 `env:` 传入再加引号使用。
- 不用 `pull_request_target` / `workflow_run` 跑不可信代码；fork PR 天然无 secrets。
- 每次改动用 `github-actions-hardening` skill 全文过一遍（触发器信任级别、注入、权限、SHA、secrets）。
- ruleset 必需检查的 `context` 必须精确等于 check run 名（`gate`、`windows-native`）并绑定 `integration_id: 15368`（GitHub Actions）；"工作流 / 任务"写法在 rulesets 下不会被识别（2026-12-23 实测）。空仓库 bootstrap：ruleset 对 `~DEFAULT_BRANCH` 且 `do_not_enforce_on_create: false` 时首次推送也会被拒，需临时 `enforcement=disabled` → 推 init 提交 → 立即恢复 `active` 并逐字段核对。
- `uses: ./.github/actions/*` 的 job 之前必须先 `actions/checkout`（本地 composite 文件要先在磁盘上）。
- 夜间复盘（`nightly-review.yml`，每天 03:17）：收集过去 24h 的提交 / workflow 失败 / 重跑 / 返工信号与未绿 PR，更新 label `nightly-review` 的滚动 issue；教训由维护者确认后写进 `docs/lessons.md`（三振晋升）。

## 6. 改流水线的流程

1. 按 `github-actions` + `github-actions-hardening` 两个 skill 写 / 改。
2. 本地校验：`node scripts/ci/check-workflows.mjs`（加固规则 + YAML 语法，CI hygiene 跑同一脚本），再用 `npx -y js-yaml .github/workflows/<file>.yml` 复核。
3. 首跑：`workflow_dispatch` 手动触发；release 用临时 tag（如 `v0.0.0-test`，版本由流水线自动注入，无需手改 tauri.conf）验证后删除 tag 与草稿。
4. action 更新：接受 dependabot PR 前看 release notes，重跑加固复审。
5. 重大变更（权限、矩阵、签名）补 ADR。

## 7. Secrets

| secret | 用途 | 何时配 |
|---|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` / `_PASSWORD` | 更新器产物签名（minisign）；**Edge 发版必需**，缺失时 guard 直接失败 | 首次 Edge 发版前（一次性） |
| `WINDOWS_CERTIFICATE_*`、`MACOS_CERTIFICATE_*`、`APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID` | 安装包签名与公证 | 正式分发（P2/P3） |
| `ANDROID_KEYSTORE_BASE64` / `_PASSWORD` / `_ALIAS` | APK 签名 | 正式分发（当前 CI 出未签名 APK） |

配置原则：最小作用域、只读仓库、定期轮换；私钥永不经手聊天（AGENTS.md 红线）。
- 本地开发：复制 `.env.example` 为 `.env.local`；`VITE_` 变量会进前端 bundle，只能放公开配置。真实凭据优先使用系统钥匙串；CI 只使用 GitHub Secrets。
- **更新器密钥初始化（用户本机一次性，私钥不经过代理）**：
  1. `pnpm tauri signer generate -w $HOME/.vigilx/vigilx-updater.key`（设一个密码，记到密码管理器；私钥文件留在本机，勿入仓库）。
  2. `gh secret set TAURI_SIGNING_PRIVATE_KEY < $HOME/.vigilx/vigilx-updater.key`；`gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --body "<密码>"`。
  3. 把公钥（`*.key.pub` 中 base64 那一行，可公开）填入 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`，PR 合入后 `node scripts/ci/check-updater-config.mjs` 应通过。
  4. 公钥一旦发布就不可更换（老版本只信任它）；更换 = 新密钥 + 让所有用户先升到含新公钥的版本。

## 8. 首跑验证清单（M0 落地后）

- [ ] `rust` job：两平台 `cargo test` 全绿（首次编译慢，rust-cache 生效后 <15m）
- [ ] `hygiene` job：check-env / check-prd-sync / check-no-skip / check-workflows / gitleaks 全绿
- [ ] `bundle-windows`：Windows 包体报告输出
- [ ] `gate`：所有 job 通过后转绿；任一 job 失败时 gate 红
- [ ] bindings 检查：导出文件提交后无 diff
- [ ] `monitor-script`：5 容器输出可解析
- [ ] `e2e-browser`：全部已实现路径绿（M0：终端回显 1 条；新增路径随功能补）
- [ ] `bundle`：体积报告输出且 ≤ 预算
- [ ] `e2e-native`：Windows 合并前通过；Linux 可保留在 main / 发布演练
- [ ] 分支保护：PR、required checks（CI gate + Windows native E2E）、禁止 force push、stale review 失效
- [ ] release 演练：`workflow_dispatch` + 测试 tag（版本自动注入）→ 草稿 Release 出现 → 删除 tag 与草稿
- [ ] Edge 首跑：main 合入后自动出现 `v0.0.<n>` Pre-release，asset 含 `.sig`，`channels/daily.json` 已更新，Notes 有分类与 Install 区
- [ ] promote 演练：对未完成的行执行应被 `check-release-readiness` 拒绝（退出码 1）

## 9. 仓库设置（gh 命令清单，需仓库管理员）

首次 push 前先装好 gh 并登录；分支保护 ruleset 不依赖分支存在，可提前创建：

```bash
# 1) 安装与登录（本机执行；token 存 Windows 凭据管理器，不要贴给任何人）
winget install --id GitHub.cli --exact
gh auth login   # 选 GitHub.com → HTTPS → Login with a web browser，浏览器里输入一次性 code
gh auth status && gh api user -q .login

# 2) 开启私密漏洞报告（SECURITY.md 的入口）
gh api --method PUT repos/khalidzk/vigilx/private-vulnerability-reporting

# 3) 创建分支保护 ruleset（required checks：CI / gate + E2E (native) / windows-native）
gh api --method POST repos/khalidzk/vigilx/rulesets \
  --input .github/branch-protection.ruleset.json

# 4) 创建 release environment（5 分钟中止窗口；单人维护者不要配 required reviewers，无法自审）
echo '{"wait_timer":5}' > .tmp/release-environment.json
gh api --method PUT repos/khalidzk/vigilx/environments/release --input .tmp/release-environment.json

# 5) 标签（Release Notes 分类）+ Milestones + release/* ruleset（已执行）
gh label list --limit 30
gh api repos/khalidzk/vigilx/milestones --jq '.[] | "\(.number) \(.title)"'
gh api --method POST repos/khalidzk/vigilx/rulesets --input .github/release-branches.ruleset.json

# 6) 首次 push 后核对
gh api repos/khalidzk/vigilx/rulesets --jq '.[].name'
gh api repos/khalidzk/vigilx/environments/release --jq '.name, .protection_rules'
```

`.github/branch-protection.ruleset.json` 内容：require PR（单人维护 `required_approving_review_count: 0`）、conversation resolution、linear history、禁止删除与 force push、required status checks（strict = 分支须最新）。

状态（2026-12-22）：私密漏洞报告 `enabled`；ruleset `main-protection`（30190418）与 `release-lines`（30193753，`refs/heads/release/*`）均 `active`；environment `release`（wait_timer 5）；12 个标签、5 个 Milestone（#1 M0 验证 … #5 M4 编排 / 告警）已建；本机 gh 2.108 已登录 `khalidzk`（HTTPS），`origin` 保持 SSH。更新器密钥已初始化（公钥在 `tauri.conf.json`，私钥只在 GitHub Secrets；`check-updater-config.mjs` 守卫）。
