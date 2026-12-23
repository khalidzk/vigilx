#!/usr/bin/env node
// 插件清单校验（PRD-PLG-001）：JSON Schema + 语义检查（engines 可解析）。
// 用法：node scripts/ci/check-plugin.mjs "plugins/examples/*/plugin.json"
import { readFileSync, globSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import Ajv from "ajv";

const schemaPath = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "plugins/schema/plugin.schema.json");
const schema = JSON.parse(readFileSync(schemaPath, "utf8"));
const ajv = new Ajv({ allErrors: true, strict: false });
const validate = ajv.compile(schema);

const patterns = process.argv.slice(2);
if (patterns.length === 0) {
  console.error("用法：check-plugin.mjs <glob>...");
  process.exit(2);
}
const manifests = patterns.flatMap((pattern) => globSync(pattern, { cwd: process.cwd() }));
if (manifests.length === 0) {
  console.log("check-plugin passed (0 manifests)");
  process.exit(0);
}
const violations = [];
for (const file of manifests) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    violations.push(`${file}: JSON 解析失败（${error.message}）`);
    continue;
  }
  if (!validate(manifest)) {
    for (const error of validate.errors ?? []) {
      violations.push(`${file}: ${error.instancePath || "/"} ${error.message ?? ""}`);
    }
    continue;
  }
  // engines.vigilx 的范围形式由下面的正则校验（schema pattern 之外）
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) violations.push(`${file}: version 必须是 X.Y.Z`);
  if (!/^(>=|<=|>|<|\^|~)?\d+\.\d+\.\d+(\s*(?:-|<)\s*\d+\.\d+\.\d+)?$/.test(manifest.engines.vigilx)) {
    violations.push(`${file}: engines.vigilx 不是可解析的范围（示例：>=0.1.0 <1.0.0）`);
  }
}
if (violations.length > 0) {
  console.error(`check-plugin failed: ${violations.length} 处`);
  for (const violation of violations) console.error(`- ${violation}`);
  process.exit(1);
}
console.log(`check-plugin passed (${manifests.length} manifest)`);
