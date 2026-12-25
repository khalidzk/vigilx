#!/usr/bin/env node
// 生成 Tauri 更新器通道 JSON（daily.json / stable.json，ADR-0003 §2.5）。
// 输入 manifest：[{ platform, file, signature }]；platform ∈ windows|darwin|linux-x86_64/aarch64。
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const PLATFORM_PATTERN = /^(windows|darwin|linux)-(x86_64|aarch64)$/;

export function buildChannelManifest({ version, tag, repo, notes, pubDate, artifacts }) {
  const platforms = {};
  for (const artifact of artifacts) {
    if (!PLATFORM_PATTERN.test(artifact.platform)) {
      throw new Error(`非法 platform：${artifact.platform}`);
    }
    if (!artifact.signature || !artifact.signature.trim()) {
      throw new Error(`${artifact.platform} 缺少签名（未签名更新包禁止发布）`);
    }
    platforms[artifact.platform] = {
      signature: artifact.signature.trim(),
      url: `https://github.com/${repo}/releases/download/${tag}/${artifact.file}`,
    };
  }
  if (Object.keys(platforms).length === 0) throw new Error("artifacts 为空");
  return { version, notes, pub_date: pubDate, platforms };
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
  const notes = value("--notes") ?? `VigilX ${tag}`;
  const pubDate = value("--pub-date") ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const artifactsFile = value("--artifacts");
  const outFile = value("--out");
  if (!version || !tag || !repo || !artifactsFile || !outFile) {
    console.error("用法：release-channels.mjs --version V --tag vX --repo owner/name [--notes N] [--pub-date ISO] --artifacts m.json --out daily.json");
    return 2;
  }
  const artifacts = JSON.parse(readFileSync(artifactsFile, "utf8"));
  const manifest = buildChannelManifest({ version, tag, repo, notes, pubDate, artifacts });
  writeFileSync(outFile, JSON.stringify(manifest, null, 2) + "\n");
  console.log(`release-channels: 写入 ${outFile}（platforms: ${Object.keys(manifest.platforms).join(", ")}）`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
