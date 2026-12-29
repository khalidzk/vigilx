import { describe, expect, it, vi } from "vitest";
import { createSettingsDatabase, SETTINGS_ROW_KEY } from "./settings-db";
import type { SqlExecutor } from "./hosts-db";

function fakeExecutor() {
  const rows: { value: string }[] = [];
  const execute = vi.fn(async () => ({ rowsAffected: 1 }));
  const executor: SqlExecutor = {
    select: async <T,>() => rows as T[],
    execute,
  };
  return { executor, execute, rows };
}

describe("settings-db", () => {
  it("save writes the app row as JSON", async () => {
    const fake = fakeExecutor();
    const db = createSettingsDatabase(fake.executor);
    await db.save({ locale: "en-US" });
    expect(fake.execute).toHaveBeenCalledWith(
      expect.stringContaining("ON CONFLICT(key) DO UPDATE"),
      [SETTINGS_ROW_KEY, JSON.stringify({ locale: "en-US" })],
    );
  });

  it("load parses the stored row and returns null when empty", async () => {
    const fake = fakeExecutor();
    const db = createSettingsDatabase(fake.executor);
    expect(await db.load()).toBeNull();
    fake.rows.push({ value: JSON.stringify({ locale: "zh-CN" }) });
    expect(await db.load()).toEqual({ locale: "zh-CN" });
  });

  it("load returns null when the stored JSON is corrupt", async () => {
    const fake = fakeExecutor();
    fake.rows.push({ value: "{broken" });
    const db = createSettingsDatabase(fake.executor);
    expect(await db.load()).toBeNull();
  });
});
