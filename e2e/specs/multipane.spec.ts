import { browser, $ } from "@wdio/globals";
import type {} from "@wdio/tauri-service";

async function exists(selector: string): Promise<boolean> {
  return $(selector).isExisting();
}

describe("multipane terminal", () => {
  beforeEach(async () => {
    await browser.setWindowRect(0, 0, 1440, 900);
  });

  it("splits, broadcasts to checked targets, searches and closes a pane", async () => {
    await browser.url("/");
    await browser.refresh();
    await browser.waitUntil(() => exists('[data-testid="host-item-h1"]'));

    // 先连接保存的主机（mock IPC），让终端会话真实建立，搜索面板才存在
    const credential = await browser.tauri.mock("credential_get");
    await credential.mockResolvedValue("dev-only-placeholder");
    const connect = await browser.tauri.mock("connect_ssh");
    await connect.mockResolvedValue({ host: "127.0.0.1", port: 2222, sessionId: "s-e2e", user: "vigilx" });
    const open = await browser.tauri.mock("open_pty");
    await open.mockResolvedValue({ channelId: 1 });
    const write = await browser.tauri.mock("write_pty");
    await write.mockResolvedValue(undefined);
    await $('[data-testid="host-item-h1"]').click();
    await browser.waitUntil(
      async () => (await $('[data-testid="terminal-status"]').getAttribute("data-status")) === "connected",
    );

    await $('[data-testid="split-row"]').click();
    await browser.waitUntil(
      async () => (await browser.execute(() => document.querySelectorAll('[data-testid^="pane-leaf-"]').length)) === 2,
    );

    await $('[data-testid="broadcast-enabled"]').click();
    await browser.waitUntil(() => exists('[data-testid="broadcast-bar"]'));
    const target = await $('[data-testid="broadcast-target-pane-2"]');
    await target.click();

    // 关闭广播：立即停止同步
    await $('[data-testid="broadcast-enabled"]').click();
    await browser.waitUntil(async () => !(await $('[data-testid="broadcast-bar"]').isExisting()));

    // 搜索面板通过 Ctrl+F 打开
    await browser.execute(() => {
      document.querySelector('[data-testid="pane-leaf-pane-1"] .xterm-helper-textarea')?.dispatchEvent(new FocusEvent("focus"));
    });
    await browser.execute(() => {
      const textarea = document.querySelector('[data-testid="pane-leaf-pane-1"] .xterm-helper-textarea');
      textarea?.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await browser.waitUntil(
      async () => (await $('[data-testid="pane-leaf-pane-1"] [data-testid="terminal-search-input"]').isDisplayed()) === true,
    );
    await browser.keys(["Escape"]);

    // 关闭确认后回到单窗格
    await $('[data-testid="pane-close-pane-2"]').click();
    await browser.waitUntil(() => exists('[data-testid="close-confirm"]'));
    await $('[data-testid="close-confirm-yes"]').click();
    await browser.waitUntil(
      async () => (await browser.execute(() => document.querySelectorAll('[data-testid^="pane-leaf-"]').length)) === 1,
    );
  });
});
