import { render } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { flush } from "solid-js";
import { createI18n, I18nProvider } from "../../lib/i18n";
import { createSettingsService } from "../../lib/settings/service";
import { MemoryStorage } from "../../lib/settings/storage";
import { SettingsProvider } from "../../lib/settings/provider";
import AppShell from "./AppShell";

vi.mock("../../lib/ipc/audit", () => ({
  onAuditUnhealthy: vi.fn().mockResolvedValue(() => undefined),
  auditExport: vi.fn(),
}));

describe("AppShell", () => {
  function renderShell(i18n = createI18n("zh-CN")) {
    const service = createSettingsService(new MemoryStorage());
    return render(() => (
      <I18nProvider i18n={i18n}>
        <SettingsProvider service={service}>
          <AppShell activeTheme="dark" />
        </SettingsProvider>
      </I18nProvider>
    ));
  }

  it("renders the three pane layout and terminal in the current locale", async () => {
    const { getByText, getByTestId } = renderShell();
    expect(getByText("主机")).toBeTruthy();
    expect(getByText("实时监控")).toBeTruthy();
    expect(getByTestId("host-add")).toBeTruthy();
    await vi.waitFor(() =>
      expect(getByTestId("terminal-status").textContent).toContain("终端已就绪"),
    );
  });

  it("switches copy immediately when the locale changes", () => {
    const i18n = createI18n("zh-CN");
    const { getByText, queryByText } = renderShell(i18n);
    i18n.setLocale("en-US");
    flush();
    expect(getByText("Hosts")).toBeTruthy();
    expect(queryByText("主机")).toBeNull();
  });

  it("opens settings from the global shortcut chord", async () => {
    const { container } = renderShell();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", ctrlKey: true, cancelable: true }));
    await vi.waitFor(() => expect(container.querySelector('[data-ui="settings-dialog"]')).toBeTruthy());
  });
});
