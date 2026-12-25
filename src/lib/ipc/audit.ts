import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { invokeCommand } from "./client";

/** 导出审计日志到本地路径，返回字节数。 */
export function auditExport(targetPath: string): Promise<number> {
  return invokeCommand<number>("audit_export", { targetPath });
}

/** 订阅审计写入失败事件（置位状态栏告警）。 */
export function onAuditUnhealthy(handler: () => void): Promise<UnlistenFn> {
  return listen<boolean>("audit://unhealthy", () => handler());
}

/** 记录一条已确认的危险命令。 */
export function auditRecordCommand(sessionId: string, command: string): Promise<void> {
  return invokeCommand<void>("audit_record_command", { sessionId, command });
 }
