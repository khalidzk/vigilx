# VigilX · 测试体系（v0.2）

> 目的：给"AI 编程一整套"补上测试这一环——每个任务怎么写测试、每层用什么工具、跑什么命令、过什么门槛。
> 适用：实现者代理（TDD）、评审者代理（查测试质量）、验证者（跑门禁）、CI（跑同一套命令）。
> 配套：`docs/ai-dev-workflow.md`（流水线）、`docs/ci-release.md`（CI 细则）。

## 0. 原则

1. **测试即护栏**：AI 写的代码由测试定义行为；没有测试的行为视为未定义。
2. **分层**：便宜且快的测试在下面（跑得最频繁），贵的在上面（跑得最少）。
3. **确定性**：不依赖网络、真实主机、真实时间；随机源与时间一律注入；测试密钥测试内生成。
4. **失败即事实**：TDD 先写失败测试；复现 bug 也用失败测试。
5. **门禁自动跑**：本地跑目标测试，提交前跑全量，CI 跑同一套命令；测试必须能追溯到 PRD requirement ID。

## 1. 分层总览

| # | 层级 | 测什么 | 工具 | 位置 | 本地命令 | CI |
|---|---|---|---|---|---|---|
| 1 | Rust 单元 | 采集解析、风险分级、脱敏、事实压缩、片段变量、环形缓冲、known_hosts | `cargo test` + proptest | `src-tauri/`（模块内 `#[cfg(test)]` + `tests/`） | `cd src-tauri && cargo test <name>` | `rust` job（ubuntu+windows） |
| 2 | Rust 集成（SSH） | 连接/认证/exec+pty/SFTP/跳板链/并发/keepalive | 进程内 russh 服务端（`vigilx-test-ssh`） | `src-tauri/tests/` | `cargo test --test ssh_it` | `rust` job |
| 3 | IPC 契约 | Rust ↔ TS 类型一致 | ts-rs 导出 + `git diff` | `src/lib/ipc/bindings/` | `cargo test export_bindings && git diff --exit-code` | `rust` job（linux） |
| 4 | 采集脚本实机 | collect.sh 在真实 Linux 可解析（含缺工具降级） | Docker 容器矩阵 | `src-tauri/resources/monitor/` | 见 ci.yml `monitor-script` | `monitor-script` job |
| 5 | 前端单元 | ipc client、纯函数、xterm 逻辑 | Vitest + `@xterm/headless` | `src/**/*.test.ts` | `pnpm test -- <file>` | `frontend` job |
| 6 | 前端组件 | 交互与键盘 | Vitest + `@solidjs/testing-library`（happy-dom） | `src/**/__tests__/` | `pnpm test:coverage` | `frontend` job |
| 7 | E2E 浏览器 | 关键路径 + mocked IPC | WebdriverIO tauri-service（browser mode） | `e2e/` | `pnpm e2e:browser` | `e2e-browser` job |
| 8 | E2E 原生 | 真实二进制 + 内嵌 WebDriver | WDIO native（M0 Windows；main 可扩展 Linux + xvfb） | `e2e/` | `pnpm e2e:native:build` → `pnpm e2e:native` | 合并前 Windows 必跑 |
| 9 | 安全 | 依赖与 diff | cargo audit（CI）/ `pnpm audit --prod` / `security-diff-scan` | — | `pnpm audit --prod --audit-level high` | `security` job |
| 10 | 性能与体积 | 包体积 / 内存 / 回显 | `scripts/ci/check-size.mjs`、`scripts/perf/mem-probe.ps1` | — | `node scripts/ci/check-size.mjs …` | `bundle` job + release |
| 11 | 移动端手工 | 软键盘 / 安全区 / 熄屏 | 人工清单 | §9 | — | M3 手工 |
| 12 | RDP / 同步契约 | RDP 文件复制状态机、同步关闭态、加密 payload、冲突矩阵 | 进程内 mock / fake S3 adapter + 契约测试 | `src-tauri/tests/`、`e2e/` | `cargo test <contract>`；`pnpm e2e:browser` | M2 起 required |

## 2. Rust 单元测试：必须覆盖的行为

