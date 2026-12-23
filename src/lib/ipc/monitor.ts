import type { MonitorSnapshot } from "./bindings/MonitorSnapshot";
import { invokeCommand } from "./client";

export type { MonitorSnapshot } from "./bindings/MonitorSnapshot";

export function getMonitorSnapshot(): Promise<MonitorSnapshot | null> {
  return invokeCommand<MonitorSnapshot | null>("get_monitor_snapshot");
}
