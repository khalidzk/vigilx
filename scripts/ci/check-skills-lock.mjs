#!/usr/bin/env node
// skills 完整性：lock 里每个 skill 都已安装到 .agents/skills/<name>/；项目专有 vigilx-* 只允许出现，
// 第三方不允许出现未登记目录。--strict 时缺失即失败（pre-push 用）。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const lock = JSON.parse(readFileSync(path.join(repoRoot, "skills-lock.json"), "utf8"));
const skillsDir = path.join(repoRoot, ".agents/skills");

const locked = Object.keys(lock.skills ?? {});
const installed = existsSync(skillsDir) ? readdirSync(skillsDir) : [];
const projectSkills = installed.filter((name) => name.startsWith("vigilx-"));
const missing = locked.filter((name) => !installed.includes(name));
const unregistered = installed.filter((name) => !locked.includes(name) && !name.startsWith("vigilx-"));

const strict = process.argv.includes("--strict");
if (missing.length > 0) {
  console.error(`skills 缺失（运行 node scripts/install-skills.mjs 恢复）：${missing.join(", ")}`);
  if (strict) process.exit(1);
}
if (unregistered.length > 0) {
  console.error(`存在未登记的 skill 目录（应删除或登记）：${unregistered.join(", ")}`);
  if (strict) process.exit(1);
}
console.log(`skills-lock check passed（锁定 ${locked.length}，已装 ${installed.length}，项目专有 ${projectSkills.length}）`);
