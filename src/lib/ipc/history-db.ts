import type { SqlExecutor } from "./hosts-db";
import type { HistorySample } from "../monitor/history";

export const HISTORY_DATABASE_URL = "sqlite:vigilx.db";

export interface HistoryDatabase {
  append(sessionId: string, sample: HistorySample): Promise<void>;
  query(sessionId: string, sinceMs: number): Promise<HistorySample[]>;
  prune(beforeMs: number): Promise<void>;
}

interface HistoryRow {
  received_at_ms: number;
  cpu_percent: number | null;
  mem_used_bytes: number;
  rx_bytes_per_second: number | null;
}

export function createHistoryDatabase(executor: SqlExecutor): HistoryDatabase {
  return {
    async append(sessionId, sample) {
      await executor.execute(
        "INSERT INTO monitor_history (session_id, received_at_ms, cpu_percent, mem_used_bytes, rx_bytes_per_second) VALUES (?, ?, ?, ?, ?)",
        [sessionId, sample.receivedAt, sample.cpuPercent, sample.memUsedBytes, sample.rxBytesPerSecond],
      );
    },
    async query(sessionId, sinceMs) {
      const rows = await executor.select<HistoryRow>(
        "SELECT received_at_ms, cpu_percent, mem_used_bytes, rx_bytes_per_second FROM monitor_history WHERE session_id = ? AND received_at_ms >= ? ORDER BY received_at_ms ASC",
        [sessionId, sinceMs],
      );
      return rows.map((row) => ({
        receivedAt: row.received_at_ms,
        cpuPercent: row.cpu_percent,
        memUsedBytes: row.mem_used_bytes,
        rxBytesPerSecond: row.rx_bytes_per_second,
      }));
    },
    async prune(beforeMs) {
      await executor.execute("DELETE FROM monitor_history WHERE received_at_ms < ?", [beforeMs]);
    },
  };
}

export type HistoryDatabaseHandle = ReturnType<typeof createHistoryDatabase>;

let executorPromise: Promise<SqlExecutor> | null = null;

/** 生产入口：动态加载 tauri-plugin-sql（懒加载，浏览器 E2E / 测试中可 mock）。 */
export async function historyDatabase(): Promise<HistoryDatabaseHandle> {
  executorPromise ??= (async () => {
    const { default: Database } = await import("@tauri-apps/plugin-sql");
    return (await Database.load(HISTORY_DATABASE_URL)) as unknown as SqlExecutor;
  })().catch((error: unknown) => {
    executorPromise = null;
    throw error;
  });
  return createHistoryDatabase(await executorPromise);
}
