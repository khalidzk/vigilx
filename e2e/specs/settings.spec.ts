import { browser, $ } from "@wdio/globals";
import type {} from "@wdio/tauri-service";
describe("settings dialog browser path", () => {
  it("opens from the rail and applies language, theme and scale immediately", async () => {
    await browser.url("/");
    await browser.refresh();
    await browser.waitUntil(async () => Boolean(await $('[data-testid="host-item-h1"]')));

    const dataDir = await browser.tauri.mock("data_dir");
    await dataDir.mockResolvedValue("C:\\data\\vigilx-demo");

    await $('[data-testid="rail-settings"]').click();
    await browser.waitUntil(async () => Boolean(await $('[data-ui="settings-dialog"]')));
    await browser.waitUntil(
      async () => (await $('[data-testid="settings-data-dir"]').getText()) === "C:\\data\\vigilx-demo",
    );

    // 语言切换立即生效：图标栏设置按钮的 tooltip 变为英文
    await $('[data-testid="settings-locale-en-US"]').click();
    await browser.waitUntil(
      async () => (await $('[data-testid="rail-settings"]').getAttribute("title")) === "Settings",
    );

    // 切到外观分组（默认激活的是通用）
    await $('[data-testid="settings-nav-core.appearance"]').click();
    await browser.waitUntil(async () => Boolean(await $('[data-testid="settings-theme-dark"]')));

    // 主题立即落到 <html data-theme>
    await $('[data-testid="settings-theme-dark"]').click();
    await browser.waitUntil(
      async () => (await browser.execute(() => document.documentElement.dataset.theme)) === "dark",
    );

    // 字号缩放落到 <html style zoom>（触发 resize 供终端重排）
    await browser.execute(() => {
      const slider = document.querySelector<HTMLInputElement>('[data-testid="settings-font-scale"]');
      if (!slider) throw new Error("font scale slider missing");
      slider.value = "1.2";
      slider.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await browser.waitUntil(
      async () => (await browser.execute(() => document.documentElement.style.zoom)) === "1.2",
    );

    // 保存反馈徽标出现（无 rejected 键）
    await browser.waitUntil(async () => Boolean(await $('[data-testid="settings-saved"]')));
  });
});
