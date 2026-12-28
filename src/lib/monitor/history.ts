import type { MonitorSnapshot } from "../ipc/monitor";

/** 历史样本（内存版；SQLite 持久化由 settings-db 同库 monitor_history 表负责）。 */
export interface HistorySample {
  receivedAt: number;
  cpuPercent: number | null;
  memUsedBytes: number;
  rxBytesPerSecond: number | null;
}

export const HISTORY_RANGES = ["1s", "5m", "30m", "24h"] as const;
export type HistoryRange = (typeof HISTORY_RANGES)[number];

export const HISTORY_RANGE_SECONDS: Record<HistoryRange, number> = {
  "1s": 60,
  "5m": 300,
  "30m": 1800,
  "24h": 86400,
};

export const HISTORY_RETENTION_SECONDS = 7 * 86400;

export function trimHistory(samples: HistorySample[], now: number, range: HistoryRange): HistorySample[] {
  const cutoff = now - HISTORY_RANGE_SECONDS[range] * 1000;
  return samples.filter((sample) => sample.receivedAt >= cutoff);
}

export function pruneRetention(samples: HistorySample[], now: number): HistorySample[] {
  const cutoff = now - HISTORY_RETENTION_SECONDS * 1000;
  return samples.filter((sample) => sample.receivedAt >= cutoff);
}

export function snapshotToSample(snapshot: MonitorSnapshot, receivedAt: number, rxBytesPerSecond: number | null): HistorySample {
  const load1 = snapshot.load1;
  const cpuUsedPercent = snapshot.cpuCores > 0 ? (load1 / snapshot.cpuCores) * 100 : null;
  return {
    receivedAt,
    cpuPercent: cpuUsedPercent,
    memUsedBytes: snapshot.memoryUsedBytes,
    rxBytesPerSecond,
  };
}
