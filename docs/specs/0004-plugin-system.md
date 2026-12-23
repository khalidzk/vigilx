# SPEC-0004 · 插件系统：清单、能力与贡献点

> 状态：已接受（2026-12-22；宿主运行时实现于 M2）  
> 承接 PRD：PRD-PLG-001…006（新增）  
> ADR：ADR-0005

## 1. 目标

- 插件包格式固定、可校验（`plugins/schema/plugin.schema.json`），示例可通过 CI。
- 能力边界有据可查：清单声明 → 安装时展示 → 宿主逐方法校验。
- 贡献点与外壳插槽一一对应（SPEC-0003 §3.4）。

## 2. 非目标（本阶段）

- Worker 宿主与 RPC 运行时实现（M2 初）、官方索引与签名（M2）。

## 3. 清单（`plugin.json`，节选）

```json
{
  "apiVersion": "1",
  "id": "com.example.status-clock",
  "name": "状态栏时钟",
  "version": "0.1.0",
  "engines": { "vigilx": ">=0.1.0 <1.0.0" },
  "permissions": ["status-bar.item", "storage.kv"],
  "contributions": {
    "statusBar": [{ "id": "clock", "label": "{plugin.clock.label}", "worker": "worker.js#clock" }]
  },
  "csp": { "connectSrc": [] }
}
```

权限枚举（v1）：`status-bar.item` · `side-panel.tab` · `command-palette.command` · `settings.section` · `ui.theme` · `terminal.theme` · `locale` · `snippet-pack` · `monitor-probe`（远端脚本，二次确认）· `runbook` · `ai-tool`（走审批）· `storage.kv` · `network.fetch`（限 `csp.connectSrc`）· `data.monitor.read`（脱敏快照）· `data.host-facts.read`。

## 4. 能力边界

| 可做 | 不可做 |
|---|---|
| 声明式面板、Worker 计算、主题 / 语言包 / 片段 / 命令模板 | 读凭据、会话密钥、连接串 |
| 经宿主读取脱敏监控快照与主机事实 | 直接 `invoke`、访问 Tauri 命令、开 SSH/SFTP/RDP 通道 |
| 经审批矩阵提交 AI 动作 / 剧本步骤 | 绕过审批执行命令、改审计日志 |
| 自有 KV、清单内域名网络 | 任意文件 / 子进程 / 改 CSP、capabilities、其它插件、核心设置 |

## 4A. 安装位置与内置 / 第三方隔离（PRD-PLG-006）

### 仓库与打包布局（随代码提交）

```text
plugins/
  README.md                      # 本规范的简版 + 如何贡献
  schema/plugin.schema.json      # 插件清单 Schema
  schema/registry.schema.json    # 已安装注册表 Schema
  builtin/<id>/plugin.json       # 内置插件：随 App 打包（tauri.conf resources → resources/plugins/builtin）
  examples/<id>/plugin.json      # 规范示例与 CI 样本（不打包）
```

### 运行时布局（应用本地数据目录 `app_local_data_dir()/plugins/`，机器本地、不漫游）

```text
plugins/
  registry.json                           # 已安装清单（见 registry.schema.json）
  third-party/<publisher>/<id>/<version>/ # 第三方包解压目录：按发布者 / id / 版本隔离，原子切换、可回滚
  links/<id>.json                         # 开发链接（origin=dev），指向本地绝对路径；仅开发模式生效
  data/<origin>/<id>/                     # 插件 KV 存储，按 origin + id 隔离
  staging/<id>-<version>/                 # 下载 → sha256 校验 → rename 到 third-party（失败即清理）
```

内置插件**不复制**到数据目录：启动时从 App 资源目录 `resources/plugins/builtin/<id>/` 投影出 `origin=builtin` 的注册表项；只有 `enabled` 状态落在 `registry.json`。

### 隔离规则

| 维度 | 内置（builtin） | 第三方（third-party） | 开发链接（dev） |
|---|---|---|---|
| 来源 | 随 App 发布，同 App 签名与评审 | URL / 本地 zip，记录 `source` + `sha256` | 本地目录，仅开发模式 |
| id 前缀 | 必须是 `com.vigilx.*` | **禁止** `com.vigilx.*`（安装器拒绝） | 任意合法 id |
| 安装 / 卸载 | 不可卸载，可禁用 | 安装需逐条确认权限；卸载删除包 + 注册项（数据需二次确认） | 启用 / 禁用链接 |
| 更新 | 随 App 版本 | 显式确认；sha256 变化必须提示 | — |
| 运行时 / 权限 | 与第三方**完全相同**的沙箱 Worker 与权限模型（内置不获得任何额外能力） | 同左 | 同左 |
| 存储 | `data/builtin/<id>/` | `data/third-party/<id>/` | `data/dev/<id>/` |
| UI | 插件管理里单独分组，带「内置」徽标 | 显示来源、sha256、权限、安装时间 | 带「开发」徽标 |

### registry.json（节选）

```json
{
  "version": 1,
  "entries": [
  { "id": "com.vigilx.x", "origin": "builtin", "version": "0.1.0", "enabled": true, "source": null, "sha256": null, "installedAt": "2026-12-22T00:00:00Z", "path": "builtin/com.vigilx.x", "permissions": ["status-bar.item"] },
  { "id": "dev.example.clock", "origin": "third-party", "version": "0.1.0", "enabled": true, "source": "https://github.com/dev/example/releases/download/v0.1.0/clock.zip", "sha256": "…", "installedAt": "…", "path": "third-party/dev.example/clock/0.1.0", "permissions": ["status-bar.item"] }
  ]
}
```

### 生命周期

1. 安装：下载到 `staging/` → 校验 sha256 → `plugin.json` 过 Schema → 展示权限逐条确认 → `rename` 到 `third-party/<publisher>/<id>/<version>/` → 写 `registry.json`（`enabled=false`，用户启用后生效）。
2. 启动：读取 `registry.json` + 投影内置 → 对每个 `enabled` 且 `engines.vigilx` 匹配的条目加载贡献点；加载失败只禁用该插件并提示，不影响宿主。
3. 更新：同安装流程，新版本目录就绪后切换 `path`，旧版本目录保留一版用于回滚。
4. 卸载：删除包目录与注册项；`data/` 需用户确认后删除。

## 5. 验收

| PRD ID | 验收 | 测试 |
|---|---|---|
| PRD-PLG-001 | Schema 校验合法 / 非法清单 | `check-plugin.test.mjs` |
| PRD-PLG-002 | TS 类型与 Schema 字段一致（样本双向校验） | `plugins/types.test.ts` |
| PRD-PLG-003 | 示例插件清单通过校验并进入 CI | `node scripts/ci/check-plugin.mjs plugins/examples/*/plugin.json` |
| PRD-PLG-004/005 | M2 实现时补验收 | — |
| PRD-PLG-006 | `registry.schema.json` 校验注册表样本；内置 id 前缀 / 第三方禁用前缀规则由安装器单测覆盖（M2） | `check-plugin` 扩展到 `plugins/builtin/*/plugin.json` |

## 6. 风险

- 权限粒度过粗会让"只读"插件申请过多权限 → 每个权限在安装页逐条解释用途。
