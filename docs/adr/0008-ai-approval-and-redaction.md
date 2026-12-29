# ADR-0008 · AI 审批分级与发送前脱敏

> 状态：已接受（2026-12-29，维护者批准 SPEC-0006 时确认）  
> 关联：SPEC-0006 §3.4 / §3.5；PRD-AI-004 / 006；PRD-AUD-001（AI 审批 ID）

## 背景

AI 生成的命令必须分级审批；发送供应商前必须脱敏。M1 已有危险命令判定（`dangerous.ts`）与审计脱敏（`redact_command_for_audit`）。

## 决策

1. **三级审批**（复用 M1 危险判定，不另造一套）：
   - 只读：命中固定白名单核心（`ls cat ps df ss top free journalctl systemctl-status docker-ps docker-logs`）+ 用户可追加白名单 → 直接执行。`journalctl` 仅限只读查询用法；`--vacuum-* / --rotate / --flush / --relinquish-var / --cursor-file / --setup-keys / --force` 等变更类用法按变更级审批（fail closed，2026-12-29 澄清）。
   - 变更：非只读且非危险 → 审批卡（命令 + 主机 + diff + 执行一次 / 本会话允许）。
   - 危险：`isDangerousCommand` 命中（含防火墙 / 删表）→ 二次确认输入主机名；**批量默认拒绝**，核心危险规则不可被用户移除；危险级不允许「本会话允许」，每次执行均重新二次确认。
2. **审批 ID**：UUID 贯穿 工具调用 → 审批决策 → 执行 → 审计（`ai_approval` 事件：id / 级别 / 命令脱敏 / 主机 / 决策 / 时间）。
3. **脱敏**：发送前最后一道，默认全开：API key / token / 连接串 / 私钥 / 内网敏感模式（扩展 M1 audit 脱敏为共享模块）；用户可逐类关闭上下文注入（屏幕 / 快照默认关），但脱敏规则关闭需显式确认。
4. **分级可配置**：settings schema `ai.approval`（追加白名单 / 并发上限 1–16 默认 5）；逐键校验回退。

## 后果

- AI 与人工命令共用同一危险判定与审计通道，规则演进一处生效。
- 多机矩阵执行走同一审批 ID（一次审批覆盖计划内全部主机，危险仍默认拒绝）。
