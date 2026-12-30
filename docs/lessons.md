# 项目错题本（LESSONS）

> 目的：把"合并后又要返工 / 不该合并 / 验证太薄"的事实沉淀成规则，防止同类问题再次发生。
> 格式：**规则** —— 为什么 —— 证据（评审记录 / commit / 红测试）—— `Seen N× (日期)`。
> 晋升：同一规则 `Seen ≥ 3`（不同日期）→ 写进 `AGENTS.md` 编码约定或做成门禁脚本。
> 回收：`AGENTS.md` 超 160 行预算时，把不再命中的条目下沉或删除（约束要能降级，不只是累加）。
> 评审 / 复盘时追加；改代码前先读。

## 1. 读取 / 解析 / 校验失败 = unknown

失败绝不能默认成空、无或相等；守门清单读不到就 fail closed；损坏文件先隔离再写。
证据：主机密钥序列化失败时 `unwrap_or_default()` 把空串当密钥入库（`docs/reviews/2026-12-22-m0-independent-review.md` 阻塞 F）；known_hosts 非原子写 + 损坏即退出（阻塞 G）；`check-release-readiness` 行内无条目视为就绪（评审 §4）；测试服务端空公钥列表放行（评审 §4）。
已机械化：`KnownHosts::load_or_recover` 隔离测试、readiness fail-closed 测试、公钥白名单拒绝测试。
Seen 1× (2026-12-22 评审).

## 2. 改动必须沿整条路径成立

从用户输入追到最终结果：调用方、状态、副作用、远端；只修一个函数不算修好。
证据：终端监听注册晚于 `openPty`，首屏输出丢失（阻塞 D）；关闭链 dispose → closePty → closeSession → `channel.close()` → disconnect 任一环缺失都泄漏（阻塞 E）；版本只注入 `AppInfo` 没到包内（阻塞 C）。
已机械化：`TerminalPane` 早到事件测试 / 卸载关闭链测试；`scripts/ci/check-release-version.mjs`。
Seen 1× (2026-12-22 评审).

## 3. 修复要覆盖所有兄弟位置

grep 同形代码：同一路径的其它分支、同类检查的其它脚本。
证据：ts-rs `export_to` 路径错（阻塞 B）需核对全部导出点；`unwrap_or_default()` 在测试服务端还有两处同类；多个门禁脚本的 fail-open 一起修。
Seen 1× (2026-12-22 评审).

## 4. 守卫自己也要被测，检查范围要等于它声称的范围

证据：CI 的 bindings diff 只查仓库内，core 类型实际写到仓库外；`check-security-review` 路径清单停留在旧目录；`check-no-skip` 漏 `skipIf` / `todo`；`check-workflows` 不扫 composite action 的 `run` 插值；`check-boundaries` 不查动态 `import()`；`check-plugin` 的 engines 校验是死代码。
已机械化：以上每个门禁都补了对应用例。
Seen 1× (2026-12-22 评审).

## 5. 证据必须来自已结束的运行，并写明在哪个 head 跑的

"稍后补结果"不算记录；"在 main 上也挂"不是基线。
证据：评审记录 PRD-M0-002 的"bindings 已重导出"证据失真（阻塞 B）。
Seen 1× (2026-12-22 评审).

## 6. 评审代理只读，且不在共享检出里跑会写盘的命令

构建 / 测试会改写工作区（bindings、target、临时目录）；评审应使用 `--check-only` 或独立 worktree；一个检出只属于操作它的那个会话。
证据：两位评审代理在同一检出跑 `cargo test`，ts-rs 写到仓库父目录。
Seen 1× (2026-12-22 评审).

## 7. 修复必须配一个"没有修复就会红"的测试

评审时回退修复看新测试变红，记录失败的测试名与输出。
证据：`exec_times_out_as_a_whole_when_the_server_keeps_talking` 在旧实现（每次 read 30s 超时）下 8.04s 处 FAILED："exec 必须在总超时内返回，而不是无限等待"。
Seen 1× (2026-12-23 修复).

## 8. 持锁时不得做可能阻塞的事（包括在同一把锁上再锁）

