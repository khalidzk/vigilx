import { browser, $ } from "@wdio/globals";
import type {} from "@wdio/tauri-service";
import assert from "node:assert/strict";

describe("terminal browser path", () => {
  it("connects a saved host from the tree with mocked ipc", async () => {
    await browser.url("/");
    await browser.refresh();
    await browser.waitUntil(async () => Boolean(await $('[data-testid="host-item-h1"]')));

    const credential = await browser.tauri.mock("credential_get");
    await credential.mockResolvedValue("dev-only-placeholder");
    const connect = await browser.tauri.mock("connect_ssh");
    await connect.mockResolvedValue({
      host: "127.0.0.1",
      port: 2222,
      sessionId: "s-e2e",
      user: "vigilx",
    });
    const open = await browser.tauri.mock("open_pty");
    await open.mockResolvedValue({ channelId: 1 });
    const write = await browser.tauri.mock("write_pty");
    await write.mockResolvedValue(undefined);

    await $('[data-testid="host-item-h1"]').click();

    await credential.update();
    assert.equal(credential.mock.calls.length, 1);
    await connect.update();
    assert.equal(connect.mock.calls.length, 1);
    await browser
      .waitUntil(
        // 不依赖 UI 语言：CI runner 多为 en-US，断言状态键而不是文案
        async () => (await $('[data-testid="terminal-status"]').getAttribute("data-status")) === "connected",
        { timeout: 15000, timeoutMsg: "terminal never reached connected" },
      )
      .catch(async (error: unknown) => {
        // 失败时把页面真实状态与浏览器 console 打出来，避免只看到一句超时
        const status = await $('[data-testid="terminal-status"]').getText().catch(() => "?");
        const renderer = await $('[data-testid="terminal-renderer"]').getText().catch(() => "?");
        const logs = await browser.getLogs("browser").catch(() => []);
        console.error(
          `[e2e-diag] status="${status}" renderer="${renderer}" console=${JSON.stringify(logs).slice(0, 3000)}`,
        );
        throw error;
      });

    await browser.tauri.emitEvent("terminal://output", {
      channelId: 1,
      dataBase64: btoa("E2E_READY\r\n"),
      stderr: false,
    });
    await browser.waitUntil(
      async () =>
        (await $('[data-testid="terminal-container"] .xterm-accessibility-tree').getText())
          .includes("E2E_READY"),
    );

    await browser.execute(() => {
      document.querySelector(".xterm-helper-textarea")?.dispatchEvent(new FocusEvent("focus"));
      (document.querySelector(".xterm-helper-textarea") as HTMLTextAreaElement | null)?.focus();
    });
    await browser.keys("E2E_INPUT");
    await write.update();
    assert.equal(
      write.mock.calls
        .map(([call]) => String((call as { data: unknown }).data))
        .join(""),
      "E2E_INPUT",
    );
  });
});
