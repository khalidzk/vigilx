import { describe, expect, it } from "vitest";
import { assessStatus } from "./check-codegraph.mjs";

describe("assessStatus", () => {
  it("treats zero pending changes as fresh", () => {
    const result = assessStatus(JSON.stringify({
      pendingChanges: { added: 0, modified: 0, removed: 0 },
      worktreeMismatch: null,
      fileCount: 10,
      nodeCount: 20,
      edgeCount: 30,
      filesWithParseErrors: 0,
      filesOverSizeLimit: 0,
      index: {
        state: "complete",
        pendingRefs: 0,
        filesNeedingReindex: 0,
        builtWithExtractionVersion: 30,
        currentExtractionVersion: 30,
        frameworksChangedSinceIndex: null,
      },
    }));
    expect(result.stale).toBe(false);
    expect(result.reasons).toEqual([]);
    expect(result.files).toBe(10);
  });

  it("flags pending or mismatched indexes as stale", () => {
    expect(assessStatus(JSON.stringify({ pendingChanges: { added: 1, modified: 0, removed: 0 }, worktreeMismatch: null })).stale).toBe(true);
    expect(assessStatus(JSON.stringify({ pendingChanges: { modified: 2 }, worktreeMismatch: "rebuilt elsewhere" })).stale).toBe(true);
  });

  it("flags incomplete or version-stale indexes", () => {
    const base = {
      pendingChanges: { added: 0, modified: 0, removed: 0 },
      worktreeMismatch: null,
      index: {
        state: "complete",
        pendingRefs: 0,
        filesNeedingReindex: 0,
        builtWithExtractionVersion: 30,
        currentExtractionVersion: 30,
        frameworksChangedSinceIndex: null,
      },
    };
    expect(assessStatus(JSON.stringify({ ...base, reindexRecommended: true })).reasons).toContain("reindexRecommended");
    expect(assessStatus(JSON.stringify({ ...base, index: { ...base.index, state: "partial" } })).reasons).toContain("state:partial");
    expect(assessStatus(JSON.stringify({ ...base, filesWithParseErrors: 1 })).reasons).toContain("filesWithParseErrors");
    expect(assessStatus(JSON.stringify({
      ...base,
      index: { ...base.index, builtWithExtractionVersion: 29 },
    })).reasons).toContain("extractionVersion");
  });
});
