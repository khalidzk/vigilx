# PLAN · M0 Windows 验证

> 状态：已批准（维护者 2026-12-22 批准执行）；2026-12-23 独立评审后修订路径与验收口径（见 `docs/reviews/2026-12-22-m0-independent-review.md`）
> Spec：`docs/specs/0001-m0-windows-validation.md`  
> ADR：`docs/adr/0001-m0-technology-baseline.md`、`docs/adr/0002-ci-release-gates.md`  
> PRD：`PRD-M0-001` 到 `PRD-M0-010`

## 0. 执行顺序

1. Toolchain 与脚手架
2. 契约与配置护栏
3. CI gate
4. SSH / 终端链路
5. 监控协议
6. Windows 实测与 native E2E
7. Release gate 重构

每个阶段完成后运行该阶段验证命令；任一失败必须停止，不进入下一阶段。

## 1. Toolchain 与脚手架

### 1.1 Node / pnpm 工程

- 新建 `package.json`：
  - `packageManager` 固定 pnpm 版本。
  - scripts：`setup:win`、`dev`、`build`、`preview`、`ts:check`、`lint`、`test`、`test:coverage`、`e2e:browser`、`e2e:native`、`tauri`。
  - Solid 2 工具链（ADR-0001 §2.1）：`solid-js` + `@solidjs/web` 对齐版本、`@solidjs/vite-plugin` 3.x、Vite 8、`@solidjs/testing-library` 1.x；不引入 `vite-plugin-solid`。
- 新建 `scripts/dev/setup-windows.ps1`：Windows 前置项幂等安装与校验（Build Tools + MSVC、Rust stable msvc、WebView2、Node、pnpm），支持 `-CheckOnly` / `-InstallDeps`。
- 新建 `pnpm-workspace.yaml`（如需要）和 `pnpm-lock.yaml`。
- 新建 `tsconfig.json`，启用 `strict`、`isolatedModules`，`jsxImportSource` 为 `@solidjs/web`。
- 新建 `vite.config.ts`、`index.html`、`src/main.tsx`、`src/App.tsx`。

验证：

```bash
pnpm install --frozen-lockfile
pnpm ts:check
pnpm lint
pnpm build
```

### 1.2 SolidJS 工作台骨架

- `src/App.tsx`：三栏占位布局。
- `src/components/AppShell/`：左侧主机区、中间会话区、右侧监控区。
- `src/components/StatusBar/`：连接状态、渲染后端、监控状态。
- `src/styles/tokens.css`：CSS 变量 token，不写死业务色。

验证：

```bash
pnpm test -- src/components/AppShell
pnpm test -- src/components/StatusBar
```

### 1.3 Tauri / Rust 工程

> 状态：已落地（2026-12-22）：Tauri 2.13.1 + `tauri-build` 2.8.1、`rust-toolchain.toml` 钉 1.100、capabilities 最小权限（`core:event/window/app:default`）、`wdio` feature + `tauri.wdio.conf.json` 能力覆盖、`error.rs` / `state.rs` / `commands/`、monitor model+parser+ring buffer、`collect.sh`、五发行版 fixtures、ts-rs 12 导出到 `src/lib/ipc/bindings/`。`cargo fmt / clippy -D warnings / test --all-features` 全绿；五容器实机采集（ubuntu 24.04 / debian 12 / alpine 3.20 / busybox 1.36 / centos stream9）均通过 parser 测试。

- 新建 `src-tauri/Cargo.toml`。
- 新建 `src-tauri/tauri.conf.json`，`version` 初始化为 `0.0.1`。
- 新建 `src-tauri/src/main.rs`、`lib.rs`、`error.rs`、`state.rs`。
- 新建 `src-tauri/capabilities/default.json`，权限最小化。
- 新建 `rust-toolchain.toml` 并固定 stable minor 版本。

验证：

```bash
cd src-tauri
cargo fmt --all --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test --all-features
```

## 2. 契约与配置护栏

### 2.1 IPC bindings

