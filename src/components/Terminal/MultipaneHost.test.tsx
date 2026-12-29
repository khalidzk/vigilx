import { fireEvent, render } from "@solidjs/testing-library";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createI18n, I18nProvider } from "../../lib/i18n";
import { createSettingsService } from "../../lib/settings/service";
import { MemoryStorage } from "../../lib/settings/storage";
import { SettingsProvider } from "../../lib/settings/provider";
import { createSshTerminalBackend } from "../../lib/terminal/backend";
import MultipaneHost from "./MultipaneHost";

vi.mock("./TerminalPane", () => ({
  default: () => <div data-testid="terminal-pane-mock" />,
}));

vi.mock("../../lib/terminal/backend", async () => {
  const actual = await vi.importActual<typeof import("../../lib/terminal/backend")>("../../lib/terminal/backend");
  return {
    ...actual,
    createSshTerminalBackend: vi.fn(() => ({
      openPty: vi.fn().mockResolvedValue({ channelId: 1 }),
      writePty: vi.fn(),
      resizePty: vi.fn(),
      closePty: vi.fn(),
      closeSession: vi.fn(),
      onPtyOutput: vi.fn().mockResolvedValue(() => undefined),
      onPtyClosed: vi.fn().mockResolvedValue(() => undefined),
      recordDangerousCommand: vi.fn().mockResolvedValue(undefined),
    })),
  };
});

function renderHost(sessionId?: string) {
  const i18n = createI18n("zh-CN");
  const backend = createSshTerminalBackend();
  const service = createSettingsService(new MemoryStorage());
  const view = render(() => (
    <I18nProvider i18n={i18n}>
      <SettingsProvider service={service}>
        <MultipaneHost sessionId={sessionId} backend={backend} />
      </SettingsProvider>
    </I18nProvider>
  ));
  return { ...view, backend };
}

describe("MultipaneHost", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.confirm = vi.fn().mockReturnValue(true);
    window.alert = vi.fn();
  });

  it("splits a pane and closes it after confirmation", async () => {
    const { getByTestId, container, unmount } = renderHost("s-1");
    getByTestId("split-row").click();
    await vi.waitFor(() => expect(container.querySelectorAll('[data-testid^="pane-leaf-"]').length).toBe(2));
    getByTestId("pane-close-pane-1").click();
    await vi.waitFor(() => expect(getByTestId("close-confirm")).toBeTruthy());
    getByTestId("close-confirm-yes").click();
    await vi.waitFor(() => expect(container.querySelectorAll('[data-testid^="pane-leaf-"]').length).toBe(1));
    unmount();
  });

  it("broadcast toggle reveals target checkboxes and does not leak across close", async () => {
    const { getByTestId, container, unmount } = renderHost("s-1");
    getByTestId("split-row").click();
    await vi.waitFor(() => expect(container.querySelectorAll('[data-testid^="pane-leaf-"]').length).toBe(2));
    getByTestId("broadcast-enabled").click();
    await vi.waitFor(() => expect(getByTestId("broadcast-bar")).toBeTruthy());
    const target = getByTestId("broadcast-target-pane-2") as HTMLInputElement;
    target.checked = true;
    target.dispatchEvent(new Event("change", { bubbles: true }));
    getByTestId("pane-close-pane-2").click();
    await vi.waitFor(() => expect(getByTestId("close-confirm-yes")).toBeTruthy());
    getByTestId("close-confirm-yes").click();
    await vi.waitFor(() => expect(container.querySelectorAll('[data-testid^="pane-leaf-"]').length).toBe(1));
    unmount();
  });

  it("denies dangerous commands when more than one broadcast target is selected", async () => {
    const { getByTestId, container, unmount } = renderHost("s-1");
    getByTestId("split-row").click();
    await vi.waitFor(() => expect(container.querySelectorAll('[data-testid^="pane-leaf-"]').length).toBe(2));
    getByTestId("broadcast-enabled").click();
    await vi.waitFor(() => expect(getByTestId("broadcast-target-pane-1")).toBeTruthy());
    for (const id of ["pane-1", "pane-2"]) {
      const target = getByTestId(`broadcast-target-${id}`) as HTMLInputElement;
      fireEvent.click(target);
      await vi.waitFor(() => expect(target.checked).toBe(true));
    }
    await vi.waitFor(() => expect(container.querySelectorAll('.multipane-target input:checked').length).toBe(2));
    const alert = vi.fn();
    window.alert = alert;
    const routed: Array<{ paneId: string; command: string }> = [];
    const marker = "rm -rf / #f5-test";
    const handler = vi.fn((event: Event) => {
      const detail = (event as CustomEvent<{ paneId: string; command: string }>).detail;
      if (detail.command === marker) routed.push(detail);
    });
    window.addEventListener("vigilx:pane-input", handler);
    window.dispatchEvent(new CustomEvent("vigilx:command", { detail: marker }));
    expect(alert).toHaveBeenCalled();
    expect(routed).toEqual([]);
    window.removeEventListener("vigilx:pane-input", handler);
    unmount();
  });
});
