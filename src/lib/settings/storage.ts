import type { Settings } from "./schema";
import { settingsDatabase } from "../ipc/settings-db";

/** 存储适配器：M0 localStorage，M1 换成 SQLite IPC，调用方不感知。 */
export interface SettingsStorage {
  load(): Promise<unknown>;
  save(settings: Settings): Promise<void>;
}

export class LocalStorageStorage implements SettingsStorage {
  constructor(private readonly key = "vigilx.settings") {}

  async load(): Promise<unknown> {
    const raw = globalThis.localStorage?.getItem(this.key);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  async save(settings: Settings): Promise<void> {
    globalThis.localStorage?.setItem(this.key, JSON.stringify(settings));
  }
}

export class MemoryStorage implements SettingsStorage {
  constructor(private value: unknown = null) {}

  async load(): Promise<unknown> {
    return this.value;
  }

  async save(settings: Settings): Promise<void> {
    this.value = settings;
  }
}

/** 生产存储：SQLite `settings` 表（migration v2）；load 失败降级 null（默认值），save 抛错由 UI 反馈。 */
export class SqliteSettingsStorage implements SettingsStorage {
  constructor(private readonly database: () => Promise<{ load(): Promise<unknown>; save(settings: unknown): Promise<void> }> = settingsDatabase) {}

  async load(): Promise<unknown> {
    try {
      const database = await this.database();
      return await database.load();
    } catch {
      return null;
    }
  }

  async save(settings: Settings): Promise<void> {
    const database = await this.database();
    await database.save(settings);
  }
}
