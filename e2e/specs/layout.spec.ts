import { browser, $ } from "@wdio/globals";
import assert from "node:assert/strict";

describe("app shell layout", () => {
  it("does not create page-level scrollbars at small and maximized sizes", async () => {
    await browser.url("/");
    await browser.waitUntil(async () => Boolean(await $(".app-shell")));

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
