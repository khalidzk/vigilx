import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "./schema";
import { SqliteSettingsStorage } from "./storage";

describe("SqliteSettingsStorage", () => {
  it("degrades load failures to null so a broken store cannot lock the app", async () => {
    const storage = new SqliteSettingsStorage(async () => {
      throw new Error("db down");
    });
    expect(await storage.load()).toBeNull();
  });

  it("save propagates failures to the caller", async () => {
    const storage = new SqliteSettingsStorage(async () => {
      throw new Error("db down");
    });
    await expect(storage.save(DEFAULT_SETTINGS)).rejects.toThrow("db down");
  });

  it("round-trips through the injected database", async () => {
    let stored: unknown = null;
    const storage = new SqliteSettingsStorage(async () => ({
      load: async () => stored,
      save: async (settings: unknown) => {
        stored = settings;
      },
    }));
    await storage.save({ ...DEFAULT_SETTINGS, locale: "en-US", appearance: { fontScale: 1.15 } });
    expect(await storage.load()).toEqual({ ...DEFAULT_SETTINGS, locale: "en-US", appearance: { fontScale: 1.15 } });
  });
});
