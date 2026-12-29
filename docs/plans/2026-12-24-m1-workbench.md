# PLAN · M1 工作台

> 状态：已批准（维护者 2026-12-24 批准）；按 S0 → S6 执行  
> Spec：`docs/specs/0005-m1-workbench.md`  
> 版本行：`0.1.x` · Milestone：`M1 工作台`（GitHub #2）  
> 节奏：6 周（2026-12-29 → 2027-02-06，按实际进度顺延，不硬凑日期）

## 0. 执行原则

1. 每个切片 = 独立分支 + 独立 PR，走完整红线（TDD、pre-commit/pre-push、CI、security-reviewed）。
2. 切片验收通过才进入下一片；任一门禁失败即停。
3. 每个 PR 落地时把对应 PRD 条目从 `pending` 推进到 `implemented`（带 tests / code / evidence）。
4. 发版：合并进 `main` 自动出 Edge `0.1.x`；Stable 只能晋升。

## 1. 切片 S0 · 契约与启动（0.5 天）

- 契约修正：`requirements.json` M0 → released；AI-001…004/006/007、SYNC-002/003 → M2/0.2（本 PR 内完成）。
- 本地 PRD `data-milestone` 同步修正（不进 Git，仅本地门禁对齐）。
- 版本行切换：三处版本 `0.0.1` → `0.1.0`（ADR-0003：改里程碑即 bump 版本），Edge 从本 PR 起出版 `0.1.x`。
- GitHub Milestone「M1 工作台」挂本 spec / plan 链接；按切片建 issue 占位。

验收：`node scripts/ci/check-prd-sync.mjs` 通过（本地含 PRD 校验）；CI 全绿；合并出 Edge `0.1.x` 首版。

## 2. 切片 S1 · 主机与连接（第 1 周）

### 2.1 数据层

- SQLite 接入（ADR-0004）：迁移框架 + `hosts` / `groups` / `credentials_ref` 表。
- keyring 读写封装（凭据 id ↔ SQLite 引用），密钥不入库；单测覆盖加解密边界。

### 2.2 主机树 UI

- `src/components/Hosts/`：树组件（分组 / 拖拽 / 收藏）、主机表单（认证方式切换）、跳板 / 代理配置。
- `src/lib/hosts/`：模型 + 校验（地址 / 端口 / 认证完整性）。

### 2.3 连接链路

- `connect_ssh` 扩展：jump chain、代理、认证方式选择；错误码本地化（`describeError`）。
- known_hosts 校验扩展到主机模型；自动重连策略（可关）。

### 2.4 导入

- `~/.ssh/config` 解析器（Rust 侧，纯函数 + 夹具测试）：Include、通配、ProxyJump → jump chain。

### DoD

- `PRD-HOST-001…005` + `NFR-SEC-001/002` implemented。
- E2E：新建分组 / 主机 → 连接（容器靶机）→ 断开重连 → 导入夹具配置。

## 3. 切片 S2 · 终端工作台（第 2 周）

- 会话管理：两级 tab（主机 → 会话）、嵌套分屏布局（≤ 6 窗格）、键盘导航。
- 广播输入：显式开启 + 目标勾选；写路径聚合到多个 PTY。
- 搜索：xterm 内容搜索（regex / 大小写）与链接打开确认。
- 工作台外壳：图标栏 + 文件树区 + 监控区插槽化（ADR-0004 slots）；全局传输中心占位。
- M0 遗留：断开入口、StatusBar 真实状态（连接数 / 渲染后端 / 监控状态）。

### DoD

- `PRD-TERM-001…004` + `PRD-WORK-001` + `NFR-REL-001` implemented。
- E2E：多 tab / 分屏 / 广播到 2 会话 / 搜索命中；断开入口真实断开并更新 StatusBar。

## 4. 切片 S3 · 监控与历史（第 3 周）

- 调度：每会话采集任务（间隔可配、取消、退避）；分组批量限流。
- 历史：环形缓冲落 SQLite（`monitor_history`），保留窗口清理任务。
- UI：监控面板图表（uPlot）+ 历史区间选择；分组刷新策略。
- 可观测：诊断日志框架（本地文件，默认关）+ 关键路径打点。