`if let Some(x) = map.lock().await.get(..)` 的守卫活到块结束，块内再 `.lock()` 即死锁。
证据：`close_session_ptys` 初版挂死 `cargo test`，改为先取出句柄再加锁。
Seen 1× (2026-12-23 修复).

## 9. 钩子里改环境变量必须限定作用域并还原

为某一步改的 `TMP` / `TEMP` / `PATH` 不能泄漏到后续步骤：其它工具会把缓存写进意料之外的目录。
证据：pre-commit 为 MSVC 把 `TMP/TEMP` 指到 `.tmp/cache`，wdio 的 chromedriver 也缓存进去，解压 `EPERM` 后回退到不匹配的驱动并挂死；限定在 rust 步骤内并还原后，整条钩子 22s 通过。
Seen 1× (2026-12-23).

## 10. 流水线从没跑过就等于没验证：规则与 context 必须对照真实上报值

rulesets 的 `required_status_checks.context` 必须精确等于 check run 的名字（`gate`、`windows-native`），并绑定 `integration_id`（GitHub Actions = 15368）；"工作流 / 任务"写法只在经典分支保护有效。空仓库下 ruleset 的 `do_not_enforce_on_create: false` + 无 bypass 会让首次推送 `main` 永远被拒。
证据：PR #1 11 项检查全绿却一直 "Expected — Waiting for status to be reported"；改为精确 context + 绑定后 `mergeStateStatus` 立即 CLEAN。首次推送需临时 disable → 推 init → 立即恢复并逐字段核对。
Seen 1× (2026-12-23).

## 11. 本地 composite action 之前必须先 checkout

`uses: ./.github/actions/...` 要求 action 文件已在磁盘上；composite 内部的 checkout 发生在它启动之后，救不了 job 本身。
证据：Edge 首跑三个 desktop job 同时报 "Can't find 'action.yml' … Did you forget to run actions/checkout"。
Seen 1× (2026-12-23).

## 12. UI 测试不依赖界面语言

CI runner 多为 en-US：断言 `data-status` 这类稳定键，不断言中文文案。
证据：browser / native E2E 在本机（zh-CN）通过、在 CI 超时，诊断打印 `status="Connected"`。
证据 2：PR #37 run 52270103384——monitor E2E `selectByVisibleText("5 分钟")` 与 settings E2E 断言 `"终端关键键"` 在 en-US runner 失败；修复 `04b5728` 改按 value / `data-error-kind` / `data-status` 稳定键，并加 `VIGILX_E2E_LANG` 在本机复现 CI 语言（en-US 实跑验证）。
Seen 2× (2026-12-23, 2026-12-28)。第 3 次命中升格为门禁：扫描 E2E 断言中的自然语言文案。

## 13. 门禁不要假设贡献者能看到内部材料

PRD 在本地、不进仓库；要求标题带 PRD ID 等于拒收所有外部 PR。追溯到正文（内部 PR 才强制），外部贡献者走「先查伤害」清单。
证据：magpie 40 个合并 PR 无一带工单号、大量外部作者；我们的标题门禁在首个外部 PR 上就会红。
Seen 1× (2026-12-23)。

## 14. 首次 CI 的过程教训（2026-12-23，全部真实发生）

- 同一失败不出现第二次：触及敏感路径（`.github/`、`**/ssh`、`src/lib/ipc`、capabilities）的 PR，开 PR 时就打 `security-reviewed`（PR #1 与 #7 重复失败同一门禁）。→ 已机械化：`node scripts/dev/pr-preflight.mjs` 本地秒级跑标题 / 追溯 / 敏感标签。
- 修正（同日第三次失败后）：`pr-preflight` 自己也坏了两次（拆 core 后 CLI 壳缺 import；只跑单测没跑命令），且**开了 PR 仍然没跑它**——记录 ≠ 生效，教训必须有执行点。→ PR 创建收口为 `scripts/dev/pr-create.mjs`（gh pr create 后立刻内嵌跑同一套预检；敏感路径需显式 `--security-reviewed`）。
- 上线新 action 前读它的 README 必填项；首次 CI 前逐 job 本地干跑。证据：6 处 `rust-toolchain` 缺 `toolchain` 输入、`cargo-deny-action` 不支持 `working-directory`、gitleaks 缺只读 token、gitleaks 摘要 emoji 触发 runner 崩溃——四个 job 同轮失败。
- 门禁设计要过三类样本：内部 PR / 外部 PR / 机器人 PR（Dependabot）。证据：标题门禁让 5 个 Dependabot PR 全红。
- 改保护配置前先确认匹配规则，不凭假设改两次。证据：ruleset 必需检查先试 `integration_id` 绑定仍 BLOCKED，再改为精确 check run 名才 CLEAN。
- 脚本 import 即执行 main 会炸测试：`check-security-review.mjs` 无 CLI 守卫；同类待包：`check-env` / `check-plugin` / `check-skills-lock` / `check-updater-config`。
- 工具纪律（代理自查）：apply_patch 连续失败多次（同文件 Delete+Add、hunk 倒序、md 尾随空格、上下文含被掩码字符）；PowerShell 语法错多次；凡失败先看精确字节再重试。

