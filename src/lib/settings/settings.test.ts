import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, parseSettings } from "./schema";
import { createSettingsService } from "./service";
import { MemoryStorage } from "./storage";

describe("settings", () => {
  it("falls back per key and reports rejected keys", () => {
    const { settings, rejected } = parseSettings({
      locale: "fr-FR",
      theme: { mode: "neon", terminalTheme: "solarized" },
      appearance: { fontScale: 9 },
      sidePanel: { width: 100 },
    });
    expect(rejected).toEqual(["locale", "theme.mode", "appearance.fontScale", "sidePanel.width"]);
    expect(settings.locale).toBe("auto");
    expect(settings.theme.mode).toBe("auto");
    expect(settings.theme.terminalTheme).toBe("solarized");
    expect(settings.appearance.fontScale).toBe(1);
    expect(settings.sidePanel.width).toBe(DEFAULT_SETTINGS.sidePanel.width);
  });

  it("persists updates and round-trips through storage", async () => {
    const storage = new MemoryStorage();
    const service = createSettingsService(storage);
    expect(await service.update({ locale: "en-US", theme: { mode: "light", terminalTheme: "x" } })).toEqual([]);
    expect(service.settings().theme.mode).toBe("light");
    const second = createSettingsService(storage);
    await second.load();
    expect(second.settings().locale).toBe("en-US");
    expect(second.settings().theme.terminalTheme).toBe("x");
  });
});
