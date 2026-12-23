#!/usr/bin/env node
// 核心 crate 纯净度（PRD-M0-010）：`vigilx-core` 不得依赖壳层 / 仅桌面 API 的 crate
//（tauri、wry、tao、平台 UI 库），移动端能力必须保持 trait / platform 边界。
// 用 `cargo tree -e normal` 检查普通依赖边（不含 dev 依赖），任一违规即失败。
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FORBIDDEN = [
  /^tauri(-|$)/,
  /^wry(-|$)/,
  /^tao(-|$)/,
  /^webview2(-|$)/,
  /^cocoa(-|$)/,
  /^gtk(-|$)/,
  /^objc(-|$)/,
];
// 注意：不禁止 `windows-*` / `windows-sys`——它们是 russh 等在网络 / 加密路径上的平台 FFI 支撑库，
// 不是壳层或 UI；禁的是 WebView / 窗口 / 工具包这一层。

export function findViolations(treeLines, forbidden = FORBIDDEN) {
  const violations = [];
  for (const line of treeLines) {
    // `cargo tree --prefix none` 的行形如 `serde v1.0.230` 或 `russh v0.66.2 (proc-macro)`
    const match = /^\s*([A-Za-z0-9_-]+)\s+v\S+/.exec(line);
    if (!match) continue;
    if (forbidden.some((pattern) => pattern.test(match[1]))) {
      violations.push(line.trim());
    }
  }
  return [...new Set(violations)];
}

function main() {
  const manifestDir = fileURLToPath(new URL("../../src-tauri", import.meta.url));
  const result = spawnSync(
    "cargo",
    ["tree", "-p", "vigilx-core", "-e", "normal", "--prefix", "none"],
    { cwd: path.resolve(manifestDir), encoding: "utf8" },
  );
  if (result.status !== 0) {
    console.error(`core-purity check failed: cargo tree 执行失败\n${result.stderr}`);
    return 1;
  }
  const lines = result.stdout.split(/\r?\n/).filter(Boolean);
  const violations = findViolations(lines);
  if (violations.length > 0) {
    console.error(`core-purity check failed: vigilx-core 依赖了壳层 / 桌面 crate：\n  - ${violations.join("\n  - ")}`);
    return 1;
  }
  console.log(`core-purity check passed: vigilx-core 的 ${lines.length} 个普通依赖均不含壳层 / 桌面 crate`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
