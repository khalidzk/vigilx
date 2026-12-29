import type { SqlExecutor } from "./hosts-db";

/** 三个业务库共用一个连接池；WAL + busy_timeout 消除并发写「database is locked」。 */
export const VIGILX_DATABASE_URL = "sqlite:vigilx.db";

let executorPromise: Promise<SqlExecutor> | null = null;

async function configure(executor: SqlExecutor): Promise<SqlExecutor> {
  // WAL 允许读写并发；busy_timeout 让写锁等待而非立即报 code 5。
  await executor.execute("PRAGMA journal_mode = WAL;");
  await executor.execute("PRAGMA busy_timeout = 5000;");
  return executor;
}

/** 生产入口：懒加载 tauri-plugin-sql 并配置并发参数（浏览器 E2E / 测试由 alias 替换）。 */
export async function vigilxDatabase(): Promise<SqlExecutor> {
  executorPromise ??= (async () => {
    const { default: Database } = await import("@tauri-apps/plugin-sql");
    const executor = (await Database.load(VIGILX_DATABASE_URL)) as unknown as SqlExecutor;
    return configure(executor);
  })().catch((error: unknown) => {
    executorPromise = null;
    throw error;
  });
  return executorPromise;
}

/** 测试重置：释放共享连接池。 */
export function resetVigilxDatabase(): void {
  executorPromise = null;
}
