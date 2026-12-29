import type { DiagnosticsStatus } from "./bindings/DiagnosticsStatus";
import { invokeCommand } from "./client";

export type { DiagnosticsStatus } from "./bindings/DiagnosticsStatus";

/** 诊断日志开关（PRD-SET-005）：默认关闭；关闭态后端零写入。 */
export function setDiagnosticsEnabled(enabled: boolean): Promise<DiagnosticsStatus> {
  return invokeCommand<DiagnosticsStatus>("diagnostics_set_enabled", { enabled });
}

export function getDiagnosticsStatus(): Promise<DiagnosticsStatus> {
  return invokeCommand<DiagnosticsStatus>("diagnostics_status");
}

export function clearDiagnostics(): Promise<DiagnosticsStatus> {
  return invokeCommand<DiagnosticsStatus>("diagnostics_clear");
}
