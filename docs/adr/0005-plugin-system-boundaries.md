# ADR-0005 · 插件系统：信任模型与能力边界

> 状态：已接受（2026-12-22，用户"改吧"）  
> 日期：2026-12-22  
> 影响：插件清单 Schema、宿主运行时、贡献点契约、分发与安装

## 1. 背景

VigilX 持有 SSH / RDP 凭据并在远端执行命令。插件若能执行任意代码并触及 IPC，等价于把钥匙串交给陌生人。因此插件系统首先是**安全边界**，其次才是扩展机制。

## 2. 决策

1. **插件默认不可信**；危险能力"物理不可达"而非"约定不用"：
   - 插件代码运行在 **Web Worker**（无 DOM、无 `window.__TAURI_INTERNALS__`，无法 `invoke`），通过版本化 RPC（`apiVersion`）访问宿主开放的方法；宿主侧按清单 `permissions[]` 逐方法校验。
   - 自定义 UI（M2）运行在 `sandbox="allow-scripts"`（不含 `allow-same-origin`）的 iframe，经 `postMessage` 桥接；v1 面板为声明式，由宿主渲染。
   - **永不**加载原生动态库；WASM（wasmtime，按需）仅用于性能型解析器，M3+。
2. **能做 / 不能做**（详见 SPEC-0004）：可贡献主题、终端配色、语言包、片段包、命令面板项、剧本 / AI 工具定义（走审批矩阵）、右侧栏 / 状态栏 / 设置分区面板、自有 KV 存储、清单声明并经批准的域名访问、远端探针脚本（用户二次确认）。永远不能：读钥匙串 / 凭据 / 连接串 / 会话密钥；直连 SSH / SFTP / RDP 通道或绕过审批执行命令；改审计、CSP、capabilities、核心设置、其它插件；任意文件系统、子进程。
3. **清单 `plugin.json`**（JSON Schema 2020-12，`plugins/schema/plugin.schema.json`）：`id` · `version` · `engines.vigilx`（semver 范围）· `apiVersion` · `permissions[]` · `contributions{}` · `csp.connectSrc[]` · `worker` 入口。Schema 在 CI、安装时、宿主加载时三处校验。
4. **贡献点契约**（稳定、可版本化）：`statusBar.item` · `sidePanel.tab` · `commandPalette.command` · `settings.section` · `terminal.theme` · `ui.theme` · `locale` · `snippetPack` · `monitorProbe`（远端，需确认）· `runbook` / `aiTool`（M2）。
5. **分发与完整性**：v1 从 URL / 本地 zip 安装，记录包 SHA256，更新显式确认；作者签名（minisign，与更新器同一套）与官方索引仓库（PR 评审 + 自动扫描）在 M2。
6. **API 版本化**：`apiVersion` 语义化；破坏变更 = 新 major，宿主同时托管旧 major 适配器直到公告 EOL。
7. **安装位置与隔离**（SPEC-0004 §4A）：内置插件随 App 资源目录发布、从资源目录投影注册、只能禁用；第三方安装到 `app_local_data_dir()/plugins/third-party/<publisher>/<id>/<version>/`，注册表记录 `source` + `sha256`；KV 存储按 `origin/<id>` 隔离；`com.vigilx.*` 前缀保留给内置；内置与第三方运行时权限模型完全相同——"内置"只代表分发与评审路径，不代表更多能力。

## 3. 后果

- 宿主实现（Worker 运行时 + RPC + 权限校验）放在 M1 末 / M2 初，但 Schema、TS 类型、示例清单和 CI 校验**现在**落地，避免功能模块绕过插槽自行其是。
- 插件能做的事看起来"少"，这是有意的：所有触碰主机与凭据的动作都经宿主与审批。

## 4. 重审条件

- 声明式面板无法覆盖主流插件诉求（如交互式图表）→ 提前启用沙箱 iframe UI。
- 出现需要本地高性能解析的真实插件 → 启用 WASM 运行时。
