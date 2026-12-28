import { describe, expect, it, vi } from "vitest";
import { beginRecording, DEFAULT_SHORTCUTS, endRecording } from "./shortcuts";
import { registerGlobalShortcuts } from "./use-global-shortcuts";

describe("registerGlobalShortcuts", () => {
  it("dispatches matched chords and swallows the event", () => {
    const openSettings = vi.fn();
    const cleanup = registerGlobalShortcuts(() => DEFAULT_SHORTCUTS, { openSettings });
    const event = new KeyboardEvent("keydown", { key: ",", ctrlKey: true, cancelable: true });
    window.dispatchEvent(event);
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    cleanup();
  });

  it("ignores unmatched chords and events inside form fields", () => {
    const toggleFiles = vi.fn();
    const cleanup = registerGlobalShortcuts(() => DEFAULT_SHORTCUTS, { toggleFiles });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F", ctrlKey: true }));
    expect(toggleFiles).not.toHaveBeenCalled();
    const input = document.createElement("input");
    document.body.append(input);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "F", ctrlKey: true, shiftKey: true, bubbles: true }));
    expect(toggleFiles).not.toHaveBeenCalled();
    input.remove();
    cleanup();
  });

  it("stops dispatching after cleanup", () => {
    const toggleTransfers = vi.fn();
    const cleanup = registerGlobalShortcuts(() => DEFAULT_SHORTCUTS, { toggleTransfers });
    cleanup();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "T", ctrlKey: true, shiftKey: true }));
    expect(toggleTransfers).not.toHaveBeenCalled();
  });

  it("pauses dispatch while a chord is being recorded", () => {
    const openSettings = vi.fn();
    const cleanup = registerGlobalShortcuts(() => DEFAULT_SHORTCUTS, { openSettings });
    beginRecording();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", ctrlKey: true }));
    expect(openSettings).not.toHaveBeenCalled();
    endRecording();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", ctrlKey: true }));
    expect(openSettings).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it("lets the terminal own Ctrl+F for buffer search", () => {
    const toggleFiles = vi.fn();
    const cleanup = registerGlobalShortcuts(() => DEFAULT_SHORTCUTS, { toggleFiles });
    const terminal = document.createElement("div");
    terminal.className = "terminal-container";
    document.body.append(terminal);
    terminal.dispatchEvent(new KeyboardEvent("keydown", { key: "F", ctrlKey: true, bubbles: true }));
    expect(toggleFiles).not.toHaveBeenCalled();
    terminal.remove();
    cleanup();
  });
});
