# 独立评审记录 · M0 Windows 验证

> 评审者：两个独立上下文的只读子代理（Pasteur / Linnaeus）· 日期：2026-12-22 · 对象：M0 工作区全量（首次 commit 前，无 PR / sha）
> 输入：spec 0001 / plan / 全部未提交 diff / 测试报告。不信任实现者自述，只看 diff 与规格。
> 主代理对阻塞项逐条回到源码复核（标 ✔ 复核）；未逐条复核的高风险项标「评审报告」。

## 1. 规格符合度

| PRD / NFR ID | 要求 | diff 证据（file:line） | 结论 |
|---|---|---|---|
| PRD-M0-001 | Windows Tauri 骨架 | NSIS `VigilX_0.0.1_x64-setup.exe` 4.41 MiB；`tauri.conf.json` installMode=currentUser | 偏差：安装包已出但未做安装/卸载实测；requirements 仍 `in_progress` |
| PRD-M0-002 | russh 连接 / exec | `crates/vigilx-core/src/ssh/*`，`ssh_it` 7/7（仅回环） | 偏差：core 类型 bindings 导出到仓库外（见阻塞 B）；关闭链路缺陷（阻塞 E） |
| PRD-M0-003 | xterm 回显 | `src/components/Terminal/TerminalPane.tsx`；browser/native E2E 各 1/1 | 缺失：p95 基线未测；监听时序缺陷（阻塞 D）；颜色未断言 |
| PRD-M0-004 | 监控采集协议 | `collect.sh` + parser + 五发行版 fixture | 通过（parser 层）；`monitor://tick` 无生产者，接口名与 spec 漂移 |
| PRD-M0-005 | Windows 包体 | `check-size --enforce` 4.41 MB ≤ 20 MB | 通过 |
| PRD-M0-006 / 007 | 空闲内存 / 冷启动 + 回显 p95 | `scripts/perf/mem-probe.ps1`、`docs/benchmarks.md` 不存在 | 缺失（阻塞 M0 宣称完成，不阻塞首次 commit） |
| PRD-M0-008 | CI 首跑 | 仓库尚无 commit，从未触发 | 缺失（阻塞 M0 宣称完成） |
| PRD-M0-009 | PRD 契约门禁 | `check-prd-sync` 89 requirements 通过 | 通过 |
| PRD-REL-001 / 003 | 持续发版 / 更新通道 | `release-edge.yml`、`build-release` composite、updater | 偏差：版本未注入包（阻塞 C） |

## 2. 编码标准（逐条）

- [ ] Rust：`client.rs:38` `unwrap_or_default()` 于主机密钥路径 ✔；`AuthMethod` / `ConnectOptions` 派生 `Debug`（评审报告）；其余 clippy `-D warnings` 通过、46 tests 绿
- [ ] TS：`src/app/register-core-contributions.tsx:6` 硬编码中文 ✔；`src/lib/terminal/backend.ts` 手写重复事件类型（评审报告）；Solid 2 写法 / token / `ts:check` / lint 通过
- [ ] 测试：无 skip；但 PTY command 层无测试、监听早于注册的时序无测试、颜色无断言、native 断开无 E2E；`ssh_it.rs:107` `mem::forget` 泄漏临时密钥目录、测试服务端空公钥列表放行（评审报告）
- [ ] 安全：测试只用回环 + 占位符 ✔；gitleaks 无泄漏 ✔；`check-security-review.mjs` 路径清单未覆盖 `crates/vigilx-core/src/ssh/`（评审报告）

## 3. 阻塞项

