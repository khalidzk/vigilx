# SPEC-0005 · M1 工作台

> 状态：已批准（维护者 2026-12-24 批准执行）；S1a 实施中  
> PRD：`PRD-M1-*`（HOST-001…005 / TERM-001…004 / MON-001…005 / SFTP-001…003 / AUD-001…002 / SET-001…007 / WORK-001…003）+ NFR（ACC / I18N / OBS / PRIV / REL / SEC）  
> 版本行：`0.1.x` · ADR：0001 / 0003 / 0004 / 0005  
> 契约修正：`PRD-AI-001…004/006/007`、`PRD-SYNC-002/003` 修正为 M2（与产品规划一致），不在本 spec 范围。

## 1. 目标

交付"一屏一机"的工作台（对标竞品 A 的形态、跨端实现）：主机树 / 分组 / 凭据（keyring）/ 跳板与代理 / 导入 / 校验；终端两级 tab、嵌套分屏、广播输入、搜索与链接；零 Agent 监控与历史；SFTP 双栏 / 远程编辑 / 拖入；append-only 审计；设置中心（外观 / 语言 / 快捷键 / 诊断日志）；可访问性与隐私默认。

M1 验收后走 `release-promote.yml` 晋升 Stable（ADR-0003）。

## 2. 非目标

- AI 助手（BYOK / 主机事实 / 工具 / 审批 / 脱敏 / 协议）与 S3 同步 → M2。
- RDP 会话 → M2；移动端 → M3；编排 / 告警 → M4。
- 插件市场与第三方插件分发（ADR-0005 只保留 schema 与插槽，不新增宿主能力）。
- 不连接真实生产主机；测试用回环容器或专用靶机。

## 3. 范围与切片

### 3.1 主机与连接（S1）

- 主机树：分组 / 子分组 / 拖拽排序 / 收藏；主机 = 名称 / 地址 / 端口 / 用户 / 认证方式。
- 认证：密码（keyring）、公钥（keyring 或文件路径引用）、agent；**凭据永不入库**，SQLite 只存 keyring 引用 id。
- 跳板与代理：jump chain（多级）与 SOCKS / HTTP 代理配置。
- 导入：OpenSSH `~/.ssh/config` 导入（Include 展开、Host 通配、ProxyJump 映射）。
- 校验：known_hosts 指纹校验与首次连接提示（沿用 M0 机制并扩展到主机模型）。
- 断线行为：自动重连策略与手动重连；连接失败错误码本地化。

### 3.2 终端工作台（S2）

- 渲染：xterm 6 + WebGL，回退内建渲染（状态可见）。
- 会话：两级 tab（主机 → 会话）、嵌套分屏（≤ 6 窗格 / 主机）、重排与关闭确认。
- 广播输入：向选中会话集合广播（默认关闭，显式开启，防误发）。
- 搜索与链接：终端内容搜索、URL 检测与打开确认。
- 工作台：三栏外壳（图标栏 + 文件树 + 终端 + 监控）与全局传输中心（SFTP/上传任务聚合）。
- M0 遗留：UI 断开入口、StatusBar 真实连接状态。

### 3.3 监控与历史（S3）

- 采集：SSH 定时 exec `collect.sh`（零 Agent），会话级调度与取消。
- 刷新策略：默认间隔 + 用户可调；分组批量采集限流。
- 降级：缺工具场景解析降级（沿用 M0 parser 测试）。
- 历史：环形缓冲 → SQLite 持久化（保留窗口可配），图表查看。
- 可观测：诊断日志（本地文件，开关默认关）。

### 3.4 SFTP（S4）

- 双栏传输：本地 ↔ 远程，目录浏览、重命名 / 删除 / 新建 / 传输队列。
- 远程编辑：拉取到临时目录 → OS 文本编辑器 → 保存回传（安全文本类型白名单 + 冲突检测；Windows 用 Notepad 兜底，避免文件关联执行处理器）。
- OS 文件拖入：拖拽上传（含目录递归）；大文件分片与断点续传策略。

### 3.5 审计（S4）

- append-only 本地审计（JSONL，会话 / 文件动作 / 危险命令），可导出。
- 审计写入失败不阻断主流程但必须可见（状态栏告警）。

### 3.6 设置与平台能力（S5）

- 设置中心：外观（主题 / 缩放）、语言（zh-CN / en-US）、快捷键（可自定义 + 冲突检测）、诊断日志、数据目录查看。
- 可访问性：键盘可达、焦点环、对比度（token 检查已有，补交互覆盖）。
- 隐私：默认无遥测；诊断日志默认关；剪贴板策略明确。

### 3.7 平台收尾（S6，M0 遗留）

- macOS 双矩阵：`macos-latest`（arm64）+ `macos-15-intel`（x86_64），timeout ≥ 45min。
- Linux 更新器产物：调研并落地 `AppImage.tar.gz` + `.sig`（`daily.json` 多平台）。
- Edge 路径守卫：docs / CI-only 变更是否跳过发版（需维护者最终确认策略）。
- 性能补测：1 监控会话内存、真冷启动；多会话内存基线（≤ 6 窗格目标在 M2，先建基线）。
- keyring 卸载评估：是否在卸载时提供凭据清理 hook。

## 4. 数据与接口边界

- 存储：localStorage → SQLite（ADR-0004 迁移），schema 版本字段 + 迁移脚本；表：`hosts` / `groups` / `credentials_ref` / `monitor_history` / `audit` / `settings`。
- IPC：新 command 事件按 M0 约定（`snake_case` / `monitor://` 风格），payload 类型双侧同步并由 ts-rs 门禁。
- 插件：不新增宿主能力；如需新插槽先改 `plugins/schema` + spec。
- 主题 / i18n：全部走 token 与 `useI18n()`，新增键必须补 en-US。

## 5. 安全与隐私

- 凭据只存系统 keyring；日志 / 审计 / 错误信息不得含明文凭据（沿用 `debug_output_never_contains_secrets` 模式扩展）。
- 危险命令（rm -rf / 等）触发审计 + 确认；广播默认关闭。
- 无遥测；诊断日志仅本地，用户显式开启。

## 6. 验收

- 每个 PR：PR 标题 / 追溯 / 门禁 / 单测 / browser E2E；触碰敏感路径走 security-reviewed。
- 每个 Slice：Rust + 前端全量、browser E2E、Windows native E2E；CI required checks 全绿。
- M1 验收：上表 PRD 全部 implemented（带 tests / code / evidence）；性能沿用 M0 探针达标 + 新增多会话基线；Edge `0.1.x` 稳定产出版本；Stable 晋升按 `release-promote.yml` 门禁执行。

## 7. 开放问题（批准时一起确认）

1. 广播输入是否限制在"同分组 / 同标签"集合（避免全选误发）？建议：仅显式勾选，且危险命令禁广播。
2. 远程编辑冲突检测粒度：已决策 hash，见 ADR-0006。
3. 审计导出格式：JSONL 即可，还是要 CSV？
