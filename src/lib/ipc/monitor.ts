import type { MonitorSnapshot } from "./bindings/MonitorSnapshot";
import { invokeCommand } from "./client";

export type { MonitorSnapshot } from "./bindings/MonitorSnapshot";

export function getMonitorSnapshot(): Promise<MonitorSnapshot | null> {
  return invokeCommand<MonitorSnapshot | null>("get_monitor_snapshot");
}

export interface CollectedMonitorSnapshot {
  snapshot: MonitorSnapshot;
  receivedAt: number;
  monotonicAt: number;
}

export async function collectMonitor(sessionId: string): Promise<CollectedMonitorSnapshot> {
  const snapshot = await invokeCommand<MonitorSnapshot>("collect_monitor", { sessionId });
  return { snapshot, receivedAt: Date.now(), monotonicAt: performance.now() };
}
