import type { UnlistenFn } from "@tauri-apps/api/event";
import {
  closePty,
  closeSession,
  onAnyPtyClosed,
  onAnyPtyOutput,
  openPty,
  resizePty,
  writePty,
  type SshClosedEvent,
  type SshOutputEvent,
} from "../ipc/ssh";
import { auditRecordCommand } from "../ipc/audit";

export type { SshClosedEvent, SshOutputEvent };

/**
 * 终端后端契约。事件不做按通道过滤：监听必须能在拿到 channelId 之前注册
 * （远端 MOTD 可能在 openPty 返回前到达），过滤由终端会话负责。
 */
export interface TerminalBackend {
  openPty(sessionId: string, columns: number, rows: number): Promise<{ channelId: number }>;
  writePty(channelId: number, data: string): Promise<void>;
  resizePty(channelId: number, columns: number, rows: number): Promise<void>;
  closePty(channelId: number): Promise<void>;
  closeSession(sessionId: string): Promise<boolean>;
  onPtyOutput(handler: (event: SshOutputEvent) => void): Promise<UnlistenFn>;
  onPtyClosed(handler: (event: SshClosedEvent) => void): Promise<UnlistenFn>;
  /** 用户确认执行危险命令后写入审计（失败不影响执行）。 */
  recordDangerousCommand(sessionId: string, command: string): Promise<void>;
}

export function createSshTerminalBackend(): TerminalBackend {
  return {
    openPty,
    writePty,
    resizePty,
    closePty,
    closeSession,
    onPtyOutput: onAnyPtyOutput,
    onPtyClosed: onAnyPtyClosed,
    recordDangerousCommand: auditRecordCommand,
  };
}
