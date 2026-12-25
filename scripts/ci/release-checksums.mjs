#!/usr/bin/env node
// 生成 SHA256SUMS.txt：递归列出 dist 下的非 .sig 文件，输出 `sha256  扁平资产名`。
// GitHub release 资产名不含目录，带子目录前缀的校验和用户对不上；basename 冲突直接失败。
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** 相对 dist 的文件路径列表（正斜杠）；目录项与 .sig 由 checksumLines 过滤。 */
export function listFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll("\\", "/"));
}

export function checksumLines(files, hashFile) {
  const byName = new Map();
  for (const entry of files) {
    if (entry.endsWith("/") || entry.endsWith(".sig")) continue;
    const name = basename(entry);
    const previous = byName.get(name);
    if (previous !== undefined) {
      throw new Error(`资产名冲突：${entry} 与 ${previous}（扁平上传只能保留一个）`);
    }
    byName.set(name, entry);
  }
  return [...byName.entries()]
    .sort(([nameA], [nameB]) => (nameA < nameB ? -1 : nameA > nameB ? 1 : 0))
    .map(([name, entry]) => `${hashFile(entry)}  ${name}`);
}

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function main() {
  const args = process.argv.slice(2);
  const dir = args[args.indexOf("--dir") + 1];
  const out = args[args.indexOf("--out") + 1];
  if (!args.includes("--dir") || !args.includes("--out")) {
    console.error("用法：release-checksums.mjs --dir <dist> --out SHA256SUMS.txt");
    return 2;
  }
  const lines = checksumLines(listFiles(dir), (entry) => sha256(join(dir, entry)));
  writeFileSync(out, lines.map((line) => `${line}\n`).join(""));
  console.log(`release-checksums: ${lines.length} 个资产`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
