import type { SqlExecutor } from "./hosts-db";
import type { AiProtocol, AiProvider } from "../ai/model";
import { vigilxDatabase } from "./sqlite";

interface ProviderRow {
  id: string;
  name: string;
  protocol: string;
  base_url: string;
  model: string;
}

export function mapProviderRow(row: ProviderRow): AiProvider {
  return {
    id: row.id,
    name: row.name,
    protocol: row.protocol as AiProtocol,
    baseUrl: row.base_url,
    model: row.model,
  };
}

export function createAiDatabase(executor: SqlExecutor) {
  return {
    async listProviders(): Promise<AiProvider[]> {
      const rows = await executor.select<ProviderRow>(
        "SELECT id, name, protocol, base_url, model FROM ai_providers ORDER BY name",
      );
      return rows.map(mapProviderRow);
    },
    async upsertProvider(provider: AiProvider): Promise<void> {
      await executor.execute(
        "INSERT INTO ai_providers (id, name, protocol, base_url, model) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, protocol = excluded.protocol, base_url = excluded.base_url, model = excluded.model",
        [provider.id, provider.name, provider.protocol, provider.baseUrl, provider.model],
      );
    },
    async deleteProvider(id: string): Promise<void> {
      await executor.execute("DELETE FROM ai_providers WHERE id = ?", [id]);
    },
  };
}

export type AiDatabase = ReturnType<typeof createAiDatabase>;

/** 生产入口：共享 SQLite 连接池；浏览器 E2E / 测试由 alias 替换整个模块。 */
export async function aiDatabase(): Promise<AiDatabase> {
  return createAiDatabase(await vigilxDatabase());
}
