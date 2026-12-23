#!/usr/bin/env node
// PR 标题门禁：Conventional Commits（GitHub 生态事实标准，semantic-release / generate-notes 都认）。
// 不再要求 `[M<n>][PRD-ID]`：PRD 在本地、不进仓库，外部贡献者拿不到；里程碑用 GitHub Milestones，
// 内部 PR 的 PRD 追溯在正文里由 check-pr-trace 校验（见 docs/lessons.md §13）。
import { fileURLToPath } from "node:url";

export const CONVENTIONAL_TYPES = ["feat", "fix", "docs", "ci", "build", "test", "refactor", "perf", "chore", "revert", "style"];
const PATTERN = /^(feat|fix|docs|ci|build|test|refactor|perf|chore|revert|style)(\([a-z0-9][a-z0-9._-]*\))?!?: \S.+/;
const MAX_LENGTH = 72;

export function validatePrTitle(title) {
  const value = (title ?? "").trim();
  if (!value) return { ok: false, reason: "标题为空" };
  if (value.length > MAX_LENGTH) return { ok: false, reason: `标题超过 ${MAX_LENGTH} 字符（${value.length}）` };
  if (!PATTERN.test(value)) {
    return {
      ok: false,
      reason: "需要 Conventional Commits：`feat(terminal): 多会话分屏` / `fix(ci): …` / `docs: …`（类型 feat|fix|docs|ci|build|test|refactor|perf|chore|revert|style；scope 可选）",
    };
  }
  return { ok: true, reason: "" };
}

function main() {
  const title = process.env.PR_TITLE ?? "";
  if (!title.trim()) {
    console.log("check-pr-title passed（本地模式：未提供 PR_TITLE）");
    return 0;
  }
  const result = validatePrTitle(title);
  if (!result.ok) {
    console.error(`check-pr-title failed: "${title.trim()}"`);
    console.error(`  ${result.reason}`);
    return 1;
  }
  console.log(`check-pr-title passed: ${title.trim()}`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
