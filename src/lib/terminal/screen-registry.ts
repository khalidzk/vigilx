import type { Terminal } from "@xterm/xterm";

/**
 * 终端屏幕注册表（SPEC-0006 §3.3 `terminal.screen.read` 的 UI 侧执行）：
 * TerminalPane 挂载时登记 xterm 实例，AI 面板按 sessionId 读最近 N 行。
 * 只读；不暴露写入。注册表是进程内状态，不跨 WebView。
 */
const terminals = new Map<string, Terminal>();

export function registerTerminal(sessionId: string, terminal: Terminal): () => void {
  terminals.set(sessionId, terminal);
  return () => {
    if (terminals.get(sessionId) === terminal) terminals.delete(sessionId);
  };
}

export function unregisterTerminal(sessionId: string): void {
  terminals.delete(sessionId);
}

/** 读最近 N 行（1..2000）；无注册 / 终端已销毁返回 null，不伪造空结果。 */
export function readScreen(sessionId: string, lines: number): string | null {
  const terminal = terminals.get(sessionId);
  if (!terminal) return null;
  const bounded = Math.max(1, Math.min(2000, Math.floor(lines)));
  try {
    const buffer = terminal.buffer.active;
    const end = (() => {
      let last = buffer.length - 1;
      while (last >= 0) {
        const line = buffer.getLine(last);
        if (line && line.translateToString(true).trim() !== "") break;
        last -= 1;
      }
      return last + 1;
    })();
    if (end === 0) return null;
    const start = Math.max(0, end - bounded);
    const rows: string[] = [];
    for (let index = start; index < end; index += 1) {
      const line = buffer.getLine(index);
      rows.push(line ? line.translateToString(true) : "");
    }
    return rows.join("\n");
  } catch {
    return null;
  }
}
