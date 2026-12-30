import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { createRenderEffect, createSignal, onCleanup } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { isDangerousCommand } from "../../lib/terminal/dangerous";
import { registerTerminal } from "../../lib/terminal/screen-registry";
import {
  createSshTerminalBackend,
  type SshClosedEvent,
  type SshOutputEvent,
  type TerminalBackend,
} from "../../lib/terminal/backend";
import "@xterm/xterm/css/xterm.css";
import { SearchAddon } from "@xterm/addon-search";
import { isSafeUrl, trimLinkText, URL_PATTERN } from "../../lib/terminal/links";

type RendererKind = "webgl" | "builtin";
type ConnectionStatus = "ready" | "connecting" | "connected" | "closed" | "failed";

interface TerminalPaneProps {
  sessionId?: string;
  backend?: TerminalBackend;
}

interface TerminalSessionOptions {
  sessionId: string;
  container: HTMLElement;
  backend: TerminalBackend;
  onRendererChange: (renderer: RendererKind) => void;
  onStatusChange: (status: ConnectionStatus) => void;
  onSearchAddon: (addon: SearchAddon) => void;
  onToggleSearch: (visible: boolean) => void;
  /** 单宿主命令回调：由 session 注入（channelId 已知时写 PTY）；MultipaneHost 注入则不走 legacy window 事件。 */
  onCommand?: (command: string) => void;
  closedText: string;
  /** 命令条注入危险命令前的确认（返回 false = 不执行）。 */
  confirmDangerous: (command: string) => boolean;
}

interface TerminalSession {
  dispose: () => void;
}

// 容器可能尚未完成布局（懒挂载 / headless 环境）：尺寸测不到时等下一帧再试，而不是直接判失败。
const DIMENSION_RETRY_FRAMES = 20;

// xterm 配色走同一套 semantic token；浅色主题若沿用 xterm 默认 ANSI 调色板，白字会直接不可读。
const ANSI_TOKEN_NAMES = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;

