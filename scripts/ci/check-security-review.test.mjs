import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

// vitest 的模块运行时里 import.meta.url 不是 file: URL，按仓库根（vitest cwd）解析
const script = path.resolve(process.cwd(), "scripts/ci/check-security-review.mjs");

function run(changedFiles, labels = []) {
  const env = {
    ...process.env,
    SECURITY_CHANGED_FILES: changedFiles.join("\n"),
    SECURITY_PR_LABELS: labels.join("\n"),
  };
  return spawnSync(process.execPath, [script], { env, encoding: "utf8" });
}

describe("check-security-review", () => {
  it("requires the label for the real ssh code paths (core crate + command layer)", () => {
    expect(run(["src-tauri/crates/vigilx-core/src/ssh/client.rs"]).status).toBe(1);
    expect(run(["src-tauri/src/commands/ssh.rs"]).status).toBe(1);
    expect(run(["src-tauri/src/commands/ssh.rs"], ["security-reviewed"]).status).toBe(0);
  });

  it("passes files outside sensitive modules", () => {
    expect(run(["README.md"]).status).toBe(0);
  });
});
