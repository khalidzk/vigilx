#!/usr/bin/env node
// 安全评审门禁：改动触及敏感模块（ssh / 同步 / RDP / 凭据 / AI / 审计 / 更新器 / capabilities / workflow）
// 时，PR 必须带 `security-reviewed` 标签。输入经 env 传入，防注入。

const sensitive = [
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

function readLines(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  return raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

const files = readLines("SECURITY_CHANGED_FILES", []);
const labels = readLines("SECURITY_PR_LABELS", []).map((label) => label.toLowerCase());
if (files.length === 0) {
  console.log("check-security-review passed（本地模式：无改动清单）");
  process.exit(0);
}
const touched = files.filter((file) => sensitive.some((prefix) => file.replaceAll("\\", "/").startsWith(prefix)));
if (touched.length === 0) {
  console.log(`check-security-review passed（${files.length} 个文件均不触及敏感模块）`);
  process.exit(0);
}
if (labels.includes("security-reviewed")) {
  console.log(`check-security-review passed（${touched.length} 个敏感文件已标 security-reviewed）`);
  process.exit(0);
}
console.error("check-security-review failed: 触及敏感模块的 PR 必须带 security-reviewed 标签");
for (const file of touched) console.error(`  - ${file}`);
process.exit(1);
