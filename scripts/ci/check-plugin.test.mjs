import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "check-plugin.mjs");
const run = (args, cwd) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8" });
const valid = {
  apiVersion: "1",
  id: "dev.example.clock",
  name: "Clock",
  version: "0.1.0",
  engines: { vigilx: ">=0.1.0 <1.0.0" },
  permissions: ["status-bar.item"],
  contributions: { statusBar: [{ id: "clock", label: "Clock" }] },
};

describe("check-plugin", () => {
  it("accepts the repository example and a valid manifest", () => {
    const root = mkdtempSync(path.join(tmpdir(), "vigilx-plugin-"));
    try {
      mkdirSync(path.join(root, "p"));
      writeFileSync(path.join(root, "p", "plugin.json"), JSON.stringify(valid));
      const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
      expect(run(["plugins/examples/*/plugin.json"], repo).status).toBe(0);
      expect(run(["p/plugin.json"], root).status).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects unknown permissions, bad ids and broken engines", () => {
    const root = mkdtempSync(path.join(tmpdir(), "vigilx-plugin-"));
    try {
      const bad = {
        ...valid,
        id: "Bad-Id",
        permissions: ["invoke"],
        engines: { vigilx: "latest" },
      };
      writeFileSync(path.join(root, "plugin.json"), JSON.stringify(bad));
      const result = run(["plugin.json"], root);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/permissions|engines/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
