import { render } from "@solidjs/testing-library";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flush } from "solid-js";
import { createI18n, I18nProvider } from "../../lib/i18n";
import type { TerminalBackend } from "../../lib/terminal/backend";
import TerminalPane from "./TerminalPane";

const xtermMocks = vi.hoisted(() => ({
  createTerminal: vi.fn(),
  createFitAddon: vi.fn(),
  createWebglAddon: vi.fn(),
  createSearchAddon: vi.fn(function SearchAddonMock(this: {
    activate: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    findNext: ReturnType<typeof vi.fn>;
    findPrevious: ReturnType<typeof vi.fn>;
  }) {
    this.activate = vi.fn();
    this.dispose = vi.fn();
    this.findNext = vi.fn();
    this.findPrevious = vi.fn();
  }),
}));

vi.mock("@xterm/xterm", () => ({ Terminal: xtermMocks.createTerminal }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: xtermMocks.createFitAddon }));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: xtermMocks.createWebglAddon }));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: xtermMocks.createSearchAddon }));

interface TestBackend extends TerminalBackend {
  emitOutput: (event: { channelId: number; dataBase64: string; stderr: boolean }) => void;
  emitClosed: (event: { channelId: number; exitCode: number | null }) => void;
}

function createBackend(): TestBackend {
  let outputHandler: ((event: { channelId: number; dataBase64: string; stderr: boolean }) => void) | undefined;
  let closedHandler: ((event: { channelId: number; exitCode: number | null }) => void) | undefined;
  return {
    openPty: vi.fn().mockResolvedValue({ channelId: 42 }),
    writePty: vi.fn().mockResolvedValue(undefined),
    resizePty: vi.fn().mockResolvedValue(undefined),
    closePty: vi.fn().mockResolvedValue(undefined),
    closeSession: vi.fn().mockResolvedValue(true),
    recordDangerousCommand: vi.fn().mockResolvedValue(undefined),
    onPtyOutput: vi.fn(async (handler: typeof outputHandler) => {
      outputHandler = handler;
      return () => undefined;
    }),
    onPtyClosed: vi.fn(async (handler: typeof closedHandler) => {
      closedHandler = handler;
      return () => undefined;
    }),
    emitOutput: (event) => outputHandler?.(event),
    emitClosed: (event) => closedHandler?.(event),
  };
}