## 15. 记录 ≠ 生效：每条教训必须有执行点

教训写进本文件只是记事。没有执行点（嵌进固定流程的脚本 / 钩子 / CI 步骤）的教训，会在下一次同类操作时被原样绕过——`security-reviewed` 标签失败三次就是证据（记录在案、工具在库、流程没接）。
规则：写教训时必须同时写「执行点」；没有执行点的标记为"仅提示"，并尽快给出机械化方案。
Seen 1× (2026-12-23)。

## 16. 多 workflow 监听同一 push ≠ 重复执行

`All workflows` 里同一条 commit 出现两条 run（CI 和 E2E native）不是重复触发，而是两个独立 workflow 都监听了 `push: main`；它们的 `#34` 是各自的 run 编号。正确解法是按事件在 job 级分流，而不是删 workflow。
执行点：`.github/workflows/e2e-native.yml` 的 `windows-native` 加 `if: github.event_name != 'push'`（PR / 手动才跑，push main 只保留 `linux-native`）；验证 run 51290548522、51292295763：`linux-native: success / windows-native: skipped`。
Seen 1× (2026-12-23)。

## 17. macOS runner 排队是行业常态，不是配置错误

GitHub 托管 macOS runner 高峰期排队 15–60 分钟是常态（magpie 同样用 `macos-latest` + `macos-15-intel` 双矩阵高频发版，也记录过 macOS job 等待 60+ 分钟）。不要因此反复改配置；M0 Edge 先移除 macOS，M1 再按双矩阵加回并接受排队。
执行点：`.github/workflows/release-edge.yml` 已注释 M1 双矩阵计划（`macos-latest` arm64 + `macos-15-intel` x86_64，timeout ≥ 45min）；M1 milestone 落地时按此执行。
Seen 1× (2026-12-23)。

## 18. CLI 壳的远端复检必须依赖齐全、字段合法、标签去重

`pr-create` 这类"创建后立刻复检"的 CLI 壳，三种真实故障：缺 `ghJson` / `validatePrTrace` 定义、请求了 `gh pr view --json` 里不存在的 `authorAssociation` 字段（要用 `gh api .../pulls/<n>` 的 `author_association`）、敏感路径自动加标签 + 显式传参导致重复标签让 `gh` 更新失败。这类故障的特征是"PR 已创建但命令报错"，极具误导性。
执行点：`scripts/dev/pr-create.mjs` 的 `verifyCreatedPr` + `scripts/dev/pr-create.test.mjs` 单测；PR 创建只走 `scripts/dev/pr-create.mjs` 唯一入口。Seen 2× (2026-12-23)。

## 19. 上游资源下载瞬时故障：先探测再重跑，不要先改流水线

Edge 发版 Linux AppImage 曾因 Tauri 下载 `AppRun-x86_64` HTTP 500 失败（瞬时故障，非配置错误）。规则：先探测上游 URL 是否恢复，再 `gh run rerun <run_id> --failed` 重跑失败 job；不要立即改 workflow 或降级产物。
执行点：runbook（本条即操作步骤）；若同类失败再次出现，把「探测 → 重跑」固化成脚本并在此更新执行点。Seen 1× (2026-12-23)。

## 20. 每次发版必须做端到端产物对账（URL 200 + 校验和一致）

