import { describe, expect, it } from "vitest";
import { flush } from "solid-js";
import { slots, registerCommandPaletteCommand, registerSidePanelTab, registerStatusBarItem } from "./slots";

describe("slots", () => {
  it("registers, rejects duplicate ids and unregisters", () => {
    const component = () => null;
    const unregister = registerStatusBarItem({ id: "test.clock", component });
    flush();
    expect(slots().statusBar.some((item) => item.id === "test.clock")).toBe(true);
    expect(() => registerStatusBarItem({ id: "test.clock", component })).toThrow(/重复/);
    unregister();
    flush();
    expect(slots().statusBar.some((item) => item.id === "test.clock")).toBe(false);
  });

  it("keeps slots independent", () => {
    const unregisterTab = registerSidePanelTab({ id: "test.tab", titleKey: "shell.monitor.title", component: () => null, order: 10 });
    const unregisterCommand = registerCommandPaletteCommand({ id: "test.cmd", titleKey: "settings.title", run: () => undefined });
    flush();
    expect(slots().sidePanel.some((item) => item.id === "test.tab")).toBe(true);
    expect(slots().commandPalette.some((item) => item.id === "test.cmd")).toBe(true);
    unregisterTab();
    unregisterCommand();
  });
});