| 模块 | 必测行为 |
|---|---|
| monitor parser | 5 发行版 fixtures 全字段；缺 `ss` / `systemctl` / `df -h` 降级；字段缺失容忍；数值边界 |
| risk classifier | 只读 / 变更 / 危险三级表驱动用例；未知命令默认变更；危险命令批量默认拒绝 |
| redactor | API key / token / 连接串 / 内网域名 / PEM 私钥；占位符替换可还原；往返不含原文 |
| host facts | os-release 各发行版；无 systemd；无包管理器；字段压缩率 |
| snippets | `{{host}} {{port}}` 缺失行为；转义 |
| ring buffer | 覆盖写、并发写、重置 |
| ssh config import | 别名 / 跳板 / 代理 / 通配 |
| known_hosts | 主机指纹变更检测与阻断 |
| rdp transfer | 文件剪贴板不可用降级；任务取消不伪装成功；重复文件冲突；方向未授权拒绝 |
| s3 sync | 缺 endpoint/bucket/凭据不初始化网络；payload 加密；密钥不入库；本地/云端/备份冲突矩阵；同步动作审计 |

- 测试名描述行为：`parse_debian12_without_ss_degrades_to_partial_result`。
- 解析器加 proptest：任意输入不 panic；redactor 输出经还原后等于原文。

## 3. SSH 集成测试：进程内服务端，不碰真实主机

- `src-tauri/tests/support/`：用 russh **server** 在 `127.0.0.1` 随机端口起本地服务；测试内生成临时 ed25519 密钥对（不提交）。
- 支持三种认证：密码 / 公钥 / keyboard-interactive；exec 带 pty 与退出码；SFTP 流式上传下载、人为中断后续传；两级跳板（direct-tcpip）；并发 5 会话；keepalive 掉线重连。
- 纯 Rust，Windows 本机与 CI（双 OS）都能跑。
- 红线：不连接任何真实外部主机；密钥只存在于临时目录。

## 4. 监控采集脚本（collect.sh）

- 输出协议与 fixture 规范见 §12；fixtures 在 `src-tauri/crates/vigilx-core/tests/fixtures/monitor/{ubuntu2404,debian12,alpine319,centos9,busybox}.txt`（真实录制，脱敏）。
- 本机冒烟（Docker Desktop 已装）：
  `docker run --rm -v "$PWD/src-tauri/resources/monitor:/monitor:ro" alpine:3.20 sh /monitor/collect.sh`
- CI：ubuntu/debian/alpine/busybox/centos 五容器产出 → Rust parser 以 `VIGILX_MONITOR_FIXTURES` 消费（见 ci.yml）。
- 降级要求：缺 `ss` / `systemctl` / `df -h` 时仍输出其余字段；无 ANSI；逐行可解析；UTF-8。
- 实机踩坑（2026-12-22，五容器矩阵）：busybox awk / mawk 的 `%d` 是 32 位，`mem_total`、`df` 字节数会溢出成负数或被截成 2147483647（parser 只能拒绝负数，截断会静默错），脚本一律用 `%.0f`；`/proc/cpuinfo` 的 `model name` 与冒号之间可能是 TAB（WSL2 内核），不能用 `-F': '`，用正则 `^model name[ \t]*:`。改脚本后必须重跑 `docker run --rm -v "$PWD/src-tauri/resources/monitor:/monitor:ro" <image> sh /monitor/collect.sh` 并用 `VIGILX_MONITOR_FIXTURES` 跑 `cargo test monitor_fixtures`。

### 4.1 开发靶机（Docker，B 方案）

- 启动：`pnpm ssh-dev:up`（`docker/sshd/`，仅绑定 `127.0.0.1:2222`，用户 `vigilx`，密码占位符，`.env` 可覆盖且已 gitignore）。
- 用途：手工验证 App 的连接 / 终端 / 监控；**集成测试不依赖它**（用进程内 russh 服务端 + 临时密钥）。
- 已验证：sshd 密钥认证 + exec；`ss` 存在（端口可采集）；`systemctl` 缺失（服务项降级，属正常）；`collect.sh` 输出可被 parser 解析。
- 坑：`docker exec` 默认 root，`~` 不是 `/home/vigilx`，要加 `-u vigilx`。

