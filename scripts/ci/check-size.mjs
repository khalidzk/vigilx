#!/usr/bin/env node
// 体积门禁：按平台扫描 bundle 目录中的安装产物，逐个对比预算。
// --enforce 时超预算 exit 1；否则只报告（CI PR 阶段用）。结果写入 $GITHUB_STEP_SUMMARY。
import { appendFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MB = 1024 * 1024;
const PLATFORM_EXTENSIONS = {
  linux: [".deb", ".appimage", ".rpm"],
  macos: [".dmg", ".pkg"],
  windows: [".exe", ".msi"],
  android: [".apk"],
};

export function parseArgs(argv) {
  const parsed = { platform: undefined, budgetMb: undefined, dir: undefined, enforce: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--enforce") {
      parsed.enforce = true;
    } else if (token === "--platform") {
      parsed.platform = argv[(index += 1)];
    } else if (token === "--budget-mb") {
      parsed.budgetMb = argv[(index += 1)];
    } else if (token === "--dir") {
      parsed.dir = argv[(index += 1)];
    } else {
      throw new Error(`未知参数：${token}`);
    }
  }
  if (!parsed.platform || !(parsed.platform in PLATFORM_EXTENSIONS)) {
    throw new Error(`--platform 必须是 ${Object.keys(PLATFORM_EXTENSIONS).join(" | ")} 之一`);
  }
  const budgetMb = Number(parsed.budgetMb);
  if (!Number.isFinite(budgetMb) || budgetMb <= 0) {
    throw new Error("--budget-mb 必须是正数");
  }
  if (!parsed.dir) {
    throw new Error("缺少 --dir");
  }
  return { platform: parsed.platform, budgetMb, dir: parsed.dir, enforce: parsed.enforce };
}

function walkFiles(root) {
  const stats = statSync(root);
  if (stats.isFile()) return [root];
  const files = [];
  for (const entry of readdirSync(root)) {
    files.push(...walkFiles(join(root, entry)));
  }
  return files;
}

export function collectArtifacts(root, platform) {
  const extensions = PLATFORM_EXTENSIONS[platform].map(extension => extension.toLowerCase());
  return walkFiles(root)
    .filter(file => extensions.includes(file.slice(file.lastIndexOf(".")).toLowerCase()))
    .map(file => ({ name: file.slice(root.length + 1).replaceAll("\\", "/"), bytes: statSync(file).size, path: file }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function formatSummary(artifacts, budgetMb) {
  const budgetBytes = budgetMb * MB;
  const lines = [
    "| 产物 | 大小 | 预算 | 结论 |",
    "|---|---|---|---|",
  ];
  for (const artifact of artifacts) {
    const verdict = artifact.bytes > budgetBytes ? "over budget" : "within budget";
    lines.push(`| ${artifact.name} | ${(artifact.bytes / MB).toFixed(2)} MB | ${budgetMb} MB | ${verdict} |`);
  }
  return lines.join("\n");
}

function main(argv) {
  const { platform, budgetMb, dir, enforce } = parseArgs(argv);
  let artifacts;
  try {
    artifacts = collectArtifacts(dir, platform);
  } catch (error) {
    console.error(`check-size: 无法读取目录 ${dir}：${error.message}`);
    return 2;
  }
  if (artifacts.length === 0) {
    console.error(`check-size: ${dir} 下没有找到 ${platform} 平台的产物（${PLATFORM_EXTENSIONS[platform].join(" ")}）`);
    return 1;
  }
  const budgetBytes = budgetMb * MB;
  const overBudget = artifacts.filter(artifact => artifact.bytes > budgetBytes);
  const summary = formatSummary(artifacts, budgetMb);
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## 体积门禁（${platform}）\n\n${summary}\n`);
  }
  if (overBudget.length > 0) {
    const names = overBudget.map(artifact => `${artifact.name} (${(artifact.bytes / MB).toFixed(2)} MB)`).join(", ");
    console.error(`check-size: ${overBudget.length} 个产物超出 ${budgetMb}MB 预算：${names}`);
    return enforce ? 1 : 0;
  }
  console.log(`check-size: 全部产物在 ${budgetMb}MB 预算内`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
