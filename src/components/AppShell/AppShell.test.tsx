import { render } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { flush } from "solid-js";
import { createI18n, I18nProvider } from "../../lib/i18n";
import AppShell from "./AppShell";

describe("AppShell", () => {
  it("renders the three pane layout and terminal in the current locale", async () => {
    const i18n = createI18n("zh-CN");
    const { getByText, getByTestId, getByLabelText } = render(() => (
      <I18nProvider i18n={i18n}>
        <AppShell activeTheme="dark" />
      </I18nProvider>
    ));
    expect(getByText("主机")).toBeTruthy();
    expect(getByText("监控")).toBeTruthy();
    expect(getByLabelText("主机地址")).toBeTruthy();
    await vi.waitFor(() =>
      expect(getByTestId("terminal-status").textContent).toContain("终端已就绪"),
    );
  });

  it("switches copy immediately when the locale changes", () => {
    const i18n = createI18n("zh-CN");
    const { getByText, queryByText } = render(() => (
      <I18nProvider i18n={i18n}>
        <AppShell activeTheme="dark" />
      </I18nProvider>
    ));
    i18n.setLocale("en-US");
    flush();
    expect(getByText("Hosts")).toBeTruthy();
    expect(queryByText("主机")).toBeNull();
  });
});
