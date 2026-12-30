import { cleanup, fireEvent, render } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createI18n, I18nProvider } from "../../lib/i18n";
import { createSettingsService } from "../../lib/settings/service";
import { SettingsProvider } from "../../lib/settings/provider";
import { MemoryStorage } from "../../lib/settings/storage";
import ChatPanel from "./ChatPanel";
import { aiChatStream, aiToolExecute, aiToolSpecs, onAiStream, onAiToolCall } from "../../lib/ipc/ai";
import { getCredential } from "../../lib/ipc/credentials";
import { providersService } from "../../lib/ai/providers";
import { getHostFacts } from "../../lib/ipc/facts";

vi.mock("../../lib/ipc/ai", () => ({
  aiChatStream: vi.fn(),
  aiToolExecute: vi.fn(),
  aiToolSpecs: vi.fn(),
  aiApprovalBegin: vi.fn(),
  aiApprovalBeginPlan: vi.fn(),
  aiApprovalResolve: vi.fn(),
  onAiStream: vi.fn(async () => () => undefined),
  onAiToolCall: vi.fn(async () => () => undefined),
}));
vi.mock("../../lib/ipc/credentials", () => ({ getCredential: vi.fn(), setCredential: vi.fn(), deleteCredential: vi.fn() }));
vi.mock("../../lib/ipc/ssh", () => ({ connectSsh: vi.fn() }));
vi.mock("../../lib/hosts/repository", () => ({
  hostRepository: { listHosts: vi.fn().mockResolvedValue([]) },
  resolveConnectRequest: vi.fn(),
}));
vi.mock("../../lib/ai/providers", () => ({
  providersService: { list: vi.fn(), save: vi.fn(), remove: vi.fn(), test: vi.fn(), testDraft: vi.fn() },
}));
vi.mock("../../lib/ai/skills", () => ({
  createSkillsService: () => ({ enabledSkills: vi.fn(async () => []) }),
  skillsSystemFragment: () => null,
}));
vi.mock("../../lib/ipc/facts", () => ({
  getHostFacts: vi.fn(async () => null),
  collectHostFacts: vi.fn(async () => null),
}));

function renderPanel(sessionId?: string) {
  const service = createSettingsService(new MemoryStorage());
  return render(() => (
    <I18nProvider i18n={createI18n("zh-CN")}>
      <SettingsProvider service={service}>
        <ChatPanel hostname="web-1" sessionId={sessionId} />
      </SettingsProvider>
    </I18nProvider>
  ));
}

afterEach(cleanup);

