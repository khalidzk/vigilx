---
name: vigilx-platform-services
description: 在 VigilX 里加文案、加颜色/主题、加设置项、加 UI 插槽、加 Rust 错误码、加插件贡献点的标准步骤与对应门禁（ADR-0004/0005）。任何 UI 或设置相关改动前读，避免绕过 i18n / token / 设置 schema / 插槽。
---

# 平台服务：怎么加东西

## 加一条文案
1. `src/lib/i18n/messages/zh-CN.json` 加键（源语言，键即类型）；`en-US.json` 加同键。
2. 组件 `useI18n().t("key", { param })`，ICU 语法 `{name}` / `{count, plural, ...}`。
3. 门禁：`node scripts/ci/check-i18n.mjs`（键集合、占位符一致、ICU 可解析）。

## 加 / 改颜色或主题
1. 色板：`src/styles/tokens/primitive.tokens.json`；语义：`dark.tokens.json` / `light.tokens.json`（引用 `{color.x.y}`）。
2. `pnpm tokens:build` → `src/styles/generated/tokens.css`（提交）；`pnpm tokens:check` 校验无 diff + 对比度 ≥ WCAG AA。
3. 组件只用 `--surface-0 | --surface-panel | --surface-panel2 | --surface-hover | --border-subtle | --text-primary | --text-muted | --accent | --status-success|warn|danger | --radius-*`；**禁止 hex / rgb / hsl**（`node scripts/ci/check-tokens.mjs`）。

## 加一个设置项
1. `src/lib/settings/schema.ts`：`Settings` 接口 + `DEFAULT_SETTINGS` + `parseSettings` 的逐键校验/回退。
2. UI 改设置：`settingsService.update({ ... })`；读取 `settingsService.settings().x`（信号）。
3. 存储适配器在 `storage.ts`（M0 localStorage，M1 换 SQLite IPC，调用方不变）。

## 加一个 UI 位置
1. `src/lib/extensions/slots.ts`：先加插槽类型（如 `SidePanelTab`），再加 `registerXxx`；没有插槽类型就不要在组件里写死位置。
2. 核心贡献登记在 `src/app/register-core-contributions.tsx`；组件用 `Dynamic` 渲染。
3. 插件贡献点与插槽一一对应（`plugins/schema/plugin.schema.json` 的 `contributions` / `permissions` 枚举）。

## 加一个 Rust 错误
1. `src-tauri/src/error.rs`：`pub const CODE_X: &str = "domain.what"`；返回 `VigilxError::coded(CODE_X, "english technical detail")`。
2. 两套文案加 `error.domain.what`（含 `{detail}`）；前端 `describeError` 自动本地化。
3. 不要在 Rust 里写中文 UI 句子（日志/技术说明用英文）。

## 加一个插件能力（M2 前只改 Schema）
1. `plugins/schema/plugin.schema.json` 的 `permissions.enum` + `src/lib/plugins/types.ts` 的 `PluginPermission` 同步。
2. SPEC-0004 补能力边界（能/不能），ADR-0005 若涉及信任模型则更新。
3. `pnpm check:plugins`；新贡献点必须是"加一个 UI 位置"里已有的插槽。
