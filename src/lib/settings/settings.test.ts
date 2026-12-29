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

  it("accepts an explicitly provided default terminal theme", () => {
    const { settings, rejected } = parseSettings({
      theme: { mode: "light", terminalTheme: DEFAULT_SETTINGS.theme.terminalTheme },
    });
    expect(rejected).toEqual([]);
    expect(settings.theme.terminalTheme).toBe(DEFAULT_SETTINGS.theme.terminalTheme);
  });

  it("rejects empty and non-string terminal themes", () => {
    for (const bad of ["", 42]) {
      const { rejected } = parseSettings({ theme: { mode: "light", terminalTheme: bad } });
      expect(rejected).toContain("theme.terminalTheme");
    }
  });

  it("rejects shortcuts that collide with terminal or system reserved chords", () => {
    const { settings, rejected } = parseSettings({
      shortcuts: { toggleFiles: "Ctrl+C", toggleTransfers: "Alt+Tab", openSettings: "nope" },
    });
    expect(rejected).toEqual(
      expect.arrayContaining(["shortcuts.toggleFiles", "shortcuts.toggleTransfers", "shortcuts.openSettings"]),
    );
    expect(settings.shortcuts.toggleFiles).toBe(DEFAULT_SETTINGS.shortcuts.toggleFiles);
    expect(settings.shortcuts.openSettings).toBe(DEFAULT_SETTINGS.shortcuts.openSettings);
  });

  it("rolls back the runtime signal when persistence fails", async () => {
    const service = createSettingsService({
      load: async () => null,
      save: async () => {
        throw new Error("disk full");
      },
    });
    await service.load();
    await expect(service.update({ locale: "en-US" })).rejects.toThrow("disk full");
    expect(service.settings().locale).toBe("auto");
  });

  it("persists reconnect and workbench visibility settings with bounded values", async () => {
    const storage = new MemoryStorage();
    const service = createSettingsService(storage);
    await service.update({
      connection: { autoReconnect: false, reconnectDelayMs: 5000, maxReconnectAttempts: 2 },
      workbench: { hostPanelHidden: true, monitorPanelHidden: true },
    });
    const restored = createSettingsService(storage);
    await restored.load();
    expect(restored.settings().connection).toEqual({ autoReconnect: false, reconnectDelayMs: 5000, maxReconnectAttempts: 2 });
    expect(restored.settings().workbench).toEqual({ hostPanelHidden: true, monitorPanelHidden: true });
    const parsed = parseSettings({ connection: { reconnectDelayMs: 1, maxReconnectAttempts: 99 }, workbench: { hostPanelHidden: "yes" } });
    expect(parsed.rejected).toEqual(["connection.reconnectDelayMs", "connection.maxReconnectAttempts", "workbench.hostPanelHidden"]);
  });

  it("defaults AI context injection to closed and rejects non-boolean toggles", () => {
    expect(DEFAULT_SETTINGS.ai.context).toEqual({ screen: false, snapshot: false });
    const enabled = parseSettings({ ai: { context: { screen: true, snapshot: true } } });
    expect(enabled.settings.ai.context).toEqual({ screen: true, snapshot: true });
    expect(enabled.rejected).toEqual([]);
    const bad = parseSettings({ ai: { context: { screen: "yes", snapshot: 1 } } });
    expect(bad.settings.ai.context).toEqual({ screen: false, snapshot: false });
    expect(bad.rejected).toEqual(["ai.context.screen", "ai.context.snapshot"]);
  });

  it("validates AI approval settings and normalizes the read-only allowlist", () => {
    expect(DEFAULT_SETTINGS.ai.approval).toEqual({ readOnlyAllowlist: [], maxConcurrent: 5 });
    const normalized = parseSettings({
      ai: {
        approval: {
          readOnlyAllowlist: ["  nginx -t ", "nginx -t", "Systemctl status ssh"],
          maxConcurrent: 16,
        },
      },
    });
    expect(normalized.settings.ai.approval).toEqual({
      readOnlyAllowlist: ["nginx -t", "Systemctl status ssh"],
      maxConcurrent: 16,
    });
    expect(normalized.rejected).toEqual([]);

    const deduped = parseSettings({ ai: { approval: { readOnlyAllowlist: ["nginx -t", " nginx -t "] } } });
    expect(deduped.settings.ai.approval.readOnlyAllowlist).toEqual(["nginx -t"]);
    expect(deduped.rejected).toEqual([]);

    const bad = parseSettings({
      ai: {
        approval: {
          readOnlyAllowlist: "cat",
          maxConcurrent: 17,
        },
      },
    });
    expect(bad.settings.ai.approval).toEqual({ readOnlyAllowlist: [], maxConcurrent: 5 });
    expect(bad.rejected).toEqual(["ai.approval.maxConcurrent", "ai.approval.readOnlyAllowlist"]);

    const bounded = parseSettings({
      ai: { approval: { readOnlyAllowlist: Array.from({ length: 33 }, (_, index) => `cmd-${index}`), maxConcurrent: 0 } },
    });
    expect(bounded.settings.ai.approval.readOnlyAllowlist).toHaveLength(32);
    expect(bounded.settings.ai.approval.maxConcurrent).toBe(5);
    expect(bounded.rejected).toEqual(["ai.approval.maxConcurrent", "ai.approval.readOnlyAllowlist"]);
  });

  it("defaults redaction rules to all-on and validates per-category toggles", () => {
    expect(DEFAULT_SETTINGS.ai.redaction).toEqual({
      credentials: true,
      connectionStrings: true,
      privateKeys: true,
      internalHosts: true,
    });
    const partial = parseSettings({ ai: { redaction: { internalHosts: false } } });
    expect(partial.settings.ai.redaction).toEqual({
      credentials: true,
      connectionStrings: true,
      privateKeys: true,
      internalHosts: false,
    });
    expect(partial.rejected).toEqual([]);

    const bad = parseSettings({ ai: { redaction: { credentials: "no", privateKeys: 0 } } });
    expect(bad.settings.ai.redaction.credentials).toBe(true);
    expect(bad.settings.ai.redaction.privateKeys).toBe(true);
    expect(bad.rejected).toEqual(["ai.redaction.credentials", "ai.redaction.privateKeys"]);
  });
});
