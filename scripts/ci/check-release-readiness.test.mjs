import { describe, expect, it } from "vitest";
import { assessLine } from "./check-release-readiness.mjs";

const manifest = {
  releases: [
    { line: "0.1", milestone: "M1", status: "in_progress" },
    { line: "0.2", milestone: "M2", status: "planned" },
  ],
  requirements: [
    { id: "PRD-A", release: "0.1", status: "implemented" },
    { id: "PRD-B", release: "0.1", status: "deferred", deferredReason: "M3 后再评估" },
    { id: "PRD-C", release: "0.1", status: "planned" },
    { id: "PRD-D", release: "0.1", status: "deferred" },
    { id: "PRD-E", release: "0.2", status: "planned" },
  ],
};

describe("assessLine", () => {
  it("fails when the line has open requirements or reason-less deferrals", () => {
    const result = assessLine(manifest, "0.1");
    expect(result.ok).toBe(false);
    expect(result.summary).toContain("PRD-C:planned");
    expect(result.summary).toContain("PRD-D:deferred 缺原因");
  });

  it("passes when every requirement is implemented or properly deferred", () => {
    const done = {
      releases: manifest.releases,
      requirements: [
        { id: "PRD-A", release: "0.1", status: "implemented" },
        { id: "PRD-B", release: "0.1", status: "deferred", deferredReason: "M3 后再评估" },
      ],
    };
    expect(assessLine(done, "0.1")).toMatchObject({ ok: true });
  });

  it("rejects unknown lines", () => {
    expect(assessLine(manifest, "9.9")).toMatchObject({ ok: false });
  });

  it("fails closed when the line has no requirements at all", () => {
    const result = assessLine(
      { releases: [{ line: "0.0", milestone: "M0", status: "in_progress" }], requirements: [] },
      "0.0",
    );
    expect(result.ok).toBe(false);
    expect(result.summary).toContain("没有挂任何 PRD 条目");
  });

  it("maps requirements without an explicit release through their milestone", () => {
    const byMilestone = {
      releases: [{ line: "0.0", milestone: "M0", status: "in_progress" }],
      requirements: [
        { id: "PRD-M0-1", milestone: "M0", status: "implemented" },
        { id: "PRD-M0-2", milestone: "M0", status: "planned" },
        { id: "PRD-M1-1", milestone: "M1", status: "planned" },
      ],
    };
    const result = assessLine(byMilestone, "0.0");
    expect(result.ok).toBe(false);
    expect(result.summary).toContain("PRD-M0-2:planned");
    expect(result.summary).not.toContain("PRD-M1-1");
  });
});