## 5. 前端测试

- Vitest + `@solidjs/testing-library`（happy-dom）+ `@xterm/headless`。
- 必测清单：ipc client 包装（mock `@tauri-apps/api/core` 的 `invoke` / `listen`，并断言参数）；审批卡键盘（Enter 执行一次 / A 本会话 / Esc 拒绝）；主机树搜索与状态点；命令面板 fuzzy 排序；片段变量替换与 chip 插入；监控序列环形缓冲与降采样；风险徽章映射；token 数字格式化；xterm 读末 N 行与 ANSI 截断。
- 测试基建：`src/test/setup.ts`（happy-dom 等）；组件测试注入内存版 backend mock（见 `TerminalPane.test.tsx`）；E2E 由 `src/main.tsx` 在 `VITE_WDIO_E2E=1` 时加载 `@wdio/tauri-plugin` 桥接——该变量必须在 Vite 打包时烘入，所以原生二进制只能用 `pnpm e2e:native:build`（`scripts/e2e/build-native-e2e.mjs`）构建。
- 覆盖率（v8）：全局阈值 70%（branches / functions / lines / statements，以 `vite.config.ts` 为准）；M1 起报告、M2 起硬门禁；只升不降。

## 6. IPC 契约

- Rust 结构体 `#[derive(TS)]`（ts-rs）导出到 `src/lib/ipc/bindings/*.ts`，生成物提交；事件名常量以 Rust 为唯一来源导出。
- CI：`cargo test export_bindings && git diff --exit-code -- src/lib/ipc/bindings` —— 手改生成文件会挂。
- 前端 mock 与 E2E mock 必须引用 bindings 类型，禁止手写重复类型。

## 7. E2E

- 工具：WebdriverIO + `@wdio/tauri-service`（内嵌 WebDriver，无需外部驱动；三平台可用）。
- **browser mode**（commit / PR，`pnpm e2e:browser`）：Chrome + Vite dev server，拦截 `invoke()`。M0 覆盖：mock 连接 → 终端输出回显 → 输入转发；监控卡片、片段插入、AI 审批流随对应里程碑补齐。
- **native mode**（合并前 / 发布前，`pnpm e2e:native:build` → `pnpm e2e:native`）：真实二进制（`pnpm e2e:native:build` = `VITE_WDIO_E2E=1` + `tauri build --debug --no-bundle --features wdio --config src-tauri/tauri.wdio.conf.json`）+ 内嵌 WebDriver。M0 覆盖 Windows 真实窗口 + mock IPC → 连接 → 终端输出 → 粘贴输入；main 可扩展 Linux `xvfb-run`。
- fake AI：`scripts/e2e/fake-ai.mjs` 本地 SSE 服务返回固定审批卡载荷；不依赖外部模型、不花 token。
- 失败产物落 `e2e/logs/`（截图/日志），CI 上传为 artifact。
- 环境变量：`VIGILX_BIN`（二进制路径）、`VIGILX_TEST_PORT`（进程内 SSH 端口）。
- RDP：真实 Windows 手工清单验证文件复制进去；自动化只测状态机、取消、失败、方向权限和审计，不连真实远端。
- S3：fake S3 adapter 只用本地临时对象；测试配置只有占位符，禁止真实 endpoint、access key、secret key。

## 8. 安全测试

- CI：`cargo audit`（rustsec/audit-check）+ `pnpm audit --prod --audit-level high`。
- 环境变量：`node scripts/ci/check-env.mjs` 必须通过；`.env.example` 只有占位符，真实值只进 `.env.local`、系统钥匙串或 GitHub Secrets。
- 评审：改动触及 ssh / 凭据 / AI / 审计 / 密钥存储时，必须跑 codex-security 的 `security-diff-scan` + `verify-fix`。
- 密钥红线（AGENTS.md）：测试夹具只用占位符；集成测试密钥测试内生成。
- P1 起维护 `docs/security/threat-model.md`（codex-security `threat-model` skill），每次发布前复核。

## 9. 移动端手工清单（M3）

