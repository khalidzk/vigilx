# SPEC-0003 · 平台服务：国际化、主题、设置与插槽

> 状态：已接受（2026-12-22）  
> 承接 PRD：NFR-I18N-001（文案）、PRD-SET-007（语言切换，新增）、PRD-SET-002（外观设置）、PRD-SET-001（设置中心）、NFR-ACC-001（可访问性）  
> ADR：ADR-0004

## 1. 目标

- 任何 UI 文案只通过 `t(key, params)` 输出；切换语言立即生效，无需重启。
- 任何颜色只通过 semantic token；`dark` / `light` / `auto` 可切换，每套主题对比度 ≥ 4.5:1。
- 设置项有类型化 schema、校验与响应式读写；存储适配器可替换。
- 外壳（状态栏 / 侧栏页签 / 命令面板 / 设置分区）按注册表渲染。

## 2. 非目标

- 翻译管理平台接入；主题可视化编辑器；SQLite 适配器实现（M1）。

## 3. 接口

### 3.1 i18n（`src/lib/i18n/`）

- `messages/zh-CN.json`（源，键 = 类型来源）、`messages/en-US.json`（必须全覆盖）。
- `createI18n(initial: Locale)`：`locale()` 信号、`setLocale()`、`t(key, params)`（ICU MessageFormat，缺失键回退 zh-CN，再回退键名）、`formatNumber()` / `formatDate()`（`Intl`）。
- `I18nContext` + `useI18n()`：无 Provider 时抛错（默认无默认值）。
- Rust：`VigilxError` 序列化为 `{ code: string, message: string, params: Record<string, string> }`；前端 `describeError(err)` 以 `error.<code>` 本地化，未知 code 回退 `message`。

### 3.2 主题 token（`src/styles/`）

- `tokens/primitive.tokens.json`（DTCG：`$type` / `$value`）、`tokens/dark.tokens.json` / `light.tokens.json`（semantic 引用 primitive）。
- `scripts/ci/build-tokens.mjs` → `styles/generated/tokens.css`：`:root{}` 放 primitive，`[data-theme="dark"]{}` / `[data-theme="light"]{}` 放 semantic，`@media (prefers-color-scheme)` 处理 `data-theme="auto"`。
- `src/lib/theme/theme.ts`：`mode`（auto | light | dark）信号、`resolvedTheme()`、同步 `document.documentElement.dataset.theme` 与 `color-scheme`。

### 3.3 设置（`src/lib/settings/`）

- `SettingsSchema`：`locale: "auto" | "zh-CN" | "en-US"`、`theme: { mode, terminalTheme }`、`appearance: { fontScale: 0.85–1.3 }`、`sidePanel: { width }`；`parseSettings(unknown)` 拒绝非法值并回退默认；`SettingsStorage` 接口（`load()` / `save()`），M0 实现 `LocalStorageStorage`。

### 3.4 插槽（`src/lib/extensions/slots.ts`）

- `registerStatusBarItem` / `registerSidePanelTab` / `registerCommandPaletteCommand` / `registerSettingsSection`：id 唯一，重复注册报错；返回 `unregister()`。
- 核心贡献在 `src/app/register-core-contributions.ts` 注册；外壳 `AppShell` 只渲染插槽。

### 3.5 主题包（三层模型，PRD-THM-001，M2 实现；与插件分离）

业内三种形态并存：内置随 App（所有产品）、主题作为插件贡献（VS Code / JetBrains / Raycast）、**独立主题数据目录**（Zed 用户主题目录、Obsidian `themes/` 与 `plugins/` 分离）。VigilX 采用三层，**主题永远只是数据（DTCG），不含代码**：

| 层 | 位置 | 加载时机 | 说明 |
|---|---|---|---|
| 内置 | `src/styles/tokens/*.tokens.json`（编译进 App） | 启动前 | `dark` / `light`，不可卸载；UI 启动前必须可用，因此**不是插件** |
| 已安装主题包 | `app_local_data_dir()/themes/<id>/<version>/` | 启动时、UI 渲染前 | `theme.json`（清单：id / name / version / engines / mode / previewColors / tokens 入口）+ `theme.tokens.json`（与内置同格式）；Schema：`plugins/schema/theme.schema.json`；加载时过对比度门禁；可单文件导入导出 |
| 插件打包主题 | 插件贡献 `ui.theme` → 安装时落成一份"已安装主题包" | 同上 | 插件只是分发渠道，主题本体仍住 `themes/`，不获得任何插件权限 |

规则：`themes/` 与 `plugins/` 平级且隔离；主题包不含可执行内容；未通过 Schema / 对比度的主题拒绝加载并提示；卸载主题不影响插件，卸载插件时其带来的主题按 `source.kind=plugin` 标记并询问是否一并移除。仓库内暂不建 `themes/` 源目录（M2 需要精选主题时经维护者批准再建）。

## 4. 验收

| PRD ID | 验收 | 层级 | 测试 / 命令 |
|---|---|---|---|
| NFR-I18N-001 | zh-CN / en-US 键集合一致；占位符一致；ICU 可解析 | 脚本 | `node scripts/ci/check-i18n.mjs` |
| PRD-SET-007 | 切换 locale 后 `t()` 与依赖它的 JSX 立即更新；缺失键回退 | 单元 | `src/lib/i18n/runtime.test.ts` |
| NFR-I18N-001 | Rust 错误带 code，前端按 code 本地化，未知 code 回退 | 单元 | `error.rs` 测试 + `describeError.test.ts` |
| PRD-SET-002 | 组件无硬编码颜色；两套主题编译产物与 JSON 一致 | 脚本 | `check-tokens.mjs`、`build-tokens.mjs --check` |
| NFR-ACC-001 | 每套主题关键配对对比度 ≥ 4.5 | 脚本 | `build-tokens.mjs --check`（含对比度） |
| PRD-SET-001 | 非法设置被拒绝并回退默认；持久化往返一致 | 单元 | `settings.test.ts` |
| — | 插槽重复 id 报错、注销后不再渲染 | 单元 | `slots.test.ts`、`AppShell.test.tsx` |

## 5. 风险

- Solid 2 生态无成熟 i18n 库 → 自研核心约 100 行，ICU 交给 `intl-messageformat`。
- 主题对比度门禁可能要求微调色板 → 在 token 层调整，不改组件。
