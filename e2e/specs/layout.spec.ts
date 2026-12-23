import { browser } from "@wdio/globals";
import { $ } from "@wdio/globals";
import assert from "node:assert/strict";

describe("app shell layout", () => {
  it("does not create page-level scrollbars at small and maximized sizes", async () => {
    await browser.url("/");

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

    await $('[data-testid="host-address"]').setValue("127.0.0.1");
    await $('[data-testid="host-port"]').setValue("2222");
    await $('[data-testid="host-user"]').setValue("vigilx");
    await $('[data-testid="host-secret"]').setValue("dev-only-placeholder");
    await $('button[type="submit"]').click();
    await browser.waitUntil(
      async () => (await $('[data-testid="terminal-status"]').getAttribute("data-status")) === "connected",
    );

    for (const [width, height] of [
      [800, 600],
      [1920, 1080],
    ] as const) {
      await browser.setWindowSize(width, height);
      const overflow = await browser.execute(() => {
        const scrolling = document.scrollingElement as HTMLElement | null;
        return {
          horizontal: scrolling ? scrolling.scrollWidth > scrolling.clientWidth : false,
          vertical: scrolling ? scrolling.scrollHeight > scrolling.clientHeight : false,
        };
      });
      assert.equal(overflow.horizontal, false, `horizontal overflow at ${width}x${height}`);
      assert.equal(overflow.vertical, false, `vertical overflow at ${width}x${height}`);
    }
  });
});
