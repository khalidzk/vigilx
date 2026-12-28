import type { SqlExecutor } from "./hosts-db";

/** 必须与 `src-tauri/src/storage.rs` 的 DATABASE_URL 一致。 */
export const SETTINGS_DATABASE_URL = "sqlite:vigilx.db";

export const SETTINGS_ROW_KEY = "app";

export interface SettingsDatabase {
  /** 返回整包设置 JSON（无行返回 null；JSON 损坏返回 null 交给 schema 逐键回退）。 */
  load(): Promise<unknown>;
  save(settings: unknown): Promise<void>;
}

export function createSettingsDatabase(executor: SqlExecutor): SettingsDatabase {
  return {
    async load(): Promise<unknown> {
      const rows = await executor.select<{ value: string }>(
        "SELECT value FROM settings WHERE key = ?",
        [SETTINGS_ROW_KEY],
      );
      const raw = rows[0]?.value;
      if (typeof raw !== "string") return null;
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        return null;
      }
    },
    async save(settings: unknown): Promise<void> {
      await executor.execute(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [SETTINGS_ROW_KEY, JSON.stringify(settings)],
      );
    },
  };
}

export type SettingsDatabaseHandle = ReturnType<typeof createSettingsDatabase>;

let executorPromise: Promise<SqlExecutor> | null = null;

/** 生产入口：动态加载 tauri-plugin-sql（懒加载，浏览器 E2E / 测试中可 mock）。 */
export async function settingsDatabase(): Promise<SettingsDatabaseHandle> {
  executorPromise ??= (async () => {
    const { default: Database } = await import("@tauri-apps/plugin-sql");
    return (await Database.load(SETTINGS_DATABASE_URL)) as unknown as SqlExecutor;
  })().catch((error: unknown) => {
    executorPromise = null;
    throw error;
  });
  return createSettingsDatabase(await executorPromise);
}
