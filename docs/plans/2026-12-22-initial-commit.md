# PLAN · 首次提交与首 PR（M0 基线）

> 日期：2026-12-22 · 状态：已批准（"继续"）  
> 背景：仓库为空且 `main` 受 `main-protection` ruleset 保护（require PR）。空仓库无法开 PR（base 不存在），直接 push main 会被 ruleset 拒绝 → 用 §0 的临时评估模式完成首次 push，然后恢复 active。

## 0. 首次 push 的顺序（一次性，需用户说"推吧"）
1. `gh api --method PATCH repos/khalidzk/vigilx/rulesets/30190418 -F enforcement=evaluate`（临时放宽）
2. `git push -u origin main`（5 个提交按 §1 顺序）
3. `gh api --method PATCH repos/khalidzk/vigilx/rulesets/30190418 -F enforcement=active`（恢复保护）
4. 之后一切变更走 PR。

## 1. 提交拆分（显式路径，逐个 commit）

| # | 主题 | 显式路径 |
|---|---|---|
| 1 | `docs: 产品规划、AI 开发流水线与规格契约` | AGENTS.md · README.md · LICENSE · SECURITY.md · docs/product-plan.md · docs/ai-dev-workflow.md · docs/testing.md · docs/ci-release.md · docs/specs/* · docs/adr/* · docs/plans/* · docs/reviews/* |
| 2 | `ci: 门禁脚本、工作流与发布流水线` | scripts/** · .github/** · .githooks/** · .gitleaks.toml · .gitignore · .gitattributes · .env.example · skills-lock.json · plugins/** |
| 3 | `frontend: Solid 2 工作台骨架与平台服务` | package.json · pnpm-lock.yaml · pnpm-workspace.yaml · tsconfig.json · vite.config.ts · eslint.config.js · index.html · src/** |
| 4 | `rust: Tauri 骨架、监控协议与更新器挂钩` | src-tauri/** · rust-toolchain.toml |

## 2. 首 PR（M0 基线验收）
- 分支：`codex/m0-foundation` → PR → `main`；标题：`[M0][PRD-M0-001] scaffold: M0 Windows 验证基线`
- 追溯表：PRD-M0-001…010 · REL-001…003 → spec/plan/test/code/verification
- 合并后：`release-edge` 自动出 `v0.0.<n>` Pre-release（Edge 演练）

## 3. 验收
- CI `gate` 全绿（首跑验证 §8 清单）
- Windows 安装器出现在 Release 资产；`channels/daily.json` 已更新
