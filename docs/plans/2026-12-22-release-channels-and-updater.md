# PLAN · 持续发版、双通道与更新器（SPEC-0002 / ADR-0003）

> 日期：2026-12-22 · 状态：已批准并落地（2026-12-22）。§1.1–§1.4 全部完成并通过门禁；§1.5 仓库设置已执行（12 标签 / 5 Milestones / `release/*` ruleset），**更新器签名密钥初始化待用户一次性操作**（`docs/ci-release.md` §7）。首跑验证（§4 验收）待首次 push 后进行。

## 1. 任务与验证

### 1.1 PRD / manifest

- PRD：新增 `PRD-REL-001 / 002 / 003` 行（发布章节表），`data-milestone` 落到全部 requirement 行。
- `docs/specs/requirements.json`：`releases[]` 改为行（`line` + `status`），`requirement.release` = 行；`PRD-SET-006` 指向 SPEC-0002。
- 验证：`node scripts/ci/check-prd-sync.mjs`。

### 1.2 门禁脚本（TDD）

- `check-version-sync.mjs` / `check-release-readiness.mjs` / `release-notes.mjs` / `release-channels.mjs` / `check-updater-config.mjs`，各带 vitest 用例。
- `check-prd-sync.mjs` 重构为可导出 `validateManifest` 并补用例；`check-workflows.mjs` 增加 `workflow_run` 精确形态规则与用例。
- 验证：`pnpm test`。

### 1.3 workflow

- 新建 `.github/actions/build-release/action.yml`（composite：checkout → 注入版本 → tauri build（release 配置）→ 体积门禁 → 上传 artifact）。
- `release-edge.yml`（workflow_run 守卫 → prepare：版本/tag/draft → desktop 矩阵 → channels + 发布 pre-release）。
- `release-promote.yml`（dispatch：readiness + CI/原生 E2E + 浸泡 → 翻 Latest → stable.json → 关 milestone）。
- `release.yml` 改为仅 `workflow_dispatch` 重建；`ci.yml` hygiene 加 `check-version-sync`；`ci.yml` / `e2e-native.yml` 加 `release/**` 触发。
- `.github/release.yml`（标签分类）；`.github/release-branches.ruleset.json`。
- 验证：`node scripts/ci/check-workflows.mjs` + `npx -y js-yaml` 全部文件。

### 1.4 Rust / 前端

- `tauri-plugin-updater` 2.14.1 + `tauri-plugin-process` 2.4.0；`src-tauri/src/updater/`（通道端点、`check_for_updates` / `install_update`、单测）；`AppInfo.version` 读 `VIGILX_BUILD_VERSION`。
- `tauri.conf.json`：`plugins.updater`（pubkey / endpoints）；`tauri.release.conf.json`：`bundle.createUpdaterArtifacts: true`。
- 前端 `src/lib/ipc/updater.ts`（类型化客户端）+ 用例。
- 验证：`cargo fmt --check && cargo clippy --all-targets --all-features -- -D warnings && cargo test --all-features`；`pnpm ts:check && pnpm lint && pnpm test`。

### 1.5 仓库设置（gh，一次性）

- 标签（bug / feature / ai / rdp / sync / ci / docs / skip-release）；Milestones（M0 验证 … M4 编排告警）；`release/*` ruleset。
- 用户一次性操作：`tauri signer generate` 生成密钥对 → 公钥发给代理入 `tauri.conf.json`，私钥 `gh secret set`（代理不经手）。

## 2. 停止条件

- 签名密钥未配置且用户要求先发 Edge → 停止并说明（红线：不发未签名更新包）。
