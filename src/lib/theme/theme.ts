import { createEffect, createSignal } from "solid-js";

export type ThemeMode = "auto" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

/** `auto` 跟随系统偏好；显式模式原样返回。 */
export function resolveTheme(mode: ThemeMode, systemPrefersLight: boolean): ResolvedTheme {
  if (mode === "auto") return systemPrefersLight ? "light" : "dark";
  return mode;
}

export interface ThemeController {
  mode(): ThemeMode;
  setMode(mode: ThemeMode): void;
  resolved(): ResolvedTheme;
}

/**
 * 主题控制器：`apply` 负责把解析结果落到 DOM（`data-theme` / `color-scheme`），
 * 与 DOM 解耦以便纯函数级测试；`systemPrefersLight` 默认读 `prefers-color-scheme`。
 */
export function createThemeController(
  initial: ThemeMode,
  apply: (theme: ResolvedTheme) => void,
  systemPrefersLight: () => boolean = () =>
    typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: light)").matches : false,
): ThemeController {
  const [mode, setMode] = createSignal<ThemeMode>(initial);
  const resolved = () => resolveTheme(mode(), systemPrefersLight());
  createEffect(
    () => resolved(),
    (theme) => apply(theme),
  );
  return { mode, setMode, resolved };
}

export function applyThemeToDocument(theme: ResolvedTheme): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}
