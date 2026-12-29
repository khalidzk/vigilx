# SPEC-0006 · M2 AI 助手（BYOK / 主机事实 / 工具 / 审批 / 脱敏）

> 状态：已批准（维护者 2026-12-29「按你的建议来」；开放问题按建议定案，见 §7）  
> 承接 PRD：PRD-AI-001…009、PRD-AUD-001（AI 审批 ID 部分）  
> 版本行：`0.2.x` · 依赖 ADR：0004（平台服务）/ 0005（插件边界）；新增 ADR-0007（AI 供应商协议与密钥）、ADR-0008（审批分级与脱敏）  
> 上游设计：`docs/product-plan.md` §5.4（主机事实 / 工具集 / 审批分级 / 多机矩阵 / 诊断流程 / 上下文边界）

## 1. 目标

把 AI 从"侧边聊天"变成工作流的一部分：**先采集事实 → 生成命令 → 分级审批 → 执行回填 → 可审计**。BYOK（用户自带密钥），供应商密钥只进系统钥匙串，发送前默认脱敏，所有 AI 动作 append-only 审计。

## 2. 非目标（本阶段）

- 厂商账号云 / 托管推理（否决，见 product-plan §8）；AI 密钥同步（默认不同步，PRD-SYNC-004）。
- 移动端 AI 审批 UI（M3）；剧本 / runbook 沉淀（M4）。
- 插件 `ai-tool` 贡献点的宿主实现（SPEC-0004，M2 后段；本 spec 只定义核心工具集）。

## 3. 范围与切片

### 3.1 供应商与密钥（S1，PRD-AI-001 / 007）

- 协议：OpenAI Chat Completions 兼容 + Anthropic Messages 两种 adapter；统一 `ChatProvider` trait（`list_models` / `test_connection` / `stream_chat`）。
- BYOK：供应商密钥写系统 keyring（`credential_set`，service 同主机凭据但 key 前缀 `ai:<provider>`）；SQLite 只存供应商配置（baseUrl / 模型 id / 协议类型），**永不存密钥**。
- 界面：供应商列表 + 模型选择 + "测试连接"（拉模型列表）；密钥输入后不回显（`type=password`，保存后显示 `••••`）。
- 错误：连接失败 / 401 / 超时返回稳定错误码（`ai.provider_unreachable` / `ai.auth_failed` / `ai.timeout`），前端本地化。

### 3.2 主机事实（S2，PRD-AI-002）

- 连接成功后一次 `sh -s` 采集脚本（复用监控采集的 exec 通道），结果缓存会话级；右侧"概览"页展示。
- 采集项（product-plan §5.4 表）：系统 / 资源 / 初始化 / 运行时 / 网络 / 服务 / 计划任务（仅数量）/ 可登录用户。
- 压缩注入：事实序列化为紧凑 JSON + token 预算截断；来源字段（`facts.collectedAt` / `facts.host`）在回答中可追溯。
- 采集协议变更 = spec 变更（同监控 collect.sh 红线）；解析失败降级为 partial，不伪造。

### 3.3 结构化工具集（S3，PRD-AI-003）

类型化工具调用（非自由文本命令）：

| 工具 | 作用 | 风险级 |
|---|---|---|
| `host.facts.get` | 读主机事实 | 只读 |
| `monitor.snapshot(sessionId)` | 按会话采集当前监控快照（实现细节 2026-12-29 固化，复用 collect_monitor 同源路径） | 只读 |
| `terminal.screen.read` | 最近 N 行屏幕 | 只读（用户可关） |
| `logs.tail` | 日志片段 | 只读 |
| `shell.exec` | 执行命令 | 按命令分级 |
| `sftp.read` / `sftp.write` | 读 / 写文件 | 读只读；写需审批 |
| `hosts.select` | 选目标主机组 | 只读 |

- `snippet.search` 暂缓：片段库当前无 PRD requirement 且未实现；待维护者为片段库立项后再加入 AI 工具注册表。
- RDP 工具随 RDP 切片（PRD-RDP-001…005）实现后加入，不在核心工具首版虚标。
- 每个工具有 Zod / serde schema；AI 返回的工具调用必须通过 schema 校验才执行。
- 工具结果回填对话；`shell.exec` 结果含退出码 / 耗时 / 截断输出。