| # | 严重度 | 描述 | 证据 | 期望修复 |
|---|---|---|---|---|
| A | 高 | 暂存区里的钩子是旧版，`[ -f wdio.browser.conf.ts ]` 永远为假 → 提交时静默跳过 browser E2E ✔ | `git show :.githooks/pre-commit` L55 / `pre-push` L52 | commit 前重新 `git add` 两个钩子文件（工作区版本已修） |
| B | 高 | core crate 的 ts-rs `export_to` 多上 1 级，bindings 写到仓库父目录；CI 的 `git diff` 只查仓库内，core 类型漂移永远检不出 ✔ | `crates/vigilx-core/src/monitor/model.rs:9,21,33,42,54` | 改为 `../../../../src/lib/ipc/bindings/`；重导出；清理仓库外残留 |
| C | 高 | 发版版本只进 `AppInfo`，没进 Tauri 包版本：Edge tag `0.0.<n>` 但 exe / 安装包 / updater 自报 `0.0.1` → 更新死循环 ✔ | `.github/actions/build-release/action.yml:71,74`；`ipc/models.rs:86`；`commands/update.rs:63`；`release-edge.yml:57-61` | 构建时用 `--config` 覆盖 `version`；加断言产物文件名版本 == tag |
| D | 高 | 终端输出 / 关闭监听注册在 `openPty` 之后，启动阶段的 prompt / MOTD / 立即关闭会丢 ✔ | `TerminalPane.tsx:128-132`；`ipc/ssh.ts:43,50` | 先注册监听再打开 PTY；补时序测试 |
| E | 高 | PTY 关闭只 break 读循环、不发 `channel.close()`；`remove_session` 只从 map 剔除 PTY 不通知；前端 `dispose` 不调 `closePty` / `closeSession` → 远端 shell 与本地任务泄漏 ✔ | `commands/ssh.rs:145-162,194-211`；`sessions.rs:67-74`；russh `channels/io/tx.rs:197-202`；`TerminalPane.tsx:106-113` | 显式 `close()`；`close_session` 先关全部 PTY；`dispose` 走关闭链 |
| F | 高 | `check_server_key` 序列化失败时 `unwrap_or_default()` 把空串当主机密钥入库 ✔ | `crates/vigilx-core/src/ssh/client.rs:38` | 返回错误，不得默认 |
| G | 中 | known_hosts 非原子写；load 失败直接让 App 退出 ✔ | `known_hosts.rs:51`；`src-tauri/src/lib.rs:28-30` | temp + rename；load 失败隔离后空启动并记录 |
| H | 中 | 状态栏贡献硬编码中文，违反 ADR-0004 ✔ | `register-core-contributions.tsx:6` | 走 `t()`，zh-CN / en-US 同步补键 |
| I | 中 | spec / plan 仍标「草案，待门禁 A 批准」，但代码已按维护者 2026-12-22 口头批准（"可以吧 执行把"）落地 ✔ | `docs/specs/0001-*.md:3`；`docs/plans/2026-12-22-m0-*.md:3` | 状态改为已批准并写明依据 |
| J | 中 | spec 0001 §2 写「不做签名分发、自动更新和正式 Release」，与已落地的 updater / release 流水线冲突（后者为维护者后续明确要求）✔（评审报告） | `docs/specs/0001-*.md` §2 | **需维护者确认**后更新 spec |

## 4. 非阻塞备注

以下除标注外均为评审报告，主代理未逐条复核：

- SSH：`exec_timeout_secs` 是死配置，exec 实际是「每次 read 30s」而非总超时，输出 `Vec` 无界；认证不在连接超时内；键盘交互对每个 prompt 都回同一密码；`error.rs:61` 的 `params()` 只给 `{detail}` 而 i18n 模板用 `{host}/{port}/{user}`；exec 期间持有会话锁。
- 会话：sessions / PTY 注册表无上限无驱逐；UI 无断开入口。
- 监控：`monitor://tick` 无生产者；命令名 `get_monitor_snapshot` 与 spec 的 `monitor_snapshot` 漂移；**spec §3.1「只建立 schema 迁移框架」与实际（localStorage）冲突，需维护者决策**。
- 门禁脚本：`check-security-review` 路径漏 core crate；`check-no-skip` 漏 `skipIf` / `todo`；`check-release-readiness` 行不存在即放行；`check-boundaries` 不查动态 `import()`；`check-plugin` 的 engines 校验是死代码。
- 版本与发布：`requirements.json` 无 `0.0` 行但仓库版本是 `0.0.1`（`--line 0.0` 实测失败）；`release-edge` 先建 tag 再构建，失败重跑会撞 tag；`build-release` 把 `inputs.args` 插进 `run`，`check-workflows` 不扫 `actions/`。
- 前端：`screenReaderMode: true` 常开有性能代价，与 p95 目标需一起测；`App.tsx:9` 模块级 `createThemeController` 导致测试里 `NO_OWNER_EFFECT`。
- 文档漂移：native E2E 命令缺 `VITE_WDIO_E2E=1`（`AGENTS.md:79`、plan、testing.md）✔；plan / testing / `.gitleaks.toml` 仍写 `src-tauri/src/ssh|monitor` 旧路径；`ci-release.md` 写 5 条 browser E2E 实际 1 条；更新器密钥状态过期；testing.md 覆盖率阈值 50% vs 实际 70%。
- 杂项：`src-tauri/deps-fix.txt` 残留临时文件（本次已移入 `.tmp/`）✔；`PRD-M0-001/003` 状态未随 evidence 收口。
- M0 验收缺口：PRD-M0-006 / 007 / 008；颜色断言；native 断开 E2E。

