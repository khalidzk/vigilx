/** 快捷键契约：动作 id 固定，加速键字符串形式 `Ctrl+Alt+Shift+Meta+Key`（至少一个修饰键）。 */
export const SHORTCUT_ACTIONS = ["openSettings", "toggleFiles", "toggleTransfers"] as const;
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];
export type ShortcutMap = Record<ShortcutAction, string>;

/** 录制态标志：录制期间全局分发必须暂停，避免按下的组合键直接触发已有动作。 */
let recordingActive = false;
export function isRecordingActive(): boolean {
  return recordingActive;
}
export function beginRecording(): void {
  recordingActive = true;
}
export function endRecording(): void {
  recordingActive = false;
}

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  openSettings: "Ctrl+,",
  toggleFiles: "Ctrl+Shift+F",
  toggleTransfers: "Ctrl+Shift+T",
};

/** 终端关键键（PRD-SET-004：不可被全局快捷键占用）。 */
export const RESERVED_TERMINAL_ACCELERATORS: readonly string[] = [
  "Ctrl+C",
  "Ctrl+V",
  "Ctrl+Shift+C",
  "Ctrl+Shift+V",
  "Ctrl+Insert",
  "Ctrl+D",
  "Ctrl+Z",
];

/** Ctrl+F 保留给屏内搜索（xterm 打开搜索框），不做全局文件切换。 */
export const SEARCH_ACCELERATOR = "Ctrl+F";

/** 系统保留组合（窗口 / 桌面级快捷键，浏览器无法可靠拦截）。 */
export const RESERVED_SYSTEM_ACCELERATORS: readonly string[] = [
  "Alt+Tab",
  "Alt+F4",
  "Meta+D",
  "Meta+E",
  "Meta+L",
  "Meta+M",
  "Meta+Tab",
  "Ctrl+Alt+Delete",
];

export type ReservedKind = "terminal" | "system";

/** 返回加速键是否触碰保留组合；非法字符串不判为保留（由 parse 校验负责）。 */
export function reservedAcceleratorKind(input: string): ReservedKind | null {
  const normalized = displayAccelerator(input);
  if (RESERVED_TERMINAL_ACCELERATORS.some((reserved) => displayAccelerator(reserved) === normalized)) return "terminal";
  if (RESERVED_SYSTEM_ACCELERATORS.some((reserved) => displayAccelerator(reserved) === normalized)) return "system";
  return null;
}

export interface ParsedAccelerator {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  key: string;
}

const MODIFIERS = new Set(["ctrl", "alt", "shift", "meta"]);
const NAMED_KEYS = new Set([
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Tab", "Space", "Backspace",
  "Delete", "Home", "End", "PageUp", "PageDown", "Insert",
  "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12",
]);
const RAW_MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta"]);

function normalizeKey(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (trimmed === " ") return "Space";
  if (trimmed.length === 1) return /^[a-z]$/i.test(trimmed) ? trimmed.toUpperCase() : trimmed;
  return NAMED_KEYS.has(trimmed) ? trimmed : null;
}

/** 解析失败返回 null（无修饰键 / 未知键 / 空）。 */
export function parseAccelerator(input: string): ParsedAccelerator | null {
  const parts = input.split("+").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const parsed: ParsedAccelerator = { ctrl: false, alt: false, shift: false, meta: false, key: "" };
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index].toLowerCase();
    const isLast = index === parts.length - 1;
    if (!isLast && MODIFIERS.has(part)) {
      if (part === "ctrl") parsed.ctrl = true;
      if (part === "alt") parsed.alt = true;
      if (part === "shift") parsed.shift = true;
      if (part === "meta") parsed.meta = true;
      continue;
    }
    if (isLast) {
      const key = normalizeKey(parts[index]);
      if (!key) return null;
      parsed.key = key;
      continue;
    }
    return null;
  }
  if (!parsed.ctrl && !parsed.alt && !parsed.meta) return null;
  return parsed;
}

export function formatAccelerator(accelerator: ParsedAccelerator): string {
  const parts: string[] = [];
  if (accelerator.ctrl) parts.push("Ctrl");
  if (accelerator.alt) parts.push("Alt");
  if (accelerator.shift) parts.push("Shift");
  if (accelerator.meta) parts.push("Meta");
  parts.push(accelerator.key);
  return parts.join("+");
}

/** 规范化显示：非法字符串原样返回。 */
export function displayAccelerator(input: string): string {
  const parsed = parseAccelerator(input);
  return parsed ? formatAccelerator(parsed) : input;
}

/** 从键盘事件提取加速键；纯修饰键按下返回 null（录制时忽略）。 */
export function acceleratorFromEvent(event: KeyboardEvent): string | null {
  if (RAW_MODIFIER_KEYS.has(event.key)) return null;
  const key = normalizeKey(event.key);
  if (!key) return null;
  return formatAccelerator({ ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey, key });
}

export function matchesEvent(accelerator: string, event: KeyboardEvent): boolean {
  const parsed = parseAccelerator(accelerator);
  if (!parsed) return false;
  const key = normalizeKey(event.key);
  return (
    key === parsed.key &&
    event.ctrlKey === parsed.ctrl &&
    event.altKey === parsed.alt &&
    event.shiftKey === parsed.shift &&
    event.metaKey === parsed.meta
  );
}

/** 焦点在可编辑控件时默认不触发快捷键；xterm 的隐藏 textarea 除外（终端内也要能触发）。 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.className.includes("xterm-helper")) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** 返回每个动作与之冲突的其它动作（同加速键；后出现者标记为先出现者）。 */
export function detectConflicts(map: ShortcutMap): Partial<Record<ShortcutAction, ShortcutAction>> {
  const conflicts: Partial<Record<ShortcutAction, ShortcutAction>> = {};
  const seen = new Map<string, ShortcutAction>();
  for (const action of SHORTCUT_ACTIONS) {
    const normalized = displayAccelerator(map[action]);
    const existing = seen.get(normalized);
    if (existing) conflicts[action] = existing;
    else seen.set(normalized, action);
  }
  return conflicts;
}
