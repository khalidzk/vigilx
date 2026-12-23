#!/usr/bin/env node
// 安全评审门禁：改动触及敏感模块（ssh / 同步 / RDP / 凭据 / AI / 审计 / 更新器 / capabilities / workflow）
// 时，PR 必须带 `security-reviewed` 标签。输入经 env 传入，防注入。
// 注意：入口必须有 CLI 守卫——本文件会被测试 import，import 不得执行 main（2026-12-23 首跑教训）。
import { pathToFileURL } from "node:url";

export const SENSITIVE_PREFIXES = [
  "src-tauri/src/ssh/",
  "src-tauri/crates/vigilx-core/src/ssh/",
  "src-tauri/src/commands/ssh.rs",
  "src-tauri/src/sync/",
  "src-tauri/src/rdp/",
  "src-tauri/src/audit/",
  "src-tauri/src/updater/",
  "src-tauri/src/credentials",
  "src-tauri/capabilities/",
  "src-tauri/tauri.conf.json",
  ".github/workflows/",
  "src/lib/ipc/",
];

export function findSensitiveFiles(files) {
  return files.filter((file) =>
    SENSITIVE_PREFIXES.some((prefix) => file.replaceAll("\\", "/").startsWith(prefix)),
  );
}

function readLines(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  return raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function main() {
  const files = readLines("SECURITY_CHANGED_FILES", []);
  const labels = readLines("SECURITY_PR_LABELS", []).map((label) => label.toLowerCase());
  if (files.length === 0) {
    console.log("check-security-review passed（本地模式：无改动清单）");
    return 0;
  }
  const touched = findSensitiveFiles(files);
  if (touched.length === 0) {
    console.log(`check-security-review passed（${files.length} 个文件均不触及敏感模块）`);
    return 0;
  }
  if (labels.includes("security-reviewed")) {
    console.log(`check-security-review passed（${touched.length} 个敏感文件已标 security-reviewed）`);
    return 0;
  }
  console.error("check-security-review failed: 触及敏感模块的 PR 必须带 security-reviewed 标签");
  for (const file of touched) console.error(`  - ${file}`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
