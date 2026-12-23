import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findVersionedArtifacts } from "./check-release-version.mjs";

describe("findVersionedArtifacts", () => {
  let root;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "vigilx-release-version-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("finds installers whose file name carries the injected version", () => {
    mkdirSync(join(root, "nsis"));
    writeFileSync(join(root, "nsis", "VigilX_0.0.42_x64-setup.exe"), "x");
    writeFileSync(join(root, "nsis", "VigilX_0.0.42_x64-setup.exe.sig"), "x");
    writeFileSync(join(root, "nsis", "notes.txt"), "x");

    const found = findVersionedArtifacts(root, "0.0.42");
    expect(found.map((file) => file.split(/[\\/]/).pop())).toEqual(["VigilX_0.0.42_x64-setup.exe"]);
    expect(findVersionedArtifacts(root, "0.0.1")).toEqual([]);
  });

  it("returns nothing for a missing directory", () => {
    expect(findVersionedArtifacts(join(root, "nope"), "0.0.1")).toEqual([]);
  });
});
