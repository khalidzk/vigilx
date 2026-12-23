---
name: vigilx-solid2
description: VigilX 在 Solid 2.0 上实测通过的写法与运行时规则（owned scope 禁写、flush、Context 必须 JSX Provider、Dynamic、testing-library 1.x、i18n 响应式、ts-rs 类型映射）。第三方 solidjs-v2 skill 讲 API，这里讲"在本项目里怎样才跑得通"。写组件、测试、i18n、插槽前先读。
---

# Solid 2 在本项目的实测规则

> 版本：solid-js 2.0.5 + @solidjs/web 2.0.5 + @solidjs/vite-plugin 3.x + @solidjs/testing-library 1.0.0-rc.2 + vitest 5。先读第三方 `solidjs-v2` skill 的 API，再按这里的规则写。

## 1. 运行时规则（违反会抛 REACTIVE_* 诊断或静默失效）

| 规则 | 表现 | 正确做法 |
|---|---|---|
| **owned scope 内禁止写 reactive state** | `REACTIVE_WRITE_IN_OWNED_SCOPE`：组件体、effect compute、`createRoot` 回调里调 setter | 写入放事件处理器 / `onSettled` / effect 的 apply 回调；**测试里不要在 `createRoot` 的回调内 set**，把创建与写入分开 |
| **setter 后读取要等 flush** | `setLocale("en-US"); i18n.t(...)` 仍是旧语言 | UI 不用管（自动 flush）；**测试必须 `flush()` 后再断言**（含注册表 / 插槽 / 主题） |
| `createEffect` 只有两参形式 | 单参直接报错 | `createEffect(() => dep, (value) => sideEffect)` |
| Context 必须用 JSX Provider | 函数式调用 `Ctx({...})` 不提供 context，`useContext` 抛 `ContextNotFoundError` | Provider 写在 `.tsx`：`<Ctx value={x}>{props.children}</Ctx>`（见 `src/lib/i18n/provider.tsx`） |
| 组件值用 `Dynamic` 渲染 | `{item.component}` 不执行 | `import { Dynamic } from "@solidjs/web"` → `<Dynamic component={item.component} />` |
| `JSX` 类型来自 `@solidjs/web` | `solid-js` 不导出 `JSX` | `import type { JSX } from "@solidjs/web"` |
| props 是值不是访问器 | 解构即失去响应 | `props.x`；调用点传值 `count()` |

## 2. 测试写法（vitest 5 + happy-dom）

- `render` **只能**从 `@solidjs/testing-library` 导入；从 `@solidjs/web` 导入的 `render` 是裸挂载（返回 dispose）。
- 需要 context 的组件：测试里 `createI18n("zh-CN")` + `<I18nProvider i18n={i18n}>` 包一层。
- 断言语言切换 / 插槽增删 / 主题变化：操作后 `flush()`。
- 注册表类模块（`slots.ts`）用普通 `createSignal` + 不可变更新，测试最稳定（store setter 的路径形式在 2.0 类型很挑）。
- `vi.mock` 工厂引用的变量必须 `vi.hoisted`。

## 3. i18n / 错误 / 插槽（本项目约定）

- 文案：`const { t } = useI18n(); t("shell.hosts.title", { detail })`，键来自 `zh-CN.json` 的类型；新增键同时补 `en-US.json`，`node scripts/ci/check-i18n.mjs` 守卫。
- Rust 错误：`describeError(err, t, i18n.hasMessage)` 按 `error.<code>` 本地化，未知 code 回退英文 message。
- 插槽：核心/插件用 `registerStatusBarItem` 等登记；外壳只 `<For each={slots().statusBar}>` + `<Dynamic>`；重复 id 抛错，返回 `unregister()`。
- 主题：只改 `src/styles/tokens/*.tokens.json` → `pnpm tokens:build`；组件只用 `--surface-* / --text-* / --accent / --status-*`。

## 4. 已知生态坑

- `vite-plugin-solid` 2.x 是 Solid 1.x 的，和 2.0 运行时不兼容（无 `solid-js/web` 导出）；用 `@solidjs/vite-plugin` 3.x（要求 Vite ≥ 8）。
- `@solidjs/testing-library` 0.8.x 是 1.x 系列；2.0 要 1.0.0-rc。
- ts-rs 把 `u64` 映射成 `bigint`；字节数字段加 `#[ts(type = "number")]`，`Option<u64>` 用 `#[ts(type = "number | null")]`（覆盖 type 会吞掉可空性）。
