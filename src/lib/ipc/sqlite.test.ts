import { afterEach, describe, expect, it, vi } from "vitest";
import { resetVigilxDatabase, vigilxDatabase, VIGILX_DATABASE_URL } from "./sqlite";

const load = vi.fn();
vi.mock("@tauri-apps/plugin-sql", () => ({
  default: { load: (...args: unknown[]) => load(...args) },
}));

function fakeExecutor() {
  return {
    select: vi.fn(async () => []),
    execute: vi.fn(async (_query: string) => ({ rowsAffected: 0 })),
  };
}

describe("vigilxDatabase", () => {
  afterEach(() => {
    resetVigilxDatabase();
    load.mockReset();
  });

  it("loads the shared database once and enables WAL + busy_timeout", async () => {
    const executor = fakeExecutor();
    load.mockResolvedValue(executor);
    const first = await vigilxDatabase();
    const second = await vigilxDatabase();
    expect(first).toBe(second);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(VIGILX_DATABASE_URL);
    const pragmas = executor.execute.mock.calls.map((call) => call[0]);
    expect(pragmas).toContain("PRAGMA journal_mode = WAL;");
    expect(pragmas).toContain("PRAGMA busy_timeout = 5000;");
  });

  it("retries loading after a failure instead of caching the rejection", async () => {
    load.mockRejectedValueOnce(new Error("locked")).mockResolvedValue(fakeExecutor());
    await expect(vigilxDatabase()).rejects.toThrow("locked");
    await expect(vigilxDatabase()).resolves.toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
