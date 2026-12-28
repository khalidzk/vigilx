import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scanForTelemetry } from "./check-no-telemetry.mjs";

describe("check-no-telemetry", () => {
  let root;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "vigilx-telemetry-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("flags telemetry SDK declarations in manifests and source", () => {
    const pkg = join(root, "package.json");
    writeFileSync(pkg, JSON.stringify({ dependencies: { "@sentry/browser": "^8.0.0" } }));
    const source = join(root, "app.ts");
    writeFileSync(source, "Sentry.init({ dsn: 'https://key@sentry.io/1' });\n");
    const hits = scanForTelemetry([pkg, source], root);
    expect(hits.some((hit) => hit.file.endsWith("package.json") && hit.needle === "@sentry/")).toBe(true);
    expect(hits.some((hit) => hit.file.endsWith("app.ts") && hit.needle === "sentry.io")).toBe(true);
  });

  it("passes clean source and ignores the telemetry word in comments", () => {
    const source = join(root, "clean.ts");
    writeFileSync(source, "// 无遥测（telemetry）依赖\nexport const answer = 42;\n");
    expect(scanForTelemetry([source], root)).toEqual([]);
  });

  it("only scans manifests and source files", () => {
    const doc = join(root, "README.md");
    writeFileSync(doc, "We do not use sentry.io\n");
    expect(scanForTelemetry([doc], root)).toEqual([]);
  });

  it("fails closed when a committable source file cannot be read", () => {
    // 用目录冒充源码文件触发读失败（EISDIR）
    const dirAsFile = join(root, "dir.ts");
    mkdirSync(dirAsFile);
    expect(scanForTelemetry([dirAsFile], root).map((hit) => hit.needle)[0]).toMatch(/^<unreadable/);
  });
});
