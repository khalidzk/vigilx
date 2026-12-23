import { describe, expect, it } from "vitest";
import { collectArtifacts, formatSummary, parseArgs } from "./check-size.mjs";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("parseArgs", () => {
  it("parses platform, budget, directory and enforce", () => {
    const args = parseArgs([
      "--platform", "windows",
      "--budget-mb", "20",
      "--dir", "bundle",
      "--enforce",
    ]);
    expect(args).toEqual({ platform: "windows", budgetMb: 20, dir: "bundle", enforce: true });
  });

  it("rejects unknown platforms and missing values", () => {
    expect(() => parseArgs(["--platform", "beos", "--budget-mb", "20", "--dir", "b"])).toThrow(/platform/);
    expect(() => parseArgs(["--platform", "windows", "--budget-mb", "20"])).toThrow(/--dir/);
    expect(() => parseArgs([])).toThrow(/--platform/);
  });
});

describe("collectArtifacts", () => {
  it("finds platform artifacts recursively and skips other files", () => {
    const root = mkdtempSync(join(tmpdir(), "vigilx-size-"));
    try {
      mkdirSync(join(root, "nsis"), { recursive: true });
      mkdirSync(join(root, "msi"));
      writeFileSync(join(root, "nsis", "app.exe"), Buffer.alloc(11));
      writeFileSync(join(root, "nsis", "app-setup.exe"), Buffer.alloc(22));
      writeFileSync(join(root, "nsis", "notes.txt"), "x");
      writeFileSync(join(root, "msi", "app.msi"), Buffer.alloc(33));
      const artifacts = collectArtifacts(root, "windows");
      expect(artifacts.map(artifact => artifact.name).sort()).toEqual([
        "msi/app.msi",
        "nsis/app-setup.exe",
        "nsis/app.exe",
      ]);
      expect(artifacts.find(artifact => artifact.name === "msi/app.msi").bytes).toBe(33);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("is case-insensitive on extensions", () => {
    const root = mkdtempSync(join(tmpdir(), "vigilx-size-"));
    try {
      writeFileSync(join(root, "APP.EXE"), Buffer.alloc(1));
      expect(collectArtifacts(root, "windows")).toHaveLength(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("formatSummary", () => {
  it("marks artifacts over budget", () => {
    const artifacts = [
      { name: "a.exe", bytes: 10 * 1024 * 1024 },
      { name: "b.msi", bytes: 30 * 1024 * 1024 },
    ];
    const summary = formatSummary(artifacts, 20);
    expect(summary).toContain("b.msi");
    expect(summary).toContain("over budget");
    expect(formatSummary([{ name: "a.exe", bytes: 1024 }], 20)).toContain("within budget");
  });
});
