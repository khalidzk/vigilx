import type { Settings } from "./schema";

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
