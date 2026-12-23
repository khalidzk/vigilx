import { describe, expect, it } from "vitest";
import { findReworkSignals, parseGitLog, summarizeRuns } from "./nightly-report.mjs";

describe("nightly-report", () => {
  it("parses git log lines", () => {
    const commits = parseGitLog("abc123\x1fzhengkai\x1f2026-12-23T10:00:00+08:00\x1ffeat(x): add y\ndef456\x1fzhengkai\x1f2026-12-23T11:00:00+08:00\x1ffix(x): correct y");
    expect(commits).toHaveLength(2);
    expect(commits[1].subject).toBe("fix(x): correct y");
  });

  it("flags fix commits that touch files changed earlier in the window", () => {
    const commits = [
      { sha: "a", author: "zhengkai", date: "d1", subject: "feat(x): add screen" },
      { sha: "b", author: "zhengkai", date: "d2", subject: "fix(x): screen crashes on resize" },
    ];
    const files = { a: ["src/x.ts"], b: ["src/x.ts"] };
    const signals = findReworkSignals(commits, files);
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ kind: "fix-after-change", sha: "b", fixes: ["a"] });
  });

  it("summarizes failed runs and reruns", () => {
    const runs = [
      { name: "CI", conclusion: "success", headSha: "h1" },
      { name: "CI", conclusion: "failure", headSha: "h1", run_attempt: 2 },
      { name: "CI", conclusion: "failure", headSha: "h1", run_attempt: 3 },
    ];
    const summary = summarizeRuns(runs);
    expect(summary.total).toBe(3);
    expect(summary.failed).toHaveLength(2);
    expect(summary.reruns).toEqual(["CI@h1 ×3"]);
  });
});