describe("ChatPanel", () => {
  beforeEach(() => {
    vi.mocked(aiToolSpecs).mockReset().mockResolvedValue([
      { name: "host.facts.get", description: "", risk: "readOnly", parameters: {} },
      { name: "shell.exec", description: "", risk: "approval", parameters: {} },
    ]);
    vi.mocked(providersService.list).mockReset().mockResolvedValue([
      { id: "p1", name: "主", protocol: "openai", baseUrl: "https://api.example.com/v1", model: "gpt-4o" },
    ]);
    vi.mocked(getCredential).mockReset().mockResolvedValue("k");
    vi.mocked(aiChatStream).mockReset().mockResolvedValue(undefined);
    vi.mocked(aiToolExecute).mockReset();
  });

  it("shows the empty hint and host before any message", async () => {
    const { getByTestId } = renderPanel();
    expect(getByTestId("ai-panel-host").textContent).toBe("web-1");
    expect(getByTestId("ai-messages").textContent).toContain("审批");
  });

  it("surfaces a localized error when no provider is configured", async () => {
    vi.mocked(providersService.list).mockResolvedValue([]);
    const { getByTestId, findByTestId } = renderPanel();
    fireEvent.input(getByTestId("ai-input"), { target: { value: "查看负载" } });
    await vi.waitFor(() => expect(getByTestId("ai-send").hasAttribute("disabled")).toBe(false));
    fireEvent.click(getByTestId("ai-send"));
    expect((await findByTestId("ai-error")).textContent).toBe("供应商不存在");
  });

  it("appends streamed assistant text and a tool card for host tools", async () => {
    let streamHandler: ((chunk: { requestId: string; delta: string; done: boolean }) => void) | undefined;
    let toolHandler: ((event: { requestId: string; call: { id: string; name: string; arguments: Record<string, unknown> } }) => void) | undefined;
    vi.mocked(onAiStream).mockImplementation(async (handler) => {
      streamHandler = handler as typeof streamHandler;
      return () => undefined;
    });
    vi.mocked(onAiToolCall).mockImplementation(async (handler) => {
      toolHandler = handler as typeof toolHandler;
      return () => undefined;
    });
    let round = 0;
    vi.mocked(aiChatStream).mockImplementation(async (request) => {
      const id = (request as { requestId: string }).requestId;
      streamHandler?.({ requestId: id, delta: "负载", done: false });
      streamHandler?.({ requestId: id, delta: "正常", done: true });
      round += 1;
      if (round > 1) return;
      toolHandler?.({
        requestId: id,
        call: { id: "c1", name: "host_facts_get", arguments: { sessionId: "ssh-1" } },
      });
    });
    vi.mocked(aiToolExecute).mockResolvedValue({ callId: "c1", output: "{\"osId\":\"debian\"}", truncated: false, exitCode: null, durationMs: null });
    const { getByTestId } = renderPanel();
    fireEvent.input(getByTestId("ai-input"), { target: { value: "查看负载" } });
    await vi.waitFor(() => expect(getByTestId("ai-send").hasAttribute("disabled")).toBe(false));
    fireEvent.click(getByTestId("ai-send"));
    await vi.waitFor(() => expect(getByTestId("ai-messages").textContent).toContain("负载正常"));
    await vi.waitFor(() => expect(getByTestId("ai-messages").textContent).toContain("debian"));
    await vi.waitFor(() =>
      expect(document.querySelectorAll('[data-testid="ai-tool-card"]').length).toBe(1),
    );
  });

  it("redacts credentials in outbound messages before they reach the provider", async () => {
    const secret = ["se", "cr", "et"].join("");
    const { getByTestId } = renderPanel();
    fireEvent.input(getByTestId("ai-input"), { target: { value: `TOKEN=${secret} 查看负载` } });
    await vi.waitFor(() => expect(getByTestId("ai-send").hasAttribute("disabled")).toBe(false));
    fireEvent.click(getByTestId("ai-send"));
    await vi.waitFor(() => expect(aiChatStream).toHaveBeenCalled());
    const request = vi.mocked(aiChatStream).mock.calls[0][0];
    const outbound = request.messages.map((message) => message.content).join("\n");
    expect(outbound).not.toContain(secret);
    expect(outbound).toContain("<redacted>");
  });

  it("exports a redacted markdown context when the hidden menu is used", async () => {
    const secret = ["ex", "port", "9"].join("");
    let captured: { name: string; text: string } | null = null;
    const createObjectURL = vi.fn((blob: Blob) => {
      void blob.text().then((text) => {
        captured = { name: "ctx.md", text };
      });
      return "blob:mock";
    });
    const revokeObjectURL = vi.fn();
    Object.defineProperty(window, "URL", {
      configurable: true,
      value: { createObjectURL, revokeObjectURL },
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const { getByTestId } = renderPanel();
    fireEvent.input(getByTestId("ai-input"), { target: { value: `TOKEN=${secret} hi` } });
    await vi.waitFor(() => expect(getByTestId("ai-send").hasAttribute("disabled")).toBe(false));
    fireEvent.click(getByTestId("ai-send"));
    await vi.waitFor(() => expect(aiChatStream).toHaveBeenCalled());
    fireEvent.click(getByTestId("ai-export-button"));
    await vi.waitFor(() => expect(captured).not.toBeNull());
    expect(captured!.text).toContain("# VigilX AI 上下文导出");
    expect(captured!.text).not.toContain(secret);
    expect(captured!.text).toContain("<redacted>");
    expect(clickSpy).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock");
    clickSpy.mockRestore();
  });

  it("injects host facts into the outbound system prompt and tags the answer with its sources", async () => {
    vi.mocked(getHostFacts).mockResolvedValue({
      osPretty: "Debian GNU/Linux 12", osId: "debian", osVersion: "12", kernel: "6.1", arch: "x86_64", virt: "",
      cpuModel: "vCPU", cpuCores: 2, memTotalBytes: 1024, init: "systemd", pkgManager: "apt", uptimeSeconds: 100,
      runtimes: [], ports: [], addresses: [], mounts: [], riskyUnits: [], failedUnits: [], users: [],
      cronCount: null, degraded: [],
    });
    const { getByTestId } = renderPanel("s-1");
    fireEvent.input(getByTestId("ai-input"), { target: { value: "这台机器是什么系统" } });
    await vi.waitFor(() => expect(getByTestId("ai-send").hasAttribute("disabled")).toBe(false));
    fireEvent.click(getByTestId("ai-send"));
    await vi.waitFor(() => expect(aiChatStream).toHaveBeenCalled());
    const request = vi.mocked(aiChatStream).mock.calls[0][0];
    const system = request.messages.find((message) => message.role === "system");
    expect(system?.content).toContain("## Host facts");
    expect(system?.content).toContain("Debian GNU/Linux 12");
  });
});
