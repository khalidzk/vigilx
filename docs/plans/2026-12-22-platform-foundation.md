# PLAN · 平台地基：i18n / 主题 / 设置 / 插槽 / 插件 Schema

> 日期：2026-12-22 · 状态：已落地（2026-12-22）。§1.1–§1.7 全部完成：87 条 PRD；Rust 错误码化（28 测试）；i18n 核心 + zh-CN/en-US 30 键 + `check-i18n`；DTCG token 双主题 + `build-tokens --check`（对比度）+ `check-tokens`；设置服务 + 插槽注册表 + 外壳改造；插件 Schema + 示例 + `check-plugin`；全部接入 CI hygiene 与钩子。前端 63 测试 / Rust 30 测试全绿。
> 承接：SPEC-0003、SPEC-0004、ADR-0004、ADR-0005

## 1. 任务

### 1.1 PRD / manifest

- PRD 新增 `PRD-SET-007 语言切换`（M1）、`PRD-PLG-001…005`（M2）；manifest 同步。
- 验证：`node scripts/ci/check-prd-sync.mjs`。

### 1.2 Rust 错误码化

- `src-tauri/src/error.rs`：`code()` / `params()` / `{code,message,params}` 序列化；`commands/update.rs` 文案英文化。
- 验证：`cargo test error`。

### 1.3 i18n 核心

- `src/lib/i18n/{index,runtime}.ts`、`messages/{zh-CN,en-US}.json`、`src/lib/ipc/errors.ts`、`scripts/ci/check-i18n.mjs` + 测试；现有组件文案接入。
- 验证：`pnpm test`、`node scripts/ci/check-i18n.mjs`。

### 1.4 主题 token

- `src/styles/tokens/*.tokens.json`、`scripts/ci/build-tokens.mjs`（含 `--check`：无 diff + 对比度）、`scripts/ci/check-tokens.mjs`（组件禁硬编码颜色）+ 测试；`src/lib/theme/theme.ts`。
- 验证：`pnpm tokens:build && node scripts/ci/build-tokens.mjs --check && node scripts/ci/check-tokens.mjs`。

### 1.5 设置服务与插槽

- `src/lib/settings/{schema,service,storage}.ts`、`src/lib/extensions/slots.ts`、`src/app/register-core-contributions.ts`；`AppShell` / `StatusBar` 改为插槽渲染。
- 验证：`pnpm test`。

### 1.6 插件 Schema

- `plugins/schema/plugin.schema.json`、`plugins/examples/status-clock/plugin.json`、`scripts/ci/check-plugin.mjs`（ajv）+ 测试；`src/lib/plugins/types.ts`。
- 验证：`node scripts/ci/check-plugin.mjs "plugins/examples/*/plugin.json"`。

### 1.7 门禁接入

- CI hygiene 与钩子增加 `check-i18n` / `build-tokens --check` / `check-tokens` / `check-plugin`；`package.json` 增加 `tokens:build`。
- 验证：pre-commit 端到端。

## 2. 停止条件

- Solid 2 Context / `For` 行为与预期不符且无法在测试中稳定 → 停止并回到 ADR-0004 复审。
