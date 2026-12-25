#!/usr/bin/env node
// 组装 Release Notes：亮点（可选）+ Install 区（按实际上传 asset）+ GitHub generate-notes 段（可选）。
// 每 asset 的 sha256 由 GitHub 页面自动展示；完整校验以 SHA256SUMS.txt 为准。
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const PLATFORM_LABELS = [
  { test: /x64-setup\.exe$/i, label: "Windows x64（安装器）" },
  { test: /\.msi$/i, label: "Windows x64（MSI）" },
  { test: /_amd64\.deb$/i, label: "Linux（deb）" },
  { test: /_amd64\.AppImage$/i, label: "Linux（AppImage）" },
  { test: /aarch64\.dmg$/i, label: "macOS Apple Silicon" },
  { test: /x64\.dmg$/i, label: "macOS Intel" },
];
const SKIP = /\.(sig|json)$/i;

export function buildInstallSection(assets, { repo, tag }) {
  const entries = assets
    .filter((asset) => !SKIP.test(asset) && asset !== "SHA256SUMS.txt")
    .map((asset) => {
      const platform = PLATFORM_LABELS.find(({ test }) => test.test(asset));
      return platform ? { asset, label: platform.label } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.label.localeCompare(b.label, "zh-Hans-CN"));
  if (entries.length === 0) {
    return "## 安装 Install\n\n（无已知平台产物）";
  }
  const lines = entries.map(({ asset, label }) => `- ${label}: [${asset}](https://github.com/${repo}/releases/download/${tag}/${asset})`);
  return ["## 安装 Install", ...lines].join("\n");
}

export function buildNotes({ version, tag, repo, assets, highlights = "", generatedNotes = "" }) {
  const sections = [`# VigilX ${tag}`];
  const trimmedHighlights = highlights.trim();
  if (trimmedHighlights) sections.push(trimmedHighlights);
  sections.push(buildInstallSection(assets, { repo, tag }));
  const generated = generatedNotes.trim();
  if (generated) sections.push(generated);
  sections.push(`---\n更新通道：Stable 读取 \`channels/stable.json\`，Edge 读取 \`channels/daily.json\`；完整校验以 \`SHA256SUMS.txt\` 为准。版本 ${version}。`);
  return sections.join("\n\n");
}

function main() {
  const args = process.argv.slice(2);
  const value = (name) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const version = value("--version");
  const tag = value("--tag");
  const repo = value("--repo");
  const assetsFile = value("--assets");
  const outFile = value("--out");
  if (!version || !tag || !repo || !assetsFile || !outFile) {
    console.error("用法：release-notes.mjs --version V --tag vX --repo owner/name --assets assets.json [--highlights f.md] [--generated f.md] --out notes.md");
    return 2;
  }
  const highlights = args.includes("--highlights") ? readFileSync(value("--highlights"), "utf8") : "";
  const generatedNotes = args.includes("--generated") ? readFileSync(value("--generated"), "utf8") : "";
  const assets = JSON.parse(readFileSync(assetsFile, "utf8"));
  const notes = buildNotes({ version, tag, repo, assets, highlights, generatedNotes });
  writeFileSync(outFile, notes + "\n");
  console.log(`release-notes: 写入 ${outFile}（${notes.split("\n").length} 行）`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
