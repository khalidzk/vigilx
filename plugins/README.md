# VigilX 插件

规范全文：`docs/specs/0004-plugin-system.md`；信任模型：`docs/adr/0005-plugin-system-boundaries.md`。

| 目录 | 用途 | 打包 |
|---|---|---|
| `schema/plugin.schema.json` | 插件清单 Schema（`apiVersion` / `permissions` / `contributions` / `csp`） | — |
| `schema/registry.schema.json` | 已安装注册表 Schema | — |
| `builtin/<id>/` | 内置插件（id 必须 `com.vigilx.*`；随 App 发布，只能禁用不能卸载） | 随 App 资源目录 |
| `examples/<id>/` | 规范示例与 CI 样本 | 否 |

运行时安装位置：应用本地数据目录 `plugins/`（`registry.json` / `third-party/<publisher>/<id>/<version>/` / `links/` / `data/<origin>/<id>/` / `staging/`）。第三方 id 禁止 `com.vigilx.*`。内置与第三方使用**同一**沙箱 Worker 运行时与权限模型，内置不获得额外能力。

校验：`pnpm check:plugins`（Schema + 语义）。宿主运行时在 M2 实现；在此之前只接受清单与资源的变更。
