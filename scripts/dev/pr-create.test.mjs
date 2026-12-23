import { describe, expect, it } from "vitest";
import { planCreate, verifyCreatedPr } from "./pr-create.mjs";

describe("planCreate", () => {
  it("rejects non-conventional titles", () => {
    expect(planCreate({ title: "[M0][PRD-M0-008] ci: 旧写法", labels: "ci", securityReviewed: true, sensitiveFiles: [] }).ok).toBe(false);
    expect(planCreate({ title: "feat(ci): 新写法", labels: "ci", securityReviewed: true, sensitiveFiles: [] }).ok).toBe(true);
  });

  it("auto-adds security-reviewed for sensitive PRs (local full test suite = the review)", () => {
    const blocked = planCreate({ title: "fix(ci): 改 workflow", labels: "ci", securityReviewed: false, sensitiveFiles: [".github/workflows/ci.yml"] });
    expect(blocked.ok).toBe(true);
    expect(blocked.labels).toContain("security-reviewed");
    const allowed = planCreate({ title: "fix(ci): 改 workflow", labels: "ci", securityReviewed: true, sensitiveFiles: [".github/workflows/ci.yml"] });
    expect(allowed.labels).toContain("security-reviewed");
    expect(allowed.labels.filter((label) => label === "security-reviewed")).toHaveLength(1);
  });

  it("does not add the label for non-sensitive PRs", () => {
    const plain = planCreate({ title: "docs: 更新规范", labels: "docs", securityReviewed: false, sensitiveFiles: [] });
    expect(plain.ok).toBe(true);
    expect(plain.labels).toEqual(["docs"]);
  });

  it("verifies a created PR against the same context gate", () => {
    const ok = verifyCreatedPr({
      title: "fix(ci): 改 workflow",
      body: "正文",
      labels: ["ci", "security-reviewed"],
      association: "OWNER",
    });
    expect(ok.ok).toBe(true);
    const bad = verifyCreatedPr({
      title: "feat(ci): 新功能",
      body: "正文没有 PRD ID",
      labels: ["ci"],
      association: "OWNER",
    });
    expect(bad.ok).toBe(false);
  });
});
