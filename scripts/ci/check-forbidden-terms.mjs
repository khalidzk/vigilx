#!/usr/bin/env node
// 红线：可提交到公开仓库的内容中不得出现第三方产品名（当前：TermX / nncscn）。
// 扫描集合 = git 已跟踪文件 + 未忽略的未跟踪文件；二进制按扩展名跳过。
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const FORBIDDEN_TERMS = ["termx", "nncscn"];
// 本文件与其测试是禁词清单本体，自身不参与扫描；其余任何可提交文件命中即失败。
const SELF_EXEMPT = new Set([
  "scripts/ci/check-forbidden-terms.mjs",
  "scripts/ci/check-forbidden-terms.test.mjs",
]);
const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".icns", ".bmp",
  ".woff", ".woff2", ".ttf", ".otf", ".exe", ".msi", ".dll", ".zip",
  ".gz", ".tar", ".br", ".pdf",
]);

export function collectCommittableFiles(cwd = process.cwd()) {
  const run = args =>
    execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })
      .split(/\r?\n/)
      .filter(Boolean);
  const tracked = run(["ls-files"]);
  const untracked = run(["ls-files", "--others", "--exclude-standard"]);
  return [...new Set([...tracked, ...untracked])].sort();
}

export function scanFiles(files, terms = FORBIDDEN_TERMS) {
  const hits = [];
  for (const file of files) {
    if (SELF_EXEMPT.has(file.replaceAll("\\", "/"))) continue;
    if (BINARY_EXTENSIONS.has(file.slice(file.lastIndexOf(".")).toLowerCase())) continue;
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const lower = lines[index].toLowerCase();
      for (const term of terms) {
        if (lower.includes(term)) {
          hits.push({ file, line: index + 1, term, raw: lines[index].trim() });
        }
      }
    }
  }
  return hits;
}

function main() {
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
  process.chdir(repoRoot);
  const files = collectCommittableFiles();
  const hits = scanFiles(files);
  if (hits.length === 0) {
    console.log(`forbidden-terms check passed (${files.length} committable files)`);
    return 0;
  }
  console.error(`forbidden-terms check failed: ${hits.length} hit(s)`);
  for (const hit of hits) {
    console.error(`  ${hit.file}:${hit.line}  [${hit.term}]  ${hit.raw}`);
  }
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
