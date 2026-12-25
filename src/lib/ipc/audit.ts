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
