#!/usr/bin/env node
// 发版产物版本断言（ADR-0003）：注入的版本必须真的到达产物文件名。
// 否则 Edge 的 0.<行>.<n> 会与包内 0.0.1 脱钩，更新器陷入"永远有更新"的死循环。
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ARTIFACT_SUFFIXES = [".exe", ".msi", ".dmg", ".deb", ".AppImage", ".app.tar.gz"];

export function findVersionedArtifacts(directory, version) {
  if (!existsSync(directory) || !statSync(directory).isDirectory()) return [];
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current)) {
      const full = path.join(current, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (ARTIFACT_SUFFIXES.some((suffix) => entry.endsWith(suffix)) && entry.includes(version)) {
        found.push(full);
      }
    }
  };
  walk(directory);
  return found;
}

function main() {
  const args = process.argv.slice(2);
  const read = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const version = read("--version");
  const dir = read("--dir");
  if (!version || !dir) {
    console.error("用法：check-release-version.mjs --version <x.y.z> --dir <bundle dir>");
    return 2;
  }
  const found = findVersionedArtifacts(dir, version);
  if (found.length === 0) {
    console.error(`release-version check failed: ${dir} 下没有文件名含 ${version} 的安装产物`);
    return 1;
  }
  console.log(`release-version check passed: ${found.length} 个产物带版本 ${version}`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
