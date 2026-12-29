#!/usr/bin/env node
// 把 dist/ 里的安装包与 .sig 映射为更新器平台清单：[{ platform, file, signature }]。
// 平台判定按文件名后缀；同一平台多文件时优先更新器实际下载的包。
// Tauri v2 更新包格式（tauri-bundler appimage.rs："the updater artifact is the AppImage itself"）：
//   Windows = NSIS setup.exe；macOS = .app.tar.gz（分 aarch64 / x64）；Linux = .AppImage 本体（非 v1 的 .tar.gz）。
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const RULES = [
  { platform: "windows-x86_64", test: /_x64-setup\.exe$/ },
  { platform: "darwin-aarch64", test: /_aarch64\.app\.tar\.gz$/ },
  { platform: "darwin-x86_64", test: /_x64\.app\.tar\.gz$/ },
  { platform: "linux-x86_64", test: /_amd64\.AppImage$/ },
];

export function mapArtifacts(files, readSignature) {
  const artifacts = [];
  for (const rule of RULES) {
    const file = files.find((name) => rule.test.test(name));
    if (!file) continue;
    const signatureFile = `${file}.sig`;
    if (!files.includes(signatureFile)) {
      throw new Error(`${file} 缺少签名文件 ${signatureFile}（未签名更新包禁止发布）`);
    }
    // file 必须是扁平资产名：gh release upload 后 GitHub 上的资产名不含目录，
    // 带 `nsis/` 前缀的更新器 URL 是 404（读签名仍用完整相对路径）。
    artifacts.push({ platform: rule.platform, file: basename(file), signature: readSignature(signatureFile).trim() });
  }
  return artifacts;
}

function main() {
  const args = process.argv.slice(2);
  const dir = args[args.indexOf("--dir") + 1];
  const out = args[args.indexOf("--out") + 1];
  if (!args.includes("--dir") || !args.includes("--out")) {
    console.error("用法：release-artifacts.mjs --dir <dist> --out artifacts.json");
    return 2;
  }
  // download-artifact merge-multiple 后文件在子目录（nsis/, appimage/, macos/ 等），需递归列出
  const files = readdirSync(dir, { recursive: true })
    .map((entry) => entry.replaceAll("\\", "/"))
    .filter((entry) => !entry.endsWith("/"));
  // mapArtifacts 的后缀正则匹配路径尾部（如 `/_x64-setup\.exe$/`），与递归路径兼容
  const artifacts = mapArtifacts(files, (name) => readFileSync(join(dir, name), "utf8"));
  if (artifacts.length === 0) {
    console.error(`release-artifacts: ${dir} 下没有更新器产物`);
    return 1;
  }
  writeFileSync(out, JSON.stringify(artifacts, null, 2) + "\n");
  console.log(`release-artifacts: ${artifacts.map((a) => a.platform).join(", ")}`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
