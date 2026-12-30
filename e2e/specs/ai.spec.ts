import { browser, $ } from "@wdio/globals";
import assert from "node:assert/strict";

describe("ai assistant panel", () => {
  it("opens from the rail with mocked tool registry and keeps the page free of overflow", async () => {
    const specs = await browser.tauri.mock("ai_tool_specs");
    await specs.mockResolvedValue([
      { name: "host.facts.get", description: "", risk: "readOnly", parameters: {} },
      { name: "shell.exec", description: "", risk: "approval", parameters: {} },
    ]);
    await browser.url("/");
    const rail = await $("[data-testid='rail-ai']");
    await rail.waitForDisplayed();
    await rail.click();
    const input = await $("[data-testid='ai-input']");
    await input.waitForDisplayed();
    assert.equal(await input.isDisplayed(), true);
    assert.notEqual(await $("[data-testid='ai-send']").getAttribute("disabled"), null);
    const overflow = await browser.execute(() => {
      const root = document.scrollingElement as HTMLElement | null;
      return root ? root.scrollWidth > root.clientWidth || root.scrollHeight > root.clientHeight : true;
    });
    assert.equal(overflow, false);
  });
});
