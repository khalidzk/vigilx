import { browser, $ } from "@wdio/globals";
import type {} from "@wdio/tauri-service";
import assert from "node:assert/strict";

describe("native terminal path", () => {
  it("renders the real window, connects through mocked ipc, and forwards input", async () => {
    const connect = await browser.tauri.mock("connect_ssh");
    await connect.mockResolvedValue({
      host: "127.0.0.1",
      port: 2222,
      sessionId: "s-native",
      user: "vigilx",
    });
    const open = await browser.tauri.mock("open_pty");
    await open.mockResolvedValue({ channelId: 7 });
    const write = await browser.tauri.mock("write_pty");
    await write.mockResolvedValue(undefined);

    await $('[data-testid="host-secret"]').setValue("dev-only-placeholder");
    await $('button[type="submit"]').click();

    await connect.update();
    assert.equal(connect.mock.calls.length, 1);
    await browser.waitUntil(
      // 不依赖 UI 语言（CI runner 多为 en-US）：断言状态键
      async () => (await $('[data-testid="terminal-status"]').getAttribute("data-status")) === "connected",
    );

    await browser.tauri.emitEvent("terminal://output", {
      channelId: 7,
      dataBase64: btoa("NATIVE_READY\r\n"),
      stderr: false,
    });
    await browser.waitUntil(
      async () =>
        (await $('[data-testid="terminal-container"] .xterm-accessibility-tree').getText())
          .includes("NATIVE_READY"),
    );

    await browser.execute((text) => {
      const target = document.querySelector(".xterm-helper-textarea");
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      target?.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData,
        }),
      );
    }, "NATIVE_INPUT");
    await write.update();
    const forwarded = write.mock.calls
      .map(([call]) => String((call as { data: unknown }).data))
      .join("");
    assert.ok(forwarded.endsWith("NATIVE_INPUT"), `unexpected forwarded input: ${forwarded}`);
  });
});
