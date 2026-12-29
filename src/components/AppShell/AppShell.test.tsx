import { fireEvent, render } from "@solidjs/testing-library";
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
  auditRecordCommand: vi.fn().mockResolvedValue(undefined),
}));
const connectSsh = vi.fn();
const closedHandlers: Array<() => void> = [];
vi.mock("../../lib/ipc/ssh", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/ipc/ssh")>()),
  connectSsh: (...args: unknown[]) => connectSsh(...args),
}));
vi.mock("../../lib/hosts/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/hosts/repository")>()),
  hostRepository: {
    listGroups: vi.fn(async () => []),
    listHosts: vi.fn(async () => [{
      id: "h1", groupId: null, name: "dev-box", address: "127.0.0.1", port: 2222,
      user: "vigilx", authKind: "password", credentialRef: "h1", keyPath: null,
      jumpHostId: null, proxyKind: null, proxyAddress: null, proxyPort: null, sortOrder: 0,
    }]),
    createGroup: vi.fn(), renameGroup: vi.fn(), deleteGroup: vi.fn(),
    createHost: vi.fn(), updateHost: vi.fn(), deleteHost: vi.fn(),
  },
}));
vi.mock("../../lib/ipc/credentials", () => ({
  getCredential: vi.fn(async () => "dev-only-placeholder"),
  setCredential: vi.fn(), deleteCredential: vi.fn(),
}));
const terminalBackend = {
  openPty: vi.fn(async () => ({ channelId: 1 })),
  writePty: vi.fn(async () => undefined),
  resizePty: vi.fn(async () => undefined),
  closePty: vi.fn(async () => undefined),
  closeSession: vi.fn(async () => true),
  onPtyOutput: vi.fn(async () => () => undefined),
  onPtyClosed: vi.fn(async (handler: () => void) => {
    closedHandlers.push(handler);
    return () => undefined;
  }),
  recordDangerousCommand: vi.fn(async () => undefined),
};
vi.mock("../../lib/terminal/backend", () => ({
  createSshTerminalBackend: () => terminalBackend,
}));

describe("AppShell", () => {
  beforeEach(() => {
    connectSsh.mockReset();
    closedHandlers.length = 0;
    terminalBackend.openPty.mockReset();
    terminalBackend.openPty.mockResolvedValue({ channelId: 1 });
  });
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

  it("shows stored and presented fingerprints and blocks before explicit acceptance", async () => {
    connectSsh.mockRejectedValue({
      code: "ssh.host_key_changed",
      message: "stored ssh-ed25519 AAAA, server presented ssh-ed25519 BBBB",
    });
    const { getByTestId, queryByTestId } = renderShell();
    await vi.waitFor(() => expect(getByTestId("host-item-h1")).toBeTruthy());
    fireEvent.click(getByTestId("host-item-h1"));
    await vi.waitFor(() => expect(queryByTestId("host-key-dialog")).toBeTruthy());
    expect(getByTestId("host-key-stored").textContent).toBe("ssh-ed25519 AAAA");
    expect(getByTestId("host-key-presented").textContent).toBe("ssh-ed25519 BBBB");
    expect(connectSsh).toHaveBeenCalledTimes(1);
    connectSsh.mockResolvedValueOnce({ sessionId: "s2", host: "127.0.0.1", port: 2222, user: "vigilx", hostKey: "BBBB" });
    fireEvent.click(getByTestId("accept-host-key"));
    await vi.waitFor(() => expect(connectSsh).toHaveBeenCalledTimes(2));
    expect(connectSsh.mock.calls[1][0].acceptedHostKey).toBe("ssh-ed25519 BBBB");
  });

  it("requires context confirmation before a manual reconnect", async () => {
    closedHandlers.length = 0;
    connectSsh.mockReset();
    connectSsh.mockResolvedValueOnce({ sessionId: "s1", host: "127.0.0.1", port: 2222, user: "vigilx", hostKey: null });
    const { getByTestId } = renderShell();
    await vi.waitFor(() => expect(getByTestId("host-item-h1")).toBeTruthy());
    fireEvent.click(getByTestId("host-item-h1"));
    await vi.waitFor(() => expect(getByTestId("terminal-status").getAttribute("data-status")).not.toBe("connecting"));
    expect(closedHandlers.length).toBeGreaterThan(0);
    closedHandlers.at(-1)?.();
    await flush();
    await vi.waitFor(() => expect(getByTestId("reconnect-session")).toBeTruthy());
    const confirm = vi.fn().mockReturnValue(false);
    window.confirm = confirm;
    fireEvent.click(getByTestId("reconnect-session"));
    expect(connectSsh).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(true);
    connectSsh.mockResolvedValueOnce({ sessionId: "s2", host: "127.0.0.1", port: 2222, user: "vigilx", hostKey: null });
    fireEvent.click(getByTestId("reconnect-session"));
    await vi.waitFor(() => expect(connectSsh).toHaveBeenCalledTimes(2));
  });

  it("persists hidden panels and restores them from settings", async () => {
    const { getByTestId, container } = renderShell();
    await vi.waitFor(() => expect(getByTestId("host-item-h1")).toBeTruthy());
    fireEvent.click(getByTestId("toggle-host-panel"));
    await vi.waitFor(() => expect(container.querySelector(".app-shell")?.classList.contains("host-panel-hidden")).toBe(true));
    fireEvent.click(getByTestId("toggle-monitor-panel"));
    await vi.waitFor(() => expect(container.querySelector(".app-shell")?.classList.contains("monitor-panel-hidden")).toBe(true));
    fireEvent.click(getByTestId("toggle-host-panel"));
    await vi.waitFor(() => expect(container.querySelector(".app-shell")?.classList.contains("host-panel-hidden")).toBe(false));
  });

  it("can disable automatic reconnect and still allow a manual retry", async () => {
    const service = createSettingsService(new MemoryStorage());
    await service.update({ connection: { autoReconnect: false, reconnectDelayMs: 500, maxReconnectAttempts: 3 } });
    const { getByTestId } = render(() => (
      <I18nProvider i18n={createI18n("zh-CN")}>
        <SettingsProvider service={service}>
          <AppShell activeTheme="dark" />
        </SettingsProvider>
      </I18nProvider>
    ));
    connectSsh.mockResolvedValueOnce({ sessionId: "s1", host: "127.0.0.1", port: 2222, user: "vigilx", hostKey: null });
    await vi.waitFor(() => expect(getByTestId("host-item-h1")).toBeTruthy());
    fireEvent.click(getByTestId("host-item-h1"));
    await vi.waitFor(() => expect(closedHandlers.length).toBeGreaterThan(0));
    closedHandlers.at(-1)?.();
    await flush();
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(connectSsh).toHaveBeenCalledTimes(1);
  });
});