### DoD

- `PRD-MON-001…005` + `NFR-OBS-001` implemented。
- E2E：连接靶机 → 监控数据出现 → 历史查询；诊断日志开关生效且不含凭据。

## 5. 切片 S4 · SFTP 与审计（第 4 周）

- SFTP：russh-sftp 双栏（本地 / 远程浏览、传输队列、并发限制）、远程编辑（临时目录 + hash 冲突检测）、OS 拖入上传。
- 全局传输中心：队列 / 进度 / 取消 / 失败重试。
- 审计：JSONL append-only（会话开闭 / 文件动作 / 危险命令确认），写入失败可见告警；导出。

### DoD

- `PRD-SFTP-001…003` + `PRD-AUD-001/002` + `PRD-WORK-003` implemented。
- E2E：上传 / 下载 / 重命名 / 远程编辑回传 / 拖入；审计文件含对应动作且可导出。

## 6. 切片 S5 · 设置与平台能力（第 5 周）

- 设置中心：外观（主题 / 缩放）、语言切换、快捷键（自定义 + 冲突检测）、诊断日志、数据目录。
- 可访问性：全键盘可达 + 焦点环；对比度走 tokens 检查。
- 隐私：遥测不存在（校验无网络外发）；剪贴板策略文案与行为。

### DoD

- `PRD-SET-001/002/004/005/007` + `NFR-ACC-001` + `NFR-PRIV-001/002` + `NFR-I18N-001` implemented。
- E2E：语言切换即时生效 / 快捷键录制与冲突提示 / 诊断日志开关。

## 7. 切片 S6 · 平台收尾与 M1 验收（第 6 周）

- macOS 双矩阵进 Edge（`macos-latest` + `macos-15-intel`）。
- Linux 更新器产物调研落地（调研结论：Tauri v2 = `.AppImage` + `.sig`，v1 `.tar.gz` 不生成；`daily.json` 补 macOS aarch64/x64 + linux-x86_64）。
- Edge 路径守卫方案定稿（docs / CI-only 是否跳过发版）并实现。
- 性能补测：1 监控会话内存、真冷启动、多会话基线；`docs/benchmarks.md` 增补。
- keyring 卸载 hook 评估结论（做 / 不做 + 理由）。
- M1 验收：PRD-M1 全 implemented；`release-readiness --line 0.1` 通过；准备 Stable 晋升（走 `release-promote.yml` 浸泡门禁）。

## 8. 测试与门禁（全程）

- 单元 / 契约：Vitest + Rust workspace（新增逻辑必须先写失败测试）。
- 流程：browser E2E 每片新增；Windows native E2E 每片覆盖关键路径；合并红线不变。
- 安全：凭据 / 日志 / 审计不含明文；敏感路径 PR 走 security-reviewed。
- 性能：每片跑相关探针；预算沿用 M0 + §7 新增基线。

## 9. 风险与缓解

| 风险 | 缓解 |
|---|---|
| russh-sftp 大文件性能 | 第 4 周前做 spike（上限 / 分片 / 进度事件），不达标先收敛范围 |
| SQLite 迁移踩坑 | 迁移框架先行 + 版本号 + 回滚测试；不做线上数据迁移（M1 只迁移 localStorage 设置） |
| 分屏 / 广播复杂度拖期 | 广播仅做"显式勾选集合"，不做录制回放等高级功能 |
| macOS runner 排队影响节奏 | 双矩阵只挂 Edge，验收不阻塞在 macOS；排队已知（lessons §17） |
| AppImage 体积 / 更新器产物 | 独立调研任务，不阻塞功能验收 |

## 10. 批准

- 维护者批准本 plan 后，按 S0 → S6 顺序执行；每片开 PR 前不再重复确认（按红线：PRD / spec 冲突随时停）。
- 批准方式：回复"批准 M1 计划"或在 PR / 评审记录中明确批准。
