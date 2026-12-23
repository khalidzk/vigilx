import { createSignal } from "solid-js";
import type { Component } from "solid-js";

/**
 * 外壳插槽注册表：核心功能与插件向同一注册表登记贡献，外壳按注册表渲染。
 * 这是 ADR-0004 §2.4 / ADR-0005 §2.4 的"口子"——新增 UI 位置必须先加插槽类型。
 */
export interface StatusBarItem {
  id: string;
  component: Component;
}

export interface SidePanelTab {
  id: string;
  titleKey: string;
  component: Component;
  order: number;
}

export interface CommandPaletteCommand {
  id: string;
  titleKey: string;
  run: () => void | Promise<void>;
}

export interface SettingsSection {
  id: string;
  titleKey: string;
  component: Component;
  order: number;
}

export interface SlotRegistry {
  statusBar: StatusBarItem[];
  sidePanel: SidePanelTab[];
  commandPalette: CommandPaletteCommand[];
  settings: SettingsSection[];
}

const [registry, setRegistry] = createSignal<SlotRegistry>({
  statusBar: [],
  sidePanel: [],
  commandPalette: [],
  settings: [],
});

/** 只读视图：`slots().statusBar` 等。 */
export function slots(): SlotRegistry {
  return registry();
}

function register<K extends keyof SlotRegistry>(slot: K, item: SlotRegistry[K][number], id: string): () => void {
  const current = registry()[slot] as SlotRegistry[K][number][];
  if (current.some((entry) => entry.id === id)) {
    throw new Error(`slots: 重复的 ${String(slot)} 贡献 id "${id}"`);
  }
  setRegistry((previous) => ({ ...previous, [slot]: [...(previous[slot] as unknown[]), item] }));
  return () => {
    setRegistry((previous) => ({
      ...previous,
      [slot]: (previous[slot] as SlotRegistry[K][number][]).filter((entry) => entry.id !== id),
    }));
  };
}

export function registerStatusBarItem(item: StatusBarItem): () => void {
  return register("statusBar", item, item.id);
}

export function registerSidePanelTab(item: SidePanelTab): () => void {
  return register("sidePanel", item, item.id);
}

export function registerCommandPaletteCommand(item: CommandPaletteCommand): () => void {
  return register("commandPalette", item, item.id);
}

export function registerSettingsSection(item: SettingsSection): () => void {
  return register("settings", item, item.id);
}