Android：软键盘弹出/收起终端不丢焦点；附件键行（Esc/Tab/Ctrl/方向）可用；熄屏后台恢复；低内存设备多 tab；5 秒降频与熄屏暂停（电池）。
iOS（后置）：同上 + 安全区 + 分享进入。

## 10. 性能与体积

- 预算引用 `docs/product-plan.md` §7.4：桌面 ≤ 20MB、APK ≤ 12MB、空闲内存 ≤ 120MB、回显 ≤ 50ms、首屏 JS ≤ 400KB gzip。
- 体积：`node scripts/ci/check-size.mjs --platform <linux|macos|windows|android> --budget-mb N --dir <bundle 目录> [--enforce]`；PR 只报告（`VIGILX_SIZE_ENFORCE=0`），发布阻断（`1`）。
- 内存：`scripts/perf/mem-probe.ps1`（M0 已落地）：启动 → 空闲 30s → 采样进程树**私有工作集**（共享页只算一次；工作集合计仅参考）→ 断言 ≤ 120MB（CI 可加 `-TolerancePercent 10`）；1 终端真实 SSH 场景由 `pnpm perf:memory` 驱动；监控会话场景 M1、6 窗格 M2 加。
- 回显延迟：`pnpm perf:echo`（真实 WebView2，write → 下一帧）+ `cargo test --test ssh_it pty_echo_round_trip -- --nocapture`（SSH/PTY 往返），基线记入 `docs/benchmarks.md`；探针不进合并门禁。

## 11. AI 代理的测试协议（强制）

- **TDD 循环**：先写失败测试 → `cargo test <name>` / `pnpm test -- <file>` 只跑目标 → 实现 → 绿 → 重构 → 再绿。
- **计划里的验证方式**：每个任务写明具体命令 + 预期结果（writing-plans 模板）。
- **提交门禁（commit 前）**：`node scripts/ci/check-env.mjs` + `node scripts/ci/check-prd-sync.mjs` + `cargo fmt --all --check` + `cargo clippy --workspace --all-targets --all-features -- -D warnings` + `cargo test --workspace --all-features` + `pnpm test:coverage` + `pnpm ts:check` + `pnpm lint` + bindings diff 检查 + `pnpm audit --prod --audit-level high` + `pnpm e2e:browser`。
- **合并门禁（merge 前）**：提交门禁 + 独立评审 + CI required checks + Windows `pnpm e2e:native`；安全相关 diff 必须跑 `security-diff-scan` + `verify-fix`。
- **PRD 追溯**：每个新行为对应一个 PRD requirement ID；PR 描述写明 `PRD ID -> spec -> plan -> test -> code -> verification`。
- **禁止**：`#[ignore]` / `it.skip` / `describe.skip` 留存；`--no-verify`；跳过失败测试而不是修复；为让测试变绿改断言。
- **flaky**：合并阻断项；先稳定复现，48h 内修根因；禁止连续 flaky 后移入 nightly 规避。
- **评审者检查项**：新行为有测试？测试描述行为而非实现？无 skip？fixture 与 §12 协议一致？mock 与 bindings 契约一致？PRD requirement ID 可追溯？

## 12. 输出协议与 fixture 规范

- collect.sh 输出：每行 `key=value`；段落注释 `# section`；无 ANSI；UTF-8。
- 字段：`uptime` `boot` `cpu_model` `cpu_cores` `mem_total` `mem_used` `load1` `df:<mount>=total,used` `net:<iface>=rx,tx` `ports:<port>=proc` `svc_failed:<unit>=failed` `proc_top:<pid>=cpu,mem,cmd` `degraded=<probe>`（脚本显式上报缺失的探测：`disks` `network` `ports` `services` `processes`；parser 原样收集、排序去重，不从缺失推断）。
- 单位：`uptime`/`boot` 秒；`mem_*`、`df`、`net` 字节；`load1` 1 分钟负载；`proc_top` 的 cpu/mem 为百分比、cmd 截 80 字符并把逗号替换为空格。
- 空结果 ≠ 降级：某探测有工具但结果为空（如容器内无监听端口）不输出 `degraded`，只有工具缺失 / 不可用时才上报。
- fixture 命名 `<distro><ver>.txt`；录制方式：在对应容器执行 collect.sh 落盘；脱敏：内网 IP 保留网段、主机名替换。
- 新增字段 = 协议变更 = 走流水线改 spec，parser 与 fixtures 同步更新。

