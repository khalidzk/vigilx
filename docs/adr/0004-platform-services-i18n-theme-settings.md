# ADR-0004 · 平台服务：国际化、主题 token、设置服务与插槽

> 状态：已接受（2026-12-22，用户"改吧"）  
> 日期：2026-12-22  
> 影响：所有 UI 模块的写法；Rust 错误模型；插件贡献主题 / 语言包的格式

## 1. 背景

SSH 功能开始前，先把三件"后补很痛"的平台能力定下来：多语言、主题、用户设置。它们被所有功能模块和未来的插件消费，必须先定边界再写功能代码。

## 2. 决策

1. **国际化**：源语言 `zh-CN`（产品主语言，开发直接书写），`en-US` 同仓全量维护，其它语言社区 PR。前端 `src/lib/i18n/` 自研轻量核心（Solid 2 的 Context 提供响应式 `t()` / `locale()`，ICU MessageFormat 做复数与变量，`Intl.*` 做日期数字格式化）。文案目录为 JSON（`src/lib/i18n/messages/*.json`），键从 zh-CN 推导为类型，en-US 必须覆盖全部键。**Rust 不承担 UI 文案**：`VigilxError` 序列化为 `{ code, message, params }`，`code` 稳定（`ssh.auth_failed`），`message` 为英文技术说明供日志排障，前端按 code 本地化。语言：系统语言检测 → 设置覆盖；CSS 使用逻辑属性（`margin-inline` 等）为 RTL 预留。
2. **主题**：双层 token——`primitive`（色板）与 `semantic`（`--surface-0` / `--text-primary` / `--accent`…），组件只消费 semantic，禁止在组件里写死颜色。token 文件采用 W3C Design Tokens（DTCG，`$value` / `$type` / `{path}` 引用）JSON，`scripts/ci/build-tokens.mjs` 编译为 `src/styles/generated/tokens.css`（提交，CI 校验无 diff）。主题 = semantic 的一组取值（`dark` 默认、`light`、自定义），`<html data-theme>` 切换，`auto` 跟随 `prefers-color-scheme`。终端配色（xterm）是独立维度。CI 校验每套主题文本/背景对比度 ≥ 4.5:1（WCAG AA）。
3. **设置服务**：`src/lib/settings/` 提供类型化 schema（locale / theme / appearance / terminal…）、校验、响应式读写与可替换的存储适配器。M0 用 `localStorage`，M1 接入 SQLite（`tauri-plugin-sql`）时只换适配器。
4. **插槽驱动的外壳**：状态栏项、侧栏页签、命令面板项、设置页分区都是注册表数组（`src/lib/extensions/slots.ts`），外壳按注册表渲染；核心功能在启动时注册自己的贡献，插件宿主（M2）向同一注册表推送。非扩展：窗口外壳、CSP / capabilities、凭据与认证、SSH/SFTP/RDP 协议、审批矩阵、审计、更新器、核心设置 schema。
5. **主题包与插件分离**（SPEC-0003 §3.5）：主题是纯数据（DTCG），三层——内置编译 / `themes/` 已安装目录 / 插件可打包主题（落成已安装主题）。主题不进插件沙箱、不声明权限；加载先于 UI。

## 3. 后果

- 新增功能必须：文案走 `t()`、颜色只用 semantic token、可配置项进设置 schema、UI 挂到插槽。CI 门禁：`check-i18n`、`check-tokens`、`build-tokens --check`。
- Rust 错误改动 = 契约改动：新增 code 必须同时补 zh-CN / en-US 文案。

## 4. 重审条件

- 需要超过 ~2 种语言且翻译协作量大 → 引入翻译管理平台（Crowdin/Weblate）导出 JSON。
- 需要主题运行时编辑器 → 把 `build-tokens` 的编译逻辑搬到前端（同一 DTCG 输入）。
