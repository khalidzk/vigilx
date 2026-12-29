import { onCleanup } from "solid-js";
import { isEditableTarget, isRecordingActive, matchesEvent, SEARCH_ACCELERATOR, SHORTCUT_ACTIONS, type ShortcutAction, type ShortcutMap } from "./shortcuts";

/**
 * 全局快捷键分发：window 捕获阶段监听，命中即 preventDefault + stopPropagation（终端不吞）；
 * 焦点在表单控件时跳过（xterm 隐藏 textarea 除外）。返回清理函数。
 */
export function registerGlobalShortcuts(
  shortcuts: () => ShortcutMap,
  handlers: Partial<Record<ShortcutAction, () => void>>,
  target: Window = window,
): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (isRecordingActive()) return;
    if (isEditableTarget(event.target)) return;
    // Ctrl+F 在终端里用于屏内搜索，不能抢占为文件切换（xterm 负责打开搜索框）。
    if (matchesEvent(SEARCH_ACCELERATOR, event)) {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest(".terminal-container")) return;
    }
    const map = shortcuts();
    for (const action of SHORTCUT_ACTIONS) {
      if (!matchesEvent(map[action], event)) continue;
      const handler = handlers[action];
      if (!handler) continue;
      event.preventDefault();
      event.stopPropagation();
      handler();
      return;
    }
  };
  target.addEventListener("keydown", onKeyDown, true);
  return () => target.removeEventListener("keydown", onKeyDown, true);
}

/** 在组件 owner 生命周期内注册（卸载自动清理）。 */
export function useGlobalShortcuts(
  shortcuts: () => ShortcutMap,
  handlers: Partial<Record<ShortcutAction, () => void>>,
): void {
  onCleanup(registerGlobalShortcuts(shortcuts, handlers));
}
