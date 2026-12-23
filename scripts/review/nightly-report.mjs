#!/usr/bin/env node
// 夜间复盘报告（进化慢环，magpie 式「夜里回看当天」的确定性一半）：
// 收集过去 N 小时的提交、workflow 失败 / 重跑、返工信号（fix/revert 命中当天改过的文件）、
// 未绿 PR，产出 Markdown 报告（默认发到 label nightly-review 的滚动 issue）。
// LLM「教训提炼」是另一半，待接入（需供应商与密钥决策）；确认的教训由人/代理写进 docs/lessons.md。
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function parseGitLog(raw) {
  return raw
    .split("\n")
    .filter((line) => line.includes("\u001f"))
    .map((line) => {
      const [sha, author, date, subject] = line.split("\u001f");
      return { sha, author, date, subject };
    });
}

export function isFixSubject(subject) {
  return /^(fix|revert|hotfix)(\(|:|\s)/i.test(subject.trim());
}

// 返工信号：fix / revert 命中了窗口内更早提交改过的文件（"当天发、当天修"），或同文件被改 ≥ 3 次。
export function findReworkSignals(commits, filesBySha) {
  const signals = [];
  commits.forEach((commit, index) => {
    const files = filesBySha[commit.sha] ?? [];
    const earlier = commits.slice(0, index);
    const fixedAfter = earlier.filter((prev) => (filesBySha[prev.sha] ?? []).some((file) => files.includes(file)));
    if (isFixSubject(commit.subject) && fixedAfter.length > 0) {
      signals.push({ kind: "fix-after-change", sha: commit.sha, subject: commit.subject, touches: files, fixes: fixedAfter.map((prev) => prev.sha) });
    }
    if (files.length >= 3 && fixedAfter.length >= 1) {
      signals.push({ kind: "hot-file", sha: commit.sha, subject: commit.subject, touches: files.slice(0, 6) });
    }
  });
  return signals;
}

export function summarizeRuns(runs) {
  const failed = runs.filter((run) => run.conclusion === "failure" || run.conclusion === "timed_out");
  const attempts = new Map();
  for (const run of runs) {
    const key = `${run.name}@${run.headSha ?? run.head_branch}`;
    attempts.set(key, (attempts.get(key) ?? 0) + 1);
  }
  const reruns = [...attempts.entries()].filter(([, count]) => count > 1).map(([key, count]) => `${key} ×${count}`);
  return { total: runs.length, failed, reruns };
}

export function buildReport({ sinceIso, untilIso, commits, runs, pulls, signals }) {
  const runSummary = summarizeRuns(runs);
  const openPulls = pulls.filter((pull) => pull.state === "open");
  const lines = [
    "# 夜间复盘（滚动）",
    "",
    `- 窗口：${sinceIso} → ${untilIso}（UTC，过去 ${Math.round((Date.parse(untilIso) - Date.parse(sinceIso)) / 3600000)}h）`,
    `- 提交 ${commits.length} 个 · workflow 运行 ${runSummary.total} 次（失败 ${runSummary.failed.length}）· 开放 PR ${openPulls.length} 个`,
    "",
    "## 返工信号（当天发、当天修 / 反复修改）",
    "",
    signals.length === 0 ? "（无）" : signals.map((signal) => `- \`${signal.kind}\` ${signal.sha.slice(0, 7)} ${signal.subject}`).join("\n"),
    "",
    "## 失败 / 取消的 workflow",
    "",
    runSummary.failed.length === 0
      ? "（无）"
      : runSummary.failed.map((run) => `- [${run.name}](${run.html_url}) ${run.conclusion} @ ${run.headBranch ?? run.event}`).join("\n"),
    runSummary.reruns.length > 0 ? `\n重跑：\n${runSummary.reruns.map((entry) => `- ${entry}`).join("\n")}` : "",
    "",
    "## 开放 PR（未绿 / 待评审）",
    "",
    openPulls.length === 0
      ? "（无）"
      : openPulls.map((pull) => `- #${pull.number} ${pull.title}（@${pull.author?.login ?? "?"}）`).join("\n"),
    "",
    "## 下一步（维护者）",
    "",
    "- 把确认的教训写进 `docs/lessons.md`（规则 + 证据 + Seen N×；三振晋升为门禁 / 编码约定）。",
    "- 上面的信号是确定性启发式，不是结论；LLM 复盘代理待接入（需供应商与密钥决策）。",
  ];
  return lines.filter((line) => line !== undefined).join("\n");
}

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8" });
}

function collectRuns(sinceIso) {
  const repo = process.env.GITHUB_REPOSITORY ?? gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]).trim();
  const raw = gh(["api", `repos/${repo}/actions/runs?created=%3E=${encodeURIComponent(sinceIso)}&per_page=100`, "--jq", "[.workflow_runs[] | {name, event, status, conclusion, head_branch, head_sha, run_attempt, html_url, created_at}]"]);
  return JSON.parse(raw);
}

function collectPulls() {
  const raw = gh(["pr", "list", "--state", "open", "--limit", "30", "--json", "number,title,author,labels,state,updatedAt,statusCheckRollup"]);
  return JSON.parse(raw).map((pull) => ({ ...pull, statusCheckRollup: pull.statusCheckRollup ?? [] }));
}

function collectCommitsWithFiles(sinceIso) {
  const raw = execFileSync("git", ["log", "--since", sinceIso, "--date=iso-strict", `--format=%H%x1f%an%x1f%ad%x1f%s`], { encoding: "utf8" });
  const commits = parseGitLog(raw);
  const filesBySha = {};
  for (const commit of commits) {
    filesBySha[commit.sha] = execFileSync("git", ["show", "--name-only", "--format=", commit.sha], { encoding: "utf8" }).split("\n").filter(Boolean);
  }
  return { commits, filesBySha };
}

function main() {
  const args = process.argv.slice(2);
  const read = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const sinceHours = Number(read("--since-hours") ?? 24);
  const out = read("--out") ?? ".tmp/nightly/report.md";
  const untilIso = new Date().toISOString();
  const sinceIso = new Date(Date.parse(untilIso) - sinceHours * 3600000).toISOString();

  const { commits, filesBySha } = collectCommitsWithFiles(sinceIso);
  const runs = collectRuns(sinceIso);
  const pulls = collectPulls();
  const signals = findReworkSignals(commits, filesBySha);
  const report = buildReport({ sinceIso, untilIso, commits, runs, pulls, signals });

  const outPath = path.resolve(out);
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, report, "utf8");
  console.log(`nightly report written: ${outPath}（commits=${commits.length} runs=${runs.length} signals=${signals.length}）`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
