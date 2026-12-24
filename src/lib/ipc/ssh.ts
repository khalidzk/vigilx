import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { ConnectRequest } from "./bindings/ConnectRequest";
import type { ConnectResult } from "./bindings/ConnectResult";
import type { PtyOpened } from "./bindings/PtyOpened";
import type { SshClosedEvent } from "./bindings/SshClosedEvent";
import type { SshExecResult } from "./bindings/SshExecResult";
import type { SshOutputEvent } from "./bindings/SshOutputEvent";
import { invokeCommand } from "./client";

export type { ConnectRequest, ConnectResult, PtyOpened, SshClosedEvent, SshExecResult, SshOutputEvent };

export type AuthKind = "password" | "keyboard-interactive" | "key" | "agent";

export function connectSsh(request: ConnectRequest): Promise<ConnectResult> {
  return invokeCommand<ConnectResult>("connect_ssh", { request });
}

export function execSsh(sessionId: string, command: string): Promise<SshExecResult> {
  return invokeCommand<SshExecResult>("exec_ssh", { sessionId, command });
}

export function openPty(sessionId: string, columns: number, rows: number): Promise<PtyOpened> {
  return invokeCommand<PtyOpened>("open_pty", { sessionId, columns, rows });
}

export function writePty(channelId: number, data: string): Promise<void> {
  return invokeCommand<void>("write_pty", { channelId, data });
}

export function resizePty(channelId: number, columns: number, rows: number): Promise<void> {
  return invokeCommand<void>("resize_pty", { channelId, columns, rows });
}

export function closePty(channelId: number): Promise<void> {
  return invokeCommand<void>("close_pty", { channelId });
}

export function closeSession(sessionId: string): Promise<boolean> {
  return invokeCommand<boolean>("close_session", { sessionId });
}

/** 订阅某个 PTY 的输出（按 channelId 过滤全局 `terminal://output` 事件）。 */
export function onPtyOutput(channelId: number, handler: (event: SshOutputEvent) => void): Promise<UnlistenFn> {
  return listen<SshOutputEvent>("terminal://output", (event) => {
    if (event.payload.channelId === channelId) handler(event.payload);
  });
}

/** 订阅某个 PTY 的关闭事件（`terminal://closed`）。 */
export function onPtyClosed(channelId: number, handler: (event: SshClosedEvent) => void): Promise<UnlistenFn> {
  return listen<SshClosedEvent>("terminal://closed", (event) => {
    if (event.payload.channelId === channelId) handler(event.payload);
  });
}

/** 订阅全部 PTY 输出（不过滤）：调用方拿到 channelId 之前就必须能注册监听。 */
export function onAnyPtyOutput(handler: (event: SshOutputEvent) => void): Promise<UnlistenFn> {
  return listen<SshOutputEvent>("terminal://output", (event) => handler(event.payload));
}

/** 订阅全部 PTY 关闭事件（不过滤）。 */
export function onAnyPtyClosed(handler: (event: SshClosedEvent) => void): Promise<UnlistenFn> {
  return listen<SshClosedEvent>("terminal://closed", (event) => handler(event.payload));
}
