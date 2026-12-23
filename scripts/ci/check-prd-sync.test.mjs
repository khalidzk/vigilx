import { describe, expect, it } from "vitest";
import { validateManifest } from "./check-prd-sync.mjs";

const validRequirement = {
  id: "PRD-REL-001",
  title: "持续发版",
  milestone: "M0",
  priority: "P0",
  status: "planned",
  release: "0.1",
  spec: "docs/specs/0002.md",
  plan: "docs/plans/p.md",
  verification: ["edge 首跑"],
};

const validManifest = {
  version: 1,
  source: "docs/prd/vigilx-prd.html",
  releases: [{ line: "0.1", milestone: "M1", status: "in_progress" }],
  requirements: [validRequirement],
};

const fileExists = (p) => p === "docs/specs/0002.md" || p === "docs/plans/p.md";

describe("validateManifest", () => {
  it("accepts a consistent manifest", () => {
    expect(validateManifest(validManifest, { fileExists })).toEqual([]);
  });

  it("rejects unknown milestone / priority / status and dangling release lines", () => {
    const manifest = {
      ...validManifest,
      requirements: [{ ...validRequirement, milestone: "M9", priority: "P9", status: "shipped", release: "9.9" }],
    };
    const violations = validateManifest(manifest, { fileExists });
    expect(violations).toEqual([
      expect.stringContaining("priority must be"),
      expect.stringContaining("milestone must be"),
      expect.stringContaining("release 9.9"),
      expect.stringContaining("status must be"),
    ]);
  });

  it("requires evidence, tests and code for implemented requirements", () => {
    const manifest = {
      ...validManifest,
      requirements: [{ ...validRequirement, status: "implemented", release: "0.1" }],
    };
    const violations = validateManifest(manifest, { fileExists });
    expect(violations.filter(v => v.includes("implemented"))).toHaveLength(3);
  });

  it("requires a reason for deferred requirements", () => {
    const manifest = {
      ...validManifest,
      requirements: [{ ...validRequirement, status: "deferred", release: "0.1" }],
    };
    expect(validateManifest(manifest, { fileExists })).toEqual([
      expect.stringContaining("deferredReason"),
    ]);
  });

  it("rejects implemented requirements whose code/test anchors point to missing files", () => {
    const manifest = {
      ...validManifest,
      requirements: [{
        ...validRequirement,
        status: "implemented",
        tests: ["src/missing.test.ts (unit)"],
        code: ["docs/specs/0002.md"],
        evidence: ["#1"],
      }],
    };
    const violations = validateManifest(manifest, { fileExists: (p) => p === "docs/specs/0002.md" || p === "docs/plans/p.md" });
    expect(violations).toEqual([expect.stringContaining("src/missing.test.ts")]);
  });

  it("cross-checks PRD ids and milestones", () => {
    const prdHtml = '<tr data-requirement="PRD-REL-001" data-milestone="M1"></tr>';
    const violations = validateManifest(validManifest, { fileExists, prdHtml });
    expect(violations).toEqual([expect.stringContaining("differs from manifest")]);
  });
});
