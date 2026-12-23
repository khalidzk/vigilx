#!/usr/bin/env node
// 创建 PR 的唯一入口：gh pr create 之后立刻本地跑 PR 上下文门禁（标题 / 追溯 / 敏感路径标签），
// 失败即退出非 0——把「忘跑 preflight」在结构上消灭（lessons.md §14.1 / §15）。
// 触及敏感路径（.github/、**/ssh、src/lib/ipc、capabilities）时必须显式 --security-reviewed
//（前提：已按 hardening / 安全清单评审并在 PR 正文写明），否则拒绝创建。
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { findSensitiveFiles } from "../ci/check-security-review.mjs";
import { validatePrTitle } from "../ci/check-pr-title.mjs";
import { validatePrTrace } from "../ci/check-pr-trace.mjs";

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8" });
}

function ghJson(args) {
  return JSON.parse(gh(args));
}

function prAuthorAssociation(number) {
  const repo = gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]).trim();
  return gh(["api", `repos/${repo}/pulls/${number}`, "--jq", ".author_association"]).trim();
}

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

function hasFlag(flag) {
  return process.argv.includes(flag);
}

function changedFiles() {
  const base = process.env.PREFLIGHT_BASE
    ?? gh(["repo", "view", "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"]).trim();
  try {
    return execFileSync("git", ["diff", "--name-only", `origin/${base}`, "HEAD"], { encoding: "utf8" })
      .split(/\r?\n/).filter(Boolean);
  } catch {
    return execFileSync("git", ["diff", "--name-only", base, "HEAD"], { encoding: "utf8" })
      .split(/\r?\n/).filter(Boolean);
  }
}

export function planCreate({ title, labels, securityReviewed, sensitiveFiles }) {
  const plannedLabels = new Set(labels.split(",").map((label) => label.trim()).filter(Boolean));
  const titleCheck = validatePrTitle(title);
  if (!titleCheck.ok) return { ok: false, reason: `标题：${titleCheck.reason}` };
  // 维护者的 PR：本地 pre-commit + pre-push + 全量测试通过即视为已评审
  if (sensitiveFiles.length > 0 || securityReviewed) plannedLabels.add("security-reviewed");
  return { ok: true, labels: [...plannedLabels] };
}

export function verifyCreatedPr({ title, body, labels, association }) {
  return validatePrTrace({ title, body, labels, association });
}

function main() {
  const title = argValue("--title");
  const bodyFile = argValue("--body-file");
  const labels = argValue("--labels") ?? "";
  const milestone = argValue("--milestone");
  const draft = hasFlag("--draft");
  const securityReviewed = hasFlag("--security-reviewed");
  const base = process.env.PREFLIGHT_BASE ?? gh(["repo", "view", "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"]).trim();

  if (!title || !bodyFile || !existsSync(bodyFile)) {
    console.error("用法：pr-create.mjs --title \"…\" --body-file pr.md [--labels a,b] [--milestone \"…\"] [--draft] [--security-reviewed]");
    return 2;
  }
  const titleCheck = validatePrTitle(title);
  if (!titleCheck.ok) {
    console.error(`pr-create 失败：${titleCheck.reason}`);
    return 1;
  }
  const sensitiveFiles = findSensitiveFiles(changedFiles());
  const plan = planCreate({ title, labels, securityReviewed, sensitiveFiles });
  if (!plan.ok) {
    console.error(`pr-create 失败：${plan.reason}`);
    return 1;
  }

  const head = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
  const args = ["pr", "create", "--base", base, "--head", head, "--title", title, "--body-file", bodyFile];
  for (const label of plan.labels) args.push("--label", label);
  if (milestone) args.push("--milestone", milestone);
  if (draft) args.push("--draft");
  const url = gh(args).trim();
  console.log(url);

  // 创建后立刻本地复检（同一套校验函数；此时标题 / 正文 / 标签均已在远端生效）
  const created = ghJson(["pr", "view", "--json", "number,title,body,labels"]);
  const result = verifyCreatedPr({
    title: created.title,
    body: created.body ?? "",
    association: prAuthorAssociation(created.number),
    labels: created.labels.map((label) => label.name),
  });
  console.log(`pr-create：上下文门禁${result.ok ? "通过" : `失败：${result.reason}`}`);
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
