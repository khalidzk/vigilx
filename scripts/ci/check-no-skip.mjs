#!/usr/bin/env node
// 红线扫描：禁止 #[ignore] / .skip / .only / xit / fit 留存（AGENTS.md 测试红线）。
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_EXTENSIONS = new Set([".rs", ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const EXCLUDED_DIRECTORIES = new Set(["node_modules", "target", "gen", "dist", "coverage", ".git", ".cargo"]);

const RULES = [
  { label: "rust #[ignore]", pattern: /#\s*\[ignore(\s*\]|\s*=)/ },
  { label: "vitest skip", pattern: /\b(?:it|test|describe)\.skip\s*\(/ },
  { label: "vitest only", pattern: /\b(?:it|test|describe)\.only\s*\(/ },
  { label: "vitest skipIf", pattern: /\b(?:it|test|describe)\.skipIf\s*\(/ },
  { label: "vitest todo", pattern: /\b(?:it|test|describe)\.todo\s*\(/ },
  { label: "vitest fails", pattern: /\b(?:it|test)\.fails\s*\(/ },
  { label: "xit", pattern: /\bxit\s*\(/ },
  { label: "xdescribe", pattern: /\bxdescribe\s*\(/ },
  { label: "fit", pattern: /(?<![\w$.])fit\s*\(/ },
  { label: "fdescribe", pattern: /\bfdescribe\s*\(/ },
];

function* walk(directory) {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    const stats = statSync(path);
    if (stats.isDirectory()) {
      if (EXCLUDED_DIRECTORIES.has(entry)) continue;
      yield* walk(path);
    } else if (SOURCE_EXTENSIONS.has(entry.slice(entry.lastIndexOf(".")))) {
      yield path;
    }
  }
}

export function collectViolations(roots, options = {}) {
  const existing = roots.filter(root => {
    try {
      return statSync(root).isDirectory();
    } catch {
      return false;
    }
  });
  const violations = [];
  for (const root of existing) {
    for (const file of walk(root)) {
      const text = readFileSync(file, "utf8");
      const lines = text.split(/\r?\n/);
      for (let index = 0; index < lines.length; index += 1) {
        for (const rule of RULES) {
          if (options.ignore?.(file, index + 1, lines[index])) continue;
          if (rule.pattern.test(lines[index])) {
            violations.push({ file, line: index + 1, label: rule.label, text: lines[index].trim() });
          }
        }
      }
    }
  }
  return violations;
}

function main() {
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
  const roots = ["src", "src-tauri", "e2e"].map(name => join(repoRoot, name));
  const violations = collectViolations(roots);
  if (violations.length === 0) {
    console.log("no-skip check passed: no skipped / focused tests found");
    return 0;
  }
  console.error(`no-skip check failed: ${violations.length} violation(s)`);
  for (const violation of violations) {
    console.error(`  ${violation.file}:${violation.line}  [${violation.label}]  ${violation.text}`);
  }
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
