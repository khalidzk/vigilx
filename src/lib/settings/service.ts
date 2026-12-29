import { createSignal } from "solid-js";
import { DEFAULT_SETTINGS, parseSettings, type Settings } from "./schema";
import type { SettingsStorage } from "./storage";

export interface SettingsService {
  settings(): Settings;
  /** 持久化后再更新信号；返回被拒绝（回退默认）的键，供诊断提示。 */
  update(patch: Partial<Settings>): Promise<string[]>;
  /** 从存储重新加载（启动时调用一次）。 */
  load(): Promise<string[]>;
}

export function createSettingsService(storage: SettingsStorage, initial: Settings = DEFAULT_SETTINGS): SettingsService {
  const [settings, setSettings] = createSignal<Settings>(initial);
  return {
    settings,
    async update(patch) {
      const previous = settings();
      const merged = { ...settings(), ...patch };
      const parsed = parseSettings(merged);
      setSettings(parsed.settings);
      try {
        await storage.save(parsed.settings);
      } catch (error) {
        setSettings(previous);
        throw error;
      }
      return parsed.rejected;
    },
    async load() {
      const parsed = parseSettings(await storage.load());
      setSettings(parsed.settings);
      return parsed.rejected;
    },
  };
}
