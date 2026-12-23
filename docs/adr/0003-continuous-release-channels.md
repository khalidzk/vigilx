# ADR-0003 · 持续发版与双通道（含更新器挂钩）

> 状态：已接受（2026-12-22，用户批准；对齐参考项目 magpie 的机制）  
> 日期：2026-12-22  
> 影响：分支与版本模型、既有三条 workflow、更新器（原 P2 提前）、PRD 联动门禁

## 1. 背景

此前方案是"打 tag 发稳定版 + SemVer 里程碑"。用户确认改为 magpie 式**持续自动发版**：每次合入 main 自动出版本，用户通过更新器跟进；Stable 需要经过浸泡与门禁晋升。同时要求把版本更新检测与安装直接挂到 Releases。

## 2. 决策

1. **分支**：默认分支 `main`，永远可发布；跨多 PR 的大特性用短命 `integration/<topic>`；`release/<line>` 分支仅在 ≥ 1.0 需要给旧行打补丁时按需创建。不设常驻 `develop`。
2. **版本流** `0.<行>.<构建号>`：行 = 里程碑（M1→0.1 … M4→0.4；`1.0.n` = 稳定承诺行）；构建号 = `release-edge.yml` 的 `run_number`（单调）。仓库内 `package.json` / `src-tauri/tauri.conf.json` / `src-tauri/Cargo.toml` 只存**行起点**（如 `0.1.0`），Edge 构建时注入 `0.1.<n>`（`AppInfo` 经 `option_env!("VIGILX_BUILD_VERSION")` 呈现，不改仓库文件）。tag 必须等于 `v<行>.<构建号>`（annotated，不可移动、不复用）。
3. **双通道**：
   - **Edge**：CI（gate）在 main 成功后自动触发；三平台构建 + 体积门禁 + 更新器产物与签名 → GitHub **Pre-release**（不抢 Latest）→ 更新 `channels/daily.json`。
   - **Stable（晋升）**：`workflow_dispatch` 选 Edge 版本晋升；门禁 = 该行 PRD 条目全部 `implemented` 或 `deferred`（带原因）+ 该 commit CI 与 Windows 原生 E2E 成功 + 浸泡 ≥ 24h（`urgent` 可跳过）→ 翻 Latest / 非 pre-release → `channels/stable.json` → 关闭对应 GitHub Milestone。
4. **Release Notes**：`.github/release.yml` 标签分类（GitHub 原生 generate-notes，中英类目）+ Install 区按实际 asset 生成 + 每 asset sha256（GitHub 自动展示）+ 晋升可附"亮点"。**不引入 AI 生成 notes；不维护 CHANGELOG.md 文件**（Releases 页即变更日志）。
5. **更新器挂钩**：官方 `tauri-plugin-updater`，Rust 侧按通道端点检查与安装（Rust command，非 JS 直连）；**更新包必须签名**（minisign，`TAURI_SIGNING_PRIVATE_KEY` 仅存 GitHub Secrets，公钥入 `tauri.conf.json`）；端点为 `channels` 分支的 `daily.json` / `stable.json`；**未配置签名密钥时 Edge 构建直接失败**，禁止发未签名更新包；自动更新可关闭（PRD-SET-006）。
6. **触发**：`release-edge.yml` 用 `workflow_run`（CI completed + main + 同仓 + success，job 级 `if` 守卫，`check-workflows` 放行该精确形态）；晋升 `workflow_dispatch`；`release.yml` 去掉 tag 触发，仅保留 `workflow_dispatch` 重建已存在 tag。`ci.yml` / `e2e-native.yml` 增加 `release/**` 触发。
7. **Android**：仍由仓库变量 `VIGILX_ANDROID_ENABLED` 控制（ADR-0002 §2.8）；delta 更新包与自研更新器协议 = P2。
8. **PRD 联动**：`requirements.json` 的 `releases[]` 为"行"（0.1 …），`requirement.release` = 行；Edge notes 自动列出本构建合并的 PRD ID（PR 标题约定 `[M行][PRD-ID] 模块: 内容`）；Stable 晋升摘要列出本行完成条目。

## 3. required checks

| check | 用途 |
|---|---|
| `CI / gate` | PR 与 main 的唯一入口汇总 |
| `E2E (native) / windows-native` | 合并前 Windows 原生流程测试 |
| `Release (edge) / guard` | Edge 版本与签名密钥守卫 |

## 4. 后果

- 用户可从 Releases 页持续取到最新构建；Stable 是明确的晋升产物，PRD 未完成的行晋不了 Stable。
- 三处版本号在仓库内保持"行起点"，版本一致性由 `check-version-sync.mjs` 把关；Edge 版本号由 CI 注入。
- `workflow_run` 首次进入流水线，加固检查增加精确形态校验。
- 更新器密钥是一次性人工操作（用户本机生成、`gh secret set`），私钥永不经手代理。

## 5. 重审条件

- Edge 发布频率造成 Actions 配额压力（改为 `workflow_dispatch` 手动批量）。
- 需要给旧行（< 当前行）打安全补丁且无法并入当前行（启用 `release/<line>` 分支 + 专用 ruleset）。
- 自研更新协议需要 delta（P2，另立 ADR）。
