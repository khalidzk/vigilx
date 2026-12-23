#!/usr/bin/env node
// 性能探针统一入口：固定使用 release + WDIO 的二进制（`pnpm perf:build` 产出），
// 避免 `pnpm tauri dev` / 普通 `e2e:native` 把 target/debug 覆盖成不带 WDIO 的构建后量错对象。
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const spec = process.argv[2];
if (!spec) {
  console.error("用法：node scripts/perf/run-native-probe.mjs <e2e/specs/perf 下的 spec 文件名>");
  process.exit(2);
}
const bin = "src-tauri/target/release/vigilx.exe";
if (!existsSync(bin)) {
  console.error(`缺少 ${bin}：先运行 pnpm perf:build`);
  process.exit(1);
}
const wdio = process.platform === "win32" ? "wdio.cmd" : "wdio";
const result = spawnSync(
  wdio,
  ["run", "./e2e/wdio.native.conf.ts", "--spec", `./e2e/specs/perf/${spec}`],
  { stdio: "inherit", env: { ...process.env, VIGILX_BIN: bin }, shell: process.platform === "win32" },
);
process.exit(result.status ?? 1);
