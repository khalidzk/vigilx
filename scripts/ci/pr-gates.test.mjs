import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const run = (script, env = {}) => spawnSync(process.execPath, [path.join(here, script)], { env: { ...process.env, ...env }, encoding: "utf8" });

describe("check-pr-title", () => {
  it("accepts the [M<n>][PRD-ID] module: summary convention and rejects others", () => {
    expect(run("check-pr-title.mjs", { PR_TITLE: "[M1][PRD-TERM-002] terminal: 多会话与分屏" }).status).toBe(0);
    expect(run("check-pr-title.mjs", { PR_TITLE: "[M2][NFR-SYNC-001] sync: s3 endpoint" }).status).toBe(0);
    expect(run("check-pr-title.mjs", { PR_TITLE: "修了一下终端" }).status).toBe(1);
    expect(run("check-pr-title.mjs", { PR_TITLE: "[M1][PRD-TERM-002]Terminal: 缺空格" }).status).toBe(1);
    expect(run("check-pr-title.mjs", {}).status).toBe(0);
  });
});

describe("check-pr-trace", () => {
  it("requires a PRD id and a trace table row", () => {
    expect(run("check-pr-trace.mjs", { PR_BODY: "## 追溯\n| PRD ID | Spec |\n|---|---|\n| PRD-TERM-002 | 0001 §3 |" }).status).toBe(0);
    expect(run("check-pr-trace.mjs", { PR_BODY: "只提到 PRD-TERM-002 但没有表" }).status).toBe(1);
    expect(run("check-pr-trace.mjs", { PR_BODY: "什么都没有" }).status).toBe(1);
    expect(run("check-pr-trace.mjs", {}).status).toBe(0);
  });
});

describe("check-security-review", () => {
  it("requires security-reviewed when sensitive modules change", () => {
    const sensitive = "src-tauri/src/ssh/client.rs\nREADME.md";
    expect(run("check-security-review.mjs", { SECURITY_CHANGED_FILES: sensitive, SECURITY_PR_LABELS: "bug" }).status).toBe(1);
    expect(run("check-security-review.mjs", { SECURITY_CHANGED_FILES: sensitive, SECURITY_PR_LABELS: "security-reviewed\nbug" }).status).toBe(0);
    expect(run("check-security-review.mjs", { SECURITY_CHANGED_FILES: "README.md\nsrc/App.tsx", SECURITY_PR_LABELS: "" }).status).toBe(0);
    expect(run("check-security-review.mjs", {}).status).toBe(0);
  });
});

describe("check-skills-lock", () => {
  it("passes in strict mode on a consistent checkout", () => {
    expect(run("check-skills-lock.mjs", {}).status).toBe(0);
  });
});
