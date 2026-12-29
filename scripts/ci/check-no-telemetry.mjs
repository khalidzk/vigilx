#!/usr/bin/env node
// NFR-PRIV-002：无遥测红线。扫描依赖清单与源码中的遥测/崩溃上报 SDK 与上报端点；
// 只看"依赖声明 / import / 端点字面量"，不扫注释里的"telemetry"单词，避免误报。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { collectCommittableFiles } from "./check-forbidden-terms.mjs";

/** 依赖名（大小写不敏感，匹配 package.json / Cargo.toml 声明）。 */
export const TELEMETRY_PACKAGES = [
  "@sentry/",
  "sentry",
  "posthog",
  "mixpanel",
  "amplitude",
  "@datadog/",
  "datadog",
  "bugsnag",
  "rollbar",
  "crashlytics",
  "firebase-analytics",
  "google-analytics",
  "gtag",
];

/** 上报端点 / 初始化调用（源码字面量）。 */
export const TELEMETRY_ENDPOINTS = [
  "sentry.io",
  "ingest.sentry",
  "posthog.com",
  "api.mixpanel",
  "amplitude.com",
  "datadoghq.com",
  "bugsnag.com",
  "rollbar.com",
  "crashlytics.googleapis",
  "google-analytics.com",
  "googletagmanager.com",
  "FirebaseAnalytics",
];

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".rs"]);
const MANIFESTS = new Set(["package.json", "Cargo.toml"]);
const SELF_EXEMPT = new Set(["scripts/ci/check-no-telemetry.mjs", "scripts/ci/check-no-telemetry.test.mjs"]);

export function scanForTelemetry(files, cwd = process.cwd()) {
  const hits = [];
  for (const file of files) {
    const normalized = file.replaceAll("\\", "/");
    if (SELF_EXEMPT.has(normalized)) continue;
    const base = path.basename(normalized);
    const extension = path.extname(normalized).toLowerCase();
    const isManifest = MANIFESTS.has(base) && !normalized.includes("node_modules/");
    if (!isManifest && !SOURCE_EXTENSIONS.has(extension)) continue;
    let text;
    try {
      text = readFileSync(path.isAbsolute(file) ? file : path.join(cwd, file), "utf8");
    } catch (error) {
      // 读不到就 fail closed：不可读的可提交文件不得绕过隐私门禁。
      hits.push({ file: normalized, line: 0, needle: `<unreadable: ${error.code ?? error.message}>` });
      continue;
    }
    const lower = text.toLowerCase();
    const lines = text.split(/\r?\n/);
    const needles = isManifest ? TELEMETRY_PACKAGES : [...TELEMETRY_PACKAGES, ...TELEMETRY_ENDPOINTS];
    for (const needle of needles) {
      if (!lower.includes(needle.toLowerCase())) continue;
      const line = lines.findIndex((candidate) => candidate.toLowerCase().includes(needle.toLowerCase())) + 1;
      hits.push({ file: normalized, line, needle });
    }
  }
  return hits;
}

function main() {
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
  process.chdir(repoRoot);
  const files = collectCommittableFiles().filter((file) => {
    const normalized = file.replaceAll("\\", "/");
    return normalized.startsWith("src/") || normalized.startsWith("src-tauri/src/") || normalized.startsWith("src-tauri/crates/") || normalized === "package.json" || normalized === "src-tauri/Cargo.toml" || normalized === "src-tauri/crates/vigilx-core/Cargo.toml";
  });
  const hits = scanForTelemetry(files);
  if (hits.length > 0) {
    console.error(`check-no-telemetry failed: ${hits.length} 处遥测 SDK / 上报端点`);
    for (const hit of hits) console.error(`- ${hit.file}:${hit.line} [${hit.needle}]`);
    process.exit(1);
  }
  console.log(`check-no-telemetry passed (${files.length} files, no telemetry SDK or upload endpoint)`);
}

if (process.argv[1] && process.argv[1].endsWith("check-no-telemetry.mjs")) {
  main();
}
