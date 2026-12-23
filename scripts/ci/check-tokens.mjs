#!/usr/bin/env node
// 红线：组件与业务代码禁止写死颜色，只能用 semantic token（样式生成目录与 token 源除外）。
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const FORBIDDEN = /(#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\()/;
const EXCLUDED = new Set(["node_modules", "dist", "coverage", "target", "generated", "tokens"]);

function collectFiles(directory, extension, files = []) {
  for (const entry of readdirSync(directory)) {
    if (EXCLUDED.has(entry)) continue;
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) collectFiles(full, extension, files);
    else if (entry.endsWith(extension)) files.push(full);
  }
  return files;
}

export function findHardcodedColors(files) {
  const hits = [];
  for (const file of files) {
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, index) => {
      if (FORBIDDEN.test(line)) hits.push({ file, line: index + 1, raw: line.trim() });
    });
  }
  return hits;
}

function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const srcDir = path.join(repoRoot, "src");
  const files = [...collectFiles(srcDir, ".css"), ...collectFiles(srcDir, ".ts"), ...collectFiles(srcDir, ".tsx")];
  const hits = findHardcodedColors(files);
  if (hits.length === 0) {
    console.log(`check-tokens passed (${files.length} files)`);
    return 0;
  }
  console.error(`check-tokens failed: ${hits.length} 处硬编码颜色`);
  for (const hit of hits) console.error(`  ${hit.file}:${hit.line}  ${hit.raw}`);
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
