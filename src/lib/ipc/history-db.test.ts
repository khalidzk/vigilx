import { describe, expect, it, vi } from "vitest";
import { createHistoryDatabase } from "./history-db";
import type { SqlExecutor } from "./hosts-db";

describe("history-db", () => {
  it("appends and queries samples in time order", async () => {
    const rows: { received_at_ms: number; cpu_percent: number | null; mem_used_bytes: number; rx_bytes_per_second: number | null }[] = [];
    const select = vi.fn(async () => rows.filter((row) => row.received_at_ms >= 1000));
    const execute = vi.fn(async () => ({ rowsAffected: 1 }));
    const db = createHistoryDatabase({ select, execute } as unknown as SqlExecutor);
    await db.append("s1", { receivedAt: 1000, cpuPercent: 50, memUsedBytes: 1024, rxBytesPerSecond: 2048 });
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO monitor_history"), ["s1", 1000, 50, 1024, 2048]);
    rows.push({ received_at_ms: 1000, cpu_percent: 50, mem_used_bytes: 1024, rx_bytes_per_second: 2048 });
    const samples = await db.query("s1", 0);
    expect(samples).toHaveLength(1);
    expect(samples[0].receivedAt).toBe(1000);
  });

  it("prunes by timestamp", async () => {
    const execute = vi.fn(async () => ({ rowsAffected: 1 }));
    const db = createHistoryDatabase({ select: vi.fn(), execute } as unknown as SqlExecutor);
    await db.prune(12345);
    expect(execute).toHaveBeenCalledWith("DELETE FROM monitor_history WHERE received_at_ms < ?", [12345]);
  });
});