### 12.1 主机事实协议（facts collect.sh，SPEC-0006 §3.2）

- 输出同为 `key=value` 行；一次 SSH exec；只读。
- 核心字段（缺失 = 解析错误，列出全部缺失）：`kernel` `arch` `uptime` `cpu_cores` `mem_total`。
- 可选字段：`os_id` `os_version` `os_pretty` `virt` `cpu_model` `mounts=a,b` `init` `pkg` `runtime:<name>=<version|->`（`-`=未安装）`ports:<port>=<process>`（与 §12 同形）`addresses=a,b`（对外 IPv4）`failed_units=a,b` `risky_units=a,b` `cron_count`（降级时不输出，parser 记 None 而非 0）`users=a,b` `degraded=<probe>`。
- 高危服务固定清单（协议契约，扩清单 = spec 变更）：telnet / rsh / rlogin / vsftpd / proftpd / smbd / nfs-server / rpcbind / redis(-server) / mongod / mysqld / mariadb / postgresql 的 enabled 单元。
- 降级探针：`os_release` `mounts` `network` `addresses` `services` `risky` `cron` `users`；空结果 ≠ 降级（同 §12）。
- 启发式近似（如实披露）：cron 计数含 /etc/crontab 环境赋值行；users 按 shell 非 nologin/false 过滤（含 sync/shutdown 等系统账户）。
- CI 实机门禁：`ci.yml` monitor-script job 同容器矩阵录制 facts → `VIGILX_FACTS_FIXTURES` → `cargo test facts_fixtures`（fixture 测试按发行版前缀匹配，兼容实时命名）。
- fixtures：`src-tauri/crates/vigilx-core/tests/fixtures/facts/{debian12,alpine320,busybox}.txt`（2026-12-29 真实容器录制）；CI 实时目录经 `VIGILX_FACTS_FIXTURES` 注入；改脚本必须容器重录 + `cargo test facts`。
- 注入 AI 提示前经 `serializeFactsForPrompt`（预算截断按信息价值递减，truncated 如实标记）。

## 13. RDP 与 S3 契约测试（M2 前置）

- RDP 文件复制必须覆盖四态：进入队列 → 传输中 → 成功/失败；取消后不得显示成功。
- RDP 方向权限未授权时，复制入口禁用并提示原因；协议级剪贴板失败时必须走目录映射或文件选择器兜底。
- S3 同步必须先证明“未配置即关闭”：无网络调用、无定时器、无后台任务；再测开启态推送、拉取和冲突。
- S3 payload 在离开本地前必须可验证为密文；测试密钥在测试内生成，密钥值不得出现在 fixture。
- 同步冲突固定为三个结果：保留本地、采用云端、生成备份；不允许默认覆盖。

## 14. 工具链现状与前置（2026-12-22）

| 工具 | 状态 | 说明 |
|---|---|---|
| Node 22.23 / pnpm 12.11 | ✅ | 前端与 E2E |
| CodeGraph 1.6.7 | ✅ 可选 | AI 代码索引；本机 `.codegraph/` 不进 Git |
| Docker Desktop | ✅ | 采集脚本冒烟、容器矩阵 |
| cargo / rustc | ✅ | `rust-toolchain.toml` 钉 1.100；`russh` 显式使用 `ring`，Windows 不需要 NASM |
| Android SDK | ❌ | M0 不安装；M3 前在装 SDK 的环境或 CI 执行（ci-release.md §3） |
| gh CLI | ❌ 可选 | 发布操作用网页也可 |

Windows 本机注意：若 `cl.exe` 报 `D8050 ... c1.dll`，先用 `icacls <仓库>` 检查是否带
`Mandatory Label\Low Mandatory Level`；Low 标签会让编译器子进程失败。修复 ACL 需要管理员权限，
未获批准前不要递归改标签；可临时用仓库外的 `CARGO_TARGET_DIR` 完成验证，并单独记录环境问题。
