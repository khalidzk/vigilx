#!/usr/bin/env node
// 版本一致性：package.json / src-tauri/tauri.conf.json / src-tauri/Cargo.toml 必须是同一 SemVer，
// 且等于当前开发行的行起点（如 0.1.0）；Edge 版本号由 CI 注入，不落仓库（ADR-0003）。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseCargoVersion(text) {
  const match = text.match(/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m);
  return match ? match[1] : null;
}

export function collectVersions({ packageJson, tauriConf, cargoToml }) {
  return {
    package: JSON.parse(packageJson).version,
    tauri: JSON.parse(tauriConf).version,
    cargo: parseCargoVersion(cargoToml),
  };
}

export function validateVersions(versions) {
  const violations = [];
  const values = [versions.package, versions.tauri, versions.cargo];
  for (const [label, value] of [["package.json", versions.package], ["tauri.conf.json", versions.tauri], ["Cargo.toml", versions.cargo]]) {
    if (typeof value !== "string" || !SEMVER.test(value)) {
      violations.push(`${label}: 版本 "${value ?? ""}" 不是合法 SemVer`);
    }
  }
  if (new Set(values).size > 1) {
    violations.push(`版本不一致：${JSON.stringify(versions)}`);
  }
  return violations;
}

export function releaseLine(version) {
  const match = version.match(/^(\d+)\.(\d+)\./);
  return match ? `${match[1]}.${match[2]}` : null;
}

function main() {
  const args = process.argv.slice(2);
  const expectLine = args.includes("--line") ? args[args.indexOf("--line") + 1] : undefined;
  const read = (relative) => readFileSync(path.join(repositoryRoot(), relative), "utf8");
  const versions = collectVersions({
    packageJson: read("package.json"),
    tauriConf: read("src-tauri/tauri.conf.json"),
    cargoToml: read("src-tauri/Cargo.toml"),
  });
  const violations = validateVersions(versions);
  const line = releaseLine(versions.package ?? "");
  if (!line) violations.push("无法解析发布行（major.minor）");
  if (expectLine && line !== expectLine) {
    violations.push(`当前行是 ${line}，与期望 ${expectLine} 不一致`);
  }
  if (violations.length > 0) {
    console.error("version-sync check failed:");
    for (const violation of violations) console.error(`- ${violation}`);
    return 1;
  }
  console.log(`version-sync check passed: ${versions.package}（行 ${line}）`);
  return 0;
}

function repositoryRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
