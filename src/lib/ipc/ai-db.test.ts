import { describe, expect, it, vi } from "vitest";
import { createAiDatabase, mapProviderRow } from "./ai-db";
import type { SqlExecutor } from "./hosts-db";

function fakeExecutor() {
  return {
    select: vi.fn(async () => [] as unknown[]),
    execute: vi.fn(async (_query?: string, _binds?: unknown[]) => ({ rowsAffected: 1 })),
  };
}

describe("ai database", () => {
  it("maps snake_case rows to camelCase providers without secrets", () => {
    const provider = mapProviderRow({
      id: "p1",
      name: "主供应商",
      protocol: "openai",
      base_url: "https://api.example.com/v1",
      model: "gpt-4o",
    });
    expect(provider).toEqual({
      id: "p1",
      name: "主供应商",
      protocol: "openai",
      baseUrl: "https://api.example.com/v1",
      model: "gpt-4o",
    });
    expect(JSON.stringify(provider)).not.toContain("key");
  });

  it("upserts provider rows with parameterized sql and no secret column", async () => {
    const executor = fakeExecutor();
    const db = createAiDatabase(executor as unknown as SqlExecutor);
    await db.upsertProvider({ id: "p1", name: "n", protocol: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-sonnet-4" });
    const [sql, binds] = executor.execute.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("INSERT INTO ai_providers");
    expect(sql).not.toMatch(/key|secret/i);
    expect(binds).toEqual(["p1", "n", "anthropic", "https://api.anthropic.com", "claude-sonnet-4"]);
  });

  it("lists and deletes providers", async () => {
    const executor = fakeExecutor();
    executor.select.mockResolvedValue([
      { id: "p1", name: "n", protocol: "openai", base_url: "https://x", model: "m" },
    ]);
    const db = createAiDatabase(executor as unknown as SqlExecutor);
    expect((await db.listProviders())[0].baseUrl).toBe("https://x");
    await db.deleteProvider("p1");
    expect(executor.execute).toHaveBeenCalledWith("DELETE FROM ai_providers WHERE id = ?", ["p1"]);
  });
});
