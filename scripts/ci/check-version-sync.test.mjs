import { describe, expect, it } from "vitest";
import { collectVersions, parseCargoVersion, releaseLine, validateVersions } from "./check-version-sync.mjs";

describe("check-version-sync", () => {
  it("parses cargo package version", () => {
    const text = '[package]\nname = "vigilx"\nversion = "0.1.0"\nedition = "2021"\n';
    expect(parseCargoVersion(text)).toBe("0.1.0");
  });

  it("accepts aligned semver and derives the release line", () => {
    const versions = collectVersions({
      packageJson: '{"version":"0.1.0"}',
      tauriConf: '{"version":"0.1.0"}',
      cargoToml: '[package]\nversion = "0.1.0"',
    });
    expect(validateVersions(versions)).toEqual([]);
    expect(releaseLine(versions.package)).toBe("0.1");
  });

  it("rejects drift and invalid semver", () => {
    const violations = validateVersions({ package: "0.1.0", tauri: "0.2.0", cargo: "banana" });
    expect(violations).toHaveLength(2);
    expect(violations[0]).toContain("Cargo.toml");
    expect(violations[1]).toContain("版本不一致");
    expect(releaseLine("banana")).toBeNull();
  });
});
