import { describe, expect, it } from "vitest";
import { HISTORY_RETENTION_SECONDS, pruneRetention, snapshotToSample, trimHistory, type HistorySample } from "./history";
import type { MonitorSnapshot } from "../ipc/monitor";

const now = 1_700_000_000_000;
const sample = (ageSeconds: number): HistorySample => ({
  receivedAt: now - ageSeconds * 1000,
  cpuPercent: 50,
  memUsedBytes: 1024,
  rxBytesPerSecond: 2048,
});

describe("monitor history", () => {
  it("trims samples by range", () => {
    const samples = [sample(0), sample(100), sample(400), sample(2000), sample(90000)];
    expect(trimHistory(samples, now, "1s").length).toBe(1);
    expect(trimHistory(samples, now, "5m").length).toBe(2);
    expect(trimHistory(samples, now, "30m").length).toBe(3);
    expect(trimHistory(samples, now, "24h").length).toBe(4);
  });

  it("prunes samples beyond seven days", () => {
    const samples = [sample(0), sample(HISTORY_RETENTION_SECONDS - 1), sample(HISTORY_RETENTION_SECONDS + 1)];
    expect(pruneRetention(samples, now).length).toBe(2);
  });

  it("derives cpu percent from load and cores", () => {
    const snapshot = { load1: 2, cpuCores: 4, memoryUsedBytes: 1024 } as MonitorSnapshot;
    const result = snapshotToSample(snapshot, now, 2048);
    expect(result.cpuPercent).toBe(50);
    expect(result.memUsedBytes).toBe(1024);
    expect(result.rxBytesPerSecond).toBe(2048);
  });
});
