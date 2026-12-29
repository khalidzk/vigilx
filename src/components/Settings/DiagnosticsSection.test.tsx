import { render } from "@solidjs/testing-library";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createI18n, I18nProvider } from "../../lib/i18n";
import { createSettingsService } from "../../lib/settings/service";
import { MemoryStorage } from "../../lib/settings/storage";
import { SettingsProvider } from "../../lib/settings/provider";
import { clearDiagnostics, getDiagnosticsStatus, setDiagnosticsEnabled } from "../../lib/ipc/diagnostics";
import DiagnosticsSection from "./DiagnosticsSection";

vi.mock("../../lib/ipc/diagnostics", () => ({
  getDiagnosticsStatus: vi.fn(),
  setDiagnosticsEnabled: vi.fn(),
  clearDiagnostics: vi.fn(),
}));

const OFF = { enabled: false, path: "C:\\data\\vigilx\\diagnostics\\vigilx.log", sizeBytes: 0, rotated: false };
const ON = { ...OFF, enabled: true, sizeBytes: 2048 };

function renderSection() {
  const i18n = createI18n("zh-CN");
  const service = createSettingsService(new MemoryStorage());
  const view = render(() => (
    <I18nProvider i18n={i18n}>
      <SettingsProvider service={service}>
        <DiagnosticsSection />
      </SettingsProvider>
    </I18nProvider>
  ));
  return { ...view, service };
}

describe("DiagnosticsSection", () => {
  beforeEach(() => {
    vi.mocked(getDiagnosticsStatus).mockReset().mockResolvedValue(OFF);
    vi.mocked(setDiagnosticsEnabled).mockReset().mockResolvedValue(ON);
    vi.mocked(clearDiagnostics).mockReset().mockResolvedValue({ ...ON, sizeBytes: 0 });
  });

  it("is off by default and shows the log path", async () => {
    const { getByTestId, unmount } = renderSection();
    await vi.waitFor(() => expect(getByTestId("diagnostics-path").textContent).toBe(OFF.path));
    const toggle = getByTestId("diagnostics-enabled") as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    unmount();
  });

  it("persists the toggle and pushes it to the backend", async () => {
    const { getByTestId, service, unmount } = renderSection();
    await vi.waitFor(() => expect(getByTestId("diagnostics-path").textContent).toBe(OFF.path));
    const toggle = getByTestId("diagnostics-enabled") as HTMLInputElement;
    toggle.checked = true;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(service.settings().diagnostics.enabled).toBe(true));
    await vi.waitFor(() => expect(setDiagnosticsEnabled).toHaveBeenCalledWith(true));
    await vi.waitFor(() => expect((getByTestId("diagnostics-enabled") as HTMLInputElement).checked).toBe(true));
    unmount();
  });

  it("clears the log through ipc and refreshes the size", async () => {
    vi.mocked(getDiagnosticsStatus).mockResolvedValue(ON);
    const { getByTestId, unmount } = renderSection();
    await vi.waitFor(() => expect(getByTestId("diagnostics-size").textContent).toContain("KB"));
    getByTestId("diagnostics-clear").click();
    await vi.waitFor(() => expect(clearDiagnostics).toHaveBeenCalled());
    await vi.waitFor(() => expect(getByTestId("diagnostics-size").textContent).toBe("0 B"));
    unmount();
  });
});
