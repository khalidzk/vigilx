#!/usr/bin/env node
// AGENTS.md 体积预算（ADR-0004 渐进式披露）：常驻上下文必须精简，超出即下沉到 skill / docs。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const LIMIT_LINES = 160;
const LIMIT_BYTES = 20 * 1024;

function main() {
  const agentsPath = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "AGENTS.md");
  const content = readFileSync(agentsPath, "utf8");
  const lines = content.split(/\r?\n/).length;
  const bytes = Buffer.byteLength(content, "utf8");
  const violations = [];
  if (lines > LIMIT_LINES) violations.push(`行数 ${lines} > ${LIMIT_LINES}：把内容下沉到 docs/ 或 vigilx-* skill`);
  if (bytes > LIMIT_BYTES) violations.push(`字节数 ${bytes} > ${LIMIT_BYTES}`);
  if (violations.length === 0) {
    console.log(`agents budget passed (${lines} 行 / ${bytes} B)`);
    return 0;
  }
  console.error(`agents budget failed:`);
  for (const violation of violations) console.error(`- ${violation}`);
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