> 状态：已落地：`AppInfo` 与 `MonitorSnapshot` 系列由 ts-rs 导出，前端手写 `types.ts` 已删除，改为直接 import bindings；`u64` 在 TS 侧声明为 `number`（非 bigint）。

- `src-tauri/src/ipc/models.rs` 定义 command payload。
- 为结构体启用 ts-rs 导出。
- 输出目录固定为 `src/bindings/` 或 `src/lib/ipc/bindings/`。

验证：

```bash
cd src-tauri && cargo test --all-features export_bindings
git diff --exit-code -- src
```

### 2.2 环境护栏

- 保留 `.env.example` 只含公开占位符。
- CI 调用 `scripts/ci/check-env.mjs`。

验证：

```bash
node scripts/ci/check-env.mjs
```

### 2.3 PRD 契约门禁

- canonical manifest：`docs/specs/requirements.json`。
- CI 调用 `scripts/ci/check-prd-sync.mjs`。

验证：

```bash
node scripts/ci/check-prd-sync.mjs
```

## 3. CI gate

> 状态：已落地（2026-12-22）：hygiene / gate / bundle-windows / windows-native PR 触发 / check-size / .githooks 均已写入；分支保护 ruleset 待管理员执行 docs/ci-release.md §9。

### 3.1 `ci.yml`

- 在 `ci.yml` 追加 `hygiene` job：
  - `node scripts/ci/check-env.mjs`
  - `node scripts/ci/check-prd-sync.mjs`
  - `git diff --exit-code --check`
- 追加 Windows bundle job：
  - `pnpm install --frozen-lockfile`
  - `pnpm tauri build --bundles nsis,msi`
  - `node scripts/ci/check-size.mjs --platform windows --budget-mb 20 --dir src-tauri/target/release/bundle`
- 追加 aggregate `gate` job：
  - `needs: [hygiene, frontend, rust, monitor-script, security, e2e-browser, bundle-linux, bundle-windows]`
  - `if: always()` 时检查所有依赖 result 均为 success 或 skipped（如有显式可跳过项）。

### 3.2 `e2e-native.yml`

- 增加 `pull_request` trigger。
- Windows job 命名为稳定 check 名：`windows-native`。
- Linux job 只在 `push.main` 或 `workflow_dispatch` 运行。

### 3.3 Branch protection

GitHub 设置必须配置：

- require pull request。
- required checks：`CI / gate`、`E2E (native) / windows-native`。
- require conversation resolution。
- require linear history。
- 禁止 force push。
- stale review 失效。

验证：人工核对 Settings → Branches。

## 4. SSH / 终端链路

### 4.1 Rust SSH

> 状态：已落地（2026-12-22）：`crates/vigilx-core/src/ssh/{known_hosts,client,session}.rs`；进程内服务端 7 项集成测试全绿（password / 公钥 / 键盘交互 / 错误密码 / exec 退出码与 stderr / PTY 回显 / 主机密钥变更拒绝）；TOFU known_hosts；Docker 靶机 `docker/sshd/` 已就绪。

- `src-tauri/crates/vigilx-core/src/ssh/mod.rs`：模块入口。
- `src-tauri/crates/vigilx-core/src/ssh/client.rs`：russh client（主机密钥 TOFU 校验）。
- `src-tauri/crates/vigilx-core/src/ssh/session.rs`：连接 / 认证 / exec（总超时）/ PTY。
- `src-tauri/crates/vigilx-core/src/ssh/known_hosts.rs`：TOFU 存储（原子写 + 损坏隔离）。
- `src-tauri/src/commands/ssh.rs` + `src-tauri/src/sessions.rs`：IPC 命令、PTY 读循环、会话注册表（关闭链）。
- `src-tauri/crates/vigilx-core/tests/support/mod.rs`：进程内 server。
- `src-tauri/crates/vigilx-core/tests/ssh_it.rs`：
  - password auth
  - public key auth
  - keyboard-interactive
  - exec + exit code
  - PTY + output
  - disconnect + error mapping

验证：

```bash
cd src-tauri && cargo test --all-features --test ssh_it
```