Edge/Stable 发布完成后，必须验证 `daily.json` / `stable.json` 的下载 URL 返回 200、`SHA256SUMS.txt` 与 release 资产名一一对账（抽一个资产下载算哈希）；生成器"自认为对"不算数。为什么：`release-artifacts.mjs` 递归扫描时 `file` 保留子目录前缀，而 GitHub 上传后资产名是扁平的——`daily.json` URL 404、SHA256SUMS 对不上，Windows 自动更新自首个 Edge 起失效，直到 v0.1.24 才在端到端验证中发现（生成脚本的单元测试全绿也没有拦住它）。
证据：v0.1.23 `daily.json` URL 带 `nsis/` 前缀 HEAD 404 / 无前缀 200（2026-12-25 复核）；修复 = `release-artifacts.mjs` 扁平化 + 新增 `release-checksums.mjs`（PR #32）；v0.1.24 端到端对账通过（URL 200 + 抽样哈希一致）。
执行点：每次发版后跑「daily.json URL HEAD 200 + 抽样资产下载算 SHA256 与 SUMS 对账」（当前为手动 runbook）；同类再犯 → 固化成 `scripts/ci/verify-release.mjs` 挂进 release workflow 尾部。Seen 1× (2026-12-25)。

## 21. Git 钩子的 stdin 不属于业务工具

pre-push 的 stdin 是 ref 更新记录，不是传给测试工具的输入；业务子进程必须看到 EOF。不要假设“钩子没用 `$@`”就一定安全，stdin 继承同样会污染 CLI 解析。
证据：首次推送新分支时 pre-push 前面全部绿，WDIO 却报 `spec file(s) ... refs/heads/codex/m1-s4-prc ... not found`；pre-commit 无这份 stdin 所以复现不了。执行点：`.githooks/pre-push` 开头 `exec </dev/null`。Seen 1× (2026-12-25)。

## 22. SQLite 多连接必须 WAL + busy_timeout，"database is locked" 是并发根因不是偶发

多个业务库各自 `Database.load` 且无并发参数时，启动期 settings 读与主机写会在默认 journal 模式下争锁，触发 `SQLITE_BUSY (code 5)`。原生 E2E 在 CI 慢盘时序下必现，本机快盘靠侥幸通过——这不是 flaky，是缺并发配置的根因缺陷。规则：所有 SQLite 访问走共享连接池，加载后统一 `PRAGMA journal_mode=WAL`（读写不互锁）+ `PRAGMA busy_timeout=5000`（写锁等待而非立即报错）。
证据：PR #38 windows-native 两次失败，日志 `failed error returned from database: (code: 5) database is locked`（host-save 后 host-item 不出现）；修复 = `src/lib/ipc/sqlite.ts` 共享 `vigilxDatabase()` + WAL/busy_timeout，hosts/settings/history 三库统一接入；原生 E2E 连跑 3 次稳定通过。
执行点：`src/lib/ipc/sqlite.ts`（唯一 SQLite 加载入口）+ `sqlite.test.ts`（共享/WAL/busy_timeout/失败重试）；新增业务库必须复用 `vigilxDatabase()`，不得再各自 `Database.load`。Seen 1× (2026-12-29)。

## 23. 进程内测试服务端不得 panic：客户端断言才是判定依据

AI adapter 单测用 `TcpListener` 起一次性 HTTP 服务端，服务端任务里 `accept/read/write_all().unwrap()` 在高并发（120 个 tokio 测试并行 + pre-commit 同时跑前端/构建）下会因对端先关连接（客户端超时 / RST）而 panic，把一次本应断言"客户端拿到 401 → ai.auth_failed"的测试变成服务端任务 panic——单跑必过、全量偶发。规则：测试服务端的 I/O 失败一律降级（返回空 / 忽略），不要 `unwrap`；判定只看客户端侧断言。
证据：S6 提交 pre-commit `cargo test` 偶发 `ai::provider::tests::unauthorized_maps_to_auth_failed_without_leaking_key` FAILED（119 passed / 1 failed），单跑与连跑 4× 全绿；修复 = `serve_once` 的 accept/read/write 全部不 panic。
执行点：`src-tauri/src/ai/provider.rs` 的 `serve_once`；新增进程内测试服务端沿用此约定。Seen 1× (2026-12-29)。
