#!/usr/bin/env node
// PR 上下文门禁的本地预检（秒级，不等 CI）：标题 / 追溯 / 敏感路径标签，与 CI 同一套校验函数。
// 用法：在已开 PR 的分支上 `node scripts/dev/pr-preflight.mjs`；
// 没有 PR 时只做敏感路径提醒（建 PR 时记得按 hardening / 安全清单评审后加 security-reviewed）。
// 2026-12-23 首次 CI：Hygiene 因"缺 security-reviewed 标签"失败两次、因标题门禁设计缺陷让 5 个 Dependabot PR 全红——
// 这些都应在本地几秒内发现，而不是每次花 10 分钟等 CI。
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { parseLabels } from "../ci/check-pr-trace.mjs";
import { findSensitiveFiles } from "../ci/check-security-review.mjs";
import { evaluatePreflight } from "./pr-preflight-core.mjs";

function ghJson(args) {
  return JSON.parse(execFileSync("gh", args, { encoding: "utf8" }));
}

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8" });
}

function ghRepo() {
  return process.env.GITHUB_REPOSITORY
    ?? ghJson(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
}

function main() {
  const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
  let pr = null;
  try {
    pr = ghJson(["pr", "view", "--json", "number,title,body,labels,baseRefName"]);
    // gh pr view 没有 authorAssociation 字段；作者归属走 REST（author_association）
    pr.authorAssociation = gh(["api", `repos/${ghRepo()}/pulls/${pr.number}`, "--jq", ".author_association"], { encoding: "utf8" }).trim();
  } catch {
    pr = null;
  }
  if (!pr) {
    const base = execFileSync("git", ["merge-base", "origin/main", "HEAD"], { encoding: "utf8" }).trim();
    const files = execFileSync("git", ["diff", "--name-only", base, "HEAD"], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
    const sensitive = findSensitiveFiles(files);
    if (sensitive.length > 0) {
      console.warn(`pr-preflight：分支 ${branch} 触及敏感路径（${sensitive.slice(0, 5).join(", ")}）；开 PR 前按 hardening / 安全清单评审，并 --add-label security-reviewed`);
    } else {
      console.log(`pr-preflight：分支 ${branch} 没有开放 PR，且未触及敏感路径`);
    }
    return 0;
  }
  const changedFiles = execFileSync("gh", ["pr", "diff", String(pr.number), "--name-only"], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
  const result = evaluatePreflight({
    title: pr.title,
    body: pr.body ?? "",
    association: pr.authorAssociation ?? "",
    labels: parseLabels(pr.labels.map((label) => label.name).join("\n")),
    changedFiles,
  });
  console.log(`pr-preflight：PR #${pr.number}（${pr.baseRefName} ← ${branch}）`);
  for (const failure of result.failures) console.error(`  ✗ ${failure.gate}: ${failure.reason}`);
  if (result.ok) console.log("  ✓ 标题 / 追溯 / 敏感路径标签 均通过");
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
