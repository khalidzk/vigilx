import { fireEvent, render } from "@solidjs/testing-library";
import type { Component } from "solid-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createI18n, I18nProvider } from "../../lib/i18n";
import { createSettingsService } from "../../lib/settings/service";
import { MemoryStorage } from "../../lib/settings/storage";
import { SettingsProvider } from "../../lib/settings/provider";
import {
  AppearanceSection,
  GeneralSection,
} from "./sections";
import { getDataDir, getAppInfo } from "../../lib/ipc/system";
import { hostRepository } from "../../lib/hosts/repository";

vi.mock("../../lib/ipc/system", () => ({
  getDataDir: vi.fn(),
  getAppInfo: vi.fn(),
}));
vi.mock("../../lib/hosts/repository", () => ({
  hostRepository: { clearAllCredentials: vi.fn() },
}));

function renderSection(Section: Component) {
  const i18n = createI18n("zh-CN");
  const service = createSettingsService(new MemoryStorage());
  return render(() => (
    <I18nProvider i18n={i18n}>
      <SettingsProvider service={service}>
        <Section />
      </SettingsProvider>
    </I18nProvider>
  ));
}

describe("settings sections", () => {
  beforeEach(() => {
    vi.mocked(getDataDir).mockReset().mockResolvedValue(null);
    vi.mocked(getAppInfo).mockReset().mockRejectedValue(new Error("no tauri"));
  });

  it("general section switches locale through the service", async () => {
    const { getByTestId, unmount } = renderSection(GeneralSection);
    getByTestId("settings-locale-en-US").click();
    await vi.waitFor(() => expect(getByTestId("settings-saved")).toBeTruthy());
    unmount();
  });

  it("general section shows the data directory from ipc", async () => {
    vi.mocked(getDataDir).mockResolvedValue("C:\\data\\vigilx");
    const { getByTestId, unmount } = renderSection(GeneralSection);
    await vi.waitFor(() => expect(getByTestId("settings-data-dir").textContent).toBe("C:\\data\\vigilx"));
    unmount();
  });

  it("appearance section switches theme and font scale", async () => {
    const { getByTestId, unmount } = renderSection(AppearanceSection);
    getByTestId("settings-theme-dark").click();
    await vi.waitFor(() => expect(getByTestId("settings-saved")).toBeTruthy());
    const slider = getByTestId("settings-font-scale") as HTMLInputElement;
    slider.value = "1.2";
    slider.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => {
      const serviceBadge = getByTestId("settings-saved");
      expect(serviceBadge).toBeTruthy();
    });
    unmount();
  });

  it("appearance section shows a failure badge when persistence fails", async () => {
    const i18n = createI18n("zh-CN");
    const service = createSettingsService({
      load: async () => null,
      save: async () => {
        throw new Error("disk full");
      },
    });
    const view = render(() => (
      <I18nProvider i18n={i18n}>
        <SettingsProvider service={service}>
          <AppearanceSection />
        </SettingsProvider>
      </I18nProvider>
    ));
    view.getByTestId("settings-theme-dark").click();
    await vi.waitFor(() => expect(view.getByTestId("settings-save-failed")).toBeTruthy());
    // 运行时信号已回滚：重新点击仍走同一分支，不会出现“已保存”
    expect(view.queryByTestId("settings-saved")).toBeNull();
    view.unmount();
  });

  it("clears all credentials only after explicit confirmation", async () => {
    const clearAll = vi.mocked(hostRepository.clearAllCredentials);
    clearAll.mockReset().mockResolvedValue({ deleted: 2, failed: [] });
    const { getByTestId, queryByTestId, unmount } = renderSection(GeneralSection);
    fireEvent.click(getByTestId("clear-credentials"));
    await vi.waitFor(() => expect(queryByTestId("clear-credentials-cancel")).toBeTruthy());
    expect(clearAll).not.toHaveBeenCalled();
    // 确认步骤必须展示后果文案（不可撤销 / 主机将无法连接）。
    expect(getByTestId("clear-credentials-confirm-row").textContent).toContain("无法连接");

    fireEvent.click(getByTestId("clear-credentials-cancel"));
    expect(clearAll).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(queryByTestId("clear-credentials-confirm-row")).toBeNull());

    fireEvent.click(getByTestId("clear-credentials"));
    await vi.waitFor(() => expect(queryByTestId("clear-credentials-confirm")).toBeTruthy());
    fireEvent.click(getByTestId("clear-credentials-confirm"));
    await vi.waitFor(() =>
      expect(getByTestId("clear-credentials-result").textContent).toContain("已清除 2 项凭据"),
    );
    unmount();
  });

  it("reports failed host names and keeps going when keyring deletion fails", async () => {
    const clearAll = vi.mocked(hostRepository.clearAllCredentials);
    clearAll.mockReset().mockResolvedValue({ deleted: 0, failed: ["web-1"] });
    const { getByTestId, unmount } = renderSection(GeneralSection);
    fireEvent.click(getByTestId("clear-credentials"));
    await vi.waitFor(() => expect(getByTestId("clear-credentials-confirm")).toBeTruthy());
    fireEvent.click(getByTestId("clear-credentials-confirm"));
    await vi.waitFor(() =>
      expect(getByTestId("clear-credentials-result").textContent).toContain("web-1"),
    );
    unmount();
  });

});