## 5. 结论

**打回（有条件）**：阻塞项 A–J 全部处理、并重跑完整门禁（单测 / 契约 / 流程测试）通过后方可首次提交。
其中 J、spec §3.1、`monitor://tick` 取舍、`0.0` 版本行属于规格 / 产品决策，需维护者确认后再改代码。
评审未覆盖：`docs/product-plan.md` 全文、ADR-0002 / 0005、spec 0002 / 0004 全文、plugins Schema 全量、`cargo deny` / `cargo audit`、安装 / 卸载实测、签名密钥匹配（私钥不经手）。

## 6. 修复结果（2026-12-23）

| # | 修复 | 验证 |
|---|---|---|
| A | 重新暂存 `.githooks/pre-commit` / `pre-push`（索引 = 工作区） | `git status` 显示 `A`（无 `M`） |
| B | ts-rs `export_to` 改为 `../../../../src/lib/ipc/bindings/`；仓库外残留目录已删 | `cargo test` 重导出后仓库内 bindings 与 core 导出一致 |
| C | `build-release` 用两段 `--config` 注入 `version`（后者覆盖前者）+ 新门禁 `check-release-version.mjs`；`release-edge` 改为三平台构建全绿后才打 tag（删 `prepare` job，publish 建 tag → 草稿 → 上传 → 发布） | 本地两段 `--config` 构建出 `VigilX_0.0.42_x64-setup.exe`，exe FileVersion/ProductVersion = 0.0.42；`js-yaml` ✓、`check-workflows` ✓（已扩展到 composite action 的 `run` 插值） |
| D | 监听先于 `openPty` 注册 + 未知 channelId 期间缓冲回放 | 新测试 `subscribes before opening the pty…`（旧实现下 `expected 102 to be less than 101` 变红） |
| E | 读循环本地关闭时 `channel.close()`；`close_session_ptys` + `remove_session` 断开会话；前端 `dispose` 关 PTY、卸载关会话 | `closing_a_session_signals_every_pty_of_that_session_only`；`disposes xterm…` 断言 `closePty(42)` / `closeSession("s1")` |
| F | `check_server_key` 序列化失败返回错误；测试服务端去掉 `unwrap_or_default` 与空列表放行 | `public_key_not_in_allowlist_is_rejected` |
| G | known_hosts 原子写（temp + rename）；`load_or_recover` 隔离损坏文件后空启动 | 3 个 known_hosts 测试 |
| H | 状态栏文案走 `t("status.m0")`，zh-CN / en-US 补键 | `check-i18n` ✓（52 键） |
| I | spec / plan 状态改为已批准并注明依据 | `docs/specs/0001…:3`、`docs/plans/…:3` |
| J | spec 0001 §2 / §3.1 / §4 对齐实现（updater + Edge、localStorage + 版本字段、`get_monitor_snapshot`、tick 移 M1） | 维护者 2026-12-23 批准 |

非阻塞项已处理：认证纳入连接总超时、exec 总超时（`exec_timeout_secs` 真正生效）、`Debug` 脱敏、键盘交互只答首个 prompt、测试私钥目录不再泄漏、错误模板占位符对齐、`App.tsx` 主题控制器进组件、`backend.ts` 改用 bindings 类型、6 个门禁补漏并各加测试、`requirements.json` 增 `0.0` 行、`ci.yml` main 不取消进行中的 run、原生 E2E 构建收口为 `pnpm e2e:native:build`（文档漂移修正）、`docs/lessons.md` 建立。