### 3.4 三级审批（S4，PRD-AI-004）

| 级别 | 判定 | 交互 |
|---|---|---|
| 只读 | 命中只读白名单（`ls cat ps df ss top free journalctl systemctl status docker ps docker logs`） | 直接执行，结果折叠 |
| 变更 | `systemctl restart` / `docker restart` / `apt install` / 写文件 / 改配置 | 审批卡：命令 + 主机 + diff + 「执行一次 / 本会话允许」 |
| 危险 | `rm -rf` / `dd` / `mkfs` / 磁盘 / 防火墙清空 / `shutdown/reboot` / 删表 | 二次确认：输入主机名；**批量默认拒绝** |

- 复用 `src/lib/terminal/dangerous.ts` 的危险判定（M1 已含防火墙 / 删表）；分级规则可配置（settings schema）。
- 审批卡 Enter 执行一次 / A 本会话允许 / Esc 拒绝；所有审批决策进审计（含审批 ID）。
- 聊天面板 UI 属 S4：先接审批卡、工具执行器与对话循环，再做上下文注入开关 UI；审批 / 脱敏 / 密钥路径按 security-reviewed 处理。
- 多机矩阵（PRD-AI-005）：勾选主机 → AI 按主机分组生成计划 → 一次审批 → 并发执行（默认 5，可配）→ 结果矩阵（状态 / 退出码 / 耗时 / 输出），差异高亮。
  - 计划级一次审批（ADR-0008 §5）：后端签发一张计划凭据覆盖全部主机的调用；执行器按计划内精确匹配 + 逐调用单次消费放行。
  - 差异高亮：矩阵执行完成后，每台主机的输出与第一台成功主机的输出比对，不同的行在结果表中标记「差异」。

### 3.5 发送前脱敏（S5，PRD-AI-006）

- 默认脱敏：API key / token / 连接串 / 私钥 / 内网敏感信息（复用 audit 的 `redact_command_for_audit` 模式并扩展）。
- 用户可逐类关闭上下文（屏幕内容 / 监控快照默认关闭，按需开启）。
- 脱敏在发送前最后一道；脱敏规则可配置但默认全开。

### 3.6 Skills 与导出（S6，PRD-AI-008 / 009）

- Skills：本地导入 / 编辑 / 搜索 / 启用 / 停用；只有启用技能可被 AI 调用（技能 = 提示词 + 工具白名单）。
- 上下文导出：对话 / 工具结果 / 审批摘要 / 错误；默认隐藏入口，导出前过脱敏门禁。

## 4. 数据与接口边界

- 存储：SQLite 新增 `ai_providers`（baseUrl / 协议 / 模型 id，无密钥）、`ai_skills`、`ai_conversations`（可选本地历史）；密钥仅 keyring。
- IPC：`ai_*` command（snake_case），事件 `ai://stream` / `ai://tool-call` / `ai://approval`；payload 双侧 ts-rs 同步。
- 审批 ID：UUID，贯穿工具调用 → 审批 → 执行 → 审计（补齐 PRD-AUD-001 的 AI 部分）。
- 插件：核心工具集不走插件；插件 `ai-tool` 走 SPEC-0004 审批通道（M2 后段）。

## 5. 安全与隐私

- 供应商密钥 / 主机凭据永不进 AI 上下文（脱敏 + 工具隔离）；`Debug` 不输出密钥。
- AI 生成的危险命令必须二次确认；批量默认拒绝；所有动作审计。
- 无遥测；对话历史默认本地，导出需显式 + 脱敏。

## 6. 验收

- 每切片：TDD + 独立评审 + 全量门禁 + browser E2E；审批 / 脱敏 / 密钥路径走 security-reviewed。
- M2 AI 验收：PRD-AI-001…009 全 implemented（带 tests / code / evidence）；审批分级 / 脱敏 / 多机矩阵各有自动化或手动验证。

## 7. 决策记录（2026-12-29 维护者批准）

1. 对话历史默认本地持久化（`ai_conversations`）+ 可清除。
2. 分级规则：固定核心 + 用户可追加只读白名单（危险核心规则不可移除）。
3. 多机并发默认 5，可配 1–16。
4. 屏幕内容 / 监控快照注入默认关闭、按需开启。
