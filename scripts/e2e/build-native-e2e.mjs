#!/usr/bin/env node
// 原生 E2E 二进制的唯一构建入口（CI 与本地同源）：
// 1) VITE_WDIO_E2E=1 必须在 Vite 打包时烘进前端（src/main.tsx 据此加载 @wdio/tauri-plugin）；
// 2) 必须叠加 src-tauri/tauri.wdio.conf.json（withGlobalTauri + wdio capability）；
// 3) 开启 Rust `wdio` feature（内嵌 WebDriver）。缺任何一项，wdio 都会报 "core.invoke not available"。
import { spawnSync } from "node:child_process";

process.env.VITE_WDIO_E2E ??= "1";
process.env.VIGILX_BIN ??= "src-tauri/target/debug/vigilx.exe";

// --release：同样的 WDIO 构建，但用 release profile（性能探针用；产物 target/release/vigilx.exe）
const release = process.argv.includes("--release");
if (release) {
  process.env.VIGILX_BIN = "src-tauri/target/release/vigilx.exe";
}

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const result = spawnSync(
  pnpm,
  [
    "tauri",
    "build",
    ...(release ? [] : ["--debug"]),
    "--no-bundle",
    "--features",
    "wdio",
    "--config",
    "src-tauri/tauri.wdio.conf.json",
  ],
  { stdio: "inherit", env: process.env, shell: process.platform === "win32" },
);
process.exit(result.status ?? 1);
