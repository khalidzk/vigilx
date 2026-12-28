import type { Locale } from "../i18n/types";
import type { ThemeMode } from "../theme/theme";
import { DEFAULT_SHORTCUTS, parseAccelerator, reservedAcceleratorKind, SHORTCUT_ACTIONS, type ShortcutMap } from "../shortcuts/shortcuts";

/** 设置 schema：每个键都是稳定契约（插件只能读 theme / locale，不能改核心设置）。 */
export interface Settings {
  locale: Locale | "auto";
  theme: {
    mode: ThemeMode;
    /** xterm 配色方案 id；自定义主题由插件 / 导入提供。 */
    terminalTheme: string;
  };
  appearance: {
    fontScale: number;
  };
  sidePanel: {
    width: number;
  };
  /** 快捷键映射；动作 id 固定，值为加速键字符串（校验失败逐键回退默认）。 */
  shortcuts: ShortcutMap;
  /** 诊断日志开关；默认关闭，关闭态后端零写入。 */
  diagnostics: {
    enabled: boolean;
  };
}

export const DEFAULT_SETTINGS: Settings = {
  locale: "auto",
  theme: { mode: "auto", terminalTheme: "vigilx-dark" },
  appearance: { fontScale: 1 },
  sidePanel: { width: 320 },
  shortcuts: { ...DEFAULT_SHORTCUTS },
  diagnostics: { enabled: false },
};

const LOCALES = new Set(["auto", "zh-CN", "en-US"]);
const THEME_MODES = new Set(["auto", "light", "dark"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numberIn(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
}

/**
 * 解析未知输入为设置：非法值逐键回退默认（不整体拒绝，避免损坏的存储把应用锁死），
 * 返回 `rejected` 列表供诊断日志提示。
 */
export function parseSettings(input: unknown): { settings: Settings; rejected: string[] } {
  const rejected: string[] = [];
  const source = isRecord(input) ? input : {};
  const locale = LOCALES.has(source.locale as string) ? (source.locale as Settings["locale"]) : DEFAULT_SETTINGS.locale;
  if (source.locale !== undefined && !LOCALES.has(source.locale as string)) rejected.push("locale");

  const theme = isRecord(source.theme) ? source.theme : {};
  const mode = THEME_MODES.has(theme.mode as string) ? (theme.mode as ThemeMode) : DEFAULT_SETTINGS.theme.mode;
  if (theme.mode !== undefined && !THEME_MODES.has(theme.mode as string)) rejected.push("theme.mode");
  const terminalTheme = typeof theme.terminalTheme === "string" && theme.terminalTheme.trim() !== "" ? theme.terminalTheme : DEFAULT_SETTINGS.theme.terminalTheme;
  if (theme.terminalTheme !== undefined && (typeof theme.terminalTheme !== "string" || theme.terminalTheme.trim() === "")) rejected.push("theme.terminalTheme");

  const appearance = isRecord(source.appearance) ? source.appearance : {};
  const fontScale = numberIn(appearance.fontScale, DEFAULT_SETTINGS.appearance.fontScale, 0.85, 1.3);
  if (appearance.fontScale !== undefined && fontScale !== appearance.fontScale) rejected.push("appearance.fontScale");

  const sidePanel = isRecord(source.sidePanel) ? source.sidePanel : {};
  const width = Math.round(numberIn(sidePanel.width, DEFAULT_SETTINGS.sidePanel.width, 240, 640));
  if (sidePanel.width !== undefined && width !== sidePanel.width) rejected.push("sidePanel.width");

  const shortcutsSource = isRecord(source.shortcuts) ? source.shortcuts : {};
  const shortcuts = { ...DEFAULT_SHORTCUTS };
  for (const action of SHORTCUT_ACTIONS) {
    const raw = shortcutsSource[action];
    if (raw === undefined) continue;
    if (typeof raw === "string" && parseAccelerator(raw) && !reservedAcceleratorKind(raw)) {
      shortcuts[action] = raw;
    } else {
      rejected.push(`shortcuts.${action}`);
    }
  }

  const diagnostics = isRecord(source.diagnostics) ? source.diagnostics : {};
  const diagnosticsEnabled =
    typeof diagnostics.enabled === "boolean" ? diagnostics.enabled : DEFAULT_SETTINGS.diagnostics.enabled;
  if (diagnostics.enabled !== undefined && typeof diagnostics.enabled !== "boolean") {
    rejected.push("diagnostics.enabled");
  }

  return {
    settings: {
      locale,
      theme: { mode, terminalTheme },
      appearance: { fontScale },
      sidePanel: { width },
      shortcuts,
      diagnostics: { enabled: diagnosticsEnabled },
    },
    rejected,
  };
}
