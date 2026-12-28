import { browser, $ } from "@wdio/globals";
import type {} from "@wdio/tauri-service";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

// 空闲内存（PRD-M0-006）：真实二进制 + 真实 SSH（仅回环 Docker 靶机 `pnpm ssh-dev:up`）建立 1 个终端会话，
// 空闲 30s 后由 scripts/perf/mem-probe.ps1 采样进程树工作集（应用 + WebView2）。
// M0 没有监控生产者，"1 个监控会话"部分待 M1 采集器落地后补测（见 docs/benchmarks.md）。
describe("memory probe (1 terminal session over real SSH)", () => {
  it("connects to the loopback dev sshd and samples the idle working set", async () => {
    await $('[data-testid="host-address"]').setValue("127.0.0.1");
    await $('[data-testid="host-port"]').setValue("2222");
    await $('[data-testid="host-user"]').setValue("vigilx");
    await $('[data-testid="host-secret"]').setValue("dev-only-placeholder");
    await $('button[type="submit"]').click();
    await browser.waitUntil(
      async () => (await $('[data-testid="terminal-status"]').getAttribute("data-status")) === "connected",
      { timeout: 30000 },
    );
    await browser.waitUntil(
      async () =>
        (await $('[data-testid="terminal-container"] .xterm-accessibility-tree').getText()).trim()
          .length > 0,
      { timeout: 30000 },
    );

    const out = path.resolve(".tmp/perf/memory-session.json");
    const probe = path.resolve("scripts/perf/mem-probe.ps1");
    execSync(
      `pwsh -NoProfile -ExecutionPolicy Bypass -File "${probe}" -ProcessName vigilx -IdleSeconds 30 -Samples 5 -Out "${out}"`,
      { stdio: "inherit" },
    );
    const result = JSON.parse(readFileSync(out, "utf8"));
    console.log("[perf:memory]", JSON.stringify(result.memoryMb));
    assert.equal(result.pass, true, `工作集中位数 ${result.memoryMb.median} MB 超过预算 ${result.memoryMb.limit} MB`);
  });
});
