# PLAN · AI 编程链路补齐（评审 / PR 门禁 / 许可证 / skills / 状态文件）

> 日期：2026-12-22 · 状态：已批准（"按你来，一次性补齐"）

## 1. 任务与验证
1. 项目 skills 提交（方案 A）：`.gitignore` 改为 `.agents/skills/*` + `!.agents/skills/vigilx-*/` + 显式排除 `vigilx-khalidzk`；写 `vigilx-windows-toolchain` / `vigilx-solid2` / `vigilx-platform-services` / `vigilx-monitor-script`。验证：`git check-ignore`（第三方忽略 / 项目不忽略 / 个人忽略）；AGENTS.md Skills 节更新。
2. PR 门禁：`check-pr-title` / `check-pr-trace` / `check-security-review`（env 注入，本地放行）+ ci.yml hygiene 接线（pr-context 收集步骤）。验证：本地模式通过 + `check-workflows`。
3. 许可证白名单：`src-tauri/deny.toml`（MITNC / MIT / Apache / BSD / ISC / Unicode / Zlib / CDLA-Permissive / LicenseRef-ring）+ CI `cargo-deny-action@bb119f768ea239e765aeaef5769558d4f21213aa`（`check licenses`）。验证：cargo-deny 0.22.3 本地 `licenses ok`。
4. 评审模板 `docs/reviews/template.md`；M0 commit 前独立评审排入计划（状态见 §3）。
5. `docs/local/now.md` 状态文件；SKILL.md §0 增加必读。
6. pre-push 加 `check-skills-lock.mjs --strict`。
## 2. 验证全集
`node scripts/ci/check-workflows.mjs` · `npx -y js-yaml`（全部 workflow）· `check-skills-lock --strict` · 本地模式三脚本通过 · pre-commit 端到端。
## 3. 明确不做（本轮）
- 独立评审的"执行"：模板就绪，M0 commit 前跑（需要真实 diff）。
- E2E / perf：随 M0 §4.3 / §6.4（见 docs/local/now.md 下一步）。

## 4. 追加（同日）
7. 项目进化机制：CodeGraph 索引、check-boundaries、check-agents-budget、DoD 连续性条目 —— 已落地。
8. 插件规范 §4A（安装位置 / 内置与第三方隔离 / registry schema）+ PRD-PLG-006 —— 已落地；Rust 拆 crate 与 golden tasks 排入 §4 / M0 末。
