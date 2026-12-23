import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectViolations } from "./check-no-skip.mjs";

describe("check-no-skip", () => {
  let root;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "vigilx-no-skip-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("flags skipped and focused tests in source files", () => {
    mkdirSync(join(root, "src"));
    writeFileSync(
      join(root, "src", "a.test.ts"),
      ['it.skip("skipped", () => {});', "it.only(\"focused\", () => {});", 'xit("x", () => {});'].join("\n"),
    );
    const violations = collectViolations([root]);
    expect(violations).toHaveLength(3);
    expect(violations[0]).toMatchObject({ line: 1 });
    expect(violations.map(v => v.label)).toEqual(["vitest skip", "vitest only", "xit"]);
  });

  it("flags rust #[ignore]", () => {
    writeFileSync(join(root, "lib.rs"), "#[ignore]\n#[test]\nfn t() {}\n");
    const violations = collectViolations([root]);
    expect(violations).toHaveLength(1);
    expect(violations[0].label).toBe("rust #[ignore]");
  });

  it("ignores clean files, non-source files, and excluded directories", () => {
    mkdirSync(join(root, "node_modules"));
    writeFileSync(join(root, "node_modules", "x.ts"), "it.skip(\"a\", () => {});\n");
    writeFileSync(join(root, "notes.md"), "it.skip(\"docs\", () => {});\n");
    writeFileSync(join(root, "clean.ts"), 'it("ok", () => {});\n');
    writeFileSync(join(root, "terminal.ts"), "fitAddon.fit();\n");
    expect(collectViolations([root])).toEqual([]);
  });

  it("flags conditional skips, todos and expected failures", () => {
    mkdirSync(join(root, "src"));
    writeFileSync(
      join(root, "src", "b.test.ts"),
      ['it.skipIf(true, "s", () => {});', 'test.todo("t");', 'it.fails("f", () => {});'].join("\n"),
    );
    const violations = collectViolations([root]);
    expect(violations.map(v => v.label)).toEqual(["vitest skipIf", "vitest todo", "vitest fails"]);
  });
});
