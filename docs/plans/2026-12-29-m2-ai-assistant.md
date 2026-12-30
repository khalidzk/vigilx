# PLAN · M2 AI 助手（SPEC-0006）

> 状态：已批准（维护者 2026-12-29「逐项开始做」；每切片验证通过即提交）  
> Spec：`docs/specs/0006-m2-ai-assistant.md` · ADR-0007 / 0008  
> 顺序：S1 供应商与密钥 → S2 主机事实 → S3 工具集 → S4 审批+多机 → S5 脱敏 → S6 Skills/导出

## S1 · 供应商与密钥（PRD-AI-001 / 007）

1. 存储沿用 M1 前端 SQL 模式（同 hosts）：`src/lib/ai/model.ts` 纯 TS 类型 + `src/lib/ipc/ai-db.ts`（共享 vigilxDatabase）；`src-tauri/src/storage.rs` migration v4 `ai_providers`（无密钥列）。
2. `src-tauri/src/ai/provider.rs`：`AiProtocol` + openai/anthropic 模型列表 adapter（reqwest rustls、禁重定向、baseUrl 校验拒 userinfo、15s 超时、错误码映射；stream_chat S3 补）。
3. `src-tauri/src/commands/ai.rs`：`ai_test_connection`（密钥瞬态传入；配置 CRUD 走前端 ai-db + 既有 credential 命令，key = ai:<id>）。
4. 前端：`src/lib/ai/providers.ts`（save 回滚/trim/编辑保留）+ settings「AI 供应商」分区（掩码/测试/删除失败可见）。
5. 门禁：adapter 单测（进程内 HTTP：鉴权头/401/重定向不出界/无 id 拒绝）、providers/ai-db/AiSection 单测、E2E（添加→测试→保存→掩码）。

## S2 · 主机事实（PRD-AI-002）

1. `src-tauri/resources/facts/collect.sh` + `vigilx-core/src/facts/{model,parser}.rs` + 真实容器录制 fixtures（debian12/alpine320/busybox；系统/资源/初始化/运行时/网络（端口+对外地址）/服务（失败+高危 enabled）/计划任务计数/用户）。
2. `commands/facts.rs`：`collect_host_facts(sessionId)`（一次 exec，会话缓存）。
3. 前端：右侧「概览」页展示 + `FactsPanel` 测试。
4. 压缩序列化 `serializeFactsForPrompt`（单测覆盖 token 预算截断）。

## S3 · 结构化工具集（PRD-AI-003）

1. `src/lib/ai/tools.ts`：工具 schema（类型化参数）+ 注册表；`src-tauri/src/ai/tools.rs` 同名 schema（serde）。
2. 工具执行器：facts / snapshot / screen / logs / shell.exec（走审批）/ sftp.read-write / hosts.select；`snippet.search` 暂缓待片段库立项，RDP 工具随 RDP 切片。
3. `ai://tool-call` 事件与结果回填；schema 校验失败拒绝执行。

## S4 · 审批 + 聊天面板 + 多机（PRD-AI-004 / 005）

1. `src/lib/ai/approval.ts`：分级判定（复用 dangerous.ts）+ settings `ai.approval`。
2. 聊天面板 UI：接对话循环、流式增量、工具执行器（host / UI）与上下文开关；先支持 shell.exec 审批卡（Enter 执行一次 / A 本会话允许 / Esc 拒绝）+ `ai://approval` + 审批 ID 贯穿审计（`ai_approval`）。
3. 多机矩阵：计划 → 一次审批 → 并发执行（默认 5）→ 矩阵结果 + 差异高亮。

## S5 · 脱敏（PRD-AI-006）

1. 共享脱敏模块（抽 M1 audit 脱敏）+ 模式扩展（key/token/连接串/私钥/内网）。
2. 发送前强制脱敏；逐类上下文开关（屏幕/快照默认关）。

## S6 · Skills / 导出（PRD-AI-008 / 009）

1. `ai_skills` 表 + Skills 管理 UI（导入/编辑/搜索/启停）；仅启用可调用。
2. 导出（对话/工具/审批/错误）+ 脱敏门禁 + 默认隐藏入口。

## 验证（每切片强制）

TDD 红转绿 → `pnpm ts:check / lint / test / build` → browser E2E → `cargo fmt/clippy/test` → 独立评审 → 通过即提交（squash 语义单提交），push 需维护者指令。
