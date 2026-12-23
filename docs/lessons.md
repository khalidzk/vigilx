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
Seen 1× (2026-12-23).
