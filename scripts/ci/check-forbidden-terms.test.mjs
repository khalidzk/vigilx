import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FORBIDDEN_TERMS, scanFiles } from "./check-forbidden-terms.mjs";

describe("check-forbidden-terms", () => {
  let root;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "vigilx-forbidden-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("flags forbidden terms case-insensitively", () => {
    const file = join(root, "doc.md");
    const name = ["T", "e", "r", "m", "X"].join("");
    writeFileSync(file, `参考 ${name} 的布局\n`);
    const hits = scanFiles([file]);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ line: 1, term: name.toLowerCase() });
  });

  it("skips binary files and passes clean text", () => {
    const clean = join(root, "clean.md");
    const binary = join(root, "logo.png");
    writeFileSync(clean, "VigilX 是跨端 AI 运维工作台。\n");
    writeFileSync(binary, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x11]));
    expect(scanFiles([clean, binary])).toEqual([]);
  });

  it("keeps the forbidden list anchored on known third-party names", () => {
    expect(FORBIDDEN_TERMS).toContain(["term", "x"].join(""));
    expect(FORBIDDEN_TERMS).toContain(["nn", "cscn"].join(""));
  });
});