### 4.2 Tauri command

> 状态：已落地（2026-12-22）：7 个 command + PTY 读循环 + `terminal://output` / `terminal://closed` 事件；前端类型化 client 与过滤订阅；ts-rs 契约已重导出并通过 `pnpm ts:check`。

- `src-tauri/src/commands/ssh.rs`：`connect_ssh`、`exec_ssh`、`open_pty`、`write_pty`、`resize_pty`、`close_pty`、`close_session`。
- `src-tauri/src/sessions.rs`：会话与 PTY 注册表、resize/close 控制句柄。
- `src-tauri/src/ipc/models.rs`：SSH IPC 模型；`u64` 在 TS 侧统一为 `number`。
- `src/lib/ipc/ssh.ts`：类型化前端 client；按 `channelId` 过滤全局输出/关闭事件。

验证：

```bash
pnpm ts:check
pnpm test -- src/lib/ipc/ssh.test.ts
cd src-tauri && cargo test --workspace --all-features
```

### 4.3 xterm UI

> 契约：xterm.js 6 + WebGL addon；WebGL 不可用时回退 xterm 内建渲染，渲染状态在 UI 可见。
>
> 状态：已落地（2026-12-22，待 p95 基线）：`TerminalPane` 已接入外壳，WebGL/内建渲染状态可见；SSH 输出订阅、输入、Resize、断开提示、Ctrl+Shift+C/V 复制粘贴已实现；组件测试 6/6、浏览器 E2E 1/1、真实 Docker SSH 手工回显通过。xterm 独立 lazy chunk，首包 gzip 约 38KB。

- `src/components/Terminal/`：xterm 初始化、输出订阅、输入发送。
- `src/lib/terminal/backend.ts`：SSH PTY backend 适配。
- `src/components/Terminal/TerminalPane.test.ts`：回显、颜色、Resize。
- `src/components/Hosts/HostPanel.tsx`：M0 本地回环连接表单。
- `e2e/specs/terminal.spec.ts`：mock IPC → 连接 → 输出回显 → 输入转发。

验证：

```bash
pnpm test -- src/components/Terminal
pnpm e2e:browser
```

## 5. 监控协议

### 5.1 collect.sh

> 状态：已落地（2026-12-22），含 `degraded=<probe>` 显式降级与 `%.0f` 防溢出；本机 Docker 五容器实机验证通过。

- `src-tauri/resources/monitor/collect.sh`
- 输出逐行 `key=value`。
- 每个探测独立降级，不因缺工具中断。

### 5.2 Rust parser

> 状态：已落地（2026-12-22）：核心字段缺失报错、可选缺失降级、非法单行忽略并记录、排序去重；单元测试 + fixture 测试（本地与 CI 实时目录）全绿。

- `src-tauri/crates/vigilx-core/src/monitor/parser.rs`
- `src-tauri/crates/vigilx-core/src/monitor/model.rs`
- `src-tauri/crates/vigilx-core/src/monitor/ring_buffer.rs`
- fixtures：`src-tauri/crates/vigilx-core/tests/fixtures/monitor/*.txt`

验证：

```bash
cd src-tauri && cargo test --all-features monitor
```

### 5.3 容器冒烟

CI 运行 Ubuntu / Debian / Alpine / BusyBox / CentOS 容器，采集结果交给 parser fixture 测试。

## 6. Windows 实测与 native E2E

### 6.1 构建

> 状态：已产出（2026-12-22）：仓库 Medium 完整性标签修复后，默认 `pnpm tauri build --bundles nsis` 在 `src-tauri/target/release/bundle/nsis/` 生成 `VigilX_0.0.1_x64-setup.exe`（4.41 MiB），完整 pre-commit 通过。

```powershell
pnpm tauri build
```

### 6.2 体积

> 状态：已通过（2026-12-22）：NSIS 安装包 4.41MB，低于 20MB 预算。

```powershell
node scripts/ci/check-size.mjs --platform windows --budget-mb 20 --dir src-tauri/target/release/bundle
```

