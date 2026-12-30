import { browser, $, $$ } from "@wdio/globals";
import type {} from "@wdio/tauri-service";
import assert from "node:assert/strict";

/** WDIO 的 `$()` 对不存在的选择器也返回对象，必须用 isExisting 判断存在性。 */
async function exists(selector: string): Promise<boolean> {
  return $(selector).isExisting();
}

async function openSettings(shortcut = false) {
  await browser.url("/");
  await browser.refresh();
  await browser.waitUntil(() => exists('[data-testid="host-item-h1"]'));
  if (shortcut) {
    await browser.keys(["Control", ","]);
  } else {
    await $('[data-testid="rail-settings"]').click();
  }
  await browser.waitUntil(() => exists('[data-ui="settings-dialog"]'));
}

describe("settings dialog browser path", () => {
  it("opens from the rail and applies language, theme and scale immediately", async () => {
    await browser.url("/");
    await browser.refresh();
    await browser.waitUntil(() => exists('[data-testid="host-item-h1"]'));
    // 通用分组挂载时就会拉取数据目录，mock 必须先于打开设置
    const dataDir = await browser.tauri.mock("data_dir");
    await dataDir.mockResolvedValue("C:\\data\\vigilx-demo");
    await $('[data-testid="rail-settings"]').click();
    await browser.waitUntil(() => exists('[data-ui="settings-dialog"]'));
    await $('[data-testid="settings-nav-core.general"]').click();
    await browser.waitUntil(
      async () => (await $('[data-testid="settings-data-dir"]').getText()) === "C:\\data\\vigilx-demo",
    );

    // 语言切换立即生效：图标栏设置按钮的 tooltip 变为英文
    await $('[data-testid="settings-locale-en-US"]').click();
    await browser.waitUntil(
      async () => (await $('[data-testid="rail-settings"]').getAttribute("title")) === "Settings",
    );

    await $('[data-testid="settings-nav-core.appearance"]').click();
    await browser.waitUntil(() => exists('[data-testid="settings-theme-dark"]'));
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
    await browser.waitUntil(() => exists('[data-testid="settings-saved"]'));
  });

  it("opens from the global chord, records a shortcut and flags a conflicting chord", async () => {
    await openSettings(true);
    await $('[data-testid="settings-nav-core.shortcuts"]').click();
    await browser.waitUntil(() => exists('[data-testid="shortcut-value-toggleFiles"]'));

    // 录制：把「切换文件面板」改成 Ctrl+Shift+K
    await $('[data-testid="shortcut-record-toggleFiles"]').click();
    await browser.waitUntil(() => exists('[data-testid="shortcut-recording-toggleFiles"]'));
    await browser.keys(["Control", "Shift", "k"]);
    await browser.waitUntil(
      async () => (await $('[data-testid="shortcut-value-toggleFiles"]').getText()) === "Ctrl+Shift+K",
    );

    // 录制期间全局分发暂停：同一组合键不会触发「切换文件」把视图切走
    await browser.waitUntil(() => exists('[data-ui="settings-dialog"]'));

    // 冲突：给「切换传输中心」录同一组合键 → 报冲突、退出录制、绑定不变
    await $('[data-testid="shortcut-record-toggleTransfers"]').click();
    await browser.waitUntil(() => exists('[data-testid="shortcut-recording-toggleTransfers"]'));
    await browser.keys(["Control", "Shift", "k"]);
    await browser.waitUntil(() => exists('[data-testid="shortcut-error"]'));
    await browser.waitUntil(
      async () => (await $('[data-testid="shortcut-value-toggleTransfers"]').getText()) === "Ctrl+Shift+T",
    );

    // 终端关键键不可占用：录 Ctrl+C 直接拒绝并退出录制
    await $('[data-testid="shortcut-record-toggleFiles"]').click();
    await browser.waitUntil(() => exists('[data-testid="shortcut-recording-toggleFiles"]'));
    await browser.keys(["Control", "c"]);
    await browser.waitUntil(
      async () => (await $('[data-testid="shortcut-error"]').getAttribute("data-error-kind")) === "reserved-terminal",
    );
    await browser.waitUntil(
      async () => (await $('[data-testid="shortcut-value-toggleFiles"]').getText()) === "Ctrl+Shift+K",
    );
  });

  it("persists connection and workbench settings", async () => {
    await openSettings();
    await $('[data-testid="settings-nav-core.connection"]').click();
    await browser.waitUntil(() => exists('[data-testid="settings-auto-reconnect"]'));
    await $('[data-testid="settings-auto-reconnect"]').click();
    await browser.waitUntil(async () => !(await $('[data-testid="settings-auto-reconnect"]').isSelected()));
    await $('[data-testid="settings-nav-core.workbench"]').click();
    await browser.waitUntil(() => exists('[data-testid="settings-host-panel"]'));
    await $('[data-testid="settings-host-panel"]').click();
    await browser.waitUntil(() => exists(".app-shell.host-panel-hidden"));
  });

  it("adds an AI provider with BYOK: test connection, save, masked key", async () => {
    await openSettings();
    await $('[data-testid="settings-nav-core.ai"]').click();
    await browser.waitUntil(() => exists('[data-testid="ai-add"]'));

    const test = await browser.tauri.mock("ai_test_connection");
    await test.mockResolvedValue(["gpt-4o", "gpt-4o-mini"]);
    const credentialSet = await browser.tauri.mock("credential_set");
    await credentialSet.mockResolvedValue(undefined);

    await $('[data-testid="ai-add"]').click();
    await browser.waitUntil(() => exists('[data-testid="ai-name"]'));
    await $('[data-testid="ai-name"]').setValue("e2e-provider");
    await $('[data-testid="ai-base-url"]').setValue("https://api.example.com/v1");
    await $('[data-testid="ai-model"]').setValue("gpt-4o");
    await $('[data-testid="ai-api-key"]').setValue("dev-only-placeholder");
    await $('[data-testid="ai-test"]').click();
    await browser.waitUntil(
      async () => (await $('[data-testid="ai-test-result"]').getAttribute("data-ok")) === "true",
    );
    await test.update();
    assert.equal(test.mock.calls.length, 1);

    await $('[data-testid="ai-save"]').click();
    await credentialSet.update();
    assert.equal(credentialSet.mock.calls.length, 1);
    // 密钥进 keyring（ai: 前缀），列表只显示掩码。
    const [setArgs] = credentialSet.mock.calls[0] as [{ key: string }];
    assert.ok(setArgs.key.startsWith("ai:"));
    await browser.waitUntil(async () => (await $$('[data-testid^="ai-provider-key-"]')).length === 1);
    const masked = await $('[data-testid^="ai-provider-key-"]').getText();
    assert.equal(masked, "••••");
  });

  it("toggles the diagnostics log through ipc", async () => {
    await browser.url("/");
    await browser.refresh();
    await browser.waitUntil(() => exists('[data-testid="host-item-h1"]'));
    const logPath = "C:\\data\\vigilx-demo\\diagnostics\\vigilx.log";
    const status = await browser.tauri.mock("diagnostics_status");
    await status.mockResolvedValue({ enabled: false, path: logPath, sizeBytes: 0, rotated: false });
    const setEnabled = await browser.tauri.mock("diagnostics_set_enabled");
    await setEnabled.mockResolvedValue({ enabled: true, path: logPath, sizeBytes: 0, rotated: false });

    await $('[data-testid="rail-settings"]').click();
    await browser.waitUntil(() => exists('[data-ui="settings-dialog"]'));
    await $('[data-testid="settings-nav-core.diagnostics"]').click();
    await browser.waitUntil(async () => (await $('[data-testid="diagnostics-path"]').getText()) === logPath);

    await $('[data-testid="diagnostics-enabled"]').click();
    await browser.waitUntil(async () => (await $('[data-testid="diagnostics-enabled"]').isSelected()) === true);
    await setEnabled.update();
    // 断言确实把 true 推给了后端（App 设置 effect 同步 + 本次切换各一次，幂等）
    assert.ok(
      setEnabled.mock.calls.some(
        (call: unknown[]) =>
          typeof call[0] === "object" && call[0] !== null && (call[0] as { enabled?: unknown }).enabled === true,
      ),
      "diagnostics_set_enabled should receive true",
    );
  });
});