describe("TerminalPane", () => {
  let terminal: {
    options: Record<string, unknown>;
    open: ReturnType<typeof vi.fn>;
    write: ReturnType<typeof vi.fn>;
    resize: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    onData: ReturnType<typeof vi.fn>;
    loadAddon: ReturnType<typeof vi.fn>;
    attachCustomKeyEventHandler: ReturnType<typeof vi.fn>;
    getSelection: ReturnType<typeof vi.fn>;
    input: ReturnType<typeof vi.fn>;
    onWriteParsed: ReturnType<typeof vi.fn>;
    registerLinkProvider: ReturnType<typeof vi.fn>;
  };
  let fitAddon: { fit: ReturnType<typeof vi.fn>; proposeDimensions: ReturnType<typeof vi.fn> };
  let webglAddon: {
    dispose: ReturnType<typeof vi.fn>;
    activate: ReturnType<typeof vi.fn>;
    onContextLoss: ReturnType<typeof vi.fn>;
  };
  let dataHandler: ((data: string) => void) | undefined;
  let keyHandler: ((event: KeyboardEvent) => boolean) | undefined;
  let backend: ReturnType<typeof createBackend>;
  const i18n = createI18n("zh-CN");

  beforeEach(() => {
    dataHandler = undefined;
    keyHandler = undefined;
    terminal = {
      options: {},
      open: vi.fn(),
      write: vi.fn(),
      resize: vi.fn(),
      dispose: vi.fn(),
      onWriteParsed: vi.fn((handler: () => void) => {
        handler();
        return { dispose: () => undefined };
      }),
      registerLinkProvider: vi.fn(),
      onData: vi.fn((handler: (data: string) => void) => {
        dataHandler = handler;
        return () => undefined;
      }),
      loadAddon: vi.fn((addon: { activate?: () => void }) => addon.activate?.()),
      attachCustomKeyEventHandler: vi.fn((handler: (event: KeyboardEvent) => boolean) => {
        keyHandler = handler;
      }),
      getSelection: vi.fn(() => "selected text"),
      input: vi.fn(),
    };
    fitAddon = {
      fit: vi.fn(),
      proposeDimensions: vi.fn(() => ({ cols: 101, rows: 31 })),
    };
    webglAddon = {
      dispose: vi.fn(),
      activate: vi.fn(),
      onContextLoss: vi.fn(),
    };
    xtermMocks.createTerminal.mockReset().mockImplementation(function () {
      return terminal;
    });
    xtermMocks.createFitAddon.mockReset().mockImplementation(function () {
      return fitAddon;
    });
    xtermMocks.createWebglAddon.mockReset().mockImplementation(function () {
      return webglAddon;
    });
    backend = createBackend();
  });

  it("re-reads token colors when the document theme changes", async () => {
    const tokens: Record<string, string> = {
      "--surface-0": "dark-surface",
      "--surface-hover": "dark-hover",
      "--text-primary": "dark-text",
      "--accent": "dark-accent",
      "--font-mono": "monospace",
      "--terminal-ansi-red": "terminal-red",
    };
    const computedStyle = {
      getPropertyValue: (name: string) => tokens[name] ?? "",
      fontFamily: "monospace",
    } as CSSStyleDeclaration;
    vi.stubGlobal("getComputedStyle", vi.fn(() => computedStyle));

    try {
      render(() => (
        <I18nProvider i18n={i18n}>
          <TerminalPane sessionId="s1" backend={backend} />
        </I18nProvider>
      ));
      await vi.waitFor(() => expect(terminal.open).toHaveBeenCalled());
      expect(xtermMocks.createTerminal.mock.calls[0][0].theme).toMatchObject({
        background: "dark-surface",
        foreground: "dark-text",
        red: "terminal-red",
      });

      tokens["--surface-0"] = "light-surface";
      tokens["--text-primary"] = "light-text";
      document.documentElement.dataset.theme = "light";
      await vi.waitFor(() =>
        expect(terminal.options.theme).toMatchObject({
          background: "light-surface",
          foreground: "light-text",
          red: "terminal-red",
        }),
      );
    } finally {
      vi.unstubAllGlobals();
      delete document.documentElement.dataset.theme;
    }
  });

  it("opens a fitted pty, writes decoded output, and forwards terminal input", async () => {
    const { getByTestId } = render(() => (
      <I18nProvider i18n={i18n}>
        <TerminalPane sessionId="s1" backend={backend} />
      </I18nProvider>
    ));

    await vi.waitFor(() => expect(backend.openPty).toHaveBeenCalledWith("s1", 101, 31));
    await vi.waitFor(() => expect(backend.onPtyOutput).toHaveBeenCalled());
    await vi.waitFor(() =>
      expect(getByTestId("terminal-renderer").textContent).toContain("WebGL"),
    );
    expect(terminal.open).toHaveBeenCalled();
    expect(getByTestId("terminal-renderer").textContent).toContain("WebGL");

    backend.emitOutput({ channelId: 42, dataBase64: btoa("ready"), stderr: false });
    expect(terminal.write).toHaveBeenCalledWith(new TextEncoder().encode("ready"));

    dataHandler?.("ls\r");
    expect(backend.writePty).toHaveBeenCalledWith(42, "ls\r");
  });

  it("falls back to the built-in renderer and keeps terminal input working", async () => {
    webglAddon.activate.mockImplementation(() => {
      throw new Error("WebGL unavailable");
    });
    const { getByTestId } = render(() => (
      <I18nProvider i18n={i18n}>
        <TerminalPane sessionId="s1" backend={backend} />
      </I18nProvider>
    ));

    await vi.waitFor(() => expect(backend.openPty).toHaveBeenCalled());
    expect(getByTestId("terminal-renderer").textContent).toContain("内建渲染");
  });

  it("resizes the terminal and remote pty when the window changes", async () => {
    render(() => (
      <I18nProvider i18n={i18n}>
        <TerminalPane sessionId="s1" backend={backend} />
      </I18nProvider>
    ));
    await vi.waitFor(() => expect(backend.openPty).toHaveBeenCalled());

    fitAddon.proposeDimensions.mockReturnValue({ cols: 120, rows: 40 });
    window.dispatchEvent(new Event("resize"));
    await flush();

    expect(terminal.resize).toHaveBeenCalledWith(120, 40);
    expect(backend.resizePty).toHaveBeenCalledWith(42, 120, 40);
  });

  it("marks the session closed after the remote channel exits", async () => {
    const { getByTestId } = render(() => (
      <I18nProvider i18n={i18n}>
        <TerminalPane sessionId="s1" backend={backend} />
      </I18nProvider>
    ));
    await vi.waitFor(() => expect(backend.openPty).toHaveBeenCalled());
    await vi.waitFor(() => expect(backend.onPtyClosed).toHaveBeenCalled());
    await vi.waitFor(() =>
      expect(getByTestId("terminal-status").textContent).toContain("已连接"),
    );

    backend.emitClosed({ channelId: 42, exitCode: 0 });
    await vi.waitFor(() =>
      expect(getByTestId("terminal-status").textContent).toContain("已断开"),
    );
    expect(terminal.write).toHaveBeenCalledWith(new TextEncoder().encode("\r\n[连接已关闭]\r\n"));
  });

  it("disposes xterm and unsubscribes when removed", async () => {
    const { unmount } = render(() => (
      <I18nProvider i18n={i18n}>
        <TerminalPane sessionId="s1" backend={backend} />
      </I18nProvider>
    ));
    await vi.waitFor(() => expect(backend.openPty).toHaveBeenCalled());
    await vi.waitFor(() => expect(backend.onPtyOutput).toHaveBeenCalled());

    unmount();
    expect(terminal.dispose).toHaveBeenCalled();
    // 关闭链必须走完整：PTY 通道 + SSH 会话，否则远端 shell 与本地会话表项泄漏
    expect(backend.closePty).toHaveBeenCalledWith(42);
    expect(backend.closeSession).toHaveBeenCalledWith("s1");
  });

  it("subscribes before opening the pty so early output and close events are not lost", async () => {
    // 远端 MOTD / 立即退出可能在 openPty 返回前就到达：监听必须先于 openPty 注册
    vi.mocked(backend.openPty).mockImplementation(async () => {
      backend.emitOutput({ channelId: 42, dataBase64: btoa("early motd"), stderr: false });
      return { channelId: 42 };
    });
    const { getByTestId } = render(() => (
      <I18nProvider i18n={i18n}>
        <TerminalPane sessionId="s1" backend={backend} />
      </I18nProvider>
    ));

    await vi.waitFor(() => expect(getByTestId("terminal-status").textContent).toContain("已连接"));
    expect(vi.mocked(backend.onPtyOutput).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(backend.openPty).mock.invocationCallOrder[0],
    );
    expect(terminal.write).toHaveBeenCalledWith(new TextEncoder().encode("early motd"));
  });

  it("keeps ANSI color sequences intact on the way to xterm", async () => {
    render(() => (
      <I18nProvider i18n={i18n}>
        <TerminalPane sessionId="s1" backend={backend} />
      </I18nProvider>
    ));
    await vi.waitFor(() => expect(backend.onPtyOutput).toHaveBeenCalled());

    const colored = "\u001b[31mred\u001b[0m plain";
    backend.emitOutput({ channelId: 42, dataBase64: btoa(colored), stderr: false });

    await vi.waitFor(() =>
      expect(terminal.write).toHaveBeenCalledWith(new TextEncoder().encode(colored)),
    );
  });

  it("asks before running a dangerous command from the command bar and audits when confirmed", async () => {
    let answer = false;
    const confirm = vi.fn(() => answer);
    vi.stubGlobal("confirm", confirm);
    render(() => (
      <I18nProvider i18n={i18n}>
        <TerminalPane sessionId="s1" backend={backend} />
      </I18nProvider>
    ));
    await vi.waitFor(() => expect(backend.openPty).toHaveBeenCalled());

    window.dispatchEvent(new CustomEvent("vigilx:command", { detail: "rm -rf /var/log" }));
    await flush();
    expect(confirm).toHaveBeenCalled();
    expect(terminal.input).not.toHaveBeenCalled();
    expect(backend.recordDangerousCommand).not.toHaveBeenCalled();

    answer = true;
    window.dispatchEvent(new CustomEvent("vigilx:command", { detail: "rm -rf /var/log" }));
    await flush();
    expect(backend.recordDangerousCommand).toHaveBeenCalledWith("s1", "rm -rf /var/log");
    expect(terminal.input).toHaveBeenCalledWith("rm -rf /var/log\r");
    vi.unstubAllGlobals();
  });

  it("runs ordinary commands from the command bar without confirmation", async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    render(() => (
      <I18nProvider i18n={i18n}>
        <TerminalPane sessionId="s1" backend={backend} />
      </I18nProvider>
    ));
    await vi.waitFor(() => expect(backend.openPty).toHaveBeenCalled());

    window.dispatchEvent(new CustomEvent("vigilx:command", { detail: "df -h" }));
    await flush();
    expect(confirm).not.toHaveBeenCalled();
    expect(terminal.input).toHaveBeenCalledWith("df -h\r");
    vi.unstubAllGlobals();
  });

  it("copies selection and pastes clipboard through ctrl+shift+c/v", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue("pasted text");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText, readText },
    });
    render(() => (
      <I18nProvider i18n={i18n}>
        <TerminalPane sessionId="s1" backend={backend} />
      </I18nProvider>
    ));
    await vi.waitFor(() => expect(backend.openPty).toHaveBeenCalled());

    expect(
      keyHandler?.({
        ctrlKey: true,
        shiftKey: true,
        key: "C",
      } as KeyboardEvent),
    ).toBe(false);
    expect(writeText).toHaveBeenCalledWith("selected text");

    expect(
      keyHandler?.({
        ctrlKey: true,
        shiftKey: true,
        key: "V",
      } as KeyboardEvent),
    ).toBe(false);
    await vi.waitFor(() => expect(terminal.input).toHaveBeenCalledWith("pasted text"));
  });
});
