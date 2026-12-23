#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const CODEGRAPH_SPEC = "@colbymchenry/codegraph@1.6.7";
const CODEGRAPH_VERSION = "1.6.7";
const APPROXIMATE_WINDOWS_BINARY_SIZE = "264 MiB";
const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

function run(command, args) {
  return spawnSync(command, args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32",
  });
}

function installedVersion() {
  const result = run("codegraph", ["--version"]);
  if (result.status !== 0) {
    return null;
  }
  return result.stdout.trim();
}

function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes("--check");
  const force = args.includes("--force");
  if (args.some((argument) => !["--check", "--force"].includes(argument))) {
    console.error("用法：node scripts/dev/setup-codegraph.mjs [--check] [--force]");
    return 2;
  }

  const npmVersion = run("npm", ["--version"]);
  if (npmVersion.status !== 0) {
    console.error(`setup-codegraph: npm 不可用：${npmVersion.stderr || npmVersion.error?.message}`);
    return 1;
  }

  const currentVersion = installedVersion();
  if (checkOnly) {
    if (currentVersion !== CODEGRAPH_VERSION) {
      console.error(`setup-codegraph: 需要 ${CODEGRAPH_VERSION}，当前 ${currentVersion ?? "未安装"}`);
      return 1;
    }
    console.log(`setup-codegraph check passed (${CODEGRAPH_VERSION})`);
    return 0;
  }

  if (force || currentVersion !== CODEGRAPH_VERSION) {
    console.log(
      `setup-codegraph: 安装 ${CODEGRAPH_SPEC}（Windows 原生二进制约 ${APPROXIMATE_WINDOWS_BINARY_SIZE}，仅全局安装，不进仓库）`,
    );
    const install = run("npm", ["install", "-g", CODEGRAPH_SPEC]);
    if (install.status !== 0) {
      console.error(`setup-codegraph: npm 安装失败：${install.stderr || install.error?.message}`);
      return 1;
    }
  }

  const version = installedVersion();
  if (version !== CODEGRAPH_VERSION) {
    console.error(`setup-codegraph: 安装后仍不是 ${CODEGRAPH_VERSION}（当前 ${version ?? "未安装"}）`);
    return 1;
  }

  if (!existsSync(path.join(repositoryRoot, ".codegraph"))) {
    const init = run("codegraph", ["init", ".", "--yes", "--local-only"]);
    if (init.status !== 0) {
      console.error(`setup-codegraph: 初始化索引失败：${init.stderr || init.error?.message}`);
      return 1;
    }
  } else {
    const sync = run("codegraph", ["sync", "."]);
    if (sync.status !== 0) {
      console.error(`setup-codegraph: 同步索引失败：${sync.stderr || sync.error?.message}`);
      return 1;
    }
  }

  console.log(`setup-codegraph passed (${version})`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