门禁（本机，2026-12-23）：`cargo fmt --check` ✓ · `cargo clippy --workspace --all-targets --all-features -D warnings` ✓ · `cargo test --workspace --all-features` 55 passed ✓ · `pnpm ts:check` ✓ · `pnpm lint` ✓ · `pnpm test` 99 passed ✓ · coverage 88.3/74.6/85.2/86.2 ≥ 70 ✓ · `pnpm build` ✓ · `pnpm audit --prod` 无漏洞 ✓ · E2E browser 1/1 ✓ · E2E native 1/1 ✓ · 全部 hygiene 门禁 ✓（`check-release-readiness --line 0.0` 如实未就绪）· `check-size --enforce` ✓ · 安装 / 卸载 smoke CLEAN。

反假绿实证：把 exec 超时临时改回"每次 read 30s"，`exec_times_out_as_a_whole_when_the_server_keeps_talking` 在 8.04s 处 FAILED（"exec 必须在总超时内返回，而不是无限等待"）；恢复后通过。

仍开放（不阻塞首次提交，阻塞 M0 宣称完成）：PRD-M0-003 p95 基线、PRD-M0-006 / 007 / 008、UI 断开入口与 StatusBar 真实状态、exec 输出上限与会话数上限、exec 期间会话锁粒度、`monitor://tick`（M1）、外部贡献"先查伤害"清单（M2 插件开放前）。

## 7. M0 收口（2026-12-23）

| 项 | 结果 | 证据 |
|---|---|---|
| 冷启动 | ✔ 构建后首启 407 ms；热启动中位数 31 ms（≤ 1 s） | `scripts/perf/mem-probe.ps1` → `docs/benchmarks.md` |
| 空闲内存 | ✔ 1 终端真实 SSH 105.9 MB；无会话 84.1 MB（私有工作集，≤ 120 MB） | `pnpm perf:memory` / `mem-probe.ps1` |
| 回显 p95 | ✔ 前端 17.3 ms（真实 WebView2 / WebGL）+ SSH/PTY 往返 0.27 ms（≤ 50 ms） | `pnpm perf:echo` / `ssh_it pty_echo_round_trip` |
| 核心层纯净度 | ✔ `vigilx-core` 478 个普通依赖不含壳层 / 桌面 crate | `scripts/ci/check-core-purity.mjs`（CI + pre-push） |
| 需求状态 | PRD-M0-003 / 006 / 007 / 010 → implemented；PRD-M0-008 保持 planned（CI 首跑需首次 push） | `docs/specs/requirements.json` |

过程中发现并修正：
- `pnpm tauri dev` 会把 `target/debug/vigilx.exe` 覆盖成不带 WDIO 的构建 → 性能探针固定用 `pnpm perf:build`（release + wdio）经 `scripts/perf/run-native-probe.mjs` 运行；常规原生 E2E 前必须 `pnpm e2e:native:build`。
- `attach_wdio_plugins` 原先把内嵌 WebDriver 钉在 `debug_assertions`：改为只看 `wdio` feature（发布流水线从不传该 feature，正式产物不受影响）。
- `mem-probe.ps1` 的两个错误（参数名大小写不敏感冲突、WMI 字节单位）在首跑时暴露并修正；"工作集合计"会重复计共享页（364–418 MB），断言口径定为**私有工作集**并在 `docs/benchmarks.md` 写明。

未测（如实）：1 监控会话内存（M0 无采集器）、真冷启动（OS 缓存清空）、单次端到端按键回显（两段相加为估算）。

## 8. CI 首跑与首次合并（2026-12-23）

PR #1 四轮 CI 后 12 项全绿并 rebase 合并；main 上 CI + E2E native（含首次 linux-native）成功。首跑暴露并修复：6 处 `rust-toolchain` 缺 `toolchain` 输入、`cargo-deny-action` 不支持 `working-directory`、gitleaks 步骤摘要 emoji 触发 runner 崩溃、gitleaks 缺只读 `GITHUB_TOKEN`、E2E 断言依赖 UI 语言、ruleset 必需检查 context 未绑定 Actions app 且须用精确 check run 名、Edge desktop job 缺 checkout。提交归属需绑定 GitHub 账号邮箱（`require_extra_approval_for_unattributed_changes`）。详见 `docs/lessons.md` §10–§12 与 `docs/ci-release.md` §5。
