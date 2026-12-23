# SPEC-0001 · M0 Windows 验证

> 状态：已批准（维护者 2026-12-22 批准执行）；2026-12-23 按独立评审修订 §2 / §3.1 / §4 / §8  
> PRD：v0.4 · `PRD-M0-001` 到 `PRD-M0-010`  
> 日期：2026-12-22

## 1. 目标

M0 交付一个可安装、可启动、可测试的 Windows 桌面骨架，验证“SSH 连接 + PTY/exec + xterm 回显 + 零 Agent 监控解析 + CI/打包门禁”这条最小链路。

M0 不追求完整产品化；只建立可被自动化验证的技术基线。

## 2. 非目标

- 不实现完整主机管理、SFTP 产品化、片段库、AI 助手、RDP、S3 同步。
- 不做 Android、iOS。签名更新包与 Edge 持续发版（Pre-release）按 ADR-0003 随 M0 落地（维护者 2026-12-22 追加要求）；正式 Stable 只能晋升。
- 不连接真实远程主机；SSH 验证只使用回环地址或进程内 russh server。
- 不引入除固定技术栈之外的新框架。

## 3. 范围

### 3.1 工程骨架

- 前端：SolidJS 2 + TypeScript + Vite，入口提供最小工作台布局。
- 壳层：Tauri v2，Windows x64 可运行。
- 存储：M0 设置存 localStorage 并带 schema 版本字段；迁移框架与业务模型延后到 M1（与 ADR-0004 分期一致）。
- 配置：`.env.example` 只含占位符，`.env.local` 不入库。

### 3.2 SSH 链路

- Rust 侧建立连接管理 trait。
- 支持回环地址或进程内 russh server 的认证、exec、PTY 和退出码回传。
- 不持久化任何真实主机或真实凭据。

### 3.3 终端链路

- xterm.js 6 + WebGL addon 渲染。
- 输入、换行、颜色、Resize、复制粘贴最小可用。
- WebGL 不可用时回退 xterm 内建渲染，并在 UI 状态中可见。

### 3.4 监控链路

- `src-tauri/resources/monitor/collect.sh` 输出逐行 `key=value`。
- Rust parser 解析 CPU、内存、负载、磁盘、网络、Top 进程、监听端口和失败服务。
- 缺少 `ss`、`systemctl`、`df -h` 等工具时返回部分结果并标记降级。

### 3.5 测试与流水线

- 前端 Vitest 组件测试。
- Rust 单元测试与进程内 SSH 集成测试。
- IPC bindings 生成与 diff 检查。
- WebdriverIO browser E2E。
- Windows native E2E。
- CI aggregate gate、Windows bundle smoke、Windows size report。

## 4. 接口边界

| 名称 | 形态 | 说明 |
|---|---|---|
| `connect_ssh` | Tauri command | 建立测试 SSH 会话，返回连接句柄。 |
| `exec_ssh` | Tauri command | 执行命令，返回 stdout/stderr/exit code/duration。 |
| `open_pty` | Tauri command | 建立 PTY 会话。 |
| `get_monitor_snapshot` | Tauri command | 返回解析后的采集结果（M0 仅 parser + fixture，尚无采集生产者，当前恒为空）。 |
| `terminal://output` | Tauri event | 推送 PTY 输出（base64，二进制安全）。 |
| `terminal://closed` | Tauri event | 推送 PTY 关闭与退出码。 |
| `monitor://tick` | Tauri event | 推送监控采样——M1 实现，M0 不承诺。 |

所有 TS payload 必须由 Rust 结构体通过 ts-rs 导出，禁止手写重复类型。

## 5. 需求映射

| PRD ID | spec 章节 |
|---|---|
| `PRD-M0-001` | §3.1、§7 |
| `PRD-M0-002` | §3.2、§7 |
| `PRD-M0-003` | §3.3、§7 |
| `PRD-M0-004` | §3.4、§7 |
| `PRD-M0-005` | §7 |
| `PRD-M0-006` | §7 |
| `PRD-M0-007` | §7 |
| `PRD-M0-008` | §3.5、§7 |
| `PRD-M0-009` | §5、§7 |
| `PRD-M0-010` | §2、§4 |

## 6. 风险

| 风险 | 缓解 |
|---|---|
| Windows WebView 与 xterm 渲染差异 | M0 优先实测；WebGL 失败回退内建渲染。 |
| russh 对 Windows 本机回环/进程内 server 的兼容问题 | 用集成测试固定协议行为。 |
| 监控采集脚本在无工具发行版失败 | parser 测试覆盖降级矩阵。 |
| Tauri 包体超 20MB | M0 只包含最小依赖；每 PR 报告体积。 |

## 7. 验收

1. `pnpm tauri dev` 在 Windows 启动。
2. `pnpm tauri build` 产出 Windows x64 NSIS/MSI 安装包。
3. 回环或进程内 SSH 认证、exec、PTY、退出码测试通过。
4. xterm 回显、颜色、Resize、断开状态测试通过。
5. `collect.sh` 在本地 Linux 容器矩阵中可执行并被 Rust parser 解析。
6. CI 在 PR 与 main 上包含 aggregate gate 且全绿。
7. Windows 安装包 ≤ 20MB；空闲内存 ≤ 120MB（进程树私有工作集）；冷启动 ≤ 1 秒（进程启动到主窗口出现）；回显 p95 ≤ 50ms（前端 write → 下一帧 + SSH/PTY 往返）。口径与实测见 `docs/benchmarks.md`。
8. PRD 契约门禁通过，`docs/specs/requirements.json` 与本地 PRD ID 集合一致。
9. M0 不包含 Android、RDP、S3 同步、完整 AI、完整 SFTP。

## 8. 验证命令

```bash
node scripts/ci/check-env.mjs
node scripts/ci/check-prd-sync.mjs
pnpm install --frozen-lockfile
pnpm ts:check
pnpm lint
pnpm test:coverage
pnpm build
pnpm e2e:browser
cd src-tauri
cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test --workspace --all-features
```

Windows 实测命令：

```powershell
pnpm tauri build
node scripts/ci/check-size.mjs --platform windows --budget-mb 20 --dir src-tauri/target/release/bundle
scripts/perf/mem-probe.ps1
$env:VIGILX_BIN="src-tauri/target/debug/vigilx.exe"; pnpm e2e:native
```

## 9. 追溯

- PRD：v0.4 本地 PRD。
- requirements manifest：`docs/specs/requirements.json`。
- ADR：`docs/adr/0001-m0-technology-baseline.md`、`docs/adr/0002-ci-release-gates.md`。
- plan：`docs/plans/2026-12-22-m0-windows-validation.md`。