async function measureDimensions(fitAddon: FitAddon) {
  for (let frame = 0; frame < DIMENSION_RETRY_FRAMES; frame += 1) {
    const dimensions = fitAddon.proposeDimensions();
    if (dimensions) return dimensions;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  return fitAddon.proposeDimensions();
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function tokenValue(element: HTMLElement, name: string): string {
  return getComputedStyle(element).getPropertyValue(name).trim();
}

function startTerminalSession(options: TerminalSessionOptions): TerminalSession {
  const { backend, container, sessionId } = options;
  let channelId: number | null = null;
  let disposed = false;
  const unlisteners: Array<() => void> = [];
  const style = getComputedStyle(container);
  const themeFromTokens = (): ITheme => {
    const theme: Record<string, string> = {};
    const put = (key: string, value: string) => {
      if (value) theme[key] = value;
    };
    put("background", tokenValue(container, "--surface-0"));
    put("foreground", tokenValue(container, "--text-primary"));
    put("cursor", tokenValue(container, "--accent"));
    put("selectionBackground", tokenValue(container, "--surface-hover"));
    for (const name of ANSI_TOKEN_NAMES) {
      put(
        name,
        tokenValue(
          container,
          `--terminal-ansi-${name.replace(/[A-Z]/g, (part) => `-${part.toLowerCase()}`)}`,
        ),
      );
    }
    return theme as ITheme;
  };
  const terminal = new Terminal({
    cursorBlink: true,
    fontFamily: tokenValue(container, "--font-mono") || style.fontFamily,
    screenReaderMode: true,
    theme: themeFromTokens(),
  });
  // 主题切换（data-theme 变化）时同步 xterm 配色，避免浅色主题下终端仍是深色。
  const themeObserver = new MutationObserver(() => terminal.options.theme = themeFromTokens());
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  unlisteners.push(() => themeObserver.disconnect());
  const fitAddon = new FitAddon();
  terminal.loadAddon(fitAddon);
  const searchAddon = new SearchAddon();
  terminal.loadAddon(searchAddon);
  options.onSearchAddon(searchAddon);
  terminal.open(container);
  // AI 面板 `terminal.screen.read` 的读取入口（SPEC-0006 §3.3）：只读注册，pane 关闭时注销。
  const unregisterScreen = registerTerminal(sessionId, terminal);
  // 链接识别（PRD-TERM-004）：URL 可点击 / Enter 打开；键盘导航由 xterm selection 提供。
  terminal.registerLinkProvider({
    provideLinks: (bufferLineNumber, callback) => {
      const buffer = terminal.buffer.active.getLine(bufferLineNumber);
      if (!buffer) {
        callback(undefined);
        return;
      }
      const text = buffer.translateToString(true);
      const links = [];
      for (const match of text.matchAll(URL_PATTERN)) {
        const matchedText = trimLinkText(match[0]);
        if (!isSafeUrl(matchedText)) continue;
        links.push({
          text: matchedText,
          range: {
            start: { x: (match.index ?? 0) + 1, y: bufferLineNumber + 1 },
            end: { x: (match.index ?? 0) + matchedText.length + 1, y: bufferLineNumber + 1 },
          },
          activate: () => {
            window.open(matchedText, "_blank", "noopener");
          },
        });
      }
      callback(links.length > 0 ? links : undefined);
    },
  });
  if (import.meta.env.VITE_WDIO_E2E === "1") {
    // 原生 E2E / 性能探针（e2e/specs/perf/*）从这里拿真实 Terminal 实例；生产构建被 Vite 常量折叠掉。
    (container as HTMLElement & { __vigilxTerminal?: Terminal }).__vigilxTerminal = terminal;
  }
  fitAddon.fit();

  let renderer: RendererKind = "builtin";
  let webglAddon: WebglAddon | undefined;
  try {
    webglAddon = new WebglAddon();
    terminal.loadAddon(webglAddon);
    webglAddon.onContextLoss(() => {
      webglAddon?.dispose();
      options.onRendererChange("builtin");
    });
    renderer = "webgl";
    options.onRendererChange(renderer);
  } catch {
    webglAddon?.dispose();
    options.onRendererChange("builtin");
  }

  const resizeRemote = () => {
    const dimensions = fitAddon.proposeDimensions();
    if (disposed || channelId === null || !dimensions) return;
    terminal.resize(dimensions.cols, dimensions.rows);
    void backend.resizePty(channelId, dimensions.cols, dimensions.rows);
  };
  const handleWindowResize = () => resizeRemote();
  window.addEventListener("resize", handleWindowResize);
  terminal.attachCustomKeyEventHandler((event) => {
    const key = event.key.toLowerCase();
    if (event.ctrlKey && key === "f") {
      event.stopPropagation();
      const container = event.target instanceof HTMLElement ? event.target.closest(".terminal-container") : null;
      const searchInput = container?.closest(".terminal-pane")?.querySelector<HTMLInputElement>('[data-testid="terminal-search-input"]');
      if (searchInput) {
        options.onToggleSearch(true);
        searchInput.focus();
        return false;
      }
    }
    if (key === "escape") {
      const pane = event.target instanceof HTMLElement ? event.target.closest(".terminal-pane") : null;
      if (pane) options.onToggleSearch(false);
    }
    const clipboardShortcut = event.ctrlKey && event.shiftKey;
    if (clipboardShortcut && key === "c") {
      const selection = terminal.getSelection();
      if (selection) void navigator.clipboard?.writeText(selection);
      return false;
    }
    if (clipboardShortcut && key === "v") {
      void navigator.clipboard
        ?.readText()
        .then((text) => {
          if (text) terminal.input(text);
        })
        .catch(() => undefined);
      return false;
    }
    return true;
  });

  // 输出 / 关闭事件可能在 openPty 返回前就到达（远端 MOTD、立即退出）：
  // 监听必须先于 openPty 注册；channelId 未知期间先缓冲，拿到 id 后回放。
  const pendingOutput: SshOutputEvent[] = [];
  const pendingClosed: { event: SshClosedEvent | null } = { event: null };
  const writeOutput = (event: SshOutputEvent) => {
    if (disposed) return;
    if (channelId === null) {
      pendingOutput.push(event);
      return;
    }
    if (event.channelId !== channelId) return;
    terminal.write(decodeBase64(event.dataBase64));
  };
  const handleClose = (event: SshClosedEvent) => {
    if (disposed) return;
    if (channelId === null) {
      pendingClosed.event = event;
      return;
    }
    if (event.channelId !== channelId) return;
    options.onStatusChange("closed");
    terminal.write(new TextEncoder().encode(`\r\n[${options.closedText}]\r\n`));
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    unregisterScreen();
    searchAddon.dispose();
    window.removeEventListener("resize", handleWindowResize);
    for (const unlisten of unlisteners) unlisten();
    webglAddon?.dispose();
    terminal.dispose();
    // 关闭链必须走完：只解绑监听会把远端 shell 和 Rust 会话表项留在那里。
    if (channelId !== null) {
      void backend.closePty(channelId).catch(() => undefined);
    }
  };

  terminal.onData((data) => {
    if (channelId === null || disposed) return;
    void backend.writePty(channelId, data);
  });

  // 命令条（AppShell）输入：有宿主 onCommand 时由宿主分发；无宿主时走 legacy 单宿主事件。
  const handleWorkbenchCommand = (event: Event) => {
    const onCommand = options.onCommand ?? ((command: string) => terminal.input(`${command}\r`));
    const command = (event as CustomEvent<string>).detail;
    if (channelId === null || disposed || typeof command !== "string") return;
    if (isDangerousCommand(command)) {
      if (!options.confirmDangerous(command)) return;
      void backend.recordDangerousCommand(sessionId, command).catch(() => undefined);
    }
    onCommand(command);
  };
  if (!options.onCommand) {
    window.addEventListener("vigilx:command", handleWorkbenchCommand);
    unlisteners.push(() => window.removeEventListener("vigilx:command", handleWorkbenchCommand));
  }

  // 屏内搜索兜底：Ctrl+F 在终端焦点内也能被外层捕获，xterm attach 优先处理。
  const handleSearchShortcut = (event: KeyboardEvent) => {
    if (event.key.toLowerCase() === "f" && event.ctrlKey) {
      const terminalElement = event.target instanceof HTMLElement ? event.target.closest(".terminal-pane") : null;
      if (terminalElement) {
        event.preventDefault();
        event.stopPropagation();
        options.onToggleSearch(true);
        terminalElement.querySelector<HTMLInputElement>('[data-testid="terminal-search-input"]')?.focus();
        return;
      }
    }
    if (event.key === "Escape") {
      const terminalElement = event.target instanceof HTMLElement ? event.target.closest(".terminal-pane") : null;
      if (terminalElement) options.onToggleSearch(false);
    }
  };
  window.addEventListener("keydown", handleSearchShortcut, true);
  unlisteners.push(() => window.removeEventListener("keydown", handleSearchShortcut, true));

  // 多窗格输入路由（PRD-TERM-002/003）：按窗格 id 精确投递，仅匹配才写入。
  const handlePaneInput = (event: Event) => {
    const onCommand = options.onCommand ?? ((command: string) => terminal.input(`${command}\r`));
    const detail = (event as CustomEvent<{ paneId: string; command: string }>).detail;
    if (!detail || typeof detail.command !== "string") return;
    const containerPaneId = container.closest("[data-testid^=pane-leaf-]")?.getAttribute("data-testid")?.replace("pane-leaf-", "");
    if (!containerPaneId || containerPaneId !== detail.paneId) return;
    if (channelId === null || disposed) return;
    onCommand(detail.command);
  };
  window.addEventListener("vigilx:pane-input", handlePaneInput);
  unlisteners.push(() => window.removeEventListener("vigilx:pane-input", handlePaneInput));

  options.onStatusChange("connecting");
  void (async () => {
    const [unlistenOutput, unlistenClosed] = await Promise.all([
      backend.onPtyOutput(writeOutput),
      backend.onPtyClosed(handleClose),
    ]);
    if (disposed) {
      unlistenOutput();
      unlistenClosed();
      return;
    }
    unlisteners.push(unlistenOutput, unlistenClosed);
    const dimensions = await measureDimensions(fitAddon);
    if (!dimensions || disposed) {
      options.onStatusChange("failed");
      dispose();
      return;
    }
    const opened = await backend.openPty(sessionId, dimensions.cols, dimensions.rows);
    if (disposed) return;
    channelId = opened.channelId;
    for (const event of pendingOutput.splice(0)) writeOutput(event);
    const earlyClosed = pendingClosed.event;
    pendingClosed.event = null;
    const alreadyClosed = earlyClosed !== null && earlyClosed.channelId === channelId;
    if (earlyClosed) handleClose(earlyClosed);
    if (!alreadyClosed) options.onStatusChange("connected");
  })().catch(() => {
    if (!disposed) options.onStatusChange("failed");
  });

  return { dispose };
}

const TerminalPane: Component<TerminalPaneProps> = (props) => {
  const { t } = useI18n();
  const [container, setContainer] = createSignal<HTMLElement>();
  const [renderer, setRenderer] = createSignal<RendererKind>("builtin");
  const [status, setStatus] = createSignal<ConnectionStatus>("ready");
  const [searchVisible, setSearchVisible] = createSignal(false);
  const [searchTerm, setSearchTerm] = createSignal("");
  const [searchAddon, setSearchAddon] = createSignal<SearchAddon>();
  let activeSession: TerminalSession | undefined;

  const changeRenderer = (value: RendererKind) => {
    queueMicrotask(() => setRenderer(value));
  };
  const changeStatus = (value: ConnectionStatus) => {
    queueMicrotask(() => setStatus(value));
  };

  onCleanup(() => {
    activeSession?.dispose();
    // 卸载 = 用户离开这个终端：PTY 之外还要断开 SSH 会话本身。
    if (props.sessionId) {
      const backend = props.backend ?? createSshTerminalBackend();
      void backend.closeSession(props.sessionId).catch(() => undefined);
    }
  });
  createRenderEffect(
    () => ({
      container: container(),
      sessionId: props.sessionId,
      backend: props.backend,
      closedText: t("terminal.status.closedMessage"),
    }),
    (value, previous) => {
      if (previous) activeSession?.dispose();
      activeSession = undefined;
      if (!value.container || !value.sessionId) {
        return;
      }
      const session = startTerminalSession({
        sessionId: value.sessionId,
        container: value.container,
        backend: value.backend ?? createSshTerminalBackend(),
        closedText: value.closedText,
        confirmDangerous: (command) =>
          window.confirm(t("terminal.dangerousConfirm", { command })),
        onRendererChange: changeRenderer,
        onStatusChange: changeStatus,
        onSearchAddon: (addon) => {
          setSearchAddon(addon);
        },
        onToggleSearch: setSearchVisible,
      });
      activeSession = session;
      return () => {
        activeSession?.dispose();
        activeSession = undefined;
      };
    },
  );

  return (
    <section class="terminal-pane" data-testid="terminal-pane">
      <div class="terminal-search" data-testid="terminal-search" style={{ display: searchVisible() ? "flex" : "none" }}>
        <input
          data-testid="terminal-search-input"
          type="text"
          placeholder={t("terminal.searchPlaceholder")}
          value={searchTerm()}
          onInput={(event) => {
            const term = event.currentTarget.value;
            setSearchTerm(term);
            if (term) searchAddon()?.findNext(term);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") searchAddon()?.findNext(searchTerm());
            if (event.key === "Escape") setSearchVisible(false);
          }}
        />
        <button type="button" data-testid="search-prev" onClick={() => searchAddon()?.findPrevious(searchTerm())}>
          {t("terminal.searchPrev")}
        </button>
        <button type="button" data-testid="search-next" onClick={() => searchAddon()?.findNext(searchTerm())}>
          {t("terminal.searchNext")}
        </button>
      </div>
      <div class="terminal-meta">
        <span role="status" data-testid="terminal-status" data-status={status()}>
          {t(`terminal.status.${status()}`)}
        </span>
        <span data-testid="terminal-renderer">{t(`terminal.renderer.${renderer()}`)}</span>
      </div>
      <div class="terminal-container" data-testid="terminal-container" ref={setContainer} />
    </section>
  );
};

export default TerminalPane;
