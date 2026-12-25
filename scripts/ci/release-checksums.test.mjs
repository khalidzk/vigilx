import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checksumLines, listFiles } from "./release-checksums.mjs";

describe("checksumLines", () => {
  it("lists non-signature assets by flat release asset name", () => {
    const lines = checksumLines(
      ["nsis/VigilX_0.1.23_x64-setup.exe", "nsis/VigilX_0.1.23_x64-setup.exe.sig", "VigilX_0.1.23_amd64.deb"],
      (name) => `hash(${name})`,
    );

    expect(lines).toEqual([
      "hash(VigilX_0.1.23_amd64.deb)  VigilX_0.1.23_amd64.deb",
      "hash(nsis/VigilX_0.1.23_x64-setup.exe)  VigilX_0.1.23_x64-setup.exe",
    ]);
  });

  it("sorts by asset name", () => {
    const lines = checksumLines(["b.exe", "a.exe"], () => "h");
    expect(lines).toEqual(["h  a.exe", "h  b.exe"]);
  });

  it("fails on basename collisions because flat upload cannot keep both files", () => {
    expect(() => checksumLines(["nsis/a.exe", "msi/a.exe"], () => "h")).toThrow(/资产名冲突/);
  });

  it("lists only files when walking dist recursively on windows separators", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigilx-checksums-"));
    try {
      mkdirSync(join(dir, "nsis"), { recursive: true });
      writeFileSync(join(dir, "nsis", "app.exe"), "exe");
      writeFileSync(join(dir, "nsis", "app.exe.sig"), "sig");
      writeFileSync(join(dir, "root.msi"), "msi");

      expect(listFiles(dir).sort()).toEqual(["nsis/app.exe", "nsis/app.exe.sig", "root.msi"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
