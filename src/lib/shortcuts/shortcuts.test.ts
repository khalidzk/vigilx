import { describe, expect, it } from "vitest";
import {
  acceleratorFromEvent,
  detectConflicts,
  displayAccelerator,
  formatAccelerator,
  isEditableTarget,
  matchesEvent,
  parseAccelerator,
  DEFAULT_SHORTCUTS,
  reservedAcceleratorKind,
} from "./shortcuts";

function keyEvent(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
}

describe("shortcuts", () => {
  it("parses and formats accelerators with a round trip", () => {
    const parsed = parseAccelerator("shift+ctrl+F");
    expect(parsed).toEqual({ ctrl: true, alt: false, shift: true, meta: false, key: "F" });
    expect(formatAccelerator(parsed!)).toBe("Ctrl+Shift+F");
    expect(displayAccelerator("meta+alt+ArrowUp")).toBe("Alt+Meta+ArrowUp");
    expect(displayAccelerator("Ctrl+,")).toBe("Ctrl+,");
  });

  it("rejects accelerators without a primary modifier or with unknown keys", () => {
    expect(parseAccelerator("F")).toBeNull();
    expect(parseAccelerator("Shift+A")).toBeNull();
    expect(parseAccelerator("Ctrl+Foo")).toBeNull();
    expect(parseAccelerator("")).toBeNull();
    expect(parseAccelerator("Ctrl+Shift")).toBeNull();
  });

  it("matches events exactly on modifiers and key", () => {
    expect(matchesEvent("Ctrl+Shift+F", keyEvent("F", { ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(matchesEvent("Ctrl+Shift+F", keyEvent("F", { ctrlKey: true }))).toBe(false);
    expect(matchesEvent("Ctrl+Shift+F", keyEvent("f", { ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(matchesEvent("Ctrl+,", keyEvent(",", { ctrlKey: true }))).toBe(true);
  });

  it("derives accelerators from events and ignores bare modifier presses", () => {
    expect(acceleratorFromEvent(keyEvent("Shift", { shiftKey: true }))).toBeNull();
    expect(acceleratorFromEvent(keyEvent("k", { ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+K");
    expect(acceleratorFromEvent(keyEvent("Unidentified"))).toBeNull();
  });

  it("detects conflicts and reports the first owner", () => {
    expect(detectConflicts({ ...DEFAULT_SHORTCUTS, toggleTransfers: "Ctrl+Shift+F" })).toEqual({
      toggleTransfers: "toggleFiles",
    });
    expect(detectConflicts(DEFAULT_SHORTCUTS)).toEqual({});
  });

  it("treats form fields as editable but not the terminal helper textarea", () => {
    const input = document.createElement("input");
    const helper = document.createElement("textarea");
    helper.className = "xterm-helper-textarea";
    const div = document.createElement("div");
    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget(helper)).toBe(false);
    expect(isEditableTarget(div)).toBe(false);
  });

  it("classifies terminal-critical and system-reserved chords", () => {
    expect(reservedAcceleratorKind("ctrl+c")).toBe("terminal");
    expect(reservedAcceleratorKind("Ctrl+Shift+V")).toBe("terminal");
    expect(reservedAcceleratorKind("Alt+Tab")).toBe("system");
    expect(reservedAcceleratorKind("Meta+L")).toBe("system");
    expect(reservedAcceleratorKind("Ctrl+Shift+F")).toBeNull();
    expect(reservedAcceleratorKind("not-a-chord")).toBeNull();
  });
});
