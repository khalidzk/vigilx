import { fireEvent, render } from "@solidjs/testing-library";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createI18n, I18nProvider } from "../../lib/i18n";
import AiSection from "./AiSection";
import { providersService } from "../../lib/ai/providers";
import { createSettingsService } from "../../lib/settings/service";
import { SettingsProvider } from "../../lib/settings/provider";
import { MemoryStorage } from "../../lib/settings/storage";

vi.mock("../../lib/ai/providers", () => ({
  providersService: {
    list: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
    test: vi.fn(),
    testDraft: vi.fn(),
  },
}));

function renderSection() {
  const service = createSettingsService(new MemoryStorage());
  const view = render(() => (
    <I18nProvider i18n={createI18n("zh-CN")}>
      <SettingsProvider service={service}>
        <AiSection />
      </SettingsProvider>
    </I18nProvider>
  ));
  return { ...view, service };
}

describe("AiSection", () => {
  beforeEach(() => {
    vi.mocked(providersService.list).mockReset().mockResolvedValue([]);
    vi.mocked(providersService.save).mockReset().mockResolvedValue({
      id: "p1", name: "主供应商", protocol: "openai", baseUrl: "https://api.example.com/v1", model: "gpt-4o",
    });
    vi.mocked(providersService.testDraft).mockReset().mockResolvedValue(["gpt-4o", "gpt-4o-mini"]);
    vi.mocked(providersService.remove).mockReset().mockResolvedValue(undefined);
    window.confirm = vi.fn().mockReturnValue(true);
  });

  it("validates required fields before saving a new provider", async () => {
    const { getByTestId, findByText } = renderSection();
    await vi.waitFor(() => expect(getByTestId("ai-add")).toBeTruthy());
    fireEvent.click(getByTestId("ai-add"));
    await vi.waitFor(() => expect(getByTestId("ai-save")).toBeTruthy());
    fireEvent.click(getByTestId("ai-save"));
    expect(await findByText("请输入 API 密钥")).toBeTruthy();
    expect(providersService.save).not.toHaveBeenCalled();
  });

  it("tests the draft and reports the model count without echoing the key", async () => {
    const { getByTestId } = renderSection();
    await vi.waitFor(() => expect(getByTestId("ai-add")).toBeTruthy());
    fireEvent.click(getByTestId("ai-add"));
    await vi.waitFor(() => expect(getByTestId("ai-name")).toBeTruthy());
    fireEvent.input(getByTestId("ai-name"), { target: { value: "主供应商" } });
    fireEvent.input(getByTestId("ai-base-url"), { target: { value: "https://api.example.com/v1" } });
    fireEvent.input(getByTestId("ai-model"), { target: { value: "gpt-4o" } });
    fireEvent.input(getByTestId("ai-api-key"), { target: { value: "dev-only-placeholder" } });
    fireEvent.click(getByTestId("ai-test"));
    await vi.waitFor(() =>
      expect(getByTestId("ai-test-result").textContent).toContain("可用模型 2 个"),
    );
    expect(getByTestId("ai-test-result").textContent).not.toContain("dev-only-placeholder");
    fireEvent.click(getByTestId("ai-save"));
    await vi.waitFor(() => expect(providersService.save).toHaveBeenCalled());
    expect((getByTestId("ai-api-key") as HTMLInputElement).type).toBe("password");
  });

  it("lists saved providers with a masked key and deletes after confirm", async () => {
    vi.mocked(providersService.list).mockResolvedValue([
      { id: "p1", name: "主供应商", protocol: "openai", baseUrl: "https://api.example.com/v1", model: "gpt-4o",
    }]);
    const { getByTestId } = renderSection();
    await vi.waitFor(() => expect(getByTestId("ai-provider-p1")).toBeTruthy());
    expect(getByTestId("ai-provider-key-p1").textContent).toBe("••••");
    fireEvent.click(getByTestId("ai-delete-p1"));
    await vi.waitFor(() => expect(providersService.remove).toHaveBeenCalledWith("p1"));
  });

  it("shows a localized failure when the provider rejects the key", async () => {
    vi.mocked(providersService.testDraft).mockRejectedValue({ code: "ai.auth_failed", message: "provider rejected key" });
    const { getByTestId } = renderSection();
    await vi.waitFor(() => expect(getByTestId("ai-add")).toBeTruthy());
    fireEvent.click(getByTestId("ai-add"));
    await vi.waitFor(() => expect(getByTestId("ai-name")).toBeTruthy());
    fireEvent.input(getByTestId("ai-name"), { target: { value: "n" } });
    fireEvent.input(getByTestId("ai-base-url"), { target: { value: "https://x" } });
    fireEvent.input(getByTestId("ai-model"), { target: { value: "m" } });
    fireEvent.input(getByTestId("ai-api-key"), { target: { value: "k" } });
    fireEvent.click(getByTestId("ai-test"));
    await vi.waitFor(() =>
      expect(getByTestId("ai-test-result").textContent).toContain("拒绝了密钥"),
    );
    expect(getByTestId("ai-test-result").getAttribute("data-ok")).toBe("false");
  });

  it("surfaces a visible error when deleting a provider fails", async () => {
    vi.mocked(providersService.list).mockResolvedValue([
      { id: "p1", name: "主供应商", protocol: "openai", baseUrl: "https://x", model: "m" },
    ]);
    vi.mocked(providersService.remove).mockRejectedValue({ code: "credential.store_failed", message: "keyring locked", params: { detail: "locked" } });
    const { getByTestId } = renderSection();
    await vi.waitFor(() => expect(getByTestId("ai-delete-p1")).toBeTruthy());
    fireEvent.click(getByTestId("ai-delete-p1"));
    await vi.waitFor(() =>
      expect(getByTestId("ai-test-result").getAttribute("data-ok")).toBe("false"),
    );
    expect(getByTestId("ai-test-result").textContent).toContain("凭据存储失败");
  });

  it("persists AI context gates and approval concurrency", async () => {
    const { getByTestId } = renderSection();
    await vi.waitFor(() => expect(getByTestId("settings-ai-context-screen")).toBeTruthy());
    const screenToggle = getByTestId("settings-ai-context-screen") as HTMLInputElement;
    expect(screenToggle.checked).toBe(false);
    screenToggle.checked = true;
    screenToggle.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect((getByTestId("settings-ai-context-screen") as HTMLInputElement).checked).toBe(true));
    const concurrency = getByTestId("settings-ai-max-concurrent") as HTMLInputElement;
    concurrency.value = "8";
    concurrency.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect((getByTestId("settings-ai-max-concurrent") as HTMLInputElement).value).toBe("8"));
  });

  it("defaults redaction to all-on and requires confirmation to turn a rule off", async () => {
    const { getByTestId, service } = renderSection();
    await vi.waitFor(() => expect(getByTestId("settings-ai-redaction-credentials")).toBeTruthy());
    const toggle = getByTestId("settings-ai-redaction-credentials") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect((getByTestId("settings-ai-redaction-internal-hosts") as HTMLInputElement).checked).toBe(true);

    window.confirm = vi.fn().mockReturnValue(false);
    toggle.checked = false;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(service.settings().ai.redaction.credentials).toBe(true);

    window.confirm = vi.fn().mockReturnValue(true);
    toggle.checked = false;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() =>
      expect((getByTestId("settings-ai-redaction-credentials") as HTMLInputElement).checked).toBe(false),
    );
  });
});
