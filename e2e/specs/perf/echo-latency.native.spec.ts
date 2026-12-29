import { browser, $ } from "@wdio/globals";
import type {} from "@wdio/tauri-service";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

// 本地回显 p95（PRD-M0-003 / 007，前端段）：真实 WebView2 + TerminalPane 暴露的真实 xterm 实例，
// 口径 = terminal.write(一段真实回显) → 写完并渲染一帧（rAF）。IPC 用 mock，不含 SSH/PTY 往返
//（那一段由 `cargo test --test ssh_it pty_echo_round_trip -- --nocapture` 覆盖）。
// 只在 `pnpm perf:echo` 里运行，不进合并门禁（计时测试留足余量：预算 50ms，实测个位数 ms）。
describe("echo latency probe", () => {
  it("measures write-to-frame p95 on the real renderer", async () => {
    const connect = await browser.tauri.mock("connect_ssh");
    await connect.mockResolvedValue({
      host: "127.0.0.1",
      port: 2222,
      sessionId: "s-perf",
      user: "vigilx",
    });
    const open = await browser.tauri.mock("open_pty");
    await open.mockResolvedValue({ channelId: 99 });
    const write = await browser.tauri.mock("write_pty");
    await write.mockResolvedValue(undefined);

    await $('[data-testid="host-secret"]').setValue("dev-only-placeholder");
    await $('button[type="submit"]').click();
    await browser.waitUntil(
      async () => (await $('[data-testid="terminal-status"]').getAttribute("data-status")) === "connected",
    );

    const stats = await browser.execute(async () => {
      type BenchTerminal = { write(data: Uint8Array, callback?: () => void): void };
      const container = document.querySelector('[data-testid="terminal-container"]') as
        | (HTMLElement & { __vigilxTerminal?: BenchTerminal })
        | null;
      const term = container?.__vigilxTerminal;
      if (!term) {
        throw new Error("TerminalPane 未暴露 __vigilxTerminal：需要 pnpm perf:build / e2e:native:build 产出的二进制");
      }
      const line =
        "\u001b[32mvigilx@dev\u001b[0m:\u001b[34m~\u001b[0m$ ls -la --color=always\r\n" +
        "total 128\r\n" +
        "-rw-r--r-- 1 vigilx vigilx  220 Dec 22 10:00 .bash_logout\r\n".repeat(4) +
        "\u001b[32mvigilx@dev\u001b[0m:\u001b[34m~\u001b[0m$ ";
      const chunk = new TextEncoder().encode(line);
      const samples: number[] = [];
      const warmup = 20;
      for (let index = 0; index < warmup + 300; index += 1) {
        const started = performance.now();
        await new Promise<void>((resolve) => {
          term.write(chunk, () => {
            requestAnimationFrame(() => {
              samples.push(performance.now() - started);
              resolve();
            });
          });
        });
      }
      const measured = samples.slice(warmup).sort((left, right) => left - right);
      const pick = (quantile: number) =>
        measured[Math.min(measured.length - 1, Math.floor(measured.length * quantile))];
      return {
        n: measured.length,
        bytesPerWrite: chunk.length,
        p50Ms: Math.round(pick(0.5) * 100) / 100,
        p95Ms: Math.round(pick(0.95) * 100) / 100,
        maxMs: Math.round(measured[measured.length - 1] * 100) / 100,
        renderer: document.querySelector('[data-testid="terminal-renderer"]')?.textContent ?? "",
        userAgent: navigator.userAgent,
      };
    });

    const out = path.resolve(".tmp/perf/echo-latency.json");
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ ...stats, capturedAt: new Date().toISOString() }, null, 2));
    console.log("[perf:echo]", JSON.stringify(stats));
    assert.ok(
      stats.p95Ms <= 50,
      `本地回显 p95 ${stats.p95Ms}ms 超过 50ms 预算（渲染器：${stats.renderer}）`,
    );
  });
});
