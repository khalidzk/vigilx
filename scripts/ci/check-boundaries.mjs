#!/usr/bin/env node
// 架构边界门禁（ADR-0004 分层）：导入方向违例 = 架构违规。
//  层级：app（组合根，可引用一切）> components > lib/{extensions,settings,theme,i18n,plugins}（平台服务，叶子）
//       > lib/ipc（唯一允许 import @tauri-apps/** 的地方）
// 禁止：组件直接 import @tauri-apps/**；平台服务反向 import components；plugins 层 import IPC / Tauri。
import { readdirSync, readFileSync, statSync } from "node:fs";

const readFileDefault = (file) => readFileSync(file, "utf8");
import { fileURLToPath } from "node:url";
import path from "node:path";

const RULES = [
  { layer: "components", forbidden: ["@tauri-apps/"], message: "组件不得直接调用 Tauri API，必须经 src/lib/ipc/**" },
  { layer: "lib/plugins", forbidden: ["@tauri-apps/", "lib/ipc/"], message: "插件层不得触达 Tauri IPC" },
  { layer: "lib/i18n", forbidden: ["components/", "@tauri-apps/"], message: "平台服务不得反向依赖组件 / Tauri" },
  { layer: "lib/theme", forbidden: ["components/", "@tauri-apps/"], message: "平台服务不得反向依赖组件 / Tauri" },
  { layer: "lib/settings", forbidden: ["components/", "@tauri-apps/"], message: "平台服务不得反向依赖组件 / Tauri" },
  { layer: "lib/extensions", forbidden: ["components/", "@tauri-apps/", "lib/ipc/"], message: "平台服务不得反向依赖组件 / Tauri / IPC" },
];

function* walk(directory, skip = new Set(["node_modules", "generated"])) {
  for (const entry of readdirSync(directory)) {
    if (skip.has(entry)) continue;
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) yield* walk(full, skip);
    else if (/\.(ts|tsx)$/.test(entry)) yield full;
  }
}

function layerOf(file) {
  const normalized = file.replaceAll("\\", "/");
  if (normalized.startsWith("src/app/")) return "app";
  for (const rule of RULES) if (normalized.startsWith(`src/${rule.layer}/`)) return rule.layer;
  if (normalized.startsWith("src/components/")) return "components";
  if (normalized.startsWith("src/lib/")) return "lib";
  return null;
}

export function findViolations(files, options = {}) {
  const readFile = options.readFile ?? readFileDefault;
  const violations = [];
  for (const file of files) {
    const layer = layerOf(file);
    if (!layer) continue;
    const rules = RULES.filter((rule) => rule.layer === layer);
    if (rules.length === 0) continue;
    const text = readFile(file);
    // 同时覆盖静态 import / export-from 与动态 import("...")，防止用动态导入绕过边界
    const imports = [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((match) => match[1]);
    for (const specifier of imports) {
      for (const rule of rules) {
        if (rule.forbidden.some((forbidden) => specifier.includes(forbidden))) {
          violations.push({ file, rule: rule.message, specifier });
        }
      }
    }
  }
  return violations;
}

function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const srcDir = path.join(repoRoot, "src");
  const files = [...walk(srcDir)].filter((file) => !file.endsWith(".d.ts"));
  const violations = findViolations(files);
  if (violations.length === 0) {
    console.log(`check-boundaries passed (${files.length} files)`);
    return 0;
  }
  console.error(`check-boundaries failed: ${violations.length} 处架构违规`);
  for (const violation of violations) console.error(`  ${violation.file}: import "${violation.specifier}" — ${violation.rule}`);
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