### 6.3 内存与冷启动

> 状态：已完成（2026-12-23）：`scripts/perf/mem-probe.ps1`（冷启动 + 进程树私有工作集）、`pnpm perf:echo`（真实 WebView2 回显 p95）、`pnpm perf:memory`（1 终端真实 SSH 空闲内存）、`ssh_it` PTY 往返 p95；结果与口径见 `docs/benchmarks.md`：冷启动首启 407 ms、空闲内存 105.9 MB、回显 p95 17.3 ms，三项预算均达标。

- 新建 `scripts/perf/mem-probe.ps1`。
- 记录空闲工作集、启动时间、回显 p95。
- 结果写入 `docs/benchmarks.md`。

### 6.4 native E2E

> 状态：已落地（2026-12-22）：`e2e/wdio.native.conf.ts` + `e2e/specs/native/terminal.native.spec.ts`；真实 debug 二进制 + 内嵌 WebDriver，mock IPC → 连接 → 终端输出 → 粘贴输入转发，Windows 本机 1/1 通过。

- 新建 `e2e/specs/native/terminal.native.spec.ts`。
- 启动真实 debug 二进制。
- 验证窗口、输入回显、粘贴（断开提示由组件测试覆盖；UI 断开入口随 M1 主机管理补齐）。

```powershell
$env:VIGILX_BIN="src-tauri/target/debug/vigilx.exe"; pnpm e2e:native:build
$env:VIGILX_BIN="src-tauri/target/debug/vigilx.exe"; pnpm e2e:native
```

`VITE_WDIO_E2E=1` 与 `--config src-tauri/tauri.wdio.conf.json` 由 `scripts/e2e/build-native-e2e.mjs` 统一处理（变量必须在 Vite 打包时烘入）。

## 7. Release gate 重构

> 状态：已落地（2026-12-22）：guard 四项校验、build → size gate → 上传、Android 变量控制、`environment: release` 均已写入 release.yml；受保护 environment 需管理员执行 docs/ci-release.md §9 第 4 步。

按 `docs/adr/0002-ci-release-gates.md`：

- `release.yml` 增加 `release-gate` job。
- tag regex 与 version guard 合并校验。
- desktop 先 build、后 size gate、最后上传。
- Android 默认 `if` 关闭，仅由仓库 variable 显式启用。
- desktop/checksums 挂载 `environment: release`。
- GitHub 设置创建 protected environment `release`。

验证：

```bash
npx -y js-yaml .github/workflows/ci.yml
npx -y js-yaml .github/workflows/e2e-native.yml
npx -y js-yaml .github/workflows/release.yml
```

## 8. PR 交付

PR 描述必须包含：

```text
PRD ID -> spec section -> plan task -> test name -> code path -> verification command
```

最低映射：

| PRD ID | plan task | verification |
|---|---|---|
| `PRD-M0-001` | 1.1–1.3 | `pnpm tauri dev` / `pnpm tauri build` |
| `PRD-M0-002` | 4.1–4.2 | `cargo test --test ssh_it` |
| `PRD-M0-003` | 4.3 | `pnpm test -- src/components/Terminal` |
| `PRD-M0-004` | 5.1–5.3 | `cargo test --all-features monitor` |
| `PRD-M0-005` | 6.2 | `check-size.mjs --platform windows` |
| `PRD-M0-006` | 6.3 | `scripts/perf/mem-probe.ps1` |
| `PRD-M0-007` | 6.3 | benchmarks |
| `PRD-M0-008` | 3.1–3.3 | CI gate |
| `PRD-M0-009` | 2.3 | `check-prd-sync.mjs` |
| `PRD-M0-010` | 1.3、4.1 | architecture review |

## 9. 停止条件

出现以下任一情况必须停止：

- PRD v0.4 中的验收标准与 plan/spec 冲突。
- 需要引入未批准依赖。
- 需要真实主机、真实凭据或生产数据。
- Windows 包体/内存/回显无法达到预算且没有替代方案。
- CI 或 E2E 出现 flaky。
