import { render } from "@solidjs/testing-library";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createI18n, I18nProvider } from "../../lib/i18n";
import { createSettingsService } from "../../lib/settings/service";
import { MemoryStorage } from "../../lib/settings/storage";
import { SettingsProvider } from "../../lib/settings/provider";
import { DEFAULT_SHORTCUTS, isRecordingActive } from "../../lib/shortcuts/shortcuts";
import { registerGlobalShortcuts } from "../../lib/shortcuts/use-global-shortcuts";
import ShortcutsSection from "./ShortcutsSection";

function press(key: string, init: KeyboardEventInit = {}) {
  window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
}

function renderSection(storage = new MemoryStorage()) {
  const i18n = createI18n("zh-CN");
  const service = createSettingsService(storage);
  const view = render(() => (
    <I18nProvider i18n={i18n}>
      <SettingsProvider service={service}>
        <ShortcutsSection />
      </SettingsProvider>
    </I18nProvider>
  ));
  return { ...view, service };
}

describe("ShortcutsSection", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("shows defaults and records a new chord through the service", async () => {
    const { getByTestId, service, unmount } = renderSection();
    expect(getByTestId("shortcut-value-toggleFiles").textContent).toBe("Ctrl+Shift+F");
    getByTestId("shortcut-record-toggleFiles").click();
    await vi.waitFor(() => expect(getByTestId("shortcut-recording-toggleFiles")).toBeTruthy());
    press("k", { ctrlKey: true, shiftKey: true });
    await vi.waitFor(() =>
      expect(service.settings().shortcuts.toggleFiles).toBe("Ctrl+Shift+K"),
    );
    await vi.waitFor(() => expect(getByTestId("shortcut-value-toggleFiles").textContent).toBe("Ctrl+Shift+K"));
    unmount();
  });

  it("refuses a conflicting chord and keeps the old binding", async () => {
    const { getByTestId, service, unmount } = renderSection();
    getByTestId("shortcut-record-toggleTransfers").click();
    await vi.waitFor(() => expect(getByTestId("shortcut-recording-toggleTransfers")).toBeTruthy());
    press("f", { ctrlKey: true, shiftKey: true });
    await vi.waitFor(() => expect(getByTestId("shortcut-error").textContent).toContain("切换文件面板"));
    expect(service.settings().shortcuts.toggleTransfers).toBe(DEFAULT_SHORTCUTS.toggleTransfers);
    press("Escape");
    unmount();
  });

  it("escape cancels recording without changing the binding", async () => {
    const { getByTestId, service, unmount } = renderSection();
    getByTestId("shortcut-record-openSettings").click();
    await vi.waitFor(() => expect(getByTestId("shortcut-recording-openSettings")).toBeTruthy());
    press("Escape");
    await vi.waitFor(() => expect(getByTestId("shortcut-value-openSettings").textContent).toBe("Ctrl+,"));
    expect(service.settings().shortcuts.openSettings).toBe("Ctrl+,");
    unmount();
  });

  it("reset restores the default chord", async () => {
    const storage = new MemoryStorage();
    const first = renderSection(storage);
    first.getByTestId("shortcut-record-openSettings").click();
    await vi.waitFor(() => expect(first.getByTestId("shortcut-recording-openSettings")).toBeTruthy());
    press("k", { ctrlKey: true, altKey: true });
    await vi.waitFor(() => expect(first.service.settings().shortcuts.openSettings).toBe("Ctrl+Alt+K"));
    first.unmount();

    const second = renderSection(storage);
    await second.service.load();
    second.getByTestId("shortcut-reset-openSettings").click();
    await vi.waitFor(() => expect(second.service.settings().shortcuts.openSettings).toBe("Ctrl+,"));
    second.unmount();
  });

  it("still records while a global dispatcher consumes the same chord", async () => {
    const i18n = createI18n("zh-CN");
    const service = createSettingsService(new MemoryStorage());
    const toggleFiles = vi.fn();
    const cleanup = registerGlobalShortcuts(() => service.settings().shortcuts, {
      toggleFiles,
      openSettings: () => undefined,
    });
    const view = render(() => (
      <I18nProvider i18n={i18n}>
        <SettingsProvider service={service}>
          <ShortcutsSection />
        </SettingsProvider>
      </I18nProvider>
    ));
    view.getByTestId("shortcut-record-toggleFiles").click();
    await vi.waitFor(() => expect(view.getByTestId("shortcut-recording-toggleFiles")).toBeTruthy());
    press("k", { ctrlKey: true, shiftKey: true });
    await vi.waitFor(() => expect(service.settings().shortcuts.toggleFiles).toBe("Ctrl+Shift+K"));

    view.getByTestId("shortcut-record-toggleTransfers").click();
    await vi.waitFor(() => expect(view.getByTestId("shortcut-recording-toggleTransfers")).toBeTruthy());
    press("k", { ctrlKey: true, shiftKey: true });
    await vi.waitFor(() => expect(view.getByTestId("shortcut-error")).toBeTruthy());
    expect(view.getByTestId("shortcut-value-toggleTransfers").textContent).toBe("Ctrl+Shift+T");
    expect(toggleFiles).not.toHaveBeenCalled();
    cleanup();
    view.unmount();
  });

  it("refuses terminal-critical and system-reserved chords", async () => {
    const { getByTestId, service, unmount } = renderSection();
    getByTestId("shortcut-record-toggleFiles").click();
    await vi.waitFor(() => expect(getByTestId("shortcut-recording-toggleFiles")).toBeTruthy());
    press("c", { ctrlKey: true });
    await vi.waitFor(() => expect(getByTestId("shortcut-error").getAttribute("data-error-kind")).toBe("reserved-terminal"));
    expect(service.settings().shortcuts.toggleFiles).toBe(DEFAULT_SHORTCUTS.toggleFiles);

    getByTestId("shortcut-record-toggleTransfers").click();
    await vi.waitFor(() => expect(getByTestId("shortcut-recording-toggleTransfers")).toBeTruthy());
    press("Tab", { altKey: true });
    await vi.waitFor(() => expect(getByTestId("shortcut-error").getAttribute("data-error-kind")).toBe("reserved-system"));
    expect(service.settings().shortcuts.toggleTransfers).toBe(DEFAULT_SHORTCUTS.toggleTransfers);
    unmount();
  });

  it("rejects a chord without a primary modifier instead of silently falling back", async () => {
    const { getByTestId, service, unmount } = renderSection();
    getByTestId("shortcut-record-openSettings").click();
    await vi.waitFor(() => expect(getByTestId("shortcut-recording-openSettings")).toBeTruthy());
    press("k");
    await vi.waitFor(() => expect(getByTestId("shortcut-error").textContent).toContain("至少包含"));
    expect(service.settings().shortcuts.openSettings).toBe(DEFAULT_SHORTCUTS.openSettings);
    await vi.waitFor(() => expect(getByTestId("shortcut-value-openSettings").textContent).toBe("Ctrl+,"));
    unmount();
  });

  it("escape cancels recording without reaching document-level listeners", async () => {
    const { getByTestId, unmount } = renderSection();
    const documentSpy = vi.fn();
    document.addEventListener("keydown", documentSpy);
    getByTestId("shortcut-record-openSettings").click();
    await vi.waitFor(() => expect(getByTestId("shortcut-recording-openSettings")).toBeTruthy());
    expect(isRecordingActive()).toBe(true);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(getByTestId("shortcut-value-openSettings")).toBeTruthy());
    expect(documentSpy).not.toHaveBeenCalled();
    expect(isRecordingActive()).toBe(false);
    document.removeEventListener("keydown", documentSpy);
    unmount();
  });

  it("clears the recording flag when unmounted mid-recording", async () => {
    const { getByTestId, unmount } = renderSection();
    getByTestId("shortcut-record-openSettings").click();
    await vi.waitFor(() => expect(getByTestId("shortcut-recording-openSettings")).toBeTruthy());
    expect(isRecordingActive()).toBe(true);
    unmount();
    expect(isRecordingActive()).toBe(false);
  });
});
