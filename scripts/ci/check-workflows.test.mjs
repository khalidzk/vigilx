import { describe, expect, it } from "vitest";
import { lintWorkflowDocument, lintWorkflowDirectory } from "./check-workflows.mjs";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const load = source => source;

describe("lintWorkflowDocument", () => {
  it("accepts a hardened workflow", () => {
    const issues = lintWorkflowDocument(
      load({
        name: "CI",
        on: { push: { branches: ["main"] }, pull_request: { branches: ["main"] } },
        permissions: {},
        jobs: {
          build: {
            "runs-on": "ubuntu-latest",
            permissions: { contents: "read" },
            steps: [{ uses: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1" }, { run: "pnpm build" }],
          },
        },
      }),
      "ci.yml",
    );
    expect(issues).toEqual([]);
  });

  it("rejects unpinned actions and mutable triggers", () => {
    const issues = lintWorkflowDocument(
      load({
        on: { pull_request_target: {} },
        jobs: {
          build: {
            "runs-on": "ubuntu-latest",
            steps: [{ uses: "actions/checkout@v4" }, { run: "echo ${{ github.event.head_commit.message }}" }],
          },
        },
      }),
      "bad.yml",
    );
    expect(issues.map(issue => issue.rule)).toEqual(["permissions", "trigger", "action-sha", "run-interpolation"]);
  });

  it("allows workflow_run only with the exact same-repo / main / success guard", () => {
    const guarded = lintWorkflowDocument(
      load({
        on: { workflow_run: { workflows: ["CI"], types: ["completed"], branches: ["main"] } },
        permissions: {},
        jobs: {
          edge: {
            "runs-on": "ubuntu-latest",
            if: "github.event.workflow_run.head_repository.full_name == github.repository && github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.conclusion == 'success'",
            steps: [{ run: "echo ok" }],
          },
        },
      }),
      "edge.yml",
    );
    expect(guarded).toEqual([]);

    const unguarded = lintWorkflowDocument(
      load({
        on: { workflow_run: { workflows: ["CI"], types: ["completed"] } },
        permissions: {},
        jobs: { edge: { "runs-on": "ubuntu-latest", steps: [{ run: "echo ok" }] } },
      }),
      "edge.yml",
    );
    // 3 个缺失片段 + 1 条"没有任何入口 job 带完整守卫"
    expect(unguarded.filter(issue => issue.rule === "workflow-run-guard")).toHaveLength(4);
  });

  it("scans composite actions for unpinned uses", () => {
    const root = mkdtempSync(join(tmpdir(), "vigilx-wf-"));
    try {
      mkdirSync(join(root, "workflows"));
      mkdirSync(join(root, "actions", "build"), { recursive: true });
      writeFileSync(join(root, "workflows", "ci.yml"), "on: push\npermissions: {}\njobs: {}\n");
      writeFileSync(
        join(root, "actions", "build", "action.yml"),
        'runs:\n  using: composite\n  steps:\n    - uses: actions/checkout@v4\n',
      );
      const issues = lintWorkflowDirectory(join(root, "workflows"));
      expect(issues.map(issue => issue.rule)).toEqual(["action-sha"]);
      expect(issues[0].file).toBe("actions/build/action.yml");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("flags composite actions that interpolate inputs inside run", () => {
    const root = mkdtempSync(join(tmpdir(), "vigilx-wf-run-"));
    try {
      mkdirSync(join(root, "workflows"));
      mkdirSync(join(root, "actions", "build"), { recursive: true });
      writeFileSync(join(root, "workflows", "ci.yml"), "on: push\npermissions: {}\njobs: {}\n");
      writeFileSync(
        join(root, "actions", "build", "action.yml"),
        'runs:\n  using: composite\n  steps:\n    - run: pnpm build ${{ inputs.args }}\n      shell: bash\n',
      );
      const issues = lintWorkflowDirectory(join(root, "workflows"));
      expect(issues.map(issue => issue.rule)).toEqual(["run-interpolation"]);
      expect(issues[0].file).toBe("actions/build/action.yml");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
